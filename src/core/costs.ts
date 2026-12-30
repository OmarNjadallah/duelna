/** What running the site costs whoever runs it. Real payments, subscriptions, and costs that may come are kept apart, and never added together. */
import type { Db } from '../db.ts'
import { AppError, addDays, clip, isDate, parseMoney, secret, today, type User } from './base.ts'
import { only } from './outreach.ts'

export const CURRENCIES = ['USD', 'JOD'] as const
export const KINDS = ['hosting', 'tools', 'legal', 'messages', 'marketing', 'other'] as const
export const STATUSES = ['paying', 'planned', 'undecided', 'stopped'] as const
/** Dinars in a dollar. The Central Bank of Jordan has held it there since 1995. */
export const RATE = 0.709
export interface Payment { id: number; what: string; amount_minor: number; currency: string; paid_on: string; category: string; note: string; /** Held against the bill. Until then it is the listed price. */ checked: boolean; subscription_id: number | null }
export interface Subscription { id: number; what: string; price_minor: number | null; currency: string; every: 'month' | 'year'; status: (typeof STATUSES)[number]; started_on: string | null; category: string; note: string; /** The day of the first charge nobody wrote down yet. */ due: string | null }
export interface Planned { id: number; what: string; amount_minor: number | null; currency: string; needed_by: string | null; note: string }

