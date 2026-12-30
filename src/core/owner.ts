/** Everything an owner wants to know at a glance, for one venue and for all of them together. */
import type { Db } from '../db.ts'
import { addDays, at, localMin, today, type User } from './base.ts'
import * as A from './accounts.ts'
import { daySheet, guestsToTell, pendingRequests, uses, type Booking } from './bookings.ts'
import type { DayCourt } from './prices.ts'
import { onDates } from './rules.ts'
import { courts as allCourts, type Court, type Venue } from './venues.ts'

/** One of the last seven days. Money counts on the day it came in, hours on the day of the game. */
export interface Day { day: string; income: number; /** The same weekday a week earlier. */ before_income: number; minutes: number; open_minutes: number }
export interface Week { /** Oldest first, today last. */ days: Day[]; minutes: number; app_minutes: number; app_money: number; bookings: number; untouched: number; before_minutes: number; /** Money that came in, whenever the game was. */ income: number; before_income: number; /** What the people who did not come would have paid. */ lost: number; no_shows: number; open_minutes: number }
export interface Glance {
  venue: Venue; /** The day this is about. Just after midnight it is still the evening before. */ day: string; courts: DayCourt[]; bookings: Booking[]; /** From the evening before, still taking their court. */ early: Booking[]; requests: Booking[]; /** Guests who have not heard the answer yet. */ tell: Booking[]
  /** Collected and still to collect for today's bookings. */
  paid: number; left: number; count: number
  in_use: number; open_now: number
  /** Court hours nobody has booked between now and closing. */
  empty_minutes: number
  /** Past bookings of the last two weeks that nobody marked as paid. */
  unpaid: { n: number; minor: number; first: Date | null }
  week: Week
  /** Somebody can get an offer: a customer with a number who takes them. */ reachable: boolean
}
/** Money added up for each currency, because an owner can have venues in two countries. */
export type Sums = Map<string, number>
export const sum = (list: { currency: string; n: number }[]): Sums => {
  const out: Sums = new Map()
  for (const { currency, n } of list) out.set(currency, (out.get(currency) ?? 0) + n)
  return out
}

export async function glance(db: Db, user: User, venue: Venue, now = new Date()): Promise<Glance> {
  const m = localMin(now, venue.tz), T = today(venue.tz, now)
  // Just after midnight, a place that is still open is still having yesterday's evening.
  const last = m < 360 ? await daySheet(db, user, venue, addDays(T, -1)) : undefined, still = !!last?.courts.some((c) => c.close_min > 1440 + m)
  const day = still ? addDays(T, -1) : T, sheet = still ? last! : await daySheet(db, user, venue, T)
  const clock = day === T ? m : m + 1440, { courts, bookings, early, totals } = sheet, here = [...early, ...bookings]
  const busy = (from: Date, to: Date, c: Court) => here.filter((b) => uses(c, b.court_id)).reduce((n, b) => n + Math.max(0, Math.min(+to, +b.ends) - Math.max(+from, +b.starts)), 0) / 60_000
  // A big pitch is counted through its parts, so its hours are not counted twice.
  const single = courts.filter((c) => !c.parts.length)
  const empty = single.filter((c) => !c.off).reduce((n, c) => { const from = Math.max(c.open_min, clock); return from >= c.close_min ? n : n + (c.close_min - from) - busy(at(day, from, venue.tz), at(day, c.close_min, venue.tz), c) }, 0)
  const open = single.filter((c) => clock >= c.open_min && clock < c.close_min)
  const unpaid = (await db.one(`select count(*)::int n, coalesce(sum(b.price_minor - b.paid_minor),0)::int minor, min(lower(b.during)) first from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.kind='booking' and b.status in ('confirmed','completed') and b.price_minor > b.paid_minor and upper(b.during) between $2::timestamptz - interval '14 days' and $2`, [venue.id, now]))! as Glance['unpaid']
  return {
    venue, day, courts, bookings, early, requests: await pendingRequests(db, user, venue), tell: await guestsToTell(db, user, venue), paid: totals.paid, left: bookings.reduce((n, b) => n + (['confirmed', 'completed'].includes(b.status) ? Math.max(0, b.price_minor - b.paid_minor) : 0), 0), count: totals.count - totals.pending,
    in_use: open.filter((c) => here.some((b) => uses(c, b.court_id) && b.status !== 'pending' && b.kind === 'booking' && b.starts <= now && b.ends > now)).length, open_now: open.length,
    empty_minutes: Math.max(0, Math.round(empty)), unpaid, week: await week(db, venue, now),
    reachable: !!(await db.one(`select 1 from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and b.customer_phone is not null and not exists (select 1 from no_offers n where n.venue_id=$1 and n.phone=b.customer_phone) limit 1`, [venue.id])),
  }
}
/** The last seven days, next to the seven before. A day runs until five in the morning, so a late game belongs to its evening. Today counts until now, and is held against the same day a week ago until the same hour. */
async function week(db: Db, venue: Venue, now: Date): Promise<Week> {
  const T = today(venue.tz, new Date(+now - 5 * 36e5)), list = Array.from({ length: 7 }, (_, n) => addDays(T, n - 6)), args = [venue.id, now, venue.tz, at(list[0]!, 300, venue.tz), at(addDays(list[0]!, -7), 300, venue.tz)]
  const day = (s: string) => `to_char((${s} at time zone $3) - interval '5 hours', 'YYYY-MM-DD')`, ago = `$2::timestamptz - interval '7 days'`, whenever = (s: string) => `(${s} between $4::timestamptz and $2 or ${s} between $5::timestamptz and ${ago})`
  const games = await db.all<{ day: string; recent: boolean; minutes: number; app_minutes: number; app_money: number; bookings: number; untouched: number }>(`select day, recent, round(sum(mins))::int minutes, coalesce(round(sum(mins) filter (where ours)),0)::int app_minutes, coalesce(sum(price_minor) filter (where ours),0)::int app_money, count(*)::int bookings, count(*) filter (where ours and not touched)::int untouched
    from (select b.price_minor, ${day('lower(b.during)')} as day, lower(b.during) >= $4 recent, extract(epoch from least(upper(b.during), case when lower(b.during) >= $4 then $2::timestamptz else ${ago} end)-lower(b.during))/60 * greatest(1, (select count(*) from court_parts where whole_id=c.id)) mins,
        b.source in ('web','assistant') or exists (select 1 from matches where booking_id=b.id and open_hour_id is not null) ours, exists (select 1 from history h where h.booking_id=b.id and h.action in ('accepted','added')) touched
      from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and b.status in ('confirmed','completed') and ${whenever('lower(b.during)')}) x group by day, recent`, args)
  const money = await db.all<{ day: string; n: number }>(`select ${day('p.created_at')} as day, sum(p.amount_minor)::int n from money_in p where p.venue_id=$1 and ${whenever('p.created_at')} group by 1`, args)
  const gone = (await db.one(`select count(*)::int no_shows, coalesce(sum(greatest(b.price_minor - b.paid_minor, 0)),0)::int lost from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.kind='booking' and b.status='no_show' and lower(b.during) between $3::timestamptz and $2`, [venue.id, now, args[3]]))!
  const hours = await onDates(db, (await allCourts(db, venue.id)).filter((c) => !c.parts.length), list), clock = Math.round((+now - +at(T, 0, venue.tz)) / 60_000)
  const came = (d: string) => money.find((m) => m.day === d)?.n ?? 0, played = (d: string) => games.find((g) => g.day === d)?.minutes ?? 0
  const days = list.map((d): Day => ({ day: d, income: came(d), before_income: came(addDays(d, -7)), minutes: played(d), open_minutes: hours.get(d)!.reduce((n, c) => n + Math.max(0, (d === T ? Math.min(c.close_min, clock) : c.close_min) - c.open_min), 0) }))
  const all = (f: (d: Day) => number) => days.reduce((n, d) => n + f(d), 0), of = (recent: boolean, f: (g: (typeof games)[number]) => number) => games.reduce((n, g) => n + (g.recent === recent ? f(g) : 0), 0)
  return { days, minutes: of(true, (g) => g.minutes), before_minutes: of(false, (g) => g.minutes), bookings: of(true, (g) => g.bookings), untouched: of(true, (g) => g.untouched), app_minutes: of(true, (g) => g.app_minutes), app_money: of(true, (g) => g.app_money),
    income: all((d) => d.income), before_income: all((d) => d.before_income), open_minutes: all((d) => d.open_minutes), ...gone } as Week
}

