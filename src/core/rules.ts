/** Hours and prices that differ by weekday or between two dates. A period beats a weekday, and a weekday beats the court's own. */
import type { Db, Q } from '../db.ts'
import { AppError, addDays, clip, hhmm, isDate, localDate, localMin, parseMoney, parseTime, secret, today, weekday, type User } from './base.ts'
import { record } from './history.ts'
import { courts, fits, hours, requireStaff, type Court, type Venue } from './venues.ts'

interface Row { id: number; court_id: number; batch: string; name: string; weekday: number | null; from_day: string | null; to_day: string | null; closed: boolean; open_min: number | null; close_min: number | null; price_minor: number | null; peak_price_minor: number | null; peak_from_min: number | null; tell: boolean }
const COLUMNS = `r.id, r.court_id, r.batch, r.name, r.weekday, r.from_day::text as from_day, r.to_day::text as to_day, r.closed, r.open_min, r.close_min, r.price_minor, r.peak_price_minor, r.peak_from_min, r.tell`

function apply<C extends Court>(c: C, r: Row | undefined): C {
  if (!r) return c
  const out = { ...c }
  if (r.open_min !== null) { out.open_min = r.open_min; out.close_min = r.close_min! }
  if (r.price_minor !== null) { out.price_minor = r.price_minor; out.peak_price_minor = r.peak_price_minor; if (r.peak_from_min !== null) out.peak_from_min = r.peak_from_min }
  // A closed day has no length, so nothing fits in it.
  if (r.closed) out.close_min = out.open_min
  return out
}
/** When a court opens, closes and starts its evening price on some days. What is empty is as always. */
export interface HourSpan { id: number; court_id: number; from_day: string; to_day: string; open_min: number | null; close_min: number | null; peak_from_min: number | null }
const EDGES = ['open_min', 'close_min', 'peak_from_min'] as const
type Edge = (typeof EDGES)[number]
const SPAN = `h.id::int as id, h.court_id, h.from_day::text as from_day, h.to_day::text as to_day, h.open_min, h.close_min, h.peak_from_min`
const spans = (q: Q, courts: number[], from: string, to: string) => q.all<HourSpan>(`select ${SPAN} from hour_periods h where h.court_id = any($1::bigint[]) and h.from_day <= $3 and h.to_day >= $2 order by h.id`, [courts, from, to])
/** The hours pulled for a day, over the ones it has otherwise. A day that is closed stays closed, and hours that don't fit the rest of the day don't count. */
function pull<C extends Court>(c: C, rows: HourSpan[], day: string): C {
  const mine = rows.filter((r) => r.court_id === c.id && r.from_day <= day && r.to_day >= day)
  if (!mine.length || c.close_min <= c.open_min) return c
  const top = (k: Edge) => mine.findLast((r) => r[k] !== null)?.[k] ?? null, open = top('open_min') ?? c.open_min, close = top('close_min') ?? c.close_min
  return { ...c, ...(close > open && close - open <= 1440 ? { open_min: open, close_min: close } : {}), ...(c.peak_price_minor === null ? {} : { peak_from_min: top('peak_from_min') ?? c.peak_from_min }) }
}
/** The courts as they are on each of these days. With `own` as false, without the hours that were pulled for some days. */
export async function onDates<C extends Court>(q: Q, list: C[], days: string[], own = true): Promise<Map<string, C[]>> {
  if (!days.length) return new Map()
  const sorted = [...days].sort(), rows = await q.all<Row>(`select ${COLUMNS} from court_rules r where r.court_id = any($1::bigint[]) and (r.weekday is not null or (r.from_day <= $3 and r.to_day >= $2))`, [list.map((c) => c.id), sorted[0], sorted.at(-1)]), pulled = own ? await spans(q, list.map((c) => c.id), sorted[0]!, sorted.at(-1)!) : []
  return new Map(days.map((day) => [day, list.map((c) => {
    const mine = rows.filter((r) => r.court_id === c.id)
    const week = mine.find((r) => r.weekday === weekday(day)), period = mine.find((r) => r.from_day && r.from_day <= day && r.to_day! >= day)
    // A place closed on Fridays can still open on a Friday inside a period that gives its own hours.
    return pull(apply(apply(c, week && period?.open_min != null ? { ...week, closed: false } : week), period), pulled, day)
  })]))
}
/** The day each booking belongs to. Half past midnight is still the evening before while the court is open that late. */
export async function dayOf(q: Q, list: Court[], bookings: { court_id: number; starts: Date }[], tz: string): Promise<string[]> {
  const days = bookings.map((b) => localDate(b.starts, tz)), on = await onDates(q, list, [...new Set(days.flatMap((d) => [d, addDays(d, -1)]))])
  return bookings.map((b, i) => {
    const m = localMin(b.starts, tz), day = days[i]!, before = addDays(day, -1), its = (d: string) => on.get(d)!.find((c) => c.id === b.court_id)
    return m < (its(day)?.open_min ?? 0) && m + 1440 < (its(before)?.close_min ?? 0) ? before : day
  })
}
export const openMinutes = async (q: Q, list: Court[], days: string[]) => [...(await onDates(q, list, days)).values()].flat().reduce((n, c) => n + c.close_min - c.open_min, 0)