/** In US cents, to add the two currencies up. */
export const cents = (minor: number, currency: string) => currency === 'USD' ? minor : Math.round(minor / 10 / RATE)
export const fils = (usd: number) => Math.round(usd * 10 * RATE)
/** The same day `n` months on, or the last day of a shorter month. */
export function monthsOn(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number], last = new Date(Date.UTC(y, m + n, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}
/** The first charge that should have come and is not written down. A charge a few days early still counts for its month. */
export function dueOf(s: Pick<Subscription, 'every' | 'status' | 'started_on'>, last: string | null, now: string) {
  if (s.status !== 'paying' || !s.started_on) return null
  if (!last) return s.started_on <= now ? s.started_on : null
  const by = s.every === 'year' ? 12 : 1
  for (let k = 0; k < 1200; k++) { const day = monthsOn(s.started_on, k * by); if (day > now) return null; if (day > addDays(last, 5)) return day }
  return null
}
export async function costs(db: Db, admin: User, now = today('Asia/Amman')) {
  only(admin)
  const paid = await db.all<Payment>(`select id, what, amount_minor, currency, paid_on::text paid_on, category, note, checked, subscription_id from spending order by spending.paid_on desc, id desc`)
  const subs = (await db.all<Subscription>(`select id, what, price_minor, currency, every, status, started_on::text started_on, category, note from subscriptions order by array_position(array['paying','planned','undecided','stopped'], status), id`))
    .map((s) => ({ ...s, due: dueOf(s, paid.find((p) => p.subscription_id === s.id)?.paid_on ?? null, now) }))
  const planned = await db.all<Planned>(`select id, what, amount_minor, currency, needed_by::text needed_by, note from planned_costs order by planned_costs.needed_by nulls last, id`)
  const sum = (l: { amount_minor: number | null; currency: string }[]) => l.reduce((n, p) => n + cents(p.amount_minor ?? 0, p.currency), 0), month = paid.filter((p) => p.paid_on.slice(0, 7) === now.slice(0, 7))
  return {
    paid, subs, planned, spent: sum(paid), checked: sum(paid.filter((p) => p.checked)), month: sum(month),
    monthly: subs.filter((s) => s.status === 'paying').reduce((n, s) => n + cents(s.price_minor ?? 0, s.currency) / (s.every === 'year' ? 12 : 1), 0),
    /** Paying, and nobody typed in the price. */ unpriced: subs.filter((s) => s.status === 'paying' && s.price_minor === null).length,
    coming: sum(planned), open: planned.filter((p) => p.amount_minor === null).length, due: subs.filter((s) => s.due),
  }
}
type F = Record<string, string | undefined>
const one = <T extends string>(list: readonly T[], v: unknown): T => { if (!list.includes(v as T)) throw new AppError('err_input'); return v as T }
const day = (v?: string) => { if (!v) return null; if (!isDate(v)) throw new AppError('err_date'); return v }
const name = (v?: string) => { const s = clip(v, 120); if (!s) throw new AppError('err_input'); return s }
const price = (v: string | undefined, currency: string) => (v?.trim() ? parseMoney(v, currency) : null)
export async function savePayment(db: Db, admin: User, f: F, now = today('Asia/Amman')) {
  only(admin)
  const currency = one(CURRENCIES, f.currency), amount = price(f.amount, currency), on = day(f.paid_on)
  if (!amount || amount < 0) throw new AppError('err_money')
  if (!on || on > now) throw new AppError('err_date')
  const sub = Number(f.subscription) || null
  await db.all(`insert into spending (key, what, amount_minor, currency, paid_on, category, note, checked, subscription_id) values ($1,$2,$3,$4,$5,$6,$7,$8,(select id from subscriptions where id=$9))`,
    [secret(9), name(f.what), amount, currency, on, one(KINDS, f.category), clip(f.note, 400), f.checked === '1', sub])
}
/** The bill came: the amount on it replaces the listed price. */
export async function checkPayment(db: Db, admin: User, id: number, amount: string) {
  only(admin)
  const p = await db.one<Payment>(`select * from spending where id=$1`, [id])
  if (!p) throw new AppError('err_not_found', 404)
  const minor = price(amount, p.currency)
  if (!minor || minor < 0) throw new AppError('err_money')
  await db.all(`update spending set amount_minor=$2, checked=true where id=$1`, [id, minor])
}
export async function saveSubscription(db: Db, admin: User, f: F, id?: number) {
  only(admin)
  const currency = one(CURRENCIES, f.currency), v = [name(f.what), price(f.price, currency), currency, one(['month', 'year'], f.every), one(STATUSES, f.status), day(f.started_on), one(KINDS, f.category), clip(f.note, 400)]
  if (f.status === 'paying' && !f.started_on) throw new AppError('err_date')
  const r = id ? await db.one(`update subscriptions set what=$2, price_minor=$3, currency=$4, every=$5, status=$6, started_on=$7, category=$8, note=$9 where id=$1 returning id`, [id, ...v])
    : await db.one(`insert into subscriptions (key, what, price_minor, currency, every, status, started_on, category, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [secret(9), ...v])
  if (!r) throw new AppError('err_not_found', 404)
}
export async function savePlanned(db: Db, admin: User, f: F) {
  only(admin)
  const currency = one(CURRENCIES, f.currency)
  await db.all(`insert into planned_costs (key, what, amount_minor, currency, needed_by, note) values ($1,$2,$3,$4,$5,$6)`, [secret(9), name(f.what), price(f.amount, currency) || null, currency, day(f.needed_by), clip(f.note, 400)])
}
const TABLES = { paid: 'spending', subs: 'subscriptions', planned: 'planned_costs' } as const
export async function removeCost(db: Db, admin: User, table: string, id: number) {
  only(admin)
  if (!Object.hasOwn(TABLES, table)) throw new AppError('err_not_found', 404)
  if (!(await db.one(`delete from ${TABLES[table as keyof typeof TABLES]} where id=$1 returning id`, [id]))) throw new AppError('err_not_found', 404)
}

const whole = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 && (v as number) < 2e9 ? (v as number) : null)
/** Loads what is not here yet. What is here already stays as it is. */
export async function load(db: Db, admin: User, file: any) {
  only(admin)
  const rows = (k: string): any[] => { const l = file?.[k] ?? []; if (!Array.isArray(l) || l.length > 5000) throw new AppError('err_file'); return l }, key = (r: any) => { const s = clip(r?.key, 160); if (!s || !clip(r.what, 120)) throw new AppError('err_file'); return s }
  try {
    return await db.tx(async (q) => {
      let n = 0
      for (const r of rows('subs')) if (await q.one(`insert into subscriptions (key, what, price_minor, currency, every, status, started_on, category, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (key) do nothing returning id`,
        [key(r), clip(r.what, 120), whole(r.price_minor), one(CURRENCIES, r.currency), one(['month', 'year'], r.every), one(STATUSES, r.status), day(r.started_on ?? undefined), one(KINDS, r.category), clip(r.note, 400)])) n++
      for (const r of rows('paid')) { if (!whole(r.amount_minor) || !isDate(r.paid_on)) throw new AppError('err_file'); if (await q.one(`insert into spending (key, what, amount_minor, currency, paid_on, category, note, checked, subscription_id) values ($1,$2,$3,$4,$5,$6,$7,$8,(select id from subscriptions where key=$9)) on conflict (key) do nothing returning id`,
        [key(r), clip(r.what, 120), r.amount_minor, one(CURRENCIES, r.currency), r.paid_on, one(KINDS, r.category), clip(r.note, 400), r.checked === true, clip(r.subscription, 160)])) n++ }
      for (const r of rows('planned')) if (await q.one(`insert into planned_costs (key, what, amount_minor, currency, needed_by, note) values ($1,$2,$3,$4,$5,$6) on conflict (key) do nothing returning id`,
        [key(r), clip(r.what, 120), whole(r.amount_minor), one(CURRENCIES, r.currency), day(r.needed_by ?? undefined), clip(r.note, 400)])) n++
      return n
    })
  } catch (e) { throw e instanceof AppError ? new AppError('err_file') : e }
}
export async function dump(db: Db, admin: User) {
  only(admin)
  return {
    subs: await db.all(`select key, what, price_minor, currency, every, status, started_on::text started_on, category, note from subscriptions order by id`),
    paid: await db.all(`select p.key, p.what, p.amount_minor, p.currency, p.paid_on::text paid_on, p.category, p.note, p.checked, s.key subscription from spending p left join subscriptions s on s.id=p.subscription_id order by p.id`),
    planned: await db.all(`select key, what, amount_minor, currency, needed_by::text needed_by, note from planned_costs order by id`),
  }
}
