/** Groups that play every week: what is coming, moving or stopping from one date on, adding weeks, and a month's money at once. */
import type { Db } from '../db.ts'
import { AppError, addDays, intIn, localMin, today, weekday, type User } from './base.ts'
import { METHODS, addByVenue, courtPrice, getBooking, moveBooking, pay } from './bookings.ts'
import { record } from './history.ts'
import { dayOf } from './rules.ts'
import { courts, requireStaff, type Venue } from './venues.ts'

export interface Turn { id: number; court_id: number; court: string; sport: string; starts: Date; ends: Date; day: string; price_minor: number; shop_minor: number; paid_minor: number }
export interface Regular {
  series: string; kind: 'booking' | 'block'; name: string; phone: string | null
  /** Still to come, soonest first. */
  coming: Turn[]
  /** The next one, or the latest when none is left. */
  now: Turn; last: Turn
  ends_soon: boolean
  /** Games of the last four weeks nobody came to, when they are enough to ask about and nobody has done anything about them since. */
  missed?: { days: string[]; /** Games in those weeks. */ of: number }
  /** Not paid yet, by month. */
  owed: { month: string; ids: number[]; n: number; minor: number }[]
}
const SOON = 14, MISSED = 2, LATELY = 28
export async function regulars(db: Db, user: User, venue: Venue, now = new Date()): Promise<Regular[]> {
  await requireStaff(db, user, venue.id)
  const rows = await db.all(`select b.id, b.series_id, b.kind, b.status, b.customer_name, b.customer_phone, b.court_id, c.name court, c.sport, lower(b.during) starts, upper(b.during) ends, b.price_minor, b.shop_minor, b.paid_minor
    from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.series_id is not null and b.status in ('confirmed','completed') and upper(b.during) > $2::timestamptz - interval '92 days' order by lower(b.during)`, [venue.id, now])
  const days = await dayOf(db, await courts(db, venue.id, true), rows as any, venue.tz), T = today(venue.tz, now)
  const gone = await missedOf(db, venue, rows.map((r) => r.series_id), now)
  const out: Regular[] = []
  for (const [series, all] of Map.groupBy(rows.map((r, i) => ({ ...r, day: days[i]! })) as any[], (r) => r.series_id as string)) {
    const coming = all.filter((r) => r.status === 'confirmed' && r.ends > now) as Turn[], last = all.at(-1)!
    // A group that ended a while ago is no longer a regular.
    if (!coming.length && last.day < addDays(T, -SOON)) continue
    const owed = Map.groupBy(all.filter((r) => r.kind === 'booking' && r.price_minor > r.paid_minor), (r) => r.day.slice(0, 7) as string)
    out.push({ series, kind: last.kind, name: last.customer_name, phone: last.customer_phone, coming, now: coming[0] ?? last, last, ends_soon: last.day <= addDays(T, SOON), missed: gone.get(series),
      owed: [...owed].map(([month, l]) => ({ month, ids: l.map((r) => r.id as number), n: l.length, minor: l.reduce((n, r) => n + r.price_minor - r.paid_minor, 0) })) })
  }
  return out.sort((a, b) => Number(!!b.missed) - Number(!!a.missed) || Number(b.ends_soon) - Number(a.ends_soon) || +a.now.starts - +b.now.starts)
}
/** Groups that missed too often lately. A message, a deposit or leaving it counts as an answer, until they miss the next one. */
async function missedOf(db: Db, venue: Venue, series: string[], now: Date) {
  const ids = [...new Set(series)]
  if (!ids.length) return new Map<string, { days: string[]; of: number }>()
  const rows = await db.all(`select b.series_id, b.court_id, lower(b.during) starts, b.status from bookings b where b.series_id = any($1) and b.kind='booking' and b.status in ('completed','confirmed','no_show') and upper(b.during) <= $2 and lower(b.during) > $2::timestamptz - interval '${LATELY} days' order by lower(b.during)`, [ids, now])
  const days = await dayOf(db, await courts(db, venue.id, true), rows as any, venue.tz)
  const seen = await db.all(`select b.series_id, max(h.at) at from history h join bookings b on b.id=h.booking_id where b.series_id = any($1) and h.action in ('customer_messaged','deposit_asked','miss_left') group by 1`, [ids])
  return new Map([...Map.groupBy(rows.map((r, i) => ({ ...r, day: days[i]! })) as any[], (r) => r.series_id as string)].flatMap(([s, all]) => {
    const no = all.filter((r) => r.status === 'no_show'), said = seen.find((h) => h.series_id === s)?.at
    return no.length < MISSED || (said && said > no.at(-1).starts) ? [] : [[s, { days: no.map((r) => r.day as string), of: all.length }] as const]
  }))
}
/** What the venue does about it. Writing gives back what the message needs, and nothing is sent from here. */
export async function answerMissed(db: Db, user: User, venue: Venue, series: string, how: 'write' | 'leave') {
  const r = await find(db, user, venue, series)
  if (!r.missed) throw new AppError('err_status', 409)
  if (how === 'write' && !r.phone) throw new AppError('err_status', 409)
  await record(db, venue.id, user, how === 'write' ? 'customer_messaged' : 'miss_left', { booking: r.now.id, court: r.now.court, about: 'missed' })
  return { r, lang: (await db.one(`select coalesce(b.guest_lang, u.lang) lang from bookings b left join users u on u.id=b.user_id where b.id=$1`, [r.now.id]))?.lang as string | undefined }
}
const find = async (db: Db, user: User, venue: Venue, series: string) => {
  const r = (await regulars(db, user, venue)).find((k) => k.series === series)
  if (!r) throw new AppError('err_not_found', 404)
  return r
}