export interface Rule { key: string; name: string; weekday: number | null; from: string | null; to: string | null; courts: string[]; all: boolean; closed: boolean; open: number | null; close: number | null; price: number | null; peak: number | null; peak_from: number | null; /** Customers see it on the booking page. */ tell: boolean }
/** What differs now or later, one line for each weekday or period. */
export async function listRules(db: Db, venue: Venue): Promise<Rule[]> {
  const list = await courts(db, venue.id), rows = await db.all<Row>(`select ${COLUMNS} from court_rules r join courts c on c.id=r.court_id where c.venue_id=$1 and c.active and (r.to_day is null or r.to_day >= $2) order by r.from_day nulls first, r.weekday, r.id`, [venue.id, today(venue.tz)])
  return [...Map.groupBy(rows, (r) => `${r.batch}.${r.weekday ?? ''}`)].map(([key, all]) => { const r = all[0]!; return {
    key, name: r.name, weekday: r.weekday, from: r.from_day, to: r.to_day, courts: list.filter((c) => all.some((k) => k.court_id === c.id)).map((c) => c.name), all: all.length === list.length,
    closed: r.closed, open: r.open_min, close: r.close_min, price: r.price_minor, peak: r.peak_price_minor, peak_from: r.peak_from_min, tell: r.tell } })
}

