/** Which hours of the week stay empty, and a price of their own for them. */
import type { Db, Q } from '../db.ts'
import { AppError, addDays, localMin, parseTime, today, weekday, type User } from './base.ts'
import { record } from './history.ts'
import { dayOf, onDates } from './rules.ts'
import { courts, requireStaff, type Court, type Venue } from './venues.ts'

export const WEEKS = 6
/** One hour of the week over the last weeks: court hours that could be booked, and those that were. */
export interface Cell { weekday: number; hour: number; open: number; full: number }
export interface Week { cells: Cell[]; first: number; last: number; /** Days that were looked at. */ days: number }

export async function emptyHours(db: Db, user: User, venue: Venue, now = new Date()): Promise<Week> {
  await requireStaff(db, user, venue.id)
  const T = today(venue.tz, now), list = await courts(db, venue.id), back = addDays(T, -7 * WEEKS)
  const rows = await db.all<{ court_id: number; kind: string; starts: Date; ends: Date }>(`select b.court_id, b.kind, lower(b.during) starts, upper(b.during) ends from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.status in ('confirmed','completed','no_show') and lower(b.during) >= $2::timestamptz - interval '1 day' and lower(b.during) < $3 order by lower(b.during)`, [venue.id, `${back}T00:00:00Z`, now])
  const on = await dayOf(db, await courts(db, venue.id, true), rows, venue.tz), begin = on.filter((d) => d >= back)[0]
  const out = new Map<string, Cell>(), days: string[] = []
  // A venue that has just started is only judged by the days since its first game.
  if (begin) for (let d = begin; d < T; d = addDays(d, 1)) days.push(d)
  const plans = await onDates(db, list, days)
  const busy = Map.groupBy(rows.map((r, i) => ({ ...r, day: on[i]!, from: localMin(r.starts, venue.tz) + (on[i]! < today(venue.tz, r.starts) ? 1440 : 0) })), (r) => r.day)
  for (const day of days) for (const c of plans.get(day)!) for (let h = Math.ceil(c.open_min / 60); (h + 1) * 60 <= c.close_min; h++) {
    const here = (busy.get(day) ?? []).filter((r) => (r.court_id === c.id || c.ties.includes(r.court_id)) && r.from < (h + 1) * 60 && r.from + (+r.ends - +r.starts) / 60_000 > h * 60)
    // An hour the venue closed itself was never for sale.
    if (here.some((r) => r.kind === 'block')) continue
    const key = `${weekday(day)} ${h}`, cell = out.get(key) ?? { weekday: weekday(day), hour: h, open: 0, full: 0 }
    cell.open++; if (here.length) cell.full++
    out.set(key, cell)
  }
  const cells = [...out.values()], hours = cells.map((c) => c.hour)
  return { cells, first: Math.min(...hours), last: Math.max(...hours), days: days.length }
}
/** The next day such an hour comes round. */
export const nextOf = (venue: Venue, day: number, hour: number, now = new Date()) => { const T = today(venue.tz, now), n = (day - weekday(T) + 7) % 7; return addDays(T, n === 0 && localMin(now, venue.tz) >= hour * 60 ? 7 : n) }

// ---- A price for an hour of the week ----
export interface HourPrice { id: number; court_id: number; weekday: number; from_min: number; to_min: number; price_minor: number }
export const hourPrices = (q: Q, list: number[], day?: number) => q.all<HourPrice>(`select id, court_id, weekday, from_min, to_min, price_minor from hour_prices where court_id = any($1::bigint[]) and ($2::int is null or weekday=$2) order by weekday, from_min, court_id`, [list, day ?? null])

const LATE = 300
/** The chosen courts cost this in these hours, every week, until somebody ends it. */
export async function setHourPrice(db: Db, user: User, venue: Venue, i: { courts: number[]; weekday: number; from: string; to: string; price_minor: number; /** The price is for one of the smallest courts, and a combined court costs as much as its parts together. */ sum?: boolean }) {
  await requireStaff(db, user, venue.id)
  const list = (await courts(db, venue.id)).filter((c) => i.courts.includes(c.id)), open = Math.min(...list.map((c) => c.open_min))
  if (!list.length || !Number.isInteger(i.weekday) || i.weekday < 0 || i.weekday > 6) throw new AppError('wh_none')
  if (!Number.isInteger(i.price_minor) || i.price_minor < 0) throw new AppError('err_money')
  // Hours after midnight still belong to the evening before.
  let from = parseTime(i.from), to = parseTime(i.to)
  if (from < Math.min(open, LATE)) from += 1440
  while (to <= from) to += 1440
  if (to - from > 1440 || to > 2880) throw new AppError('err_input')
  const cost = (c: { parts: number[] }) => i.price_minor * (i.sum ? c.parts.length || 1 : 1)
  await db.tx(async (q) => {
    await q.all(`select id from courts where id=any($1::bigint[]) order by id for update`, [list.map((c) => c.id)])
    for (const c of list) await put(q, c.id, i.weekday, from, to, cost(c))
    for (const [price, same] of Map.groupBy(list, cost)) await record(q, venue.id, user, 'hour_price', { courts: same.map((c) => c.name), weekday: i.weekday, time: from, until: to, price })
  })
}
/** Writes one price over these hours. What was set for part of them keeps the rest of its time. Without a price the hours are back to normal. */
async function put(q: Q, court: number, day: number, from: number, to: number, price?: number) {
  const add = (a: number, b: number, p: number) => q.all(`insert into hour_prices (court_id, weekday, from_min, to_min, price_minor) values ($1,$2,$3,$4,$5)`, [court, day, a, b, p])
  for (const o of await hourPrices(q, [court], day)) if (o.from_min < to && o.to_min > from) {
    await q.all(`delete from hour_prices where id=$1`, [o.id])
    for (const [a, b] of [[o.from_min, from], [to, o.to_min]] as const) if (b > a) await add(a, b, o.price_minor)
  }
  if (price !== undefined) await add(from, to, price)
}

