/** Friends who pay for a booking together before it is confirmed. The court is held while the shares come in, and the booking confirms itself once all of them are there.
 *  Until then nothing is written among the venue's payments: a court that is let go again leaves no money behind in Finance. */
import type { Db, Q } from '../db.ts'
import { AppError, clip, intIn, secret, sha256, type User } from './base.ts'
import { tellBooking } from './alerts.ts'
import { answerTime, getBooking, partyOf, shareOf, type Booking } from './bookings.ts'
import { record } from './history.ts'
import { queue } from './messages.ts'
import { requireStaff } from './venues.ts'

/** Minutes: for whoever books to pay the first share, for the friends after that, and once more when a share did not arrive. */
export const HOLD = { first: 10, friends: 60, again: 30 }
export const WAYS = ['cliq', 'online'] as const
export type Way = (typeof WAYS)[number]
export interface Share { id: number; name: string; people: number; amount_minor: number; method: Way; state: 'sent' | 'in' | 'gone' | 'back'; /** Paid by whoever booked. */ own: boolean; key: string }
/** What a booking says about its pool. `in` and `sent` count people. */
export interface Pool { id: number; token: string; people: number; sum: number; done: boolean; in: number; sent: number }

type Of = Pick<Booking, 'status' | 'pool'>
/** The friends are still paying. Until that is over nobody moves the booking or changes its price. */
export const collecting = (b: Of) => !!b.pool && !b.pool.done && b.status === 'pending'
/** How many people have not paid and have not said so either. */
export const missing = (p: Pick<Pool, 'people' | 'in' | 'sent'>) => Math.max(0, p.people - p.in - p.sent)
export const poolPage = (token: string) => `/pay/${token}`
export const sharesIn = (db: Q, poolId: number) => db.all<Share>(`select * from pool_shares where pool_id=$1 order by id`, [poolId])
const active = (s: Share) => s.state === 'in' || s.state === 'sent'
/** What so many of the people who are missing pay. The last one always makes the sum exact. */
export function priceOf(p: Pick<Pool, 'people' | 'sum'>, shares: Share[], currency: string, count = 1) {
  const on = shares.filter(active), left = p.people - on.reduce((n, s) => n + s.people, 0), from = on.reduce((n, s) => n + s.amount_minor, 0)
  let paid = from
  for (let n = 0; n < Math.min(count, left); n++) paid += shareOf({ price_minor: p.sum, paid_minor: paid, currency }, left - n)
  return paid - from
}

