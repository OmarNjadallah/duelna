/** Changing what courts cost, from now on, for one day or for a period. Bookings keep the price they were made at. */
import type { Db, Q, Row } from '../db.ts'
import { AppError, addDays, isDate, secret, today, weekday, type User } from './base.ts'
import { hourPrices } from './empty.ts'
import { record } from './history.ts'
import { onDates, ownHours } from './rules.ts'
import { requireStaff, type Court, type Venue } from './venues.ts'

type Price = Pick<Court, 'price_minor' | 'peak_price_minor'>
/** A court with the prices of one day. `usual` is there when that day differs from normal. */
export type DayCourt<C extends Court = Court> = C & { usual?: C; /** The court is off that day: it takes nothing new online, or nobody plays on it. */ off?: Stop; /** The court that was turned off, when it is another one on the same ground. */ off_by?: number }
export type Stop = 'full' | 'closed'
/** How far ahead days can have their own price, the same as for hours. */
export const FAR = 400

/** One price, daytime or evening, that lies over the normal one from a first to a last day. The one saved last is on top. */
interface Over { id: number; court_id: number; from_day: string; to_day: string; evening: boolean; price_minor: number }
const OVER = `p.id::int as id, p.court_id, p.from_day::text as from_day, p.to_day::text as to_day, p.evening, p.price_minor`
const overs = (q: Q, courts: number[], from: string, to: string) => q.all<Over>(`select ${OVER} from price_periods p where p.court_id = any($1::bigint[]) and p.from_day <= $3 and p.to_day >= $2 order by p.id`, [courts, from, to])
const lay = <C extends Court>(plain: C, rows: Over[], day: string): C => {
  const mine = rows.filter((r) => r.court_id === plain.id && r.from_day <= day && r.to_day >= day), top = (evening: boolean) => mine.findLast((r) => r.evening === evening)?.price_minor
  // The evening price only counts while the court still has one.
  return { ...plain, price_minor: top(false) ?? plain.price_minor, peak_price_minor: plain.peak_price_minor === null ? null : top(true) ?? plain.peak_price_minor }
}
const pair = (p: Price) => [p.price_minor, p.peak_price_minor]
const same = (a: (number | null)[], b: (number | null)[]) => a[0] === b[0] && a[1] === b[1]

export async function onDay<C extends Court>(q: Q, list: C[], day: string): Promise<DayCourt<C>[]> {
  if (!isDate(day)) return list
  const that = (await onDates(q, list, [day])).get(day)!
  const rows = await overs(q, list.map((c) => c.id), day, day), own = await hourPrices(q, list.map((c) => c.id), weekday(day))
  const stops = await q.all<{ court_id: number; by: number; mode: Stop }>(`select k.id court_id, s.court_id as by, s.mode from court_stops s join courts k on k.id=s.court_id or k.id in (select other_id from court_ties where court_id=s.court_id)
    where s.day=$1 and k.id = any($2::bigint[])`, [day, list.map((c) => c.id)])
  return that.map((plain) => {
    // Its own stop comes first, and closed says more than full.
    const s = stops.filter((r) => r.court_id === plain.id).sort((a, b) => +(b.mode === 'closed') - +(a.mode === 'closed') || +(b.by === plain.id) - +(a.by === plain.id))[0]
    const c: DayCourt<C> = s ? { ...plain, off: s.mode, ...(s.by === plain.id ? {} : { off_by: s.by }) } : plain
    const hours = own.filter((h) => h.court_id === plain.id), now = lay(c, rows, day)
    return same(pair(now), pair(plain)) && !hours.length ? c : { ...now, ...(hours.length ? { hours } : {}), usual: plain }
  })
}
const daysOf = (from: string, to: string) => { const out = [from]; while (out.at(-1)! < to) out.push(addDays(out.at(-1)!, 1)); return out }
/** The price most of the days have, for a court whose days are not all alike. */
const most = (all: (number | null)[]) => { const n = Map.groupBy(all.filter((v) => v !== null), (v) => v); return [...n].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null }
const typical = (days: Price[]) => [most(days.map((d) => d.price_minor)), most(days.map((d) => d.peak_price_minor))] as [number, number | null]