// ---- The prices of one weekday, every week ----
type Hours = Pick<Court, 'id' | 'open_min' | 'close_min' | 'price_minor' | 'peak_price_minor' | 'peak_from_min'>
/** The daytime of a court and its evening, each with its normal price. A part with no time in it is left out. */
const partsOf = (c: Hours) => { const cut = c.peak_price_minor === null ? c.close_min : Math.min(c.close_min, Math.max(c.open_min, c.peak_from_min ?? 1020))
  return [{ k: 'price_minor' as const, from: c.open_min, to: cut, normal: c.price_minor }, ...(c.peak_price_minor === null ? [] : [{ k: 'peak_price_minor' as const, from: cut, to: c.close_min, normal: c.peak_price_minor }])].filter((p) => p.to > p.from) }
/** Courts as they cost on this weekday. An own price for a whole daytime or evening is that part's price; hours with one inside it are `rest`. */
export function onWeekday<C extends Court>(list: C[], own: HourPrice[], day: number): { courts: (C & { usual?: C })[]; rest: HourPrice[] } {
  const used = new Set<number>()
  const courts = list.map((c) => {
    const its = own.filter((h) => h.court_id === c.id && h.weekday === day), as = { ...c }
    for (const p of partsOf(c)) { const h = its.find((h) => h.from_min <= p.from && h.to_min >= p.to); if (h) as[p.k] = h.price_minor }
    for (const h of its) if (partsOf(c).every((p) => h.to_min <= p.from || h.from_min >= p.to || (h.from_min <= p.from && h.to_min >= p.to))) used.add(h.id)
    return { ...as, usual: c }
  })
  return { courts, rest: own.filter((h) => h.weekday === day && !used.has(h.id)) }
}
/** New prices for the daytime or the evening of courts on one weekday, until somebody changes them. The normal price again takes the own one away. */
export async function setWeekday(db: Db, user: User, venue: Venue, day: number, list: { court_id: number; price_minor?: number; peak_price_minor?: number }[]) {
  await requireStaff(db, user, venue.id)
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new AppError('err_input')
  if (list.some((i) => [i.price_minor, i.peak_price_minor].some((n) => n !== undefined && (!Number.isInteger(n) || n < 0)))) throw new AppError('err_money')
  const all = await courts(db, venue.id), done: { name: string; from: number; to: number; price: number; off: boolean }[] = []
  await db.tx(async (q) => {
    await q.all(`select id from courts where id=any($1::bigint[]) order by id for update`, [list.map((i) => i.court_id)])
    for (const i of list) {
      const c = all.find((k) => k.id === i.court_id); if (!c) throw new AppError('err_not_found', 404)
      for (const p of partsOf(c)) { const n = i[p.k]; if (n === undefined) continue; await put(q, c.id, day, p.from, p.to, n === p.normal ? undefined : n); done.push({ name: c.name, from: p.from, to: p.to, price: n, off: n === p.normal }) }
    }
    for (const g of Map.groupBy(done, (d) => [d.from, d.to, d.price, d.off].join()).values()) await record(q, venue.id, user, g[0]!.off ? 'hour_price_off' : 'hour_price', { courts: g.map((d) => d.name), weekday: day, time: g[0]!.from, until: g[0]!.to, price: g[0]!.price })
  })
  return done.length
}
/** Back to the normal price. */
export async function endHourPrice(db: Db, user: User, venue: Venue, ids: number[]) {
  await requireStaff(db, user, venue.id)
  const all = await courts(db, venue.id), mine = (await hourPrices(db, all.map((c) => c.id))).filter((h) => ids.includes(h.id))
  if (!mine.length) throw new AppError('err_not_found', 404)
  await db.tx(async (q) => {
    await q.all(`delete from hour_prices where id = any($1::bigint[])`, [mine.map((h) => h.id)])
    const h = mine[0]!
    await record(q, venue.id, user, 'hour_price_off', { courts: mine.map((m) => all.find((c) => c.id === m.court_id)!.name), weekday: h.weekday, time: h.from_min, until: h.to_min, price: h.price_minor })
  })
}