export interface NewRule { courts?: number[]; weekdays?: number[]; from?: string; to?: string; name?: string; closed?: boolean; open?: string; close?: string; price?: string | number; peak_price?: string | number; peak_from?: string; /** Put a notice about the period on the booking page. */ tell?: boolean; /** Only the hours were asked for, so a price this weekday already has stays. */ keep_price?: boolean }
const given = (v: unknown) => v !== undefined && v !== null && v !== ''
/** Returns how many bookings already made now fall outside the hours. They stay as they are. */
export async function addRule(db: Db, user: User, venue: Venue, i: NewRule) {
  await requireStaff(db, user, venue.id)
  const all = await courts(db, venue.id), list = i.courts?.length ? all.filter((c) => i.courts!.includes(c.id)) : all, T = today(venue.tz)
  if (!list.length || (i.courts?.length && list.length !== new Set(i.courts).size)) throw new AppError('err_not_found', 404)
  const days = [...new Set(i.weekdays ?? [])], period = given(i.from) || given(i.to)
  if (period ? days.length || !isDate(i.from) || !isDate(i.to) || i.from > i.to || i.to < T || i.to > addDays(T, 400) : !days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new AppError(period ? 'err_period' : 'err_days')
  const closed = !!i.closed, timed = !closed && (given(i.open) || given(i.close)), priced = !closed && given(i.price)
  if (!closed && !timed && !priced) throw new AppError('err_rule_empty')
  if (!closed && given(i.peak_price) && !priced) throw new AppError('err_rule_peak')
  const [open, close] = timed ? hours(i.open ?? '', i.close ?? '') : [null, null], price = priced ? parseMoney(i.price!, venue.currency) : null, peak = priced && given(i.peak_price) ? parseMoney(i.peak_price!, venue.currency) : null
  const batch = secret(6), name = clip(i.name, 40)
  await db.tx(async (q) => {
    // One change at a time, and an undo or a price change waits its turn too.
    await q.all(`select id from courts where venue_id=$1 order by id for update`, [venue.id])
    for (const c of list) {
      let from: number | null = null
      if (peak !== null) { from = given(i.peak_from) ? parseTime(i.peak_from!) : c.peak_from_min ?? 1020; if (from < (open ?? c.open_min)) from += 1440 }
      const vals = [c.id, batch, name, closed, open, close, price, peak, from]
      if (period) await q.all(`insert into court_rules (court_id,batch,name,closed,open_min,close_min,price_minor,peak_price_minor,peak_from_min,from_day,to_day,tell) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [...vals, i.from, i.to, !!i.tell])
      else for (const d of days) {
        const [old] = await q.all<{ p: number | null; e: number | null; f: number | null }>(`delete from court_rules where court_id=$1 and weekday=$2 returning price_minor p, peak_price_minor e, peak_from_min f`, [c.id, d])
        await q.all(`insert into court_rules (court_id,batch,name,closed,open_min,close_min,price_minor,peak_price_minor,peak_from_min,weekday) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [...(i.keep_price && !priced && old ? [...vals.slice(0, 6), old.p, old.e, old.f] : vals), d])
      }
    }
    await record(q, venue.id, user, 'hours', { ...(period ? { from_day: i.from, to_day: i.to, name, ...(i.tell ? { tell: true } : {}) } : { weekdays: days }), ...(list.length < all.length ? { courts: list.map((c) => c.name) } : {}), closed, ...(timed ? { open: hhmm(open!), close: hhmm(close!) } : {}), ...(priced ? { rate: price, peak } : {}) })
  }).catch((e) => { if (e?.code === '23P01') throw new AppError('err_rule_overlap', 409); throw e })
  return outside(db, venue, list, (d) => (period ? d >= i.from! && d <= i.to! : days.includes(weekday(d))))
}
export async function removeRule(db: Db, user: User, venue: Venue, key: string) {
  await requireStaff(db, user, venue.id)
  const r = (await listRules(db, venue)).find((k) => k.key === key)
  if (!r) throw new AppError('err_not_found', 404)
  await db.tx(async (q) => {
    const gone = await q.all(`delete from court_rules r using courts c where c.id=r.court_id and c.venue_id=$1 and r.batch=$2 and r.weekday is not distinct from $3::int returning r.id`, [venue.id, key.split('.')[0], r.weekday])
    if (gone.length) await record(q, venue.id, user, 'hours_off', { ...(r.weekday === null ? { from_day: r.from, to_day: r.to, name: r.name } : { weekdays: [r.weekday] }), ...(r.all ? {} : { courts: r.courts }) })
  })
}
/** Puts a notice about a period on the booking page, or takes it off. */
export async function tellCustomers(db: Db, user: User, venue: Venue, key: string, on: boolean) {
  await requireStaff(db, user, venue.id)
  const r = (await listRules(db, venue)).find((k) => k.key === key)
  if (!r?.from) throw new AppError('err_not_found', 404)
  await db.tx(async (q) => {
    const now = await q.all(`update court_rules r set tell=$3 from courts c where c.id=r.court_id and c.venue_id=$1 and r.batch=$2 and r.tell<>$3 returning r.id`, [venue.id, key.split('.')[0], on])
    if (now.length) await record(q, venue.id, user, on ? 'hours_told' : 'hours_untold', { from_day: r.from, to_day: r.to, name: r.name })
  })
}
/** What customers are told now: periods that go on, or that touch a day they can already book. */
export const notices = async (db: Db, venue: Venue, last: string) => (await listRules(db, venue)).filter((r) => r.tell && r.from! <= last)