export type SpanCourt = DayCourt & { /** Not every day costs the same now. */ uneven?: boolean; /** Closed on every one of these days. It then has its usual hours. */ shut?: boolean; /** The hours it would have, when others were pulled for these days. */ plain?: Pick<Court, 'open_min' | 'close_min' | 'peak_from_min'> }
/** What the courts cost from one day to another. */
export async function onSpan(q: Q, list: Court[], from: string, to: string): Promise<SpanCourt[]> {
  const days = daysOf(from, to), on = await onDates(q, list, days), bare = await onDates(q, list, days, false), rows = await overs(q, list.map((c) => c.id), from, to)
  return list.map((c, i) => {
    const plain = days.map((d) => on.get(d)![i]!), now = plain.map((k, n) => lay(k, rows, days[n]!)), [price_minor, peak_price_minor] = typical(now), [normal, evening] = typical(plain)
    const alike = (k: 'price_minor' | 'peak_price_minor') => new Set(now.map((d) => d[k]).filter((v) => v !== null)).size < 2, open = plain.find((d) => d.close_min > d.open_min), base = open ?? { ...plain[0]!, open_min: c.open_min, close_min: c.close_min, shut: true }
    const n = open ? plain.indexOf(open) : 0, usual = bare.get(days[n]!)![i]!, pulled = !!open && (usual.open_min !== base.open_min || usual.close_min !== base.close_min || usual.peak_from_min !== base.peak_from_min)
    return { ...base, price_minor, peak_price_minor, ...(pulled ? { plain: { open_min: usual.open_min, close_min: usual.close_min, peak_from_min: usual.peak_from_min } } : {}), ...(now.some((d, n) => !same(pair(d), pair(plain[n]!))) ? { usual: { ...base, price_minor: normal, peak_price_minor: evening } } : {}), ...(alike('price_minor') && alike('peak_price_minor') ? {} : { uneven: true }) }
  })
}

export interface OwnPrice { from: string; to: string; courts: { court_id: number; name: string; sport: string; price: number | null; peak: number | null }[] }
/** Days now or ahead with their own price, one line for each day or period. `shared` when two lines meet on a court. */
export async function ownPrices(db: Q, venue: Venue): Promise<{ lines: OwnPrice[]; shared: boolean }> {
  const rows = await db.all<Over & { name: string; sport: string }>(`select ${OVER}, c.name, c.sport from price_periods p join courts c on c.id=p.court_id where c.venue_id=$1 and c.active and p.to_day >= $2 order by p.from_day, p.to_day, c.id`, [venue.id, today(venue.tz)])
  return {
    lines: [...Map.groupBy(rows, (r) => `${r.from_day} ${r.to_day}`).values()].map((l) => ({ from: l[0]!.from_day, to: l[0]!.to_day, courts: [...Map.groupBy(l, (r) => r.court_id).values()].map((c) => ({ court_id: c[0]!.court_id, name: c[0]!.name, sport: c[0]!.sport, price: c.find((r) => !r.evening)?.price_minor ?? null, peak: c.find((r) => r.evening)?.price_minor ?? null })) })),
    shared: rows.some((a) => rows.some((b) => a.id < b.id && a.court_id === b.court_id && a.evening === b.evening && a.from_day <= b.to_day && b.from_day <= a.to_day)),
  }
}

/** What is left out stays as it is. */
export interface NewPrice { court_id: number; price_minor?: number; peak_price_minor?: number | null }

const lock = (q: Q, venue: Venue) => q.all<Court>(`select * from courts where venue_id=$1 order by id for update`, [venue.id])
const drop = (q: Q, rows: Over[]) => q.all(`delete from price_periods where id = any($1::bigint[])`, [rows.map((r) => r.id)])
/** Writes down one court's change for some days, with the rows it took away and added, so it can be taken back exactly. */
async function note(q: Q, user: User, venue: Venue, c: Court, from: string, to: string, was: Over[], left: Over[], before: Over[], after: Over[], batch: string) {
  const days = daysOf(from, to), on = await onDates(q, [c], days), plain = days.map((d) => on.get(d)![0]!), cost = (rows: Over[]) => plain.map((k, i) => lay(k, rows, days[i]!)), now = cost(left)
  await record(q, venue.id, user, now.every((d, i) => same(pair(d), pair(plain[i]!))) ? 'day_price_off' : 'day_price', { court: c.name, court_id: c.id, from: typical(cost(was)), to: typical(now), peak_from: plain[0]!.peak_from_min, ...(from === to ? { day: from } : { from_day: from, to_day: to }), before, after, batch })
}

