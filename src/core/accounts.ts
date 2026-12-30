/** A venue's money, month by month: what came in, what went out, and what is still owed. */
import type { Db, Q, Row } from '../db.ts'
import { AppError, addDays, at, clip, isDate, localDate, localMin, localTime, major, today, type User } from './base.ts'
import { pay, undoSettle, METHODS } from './bookings.ts'
import { NOBODY, WHO } from './customers.ts'
import { record } from './history.ts'
import { shopIncome } from './shop.ts'
import { requireStaff, type Venue } from './venues.ts'

export const CATEGORIES = ['rent', 'salaries', 'electricity', 'water', 'maintenance', 'equipment', 'marketing', 'other'] as const
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s) && isDate(`${s}-01`)
export const nextMonth = (m: string) => addDays(`${m}-28`, 4).slice(0, 7)

export const lastMonth = (m: string) => addDays(`${m}-01`, -1).slice(0, 7)
export const daysIn = (m: string) => +addDays(`${nextMonth(m)}-01`, -1).slice(8)

export async function month(db: Db, user: User, venue: Venue, m: string) {
  await requireStaff(db, user, venue.id)
  if (!isMonth(m)) throw new AppError('err_date')
  const from = at(`${m}-01`, 0, venue.tz), to = at(`${nextMonth(m)}-01`, 0, venue.tz)
  const payments = await db.all(
    `select p.payment_id id, p.pass_id, s.name pass, p.amount_minor, p.method, p.created_at, p.booking_id, p.customer_name, c.id court_id, c.name court, c.sport, p.undoes, lower(b.during) starts
       from money_in p left join bookings b on b.id=p.booking_id left join courts c on c.id=p.court_id left join passes s on s.id=p.pass_id
      where p.venue_id=$1 and p.created_at >= $2 and p.created_at < $3 order by p.created_at`, [venue.id, from, to])
  const expenses = await db.all(`select e.id, e.spent_on::text spent_on, e.category, e.amount_minor, e.note, r.id is not null as repeats from expenses e left join recurring_expenses r on r.id=e.recurring_id and r.stopped_at is null where e.venue_id=$1 and e.spent_on >= $2 and e.spent_on < $3 order by e.spent_on, e.id`, [venue.id, `${m}-01`, `${nextMonth(m)}-01`])
  const owed = await db.all(
    `select b.id, b.customer_name, b.customer_phone, c.name court, lower(b.during) starts, b.price_minor - b.paid_minor owed
       from bookings b join courts c on c.id=b.court_id
      where c.venue_id=$1 and b.kind='booking' and b.status in ('confirmed','completed') and b.price_minor > b.paid_minor
        and lower(b.during) >= $2 and lower(b.during) < $3 and upper(b.during) < now() order by lower(b.during)`, [venue.id, from, to])
  // What the venue let go of by lowering single bookings.
  const given = (await db.one(`select coalesce(sum(b.first_price_minor - b.price_minor),0)::int n from bookings b join courts c on c.id=b.court_id
      where c.venue_id=$1 and b.first_price_minor is not null and b.status in ('confirmed','completed') and lower(b.during) >= $2 and lower(b.during) < $3`, [venue.id, from, to]))!.n as number
  const byMethod: Record<string, number> = {}, byDay: Record<string, number> = {}, byCategory: Record<string, number> = {}
  const byCourt = new Map<number, { id: number; name: string; sport: string; n: number }>()
  let income = 0, spent = 0, passes = 0
  for (const p of payments) {
    income += p.amount_minor
    byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount_minor
    // What was sold ahead belongs to no court.
    if (p.pass_id) passes += p.amount_minor
    else { const k = byCourt.get(p.court_id) ?? { id: p.court_id, name: p.court, sport: p.sport, n: 0 }; k.n += p.amount_minor; byCourt.set(k.id, k) }
    const d = localDate(p.created_at, venue.tz)
    byDay[d] = (byDay[d] ?? 0) + p.amount_minor
  }
  // What was sold next to the courts is a line of its own.
  let shop = 0
  for (const [id, n] of await shopIncome(db, venue.id, from, to)) { const k = byCourt.get(id); if (k) { k.n -= n; shop += n } }
  for (const e of expenses) { spent += e.amount_minor; byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount_minor }
  return {
    month: m, payments, expenses, owed, byMethod, byDay, byCategory, courts: [...byCourt.values()].sort((a, b) => a.id - b.id), income, spent, left: income - spent, given, /** Of the income, what came from packages and memberships. */ passes, /** And what was for items that customers added to a booking. */ shop,
    owedTotal: owed.reduce((n: number, o) => n + o.owed, 0),
    tax: venue.tax_percent ? Math.round(income - income / (1 + venue.tax_percent / 100)) : 0,
  }
}
/** What came in during the month before, day by day, and how much of it by the same day and hour. A month that is over is held against the whole one before it. */
export async function before(db: Db, user: User, venue: Venue, m: string, now = new Date()) {
  await requireStaff(db, user, venue.id)
  if (!isMonth(m)) throw new AppError('err_date')
  const last = lastMonth(m), T = today(venue.tz, now), end = at(`${m}-01`, 0, venue.tz)
  // The 31st has no twin in a month of 30 days, so it is held against all of it.
  const whole = m !== T.slice(0, 7) || +T.slice(8) > daysIn(last), until = whole ? end : at(`${last}-${T.slice(8)}`, localMin(now, venue.tz), venue.tz)
  const from = `from money_in p where p.venue_id=$1`
  const rows = await db.all<{ day: string; n: number; then: number }>(`select to_char(p.created_at at time zone $2, 'YYYY-MM-DD') as day, sum(p.amount_minor)::int n, coalesce(sum(p.amount_minor) filter (where p.created_at <= $5),0)::int as then
    ${from} and p.created_at >= $3 and p.created_at < $4 group by 1`, [venue.id, venue.tz, at(`${last}-01`, 0, venue.tz), end, until])
  const first = (await db.one<{ at: Date | null }>(`select min(p.created_at) at ${from}`, [venue.id]))!.at
  return { month: last, whole, byDay: Object.fromEntries(rows.map((r) => [r.day, r.n])) as Record<string, number>, total: rows.reduce((n, r) => n + r.n, 0), /** By the same day and hour. */ then: rows.reduce((n, r) => n + r.then, 0), first, /** Money came in before that hour, so there is something to compare with. */ known: !!first && first <= until }
}