/** Moves this one and every one after it. A week that is taken stays where it was, and is named in the answer. */
export async function changeFrom(db: Db, user: User, venue: Venue, series: string, i: { from: number; weekday: unknown; court_id: number; start_min: number; minutes: number; price_minor?: number }) {
  const r = await find(db, user, venue, series), list = r.coming.slice(r.coming.findIndex((k) => k.id === i.from)), to = intIn(i.weekday, 0, 6)
  if (!r.coming.some((k) => k.id === i.from)) throw new AppError('err_status', 409)
  const first = list[0]!, T = today(venue.tz), now = localMin(new Date(), venue.tz)
  let shift = to - weekday(first.day)
  const day = addDays(first.day, shift)
  if (day < T || (day === T && i.start_min <= now && shift !== 0)) shift += 7
  const clashes: string[] = []
  let moved = 0
  // Going later, the last one leaves first, so the group never stands in its own way.
  for (const k of shift > 0 ? list.toReversed() : list) {
    try { await moveBooking(db, user, k.id, { court_id: i.court_id, date: addDays(k.day, shift), start_min: i.start_min, minutes: i.minutes, price_minor: i.price_minor }, new Date(), true); moved++ } catch (e) {
      if (!(e instanceof AppError) || !['err_taken', 'err_past', 'err_court_off'].includes(e.key)) throw e
      clashes.push(k.day)
    }
  }
  if (!moved) throw new AppError('err_taken', 409)
  const b = (await getBooking(db, first.id))!
  await record(db, venue.id, user, 'series_moved', { booking: first.id, court: b.court, weeks: moved, weekday: to, time: i.start_min, from_date: first.day })
  return { moved, clashes: clashes.sort() }
}

/** Adds weeks after the last one, at the same time, court and price. */
export async function renew(db: Db, user: User, venue: Venue, series: string, weeks: unknown) {
  const { last, kind, name, phone } = await find(db, user, venue, series), n = intIn(weeks, 1, 26)
  let day = addDays(last.day, 7)
  while (day < today(venue.tz)) day = addDays(day, 7)
  return addByVenue(db, user, venue, { court_id: last.court_id, date: day, start_min: localMin(last.starts, venue.tz), minutes: (+last.ends - +last.starts) / 60_000, block: kind === 'block', name, phone: phone ?? undefined, price_minor: courtPrice(last), weeks: n, series })
}

/** Records one month of a group as paid. `seen` is the amount the person was shown. */
export async function payMonth(db: Db, user: User, venue: Venue, series: string, month: string, method: string, seen: number) {
  const r = await find(db, user, venue, series)
  if (!METHODS.includes(method as any)) throw new AppError('err_money')
  const owed = r.owed.find((k) => k.month === month)
  if (owed?.minor !== seen) throw new AppError('err_sum_moved', 409)
  await db.tx(async (q) => {
    let sum = 0
    for (const id of owed.ids) {
      const b = (await q.one(`select price_minor - paid_minor left_minor from bookings where id=$1 for update`, [id]))!
      if (b.left_minor > 0) { sum += b.left_minor; await pay(q, user, id, b.left_minor, method) }
    }
    // Somebody took a payment in the same moment: nothing is written, and the person looks again.
    if (sum !== seen) throw new AppError('err_sum_moved', 409)
  })
  return owed.ids.length
}