const inside = (evening: number, open: number, close: number) => Number.isInteger(evening) && evening % 15 === 0 && evening >= open && evening < close
export interface OwnHours { from: string; to: string; courts: { court_id: number; name: string; sport: string; open: number | null; close: number | null; evening: number | null }[] }
/** Days now or ahead with hours that were pulled for them, one line for each day or period. */
export async function ownHours(db: Q, venue: Venue): Promise<OwnHours[]> {
  const rows = await db.all<HourSpan & { name: string; sport: string }>(`select ${SPAN}, c.name, c.sport from hour_periods h join courts c on c.id=h.court_id where c.venue_id=$1 and c.active and h.to_day >= $2 order by h.from_day, h.to_day, c.id, h.id`, [venue.id, today(venue.tz)])
  return [...Map.groupBy(rows, (r) => `${r.from_day} ${r.to_day}`).values()].map((l) => ({ from: l[0]!.from_day, to: l[0]!.to_day, courts: [...Map.groupBy(l, (r) => r.court_id).values()].map((c) => { const top = (k: Edge) => c.findLast((r) => r[k] !== null)?.[k] ?? null; return { court_id: c[0]!.court_id, name: c[0]!.name, sport: c[0]!.sport, open: top('open_min'), close: top('close_min'), evening: top('peak_from_min') } }) }))
}
/** Opens, closes or starts the evening at another time from one day to another. What is left out stays. Returns how many bookings to come fall outside. */
export async function setDayHours(db: Db, user: User, venue: Venue, list: { id: number; open?: number; close?: number; evening?: number }[], from: string, to: string) {
  await requireStaff(db, user, venue.id)
  const T = today(venue.tz)
  if (!isDate(from) || !isDate(to) || from > to || to < T || to > addDays(T, 400)) throw new AppError('err_date')
  const all = await courts(db, venue.id), days = [from]; while (days.at(-1)! < to) days.push(addDays(days.at(-1)!, 1))
  const said = await db.tx(async (q) => {
    await q.all(`select id from courts where venue_id=$1 order by id for update`, [venue.id])
    const done: Court[] = []
    for (const i of list) {
      const c = all.find((k) => k.id === i.id)
      if (!c) throw new AppError('err_not_found', 404)
      const plain = [...(await onDates(q, [c], days)).values()].map(([k]) => k!), was = plain.find((k) => k.close_min > k.open_min)
      if (!was) throw new AppError('err_hours')
      const next: Record<Edge, number> = { open_min: i.open ?? was.open_min, close_min: i.close ?? was.close_min, peak_from_min: i.evening ?? was.peak_from_min ?? 0 }, asked = { open_min: i.open, close_min: i.close, peak_from_min: was.peak_price_minor === null ? undefined : i.evening }
      const edges = EDGES.filter((k) => asked[k] !== undefined && plain.some((d) => d.close_min > d.open_min && d[k] !== asked[k]))
      if (!edges.length) continue
      if (edges.some((k) => !Number.isInteger(next[k]) || next[k] % 15) || next.open_min < 0 || next.open_min >= 1440 || next.close_min > 1800 || next.close_min <= next.open_min || next.close_min - next.open_min > 1440 || (edges.includes('peak_from_min') && !inside(next.peak_from_min, next.open_min, next.close_min))) throw new AppError('err_hours')
      // Whatever lies wholly inside these days could never be seen again, so it goes.
      for (const k of edges) {
        await q.all(`delete from hour_periods where court_id=$1 and from_day >= $2 and to_day <= $3 and ${EDGES.filter((o) => o !== k).map((o) => `${o} is null`).join(' and ')}`, [c.id, from, to])
        await q.all(`update hour_periods set ${k}=null where court_id=$1 and from_day >= $2 and to_day <= $3 and ${k} is not null`, [c.id, from, to])
      }
      // Hours that are the same as without it need no row of their own.
      const left = [...(await onDates(q, [c], days)).values()].map(([k]) => k!), keep = edges.filter((k) => left.some((d) => d.close_min > d.open_min && d[k] !== next[k]))
      if (keep.length) await q.all(`insert into hour_periods (court_id, from_day, to_day, open_min, close_min, peak_from_min) values ($1,$2,$3,$4,$5,$6)`, [c.id, from, to, ...EDGES.map((k) => (keep.includes(k) ? next[k] : null))])
      await record(q, venue.id, user, 'hours', { ...(from === to ? { day: from } : { from_day: from, to_day: to }), courts: [c.name], changed: edges.map((k) => [{ open_min: 'opens', close_min: 'closes', peak_from_min: 'peak_from' }[k], was[k] === null ? null : hhmm(was[k]), hhmm(next[k])]) })
      done.push(c)
    }
    return done
  })
  return { changed: said.length, outside: said.length ? await outside(db, venue, said, (d) => d >= from && d <= to) : 0 }
}
/** Takes one line of `ownHours` away. */
export async function endHours(db: Db, user: User, venue: Venue, from: string, to: string) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const gone = await q.all<{ name: string }>(`delete from hour_periods h using courts c where c.id=h.court_id and c.venue_id=$1 and h.from_day=$2 and h.to_day=$3 returning c.name`, [venue.id, from, to])
    if (gone.length) await record(q, venue.id, user, 'hours_off', { ...(from === to ? { day: from } : { from_day: from, to_day: to }), courts: [...new Set(gone.map((g) => g.name))] })
  })
}