export interface Owing { id: number; court_id: number; court: string; sport: string; starts: Date; owed: number; price_minor: number; paid_minor: number }
export interface Debt { /** Their newest unpaid booking. */ ref: number; /** Has a page of their own among the customers. */ known: boolean; name: string; phone: string | null; owed: number; asked: Date | null; /** Oldest first. */ games: Owing[] }
/** Everybody who played and has not paid, whenever that was, the largest sum first. One person is one line. */
export async function debts(db: Db, user: User, venue: Venue): Promise<Debt[]> {
  await requireStaff(db, user, venue.id)
  const rows = await db.all<Owing & { who: string; known: boolean; name: string; phone: string | null; asked: Date | null }>(
    `select b.id, c.id court_id, c.name court, c.sport, lower(b.during) starts, b.price_minor - b.paid_minor owed, b.price_minor, b.paid_minor, b.customer_name as name, b.customer_phone phone, b.pay_asked_at asked, ${WHO} who, trim(b.customer_name) <> '' and b.customer_name not in ${NOBODY} known
       from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and b.status in ('confirmed','completed') and b.price_minor > b.paid_minor and upper(b.during) <= now() order by lower(b.during), b.id`, [venue.id])
  return [...Map.groupBy(rows, (r) => (r.known ? r.who : `b${r.id}`)).values()].map((l) => { const last = l.at(-1)!
    return { ref: last.id, known: last.known, name: last.name, phone: last.phone, owed: l.reduce((n, r) => n + r.owed, 0), asked: l.reduce<Date | null>((d, r) => (r.asked && (!d || r.asked > d) ? r.asked : d), null), games: l.map(({ who: _, known: __, name: ___, phone: ____, asked: _____, ...g }) => g) } })
    .sort((a, b) => b.owed - a.owed || +a.games[0]!.starts - +b.games[0]!.starts)
}
/** What is still open on these bookings of one venue, all together. */
export async function openSum(db: Q, venue: Venue, ids: number[], lock = false) {
  const rows = await db.all<{ id: number; paid_minor: number; owed: number; name: string }>(`select b.id, b.paid_minor, b.price_minor - b.paid_minor owed, b.customer_name as name from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.id = any($2::bigint[]) and b.kind='booking' and b.status in ('confirmed','completed') and b.price_minor > b.paid_minor order by b.id${lock ? ' for update of b' : ''}`, [venue.id, ids])
  return { rows, sum: rows.reduce((n, r) => n + r.owed, 0) }
}
/** Somebody paid everything they were asked for, for one game or for several at once. `seen` is the sum the person was shown. Gives back the payments, so they can be undone. */
export async function settle(db: Db, user: User, venue: Venue, ids: number[], method: string, seen: number) {
  await requireStaff(db, user, venue.id)
  if (!METHODS.includes(method as any)) throw new AppError('err_money')
  return db.tx(async (q) => {
    const { rows, sum } = await openSum(q, venue, ids, true), done: number[] = []
    if (!rows.length || sum !== seen) throw new AppError('err_sum_moved', 409)
    for (const r of rows) { await pay(q, user, r.id, r.owed, method, { seen: r.paid_minor }); done.push((await q.one<{ id: number }>(`select max(id) id from payments where booking_id=$1`, [r.id]))!.id) }
    return done
  })
}
/** These payments, as far as they can still be taken back. */
export const undoable = (db: Db, venueIds: number[], ids: number[]) => db.all<{ id: number; booking_id: number; venue_id: number; amount_minor: number; method: string; name: string }>(
  `select p.id, p.booking_id, c.venue_id, p.amount_minor, p.method, b.customer_name as name from payments p join bookings b on b.id=p.booking_id join courts c on c.id=b.court_id
    where p.id = any($2::bigint[]) and c.venue_id = any($1::bigint[]) and p.amount_minor > 0 and p.undoes is null and p.created_at > now() - interval '12 hours' and not exists (select 1 from payments u where u.undoes=p.id) order by p.id`, [venueIds, ids])