/** With `from` the change holds from that day to `to`, or on that day only. Without, it holds from now on. */
export async function setPrices(db: Db, user: User, venue: Venue, list: NewPrice[], from?: string, to = from) {
  await requireStaff(db, user, venue.id)
  const T = today(venue.tz)
  if (from !== undefined && (!isDate(from) || !isDate(to) || from > to || to < T || to > addDays(T, FAR)
    // A period that is already running keeps its first day.
    || (from < T && ![...(await ownPrices(db, venue)).lines, ...await ownHours(db, venue)].some((l) => l.from === from && l.to === to)))) throw new AppError('err_date')
  if (list.some((n) => [n.price_minor, n.peak_price_minor].some((p) => p != null && (!Number.isInteger(p) || p < 0)))) throw new AppError('err_money')
  const batch = secret(6)
  return db.tx(async (q) => {
    let changed = 0
    const mine = await lock(q, venue)
    for (const n of list) {
      const c = mine.find((k) => k.id === n.court_id)
      if (!c) throw new AppError('err_not_found', 404)
      if (from === undefined) {
        const next = { price_minor: n.price_minor ?? c.price_minor, peak_price_minor: c.peak_price_minor === null ? null : n.peak_price_minor ?? c.peak_price_minor }
        if (same(pair(c), pair(next))) continue
        await q.all(`update courts set price_minor=$2, peak_price_minor=$3 where id=$1`, [c.id, next.price_minor, next.peak_price_minor])
        await record(q, venue.id, user, 'price', { court: c.name, court_id: c.id, from: pair(c), to: pair(next), peak_from: c.peak_from_min, batch })
      } else {
        const days = daysOf(from, to!), on = await onDates(q, [c], days), was = await overs(q, [c.id], from, to!), before: Over[] = [], after: Over[] = []
        let left = was
        for (const evening of [false, true]) {
          const p = evening ? n.peak_price_minor : n.price_minor, every = () => days.every((d) => { const k = lay(on.get(d)![0]!, left, d), v = evening ? k.peak_price_minor : k.price_minor; return v === null || v === p })
          if (p == null || every()) continue
          // Whatever lies wholly inside these days could never be seen again, so it goes.
          const gone = left.filter((r) => r.evening === evening && r.from_day >= from && r.to_day <= to!)
          await drop(q, gone); before.push(...gone); left = left.filter((r) => !gone.includes(r))
          // Days that cost the same as without it need no row of their own.
          if (every()) continue
          const row = (await q.one<Over>(`insert into price_periods as p (court_id, from_day, to_day, evening, price_minor) values ($1,$2,$3,$4,$5) returning ${OVER}`, [c.id, from, to, evening, p]))!
          after.push(row); left = [...left, row]
        }
        if (!before.length && !after.length) continue
        await note(q, user, venue, c, from, to!, was, left, before, after, batch)
      }
      changed++
    }
    return changed
  })
}
/** Takes one line of `ownPrices` away. What lay under it shows again. */
export async function endPrices(db: Db, user: User, venue: Venue, from: string, to = from) {
  await requireStaff(db, user, venue.id)
  if (!isDate(from) || !isDate(to) || from > to) throw new AppError('err_date')
  const batch = secret(6)
  await db.tx(async (q) => {
    const all = (await lock(q, venue)).filter((c) => c.active), rows = await overs(q, all.map((c) => c.id), from, to), own = rows.filter((r) => r.from_day === from && r.to_day === to)
    if (!own.length) throw new AppError('err_not_found', 404)
    await drop(q, own)
    for (const c of all) {
      const was = rows.filter((r) => r.court_id === c.id), gone = was.filter((r) => own.includes(r))
      if (gone.length) await note(q, user, venue, c, from, to, was, was.filter((r) => !gone.includes(r)), gone, [], batch)
    }
  })
}

/** The last change to prices, when it is recent and can still be taken back in one press. */
export async function lastChange(db: Q, venue: Venue) {
  const top = await db.one(`select data->>'batch' batch from history where venue_id=$1 and action in ('price','day_price','day_price_off') order by id desc limit 1`, [venue.id])
  if (!top?.batch) return null
  const rows = await db.all<{ at: Date; who: string | null; action: string; data: Row }>(`select h.at, h.action, h.data, u.name who from history h left join users u on u.id=h.user_id where h.venue_id=$1 and h.action in ('price','day_price','day_price_off') and h.data->>'batch'=$2 and h.at > now() - interval '1 day' order by h.id`, [venue.id, top.batch])
  // Changes for one day from before there were periods did not write down what they replaced.
  return rows.length && !rows[0]!.data.undo && rows.every((r) => r.action === 'price' || r.data.before) ? { batch: top.batch as string, rows } : null
}
export async function undoPrices(db: Db, user: User, venue: Venue, batch: string) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const mine = await lock(q, venue), last = await lastChange(q, venue), again = secret(6)
    if (last?.batch !== batch) throw new AppError('err_undo', 409)
    for (const { action, data: d } of last.rows) {
      const c = mine.find((k) => k.id === d.court_id), back = { ...d, from: d.to, to: d.from, batch: again, undo: true }
      if (!c || (action === 'price' && !same(pair(c), d.to))) throw new AppError('err_undo', 409)
      if (action === 'price') await q.all(`update courts set price_minor=$2, peak_price_minor=$3 where id=$1`, [c.id, d.from[0], d.from[1]])
      else {
        await drop(q, d.after)
        // With the number they had, so they lie over and under each other as before.
        for (const r of d.before as Over[]) await q.all(`insert into price_periods (id, court_id, from_day, to_day, evening, price_minor) values ($1,$2,$3,$4,$5,$6)`, [r.id, c.id, r.from_day, r.to_day, r.evening, r.price_minor])
      }
      await record(q, venue.id, user, action === 'price' ? 'price' : d.before.length ? 'day_price' : 'day_price_off', action === 'price' ? back : { ...back, before: d.after, after: d.before })
    }
  })
}
