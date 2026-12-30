/** What a venue sells next to its courts, and what customers add to a booking. It is paid at the venue together with the court: `price_minor` of a booking is everything it costs, and `shop_minor` the part for items. */
import type { Db, Q } from '../db.ts'
import { AppError, clip, intIn, type User } from './base.ts'
import { tellBooking } from './alerts.ts'
import { record } from './history.ts'
import { requireStaff, type Venue } from './venues.ts'

export const ITEM_KINDS = ['water', 'drink', 'coffee', 'snack', 'balls', 'racket', 'towel', 'bibs', 'other'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]
export interface Item { id: number; venue_id: number; kind: ItemKind; /** Its own name. Without one it is called what its kind is called, in the language of whoever looks. */ name: string | null; price_minor: number; sold_out: boolean; closed_at: Date | null }
/** One line of what was added to a booking. */
export interface Line { id: number; kind: ItemKind; name: string | null; price: number; qty: number }
/** How many of one thing. */
export const MOST = 20
/** How many things a venue can list. A longer list is no longer read while booking. */
export const MOST_ITEMS = 24
const ITEM = `select id, venue_id, kind, name, price_minor, sold_out, closed_at from shop_items`

/** What customers can add now. */
export const menu = (q: Q, venueId: number) => q.all<Item>(`${ITEM} where venue_id=$1 and closed_at is null and not sold_out order by id`, [venueId])
/** What staff can add: also what is marked as sold out, because they see the shelf. */
export const shelf = (q: Q, venueId: number) => q.all<Item>(`${ITEM} where venue_id=$1 and closed_at is null order by id`, [venueId])
/** For the settings: everything on the list, and what was taken off it a moment ago. */
export async function items(q: Q, user: User, venue: Pick<Venue, 'id'>) {
  await requireStaff(q, user, venue.id)
  return q.all<Item>(`${ITEM} where venue_id=$1 and (closed_at is null or closed_at > now() - interval '1 hour') order by id`, [venue.id])
}

/** Adds an item, or gives it another name or price. What was added to bookings before keeps its price. */
export async function saveItem(db: Db, user: User, venue: Venue, i: { id?: number; kind?: string; name?: string; price_minor: number }) {
  await requireStaff(db, user, venue.id)
  const kind = ITEM_KINDS.find((k) => k === i.kind), name = clip(i.name, 40) || null
  if (!Number.isInteger(i.price_minor) || i.price_minor < 0) throw new AppError('err_money')
  if (!kind) throw new AppError('err_input')
  if (kind === 'other' && !name) throw new AppError('err_name')
  await db.tx(async (q) => {
    if (i.id) {
      const was = await q.one<Item>(`${ITEM} where id=$1 and venue_id=$2 and closed_at is null for update`, [i.id, venue.id])
      if (!was) throw new AppError('err_not_found', 404)
      if (was.kind === kind && was.name === name && was.price_minor === i.price_minor) return
      await q.all(`update shop_items set kind=$2, name=$3, price_minor=$4 where id=$1`, [i.id, kind, name, i.price_minor])
      return record(q, venue.id, user, 'shop_item', { kind, name, from: was.price_minor, to: i.price_minor })
    }
    await q.one(`select id from venues where id=$1 for no key update`, [venue.id])
    if ((await q.one(`select count(*)::int n from shop_items where venue_id=$1 and closed_at is null`, [venue.id]))!.n >= MOST_ITEMS) throw new AppError('err_shop_full')
    // A second press of the same button would put the same thing on the list twice.
    if (await q.one(`select 1 from shop_items where venue_id=$1 and closed_at is null and kind=$2 and name is not distinct from $3`, [venue.id, kind, name])) throw new AppError('err_shop_twice', 409)
    await q.all(`insert into shop_items (venue_id, kind, name, price_minor) values ($1,$2,$3,$4)`, [venue.id, kind, name, i.price_minor])
    await record(q, venue.id, user, 'shop_item_added', { kind, name, amount: i.price_minor })
  })
}
/** Sold out for now, back again, off the list, or on it again. Bookings that have it keep it. */
export async function setItem(db: Db, user: User, venue: Venue, id: number, to: 'out' | 'in' | 'close' | 'open') {
  await requireStaff(db, user, venue.id)
  const set = { out: `sold_out=true`, in: `sold_out=false`, close: `closed_at=now()`, open: `closed_at=null` }[to]
  await db.tx(async (q) => {
    const r = await q.one<Item>(`update shop_items set ${set} where id=$1 and venue_id=$2 and ${to === 'open' ? `closed_at > now() - interval '1 hour'` : 'closed_at is null'} returning kind, name`, [id, venue.id])
    if (!r) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, `shop_item_${to}`, { kind: r.kind, name: r.name })
  })
}