export type Books = Awaited<ReturnType<typeof books>>[number]
/** One month of money next to the month before, with the venues of one currency together. Money of two currencies is never added up. */
export async function books(db: Db, user: User, venues: Venue[], month: string, now = new Date()) {
  const rows: { venue: Venue; r: Awaited<ReturnType<typeof A.month>>; was: Awaited<ReturnType<typeof A.before>> }[] = []
  for (const venue of venues) rows.push({ venue, r: await A.month(db, user, venue, month), was: await A.before(db, user, venue, month, now) })
  return [...Map.groupBy(rows, (k) => k.venue.currency)].map(([currency, list]) => {
    const add = (f: (k: (typeof rows)[number]) => number) => list.reduce((n, k) => n + f(k), 0), byMethod: Record<string, number> = {}
    for (const { r } of list) for (const [k, n] of Object.entries(r.byMethod)) byMethod[k] = (byMethod[k] ?? 0) + n
    const { month: last, whole } = list[0]!.was, T = today(list[0]!.venue.tz, now), running = month === T.slice(0, 7), day = (m: string, n: number) => `${m}-${String(n).padStart(2, '0')}`
    let now_ = 0, was_ = 0
    /** What had come in by the end of each day. The days that are still to come have nothing yet. */
    const days = Array.from({ length: Math.max(A.daysIn(month), A.daysIn(last)) }, (_, i) => {
      const d = i < A.daysIn(month) ? day(month, i + 1) : undefined, w = i < A.daysIn(last) ? day(last, i + 1) : undefined, came = d && (!running || d <= T) ? add((k) => k.r.byDay[d] ?? 0) : undefined
      return { day: d, last: w, came, now: came === undefined ? undefined : (now_ += came), was: (was_ += w ? add((k) => k.was.byDay[w] ?? 0) : 0) }
    })
    return { currency, list, days, byMethod, running, last, whole, income: add((k) => k.r.income), spent: add((k) => k.r.spent), left: add((k) => k.r.left), given: add((k) => k.r.given), tax: add((k) => k.r.tax),
      /** Money that went back to people. What was only a slip of the finger is not in it. */ refunded: -add((k) => k.r.payments.reduce((n: number, p) => n + (p.amount_minor < 0 && !p.undoes ? p.amount_minor : 0), 0)),
      was: add((k) => k.was.total), then: add((k) => k.was.then), known: list.some((k) => k.was.known), first: list.reduce<Date | null>((d, k) => (k.was.first && (!d || k.was.first < d) ? k.was.first : d), null) }
  })
}