export async function unsettle(db: Db, user: User, venue: Venue, ids: number[]) {
  await requireStaff(db, user, venue.id)
  const list = await undoable(db, [venue.id], ids)
  if (!list.length) throw new AppError('err_status', 409)
  for (const p of list) await undoSettle(db, user, p.booking_id, p.id)
}
export async function addExpense(db: Db, user: User, venue: Venue, i: { date: string; category: string; minor: number; note?: string; /** Every month from now on. */ monthly?: boolean }) {
  await requireStaff(db, user, venue.id)
  if (!isDate(i.date) || i.date > today(venue.tz)) throw new AppError('err_date')
  if (!CATEGORIES.includes(i.category as any) || i.minor <= 0) throw new AppError('err_input')
  await db.tx(async (q) => {
    const { id } = (await q.one<{ id: number }>(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by) values ($1,$2,$3,$4,$5,$6) returning id`, [venue.id, i.date, i.category, i.minor, clip(i.note, 200), user.id]))!
    await record(q, venue.id, user, 'expense', { category: i.category, amount: i.minor, day: i.date })
    if (i.monthly) await repeat(q, user, venue, id)
  })
}
/** Gives back the line in the history, which is all it takes to put the expense back. The only expense of its kind takes the repeating with it, so one typed by mistake doesn't come back next month. */
export async function removeExpense(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  return db.tx(async (q) => {
    const e = await q.one(`delete from expenses where id=$1 and venue_id=$2 returning category, amount_minor, spent_on::text spent_on, note, recurring_id, coach_id`, [id, venue.id])
    if (!e) return undefined
    const ended = e.recurring_id && (await q.one(`update recurring_expenses set stopped_at=now() where id=$1 and stopped_at is null and not exists (select 1 from expenses where recurring_id=$1) returning id`, [e.recurring_id]))
    await record(q, venue.id, user, 'expense_off', { category: e.category, amount: e.amount_minor, day: e.spent_on, note: e.note, ...(e.coach_id ? { coach: e.coach_id } : {}), ...(e.recurring_id ? { recurring: e.recurring_id, ended: !!ended } : {}) })
    return (await q.one<{ id: number }>(`select max(id) id from history where venue_id=$1 and action='expense_off'`, [venue.id]))!.id
  })
}
/** An expense that was removed a moment ago and not put back yet. */
export const removed = (q: Q, venueIds: number[], entry: number) => q.one<{ id: number; venue_id: number; data: Row }>(`select h.id, h.venue_id, h.data from history h where h.id=$2 and h.venue_id = any($1::bigint[]) and h.action='expense_off' and h.at > now() - interval '12 hours'
  and not exists (select 1 from history b where b.venue_id=h.venue_id and b.action='expense' and b.data->>'back' = h.id::text)`, [venueIds, entry])
export async function restoreExpense(db: Db, user: User, venue: Venue, entry: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const e = (await removed(q, [venue.id], entry))?.data
    if (!e) throw new AppError('err_status', 409)
    await q.all(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by,recurring_id,coach_id) values ($1,$2,$3,$4,$5,$6,(select id from recurring_expenses where id=$7 and venue_id=$1),(select id from coaches where id=$8 and venue_id=$1))`, [venue.id, e.day, e.category, e.amount, e.note ?? '', user.id, e.recurring ?? null, e.coach ?? null])
    await record(q, venue.id, user, 'expense', { category: e.category, amount: e.amount, day: e.day, back: String(entry) })
    if (e.ended) await again(q, user, venue, e.recurring)
  })
}