/** So many of an item, at the price the person was shown. */
export interface Want { id: number; qty: number; seen?: number }
/** What a form asks for: `item<number>` is how many, `cost<number>` the price it showed. */
export function wantsOf(f: Record<string, string>): Want[] {
  return Object.keys(f).flatMap((k) => { const m = /^item(\d{1,12})$/.exec(k), cost = f[`cost${m?.[1]}`] ?? ''; return m ? [{ id: Number(m[1]), qty: f[k]?.trim() ? intIn(f[k], 0, MOST) : 0, seen: /^\d{1,9}$/.test(cost) ? Number(cost) : undefined }] : [] })
}

/** Writes the items of a booking and makes its price follow. The booking is locked by whoever calls. Gives back what changed, or nothing. */
export async function putItems(q: Q, booking: { id: number; venue_id: number }, wants: Want[], /** Staff can also add what is marked as sold out. */ staff = false) {
  const had = await linesOf(q, booking.id), list = [...new Map(wants.map((w) => [w.id, w])).values()].filter((w) => w.qty !== (had.find((l) => l.id === w.id)?.qty ?? 0))
  if (!list.length) return
  const all = await q.all<Item>(`${ITEM} where venue_id=$1 and id = any($2::bigint[]) for share`, [booking.venue_id, list.map((w) => w.id)])
  let more = false
  for (const w of list) {
    const l = had.find((k) => k.id === w.id), i = all.find((k) => k.id === w.id), up = w.qty > (l?.qty ?? 0)
    if (!w.qty) { await q.all(`delete from booking_items where booking_id=$1 and item_id=$2`, [booking.id, w.id]); continue }
    if (up) {
      more = true
      if (!i || i.closed_at || (i.sold_out && !staff)) throw new AppError('err_shop_gone', 409)
      // Nobody pays another price than the one that was shown. More of the same costs what it cost before.
      if (!l && w.seen !== undefined && w.seen !== i.price_minor) throw new AppError('err_price_moved', 409)
    }
    if (l) await q.all(`update booking_items set qty=$3 where booking_id=$1 and item_id=$2`, [booking.id, w.id, w.qty])
    else await q.all(`insert into booking_items (booking_id, item_id, kind, name, price_minor, qty) values ($1,$2,$3,$4,$5,$6)`, [booking.id, w.id, i!.kind, i!.name, i!.price_minor, w.qty])
  }
  const now = await linesOf(q, booking.id), sum = sumOf(now), was = sumOf(had)
  await q.all(`update bookings set price_minor=price_minor-shop_minor+$2, first_price_minor=first_price_minor-shop_minor+$2, shop_minor=$2, items_given_at=case when $3 or $2=0 then null else items_given_at end where id=$1`, [booking.id, sum, more])
  return { lines: now, from: was, to: sum }
}
const linesOf = (q: Q, booking: number) => q.all<Line>(`select item_id id, kind, name, price_minor price, qty from booking_items where booking_id=$1 order by created_at, item_id`, [booking])
export const sumOf = (list: Pick<Line, 'price' | 'qty'>[]) => list.reduce((n, l) => n + l.price * l.qty, 0)