/** The normal hours of several courts at once. Returns how many bookings to come now fall outside them. */
export async function setHours(db: Db, user: User, venue: Venue, list: { id: number; open: string; close: string; /** When the evening price starts, in minutes. */ evening?: number }[]) {
  await requireStaff(db, user, venue.id)
  const all = await courts(db, venue.id), next = list.map((i) => { const c = all.find((k) => k.id === i.id); if (!c) throw new AppError('err_not_found', 404); const [open, close] = hours(i.open, i.close); if (i.evening !== undefined && !inside(i.evening, open, close)) throw new AppError('err_hours'); return { c, open, close, evening: c.peak_price_minor === null ? undefined : i.evening } }).filter(({ c, open, close, evening }) => c.open_min !== open || c.close_min !== close || (evening !== undefined && evening !== c.peak_from_min))
  await db.tx(async (q) => {
    for (const { c, open, close, evening } of next) {
      // The evening price keeps its hour. Only one after midnight counts from the day before while the court is open that late.
      const late = c.peak_from_min !== null && c.peak_from_min >= 1440, m = (c.peak_from_min ?? 0) % 1440, from = evening ?? (c.peak_from_min === null ? null : late && m < open ? m + 1440 : m)
      await q.all(`update courts set open_min=$2, close_min=$3, peak_from_min=$4 where id=$1`, [c.id, open, close, from])
      await record(q, venue.id, user, 'court', { court: c.name, changed: [...(c.open_min === open ? [] : [['opens', hhmm(c.open_min), hhmm(open)]]), ...(c.close_min === close ? [] : [['closes', hhmm(c.close_min), hhmm(close)]]), ...(evening === undefined || evening === c.peak_from_min ? [] : [['peak_from', c.peak_from_min === null ? null : hhmm(c.peak_from_min), hhmm(evening)]])] })
    }
  })
  // Counted with the hours as they are now, not as they were.
  return next.length ? outside(db, venue, (await courts(db, venue.id)).filter((c) => next.some((n) => n.c.id === c.id)), () => true) : 0
}
/** Bookings to come on one court that its hours no longer cover. */
export const outsideCourt = async (db: Db, venue: Venue, id: number) => outside(db, venue, (await courts(db, venue.id)).filter((c) => c.id === id), () => true)
/** Bookings to come that no longer fit the hours of their day. */
async function outside(db: Db, venue: Venue, list: Court[], touched: (day: string) => boolean) {
  const rows = (await db.all<{ court_id: number; s: Date; e: Date }>(`select court_id, lower(during) s, upper(during) e from bookings where court_id = any($1::bigint[]) and kind='booking' and status in ('pending','confirmed') and lower(during) > now()`, [list.map((c) => c.id)]))
    .map((b) => ({ ...b, day: localDate(b.s, venue.tz), min: localMin(b.s, venue.tz), len: (+b.e - +b.s) / 60_000 })).filter((b) => touched(b.day) || (b.min < 360 && touched(addDays(b.day, -1))))
  const on = await onDates(db, list, [...new Set(rows.flatMap((b) => [b.day, addDays(b.day, -1)]))])
  const ok = (b: (typeof rows)[number], day: string, min: number) => { const c = on.get(day)!.find((k) => k.id === b.court_id)!; return fits(c, min, b.len, c) }
  return rows.filter((b) => !ok(b, b.day, b.min) && !ok(b, addDays(b.day, -1), b.min + 1440)).length
}