/** Holds these courts, booked a moment ago in the same transaction, until the shares are in. */
export async function startPool(q: Q, bookings: number[], people: number, sum: number) {
  const id = (await q.one(`insert into pools (token, people, sum_minor) values ($1,$2,$3) returning id`, [secret(18), people, sum]))!.id as number
  await q.all(`update bookings set pool_id=$2 where id = any($1::bigint[])`, [bookings, id])
}
export async function poolBookings(db: Db, token: string) {
  const one = await db.one<{ id: number }>(`select b.id from bookings b join pools p on p.id=b.pool_id where p.token=$1 order by b.id limit 1`, [token]), b = one && await getBooking(db, one.id)
  if (!b) throw new AppError('err_not_found', 404)
  return partyOf(db, b)
}
/** The pool, and its bookings as they are now, for whoever changes something. Everybody else waits. */
async function locked(q: Q, id: number) {
  const p = await q.one<{ id: number; people: number; sum: number; done: boolean }>(`select id, people, sum_minor sum, done_at is not null done from pools where id=$1 for update`, [id])
  if (!p) throw new AppError('err_not_found', 404)
  const list = await q.all<{ id: number; status: string; price_minor: number; expires_at: Date | null; starts: Date; venue_id: number; court: string; currency: string; pay_to: string }>(
    `select b.id, b.status, b.price_minor, b.expires_at, lower(b.during) starts, c.venue_id, c.name court, y.currency, v.pay_to from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where b.pool_id=$1 order by b.id for update of b`, [id])
  if (!list.length) throw new AppError('err_not_found', 404)
  return { p, list }
}
/** Somebody pays, or says that they sent it. `online` is only practice so far, and closed where practice is not allowed. */
export async function payShare(db: Db, token: string, i: { name?: string; way: string; /** Everybody who is missing, not only one. */ all?: boolean; /** It is whoever booked. */ own?: boolean; /** The amount on the button. */ seen: number; /** What the browser that paid before brings. */ key?: string; practice?: boolean }, now = new Date()) {
  const name = clip(i.name, 40), way = i.way as Way
  if (!name) throw new AppError('err_name')
  if (!WAYS.includes(way) || (way === 'online' && !i.practice)) throw new AppError('err_input')
  const [first] = await poolBookings(db, token)
  return db.tx(async (q) => {
    const { p, list } = await locked(q, first!.pool!.id), shares = await sharesIn(q, p.id), left = p.people - shares.filter(active).reduce((n, s) => n + s.people, 0)
    if (p.done || list.some((b) => b.status !== 'pending' || !b.expires_at || b.expires_at <= now)) throw new AppError('err_pool_over', 409)
    if (left < 1) throw new AppError('err_pool_full', 409)
    // A second press of the same person pays nothing twice. Paying for the others is a press of its own.
    if (!i.all && shares.some((s) => active(s) && (i.own ? s.own : !!i.key && s.key === sha256(i.key)))) throw new AppError('err_pool_paid', 409)
    if (way === 'cliq' && !list[0]!.pay_to) throw new AppError('err_input')
    const people = i.all ? left : 1, amount = priceOf(p, shares, list[0]!.currency, people), key = secret(18)
    if (amount !== i.seen) throw new AppError('err_pool_moved', 409)
    if (amount > 0) await q.all(`insert into pool_shares (pool_id, name, people, amount_minor, method, state, own, key) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [p.id, name, people, amount, way, way === 'online' ? 'in' : 'sent', !!i.own, sha256(key)])
    await goOn(q, p.id, now, !shares.length)
    return key
  })
}
/** The venue says what became of a share: it arrived, it did not, or it was given back after the court was let go. */
export async function markShare(db: Db, user: User, bookingId: number, shareId: number, to: string, now = new Date()) {
  const b = await getBooking(db, bookingId)
  if (!b?.pool) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  await db.tx(async (q) => {
    const { p, list } = await locked(q, b.pool!.id), s = (await sharesIn(q, p.id)).find((k) => k.id === shareId)
    if (!s || s.method !== 'cliq') throw new AppError('err_not_found', 404)
    const open = list.every((k) => k.status === 'pending' && !!k.expires_at && k.expires_at > now)
    const may = p.done ? [] : open ? { sent: ['in', 'gone'], in: ['sent'], gone: [], back: [] }[s.state] : { sent: ['back', 'gone'], in: ['back'], gone: [], back: [] }[s.state]
    if (!(may as string[]).includes(to)) throw new AppError('err_status', 409)
    await q.all(`update pool_shares set state=$2 where id=$1`, [s.id, to])
    await record(q, b.venue_id, user, ({ in: 'share_in', gone: 'share_gone', sent: 'share_undone', back: 'share_back' } as const)[to as 'in'], { booking: list[0]!.id, court: list[0]!.court, amount: s.amount_minor, name: s.name })
    if (open) await goOn(q, p.id, now, false, to === 'gone')
  })
}
/** After every change: confirms the booking when all is there, and otherwise says how long the court is held. */
async function goOn(q: Q, id: number, now: Date, first: boolean, again = false) {
  const { p, list } = await locked(q, id), shares = (await sharesIn(q, id)).filter(active), ids = list.map((b) => b.id), count = (s: Share[]) => s.reduce((n, k) => n + k.people, 0)
  if (count(shares.filter((s) => s.state === 'in')) >= p.people) return finish(q, id, list, shares, p.people)
  const start = Math.min(...list.map((b) => +b.starts)), hold = (minutes: number) => q.all(`update bookings set expires_at=$2 where id = any($1::bigint[])`, [ids, new Date(Math.min(+now + minutes * 60_000, start))])
  if (count(shares) >= p.people) {
    // Everybody has sent it. Now the venue needs time to look, as it does for a request, and never less than was left.
    const by = await answerTime(q, ids, now)
    await q.all(`update bookings set expires_at=greatest(expires_at, $2::timestamptz) where id = any($1::bigint[])`, [ids, by])
    if (!(await q.one(`select 1 from alerts where booking_id=$1 and kind='pool_check' and created_at > now() - interval '10 minutes'`, [ids[0]]))) await tellBooking(q, ids[0]!, 'venue', 'pool_check')
  } else if (first) await hold(HOLD.friends)
  else if (again) await hold(HOLD.again)
}
/** Everything is in: the booking stands, and the shares become payments, each with its own line. */
async function finish(q: Q, id: number, list: { id: number; price_minor: number; venue_id: number; court: string }[], shares: Share[], people: number) {
  await q.all(`update pools set done_at=now() where id=$1`, [id])
  const one = list.length === 1, open = list.map((b) => ({ id: b.id, left: b.price_minor }))
  for (const s of shares) {
    let rest = s.amount_minor
    for (const b of open) {
      const part = Math.min(rest, b.left)
      if (part > 0) await q.all(`insert into payments (booking_id, amount_minor, method, share, people) values ($1,$2,$3,$4,$5)`, [b.id, part, s.method, one, one ? s.people : 1])
      b.left -= part; rest -= part
    }
  }
  for (const b of list) {
    await q.all(`update bookings set status='confirmed', expires_at=null, paid_minor=price_minor, split_n=$2 where id=$1`, [b.id, one ? people : null])
    await record(q, b.venue_id, 'system', 'pool_paid', { booking: b.id, court: b.court, amount: b.price_minor, people })
    await tellBooking(q, b.id, 'venue', 'booked'); await tellBooking(q, b.id, 'player', 'pool_done')
    await queue(q, b.id, 'v_booked'); await queue(q, b.id, 'booked')
  }
}
/** One court of a pool is called off while friends still pay, so all of it is. */
export async function endPool(q: Q, b: Pick<Booking, 'pool'>, status: 'cancelled' | 'declined') {
  if (!b.pool || b.pool.done) return
  await q.all(`update bookings set status=$2, expires_at=null where pool_id=$1 and status='pending'`, [b.pool.id, status])
}
/** The venue has money of friends whose court was let go, or may have it. */
export async function tellBack(q: Q, poolId: number) {
  const r = await q.one<{ id: number | null }>(`select min(b.id) id from bookings b where b.pool_id=$1 and exists (select 1 from pool_shares s where s.pool_id=$1 and s.method='cliq' and s.state in ('sent','in'))`, [poolId])
  if (r?.id) await tellBooking(q, r.id, 'venue', 'pool_back')
}
/** What was paid online goes back by itself when a booking is called off. Money that the venue took itself stays its own to give back. */
export async function returnOnline(q: Q, id: number) {
  const b = await q.one(`select b.id, b.paid_minor, c.venue_id, c.name court, (select coalesce(sum(amount_minor),0)::int from payments where booking_id=b.id and method='online') online from bookings b join courts c on c.id=b.court_id where b.id=$1 for update of b`, [id])
  const minor = b ? Math.min(b.online, b.paid_minor) : 0
  if (minor <= 0) return
  await q.all(`insert into payments (booking_id, amount_minor, method) values ($1,$2,'online')`, [id, -minor])
  await q.all(`update bookings set paid_minor=paid_minor-$2 where id=$1`, [id, minor])
  await record(q, b!.venue_id, 'system', 'refunded', { booking: id, court: b!.court, amount: minor, method: 'online' })
}
/** People for a sport that is usually played by so many. */
export const usualPeople = (sport: string, side: number | null) => Math.min(20, side ? side * 2 : ({ soccer: 10, basketball: 10, volleyball: 12, rugby: 14, cricket: 12 } as Record<string, number>)[sport] ?? 4)
export const wantPeople = (n: unknown) => intIn(n, 2, 20)