type Held = { id: number; venue_id: number; court: string; kind: string; status: string; starts: Date; ends: Date; price_minor: number; shop_minor: number; paid_minor: number; pass_minor: number; given: Date | null; pooling: boolean }
const hold = async (q: Q, id: number) => {
  const b = await q.one<Held>(`select b.id, c.venue_id, c.name court, b.kind, b.status, lower(b.during) starts, upper(b.during) ends, b.price_minor, b.shop_minor, b.paid_minor, b.items_given_at given, b.pool_id is not null and b.status='pending' pooling,
    coalesce((select p.amount_minor from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=b.id and x.undone_at is null),0) pass_minor from bookings b join courts c on c.id=b.court_id where b.id=$1 for update of b`, [id])
  if (!b) throw new AppError('err_not_found', 404)
  return b
}
/** Whoever booked can add and take away until the game starts, or until it was handed over. */
export const canOrder = (b: { kind: string; status: string; starts: Date; items_given_at?: Date | null; pool?: { done: boolean } | null }, now = new Date()) => b.kind === 'booking' && ['pending', 'confirmed'].includes(b.status) && b.starts > now && !b.items_given_at && !(b.pool && !b.pool.done && b.status === 'pending')
/** The customer changes the items of their own booking. Who they are was checked before. */
export async function orderOwn(db: Db, bookingId: number, by: User | 'guest', wants: Want[]) {
  await db.tx(async (q) => {
    const b = await hold(q, bookingId)
    if (!canOrder({ ...b, items_given_at: b.given, pool: b.pooling ? { done: false } : null })) throw new AppError('err_shop_late', 409)
    const r = await putItems(q, b, wants)
    if (!r) return
    // What was paid for already is taken back at the counter, where the money is.
    if (r.to < r.from && b.price_minor - r.from + r.to < b.paid_minor) throw new AppError('err_shop_paid', 409)
    await record(q, b.venue_id, by, 'shop_order', { booking: b.id, court: b.court, from: r.from, to: r.to })
    // Whoever changes their mind a few times is one piece of news.
    if (r.to > r.from && !(await q.one(`select 1 from alerts where booking_id=$1 and kind='shop_added' and read_at is null limit 1`, [b.id]))) await tellBooking(q, b.id, 'venue', 'shop_added')
  })
}
/** The venue adds or takes away, also while they play and after. */
export async function orderFor(db: Db, user: User, bookingId: number, wants: Want[]) {
  await db.tx(async (q) => {
    const b = await hold(q, bookingId)
    await requireStaff(q, user, b.venue_id)
    if (b.kind !== 'booking' || !['pending', 'confirmed', 'completed'].includes(b.status) || b.pooling) throw new AppError('err_status', 409)
    const r = await putItems(q, b, wants, true)
    if (r) await record(q, b.venue_id, user, 'shop_order', { booking: b.id, court: b.court, from: r.from, to: r.to })
  })
}
/** The items are with the customer, or that was a slip of the finger. */
export async function handOver(db: Db, user: User, bookingId: number, given: boolean) {
  await db.tx(async (q) => {
    const b = await hold(q, bookingId)
    await requireStaff(q, user, b.venue_id)
    if (!['confirmed', 'completed'].includes(b.status) || !(await q.one(`select 1 from booking_items where booking_id=$1 limit 1`, [b.id]))) throw new AppError('err_status', 409)
    if (!!b.given === given) return
    await q.all(`update bookings set items_given_at=case when $2 then now() end where id=$1`, [b.id, given])
    await record(q, b.venue_id, user, given ? 'shop_given' : 'shop_not_given', { booking: b.id, court: b.court })
  })
}
/** Of the money that came in for bookings between two moments, the part that was for items, court by court. Money pays for the court first, and a package only for the court. */
export async function shopIncome(q: Q, venueId: number, from: Date, to: Date) {
  return new Map((await q.all<{ court_id: number; n: number }>(`with paid as (select p.amount_minor, p.method, p.created_at, b.court_id, b.price_minor - b.shop_minor court, b.shop_minor shop, sum(p.amount_minor) over (partition by p.booking_id order by p.method = 'pass' desc, p.id) so_far
      from payments p join bookings b on b.id=p.booking_id join courts c on c.id=b.court_id where c.venue_id=$1 and b.shop_minor > 0 and b.status not in ('cancelled','declined','expired')
        and exists (select 1 from payments k where k.booking_id=b.id and k.created_at >= $2 and k.created_at < $3))
    select court_id, coalesce(sum(least(greatest(so_far - court, 0), shop) - least(greatest(so_far - amount_minor - court, 0), shop)), 0)::int n from paid where method <> 'pass' and created_at >= $2 and created_at < $3 group by 1`, [venueId, from, to])).map((r) => [r.court_id, r.n]))
}