// ---- Expenses that come back every month ----
export interface Recurring { id: number; venue_id: number; category: string; amount_minor: number; note: string; day: number; next_on: string }
const RECURRING = `select id, venue_id, category, amount_minor, note, day, next_on::text next_on from recurring_expenses`
/** The first time that day of the month comes after this date. The 31st is the last day of a shorter month. */
export function nextDue(day: number, after: string) {
  const on = (m: string) => `${m}-${String(Math.min(day, daysIn(m))).padStart(2, '0')}`, m = after.slice(0, 7)
  return on(m) > after ? on(m) : on(nextMonth(m))
}
/** What repeats at these venues, the next one first. */
export async function recurring(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  return db.all<Recurring>(`${RECURRING} where venue_id=$1 and stopped_at is null order by next_on, id`, [venue.id])
}
/** One that was stopped a moment ago. */
export const stopped = (db: Db, venueIds: number[], id: number) => db.one<Recurring>(`${RECURRING} where id=$2 and venue_id = any($1::bigint[]) and stopped_at > now() - interval '12 hours'`, [venueIds, id])
/** Never writes a month that is over: whoever sets it sees every sum before it counts. */
async function again(q: Q, user: User, venue: Venue, id: number) {
  const r = await q.one<Recurring>(`${RECURRING} where id=$1 and venue_id=$2 and stopped_at is not null for update`, [id, venue.id])
  if (!r) return
  const next = nextDue(r.day, today(venue.tz))
  await q.all(`update recurring_expenses set stopped_at=null, next_on=greatest(next_on, $2::date) where id=$1`, [id, next])
  await record(q, venue.id, user, 'expense_repeat', { category: r.category, amount: r.amount_minor })
}
async function repeat(q: Q, user: User, venue: Venue, id: number) {
  const e = await q.one<{ category: string; amount_minor: number; note: string; day: number; recurring_id: number | null }>(`select category, amount_minor, note, extract(day from spent_on)::int as day, recurring_id from expenses where id=$1 and venue_id=$2 for update`, [id, venue.id])
  if (!e) throw new AppError('err_not_found', 404)
  // Pressed twice, or stopped before: still one, not two.
  if (e.recurring_id) return again(q, user, venue, e.recurring_id)
  const r = (await q.one<{ id: number }>(`insert into recurring_expenses (venue_id,category,amount_minor,note,day,next_on,added_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [venue.id, e.category, e.amount_minor, e.note, e.day, nextDue(e.day, today(venue.tz)), user.id]))!
  await q.all(`update expenses set recurring_id=$2 where id=$1`, [id, r.id])
  await record(q, venue.id, user, 'expense_repeat', { category: e.category, amount: e.amount_minor })
}
/** An expense that is already written down comes back every month from now on. */
export async function repeatExpense(db: Db, user: User, venue: Venue, id: number) { await requireStaff(db, user, venue.id); await db.tx((q) => repeat(q, user, venue, id)) }
/** What was written down so far stays. */
export async function stopRecurring(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const r = await q.one(`update recurring_expenses set stopped_at=now() where id=$1 and venue_id=$2 and stopped_at is null returning category, amount_minor`, [id, venue.id])
    if (r) await record(q, venue.id, user, 'expense_stop', { category: r.category, amount: r.amount_minor })
  })
}
export async function restartRecurring(db: Db, user: User, venue: Venue, id: number) { await requireStaff(db, user, venue.id); await db.tx((q) => again(q, user, venue, id)) }
/** Writes down every recurring expense whose day has come. Several months at once if the site was asleep, and never the same one twice. */
export async function addDue(db: Db, now = new Date()) {
  // Somewhere on earth it is already tomorrow. The venue's own day decides below.
  const list = await db.all<{ id: number }>(`select id from recurring_expenses where stopped_at is null and next_on <= $1::date order by id`, [addDays(now.toISOString().slice(0, 10), 1)])
  for (const { id } of list) await db.tx(async (q) => {
    const r = await q.one<Recurring & { tz: string }>(`select r.id, r.venue_id, r.category, r.amount_minor, r.note, r.day, r.next_on::text next_on, y.tz from recurring_expenses r join venues v on v.id=r.venue_id join cities y on y.id=v.city_id where r.id=$1 and r.stopped_at is null for update of r`, [id])
    if (!r) return
    const T = today(r.tz, now)
    let on = r.next_on
    for (; on <= T; on = nextDue(r.day, on)) {
      await q.all(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by,recurring_id) values ($1,$2,$3,$4,$5,null,$6)`, [r.venue_id, on, r.category, r.amount_minor, r.note, r.id])
      await record(q, r.venue_id, 'system', 'expense', { category: r.category, amount: r.amount_minor, day: on })
    }
    if (on !== r.next_on) await q.all(`update recurring_expenses set next_on=$2 where id=$1`, [id, on])
  }).catch((e) => console.error(`Recurring expense ${id} could not be added.`, e))
}

/** One file with every movement, which opens in Excel and loads into accounting software. Several venues get a column that says which, and each amount its currency. */
export function toCsv(list: { venue: Venue; r: Awaited<ReturnType<typeof month>> }[]) {
  const many = list.length > 1
  // A leading = + - or @ would run as a formula in Excel, so names get a quote in front.
  const cell = (v: unknown) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
  const all = list.flatMap(({ venue, r }): [string, unknown[]][] => { const line = (when: string, cells: unknown[], minor: number): [string, unknown[]] => [when, [...(many ? [venue.name_en] : []), ...cells, Number(major(minor, venue.currency)), ...(many ? [venue.currency] : [])]]; return [
    ...r.payments.map((p: Row) => line(localDate(p.created_at, venue.tz) + localTime(p.created_at, venue.tz), [localDate(p.created_at, venue.tz), localTime(p.created_at, venue.tz), p.undoes ? 'Payment undone' : p.amount_minor < 0 ? 'Refund' : 'Payment', p.method, p.customer_name, p.court ?? p.pass, p.booking_id], p.amount_minor)),
    ...r.expenses.map((e: Row) => line(e.spent_on, [e.spent_on, '', 'Expense', e.category, e.note, '', ''], -e.amount_minor)),
  ] })
  const rows: unknown[][] = [[...(many ? ['Venue'] : []), 'Date', 'Time', 'Type', 'Method or category', 'Customer or note', 'Court', 'Booking', ...(many ? ['Amount', 'Currency'] : [`Amount (${list[0]!.venue.currency})`])], ...all.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, row]) => row)]
  return '\uFEFF' + rows.map((x) => x.map(cell).join(',')).join('\r\n') + '\r\n'
}
