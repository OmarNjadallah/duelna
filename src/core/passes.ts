/** What a venue sells ahead: packages of games paid upfront, and memberships with a lower price. The venue takes the money itself. docs/how-it-works.md "Packages and memberships". */
import type { Db, Q } from '../db.ts'
import { AppError, addDays, clip, intIn, localDate, normalPhone, parseMoney, today, type User } from './base.ts'
import { METHODS, courtPrice, getBooking, priceFor, reprice, type Booking } from './bookings.ts'
import { record } from './history.ts'
import { courts, requireStaff, type Court, type Venue } from './venues.ts'

export type Kind = 'package' | 'membership'
export interface Plan { id: number; venue_id: number; kind: Kind; name: string; price_minor: number; games: number | null; minutes: number; off_percent: number | null; months: number; /** Empty means every sport. */ sport: string | null; lessons: boolean }
export interface Pass {
  id: number; venue_id: number; plan_id: number | null; kind: Kind; name: string; customer_name: string; phone: string; price_minor: number; games: number | null; minutes: number; off_percent: number | null; sport: string | null; lessons: boolean; /** Given by a loyalty card, not sold. */ gift: boolean
  starts_on: string; ends_on: string; created_at: Date; /** Games used so far. */ used: number; /** Games that are left, for a package. */ left: number; /** Money that came in for it, without what went back. */ paid: number; paid_by: string | null
}
/** The lengths one game of a package can have. */
export const GAME_LENGTHS = [60, 90, 120]
export const MONTHS = [1, 2, 3, 6, 12]
/** So many days before its end somebody is asked to renew. */
export const SOON = 14
const UNDO = '12 hours'
const PLAN = `select id, venue_id, kind, name, price_minor, games, minutes, off_percent, months, sport, lessons from plans`
const PASS = `select s.id, s.venue_id, s.plan_id, s.kind, s.name, s.customer_name, s.phone, s.price_minor, s.games, s.minutes, s.off_percent, s.sport, s.lessons, s.gift, s.starts_on::text starts_on, s.ends_on::text ends_on, s.created_at,
    n.used, greatest(0, coalesce(s.games,0) - n.used)::int "left", coalesce((select sum(amount_minor) from pass_payments where pass_id=s.id),0)::int paid, (select method from pass_payments where pass_id=s.id order by id limit 1) paid_by
  from passes s cross join lateral (select coalesce(sum(games),0)::int used from pass_uses where pass_id=s.id and undone_at is null) n`

/** The last day of something that starts on a day and holds for so many months. The 31st ends with a shorter month. */
export function endOf(from: string, months: number) {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number], last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return addDays(new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10), d > last ? 0 : -1)
}
/** How many games of a package a booking takes. */
export const gamesFor = (minutes: number, length: number) => Math.ceil(minutes / length)
/** What a member pays, in coins that exist. */
export const memberPriceOf = (minor: number, percent: number, currency: string) => { const coin = Math.max(1, Math.round(parseMoney(1, currency) / 20)); return Math.min(minor, Math.round((minor * (100 - percent)) / 100 / coin) * coin) }

// ---- What the venue sells ----

/** What one game usually costs, to work out a price ahead: `c|sport|minutes` on a court, `l|sport|minutes` with a coach, `m|sport` whatever its length. No sport means any. */
export type Usual = Record<string, number>
/** The price most customers paid in the last 90 days, before any discount. Where hardly anybody played it is the highest price of the day, so that a discount never comes out bigger than it was meant. */
export async function usualPrices(db: Q, venue: Pick<Venue, 'id'>, all: Court[], teachers: { price_minor: number }[]): Promise<Usual> {
  const rows = await db.all<{ sport: string; minutes: number; price: number; n: number }>(`select c.sport, (extract(epoch from upper(b.during)-lower(b.during))/60)::int minutes, coalesce(b.first_price_minor, b.price_minor) price, count(*)::int n from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.kind='booking' and b.coach_id is null and b.party is null and b.status in ('confirmed','completed') and b.price_minor > 0 and lower(b.during) > now() - interval '90 days' group by 1,2,3`, [venue.id]), out: Usual = {}
  const most = (l: typeof rows) => { const by = new Map<number, number>(); for (const r of l) by.set(r.price, (by.get(r.price) ?? 0) + r.n); return l.reduce((n, r) => n + r.n, 0) < 5 ? undefined : [...by].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0] }
  const top = (l: Court[], minutes: number) => Math.max(0, ...l.flatMap((c) => { const from: number[] = []; for (let m = c.open_min; m + minutes <= c.close_min; m += 60) from.push(priceFor(c, m, minutes)); return from }))
  const coach = [...teachers].sort((a, b) => a.price_minor - b.price_minor)[Math.floor(teachers.length / 2)]?.price_minor ?? 0
  for (const sport of ['', ...new Set(all.map((c) => c.sport))]) { const on = all.filter((c) => !sport || c.sport === sport), of = rows.filter((r) => !sport || r.sport === sport)
    for (const minutes of GAME_LENGTHS) { out[`c|${sport}|${minutes}`] = most(of.filter((r) => r.minutes === minutes)) ?? top(on, minutes); out[`l|${sport}|${minutes}`] = Math.round((coach * minutes) / 60) }
    out[`m|${sport}`] = most(of) ?? top(on, 60) }
  return out
}

export async function plans(db: Q, user: User, venue: Pick<Venue, 'id'>) {
  await requireStaff(db, user, venue.id)
  return db.all<Plan>(`${PLAN} where venue_id=$1 and closed_at is null order by kind desc, lessons, price_minor, id`, [venue.id])
}
export async function savePlan(db: Db, user: User, venue: Venue, i: { id?: number; kind: string; name?: string; price_minor: number; games?: unknown; minutes?: unknown; off?: unknown; months?: unknown; sport?: string; lessons?: boolean }) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  const kind = i.kind === 'membership' ? 'membership' : 'package', name = clip(i.name, 60)
  if (name.length < 2) throw new AppError('err_name')
  if (!Number.isInteger(i.price_minor) || i.price_minor < 0) throw new AppError('err_money')
  const pack = kind === 'package', sports = new Set((await courts(db, venue.id)).map((c) => c.sport)), sport = i.sport && sports.has(i.sport) ? i.sport : null
  const row = [name, i.price_minor, pack ? intIn(i.games, 1, 500) : null, pack ? intIn(i.minutes ?? 60, 30, 480) : 60, pack ? null : intIn(i.off, 1, 100), intIn(i.months ?? 3, 1, 24), sport, pack && !!i.lessons]
  return db.tx(async (q) => {
    const id = i.id
      ? (await q.one<{ id: number }>(`update plans set name=$3, price_minor=$4, games=$5, minutes=$6, off_percent=$7, months=$8, sport=$9, lessons=$10 where id=$1 and venue_id=$2 and kind=$11 and closed_at is null returning id`, [i.id, venue.id, ...row, kind]))?.id
      : (await q.one<{ id: number }>(`insert into plans (venue_id, name, price_minor, games, minutes, off_percent, months, sport, lessons, kind) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [venue.id, ...row, kind]))!.id
    if (!id) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, i.id ? 'plan' : 'plan_added', { name, price: i.price_minor })
    return id
  })
}
/** Not sold any more, or sold again. Whoever holds one keeps it. */
export async function closePlan(db: Db, user: User, venue: Venue, id: number, open = false) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const p = await q.one(`update plans set closed_at=case when $3 then null else now() end where id=$1 and venue_id=$2 and (closed_at is not null)=$3 returning name`, [id, venue.id, open])
    if (!p) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, open ? 'plan_added' : 'plan_off', { name: p.name })
  })
}

// ---- Selling one ----

/** Sells one to a customer. The money is with the venue already. With `booking`, that game is the first it pays for. */
export async function sell(db: Db, user: User, venue: Venue, i: { plan: number; name?: string; phone?: string; method: string; booking?: number }) {
  await requireStaff(db, user, venue.id)
  if (!METHODS.includes(i.method as any) || (user.desk && !['cash', 'cliq', 'card'].includes(i.method))) throw new AppError('err_money')
  const name = clip(i.name, 60), phone = normalPhone(i.phone ?? '', venue.dial)
  if (name.length < 2) throw new AppError('err_name')
  return db.tx(async (q) => {
    // One sale at a time for a venue, so a second press is seen, and a renewal finds the end of the one before.
    await q.one(`select id from venues where id=$1 for no key update`, [venue.id])
    const p = await q.one<Plan>(`${PLAN} where id=$1 and venue_id=$2 and closed_at is null`, [i.plan, venue.id])
    if (!p) throw new AppError('err_not_found', 404)
    if (await q.one(`select 1 from passes where venue_id=$1 and plan_id=$2 and phone=$3 and cancelled_at is null and created_at > now() - interval '30 seconds'`, [venue.id, p.id, phone])) throw new AppError('err_pass_twice', 409)
    const T = today(venue.tz)
    // A membership that still runs is followed by the next one. Two packages can be used side by side.
    const runs = p.kind === 'membership' ? (await q.one<{ day: string | null }>(`select max(ends_on)::text as day from passes where venue_id=$1 and phone=$2 and kind='membership' and name=$4 and cancelled_at is null and ends_on >= $3`, [venue.id, phone, T, p.name]))?.day : null
    const from = runs ? addDays(runs, 1) : T
    const id = (await q.one<{ id: number }>(`insert into passes (venue_id, plan_id, kind, name, customer_name, phone, price_minor, games, minutes, off_percent, sport, lessons, starts_on, ends_on, sold_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [venue.id, p.id, p.kind, p.name, name, phone, p.price_minor, p.games, p.minutes, p.off_percent, p.sport, p.lessons, from, endOf(from, p.months), user.desk ? null : user.id]))!.id
    if (p.price_minor) await q.all(`insert into pass_payments (pass_id, amount_minor, method, taken_by) values ($1,$2,$3,$4)`, [id, p.price_minor, i.method, user.desk ? null : user.id])
    await record(q, venue.id, user, 'pass_sold', { name: p.name, holder: name, amount: p.price_minor, method: i.method, pass: id })
    if (i.booking) { if (p.kind === 'package') await use(q, user, i.booking, id); else await lower(q, user, i.booking) }
    return id
  })
}
const mine = async (q: Q, venue: Pick<Venue, 'id'>, id: number) => {
  if (!(await q.one(`select id from passes where id=$1 and venue_id=$2 and cancelled_at is null for update`, [id, venue.id]))) throw new AppError('err_not_found', 404)
  return (await q.one<Pass>(`${PASS} where s.id=$1`, [id]))!
}
/** A sale by mistake: taken back on the same day, as long as no game was used. */
export const canUnsell = (p: Pick<Pass, 'created_at' | 'used'>, now = new Date()) => !p.used && +now - +p.created_at < 12 * 36e5
export async function unsell(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const p = await mine(q, venue, id)
    if (!canUnsell(p)) throw new AppError('err_status', 409)
    // The counter takes back its own sales only.
    if (user.desk && !(await q.one(`select 1 from history where venue_id=$1 and via='desk' and action='pass_sold' and (data->>'pass')::bigint=$2`, [venue.id, id]))) throw new AppError('err_status', 409)
    await q.all(`update passes set cancelled_at=now() where id=$1`, [id])
    if (p.paid > 0) await q.all(`insert into pass_payments (pass_id, amount_minor, method, taken_by) values ($1,$2,$3,$4)`, [id, -p.paid, p.paid_by, user.desk ? null : user.id])
    await record(q, venue.id, user, 'pass_undone', { name: p.name, holder: p.customer_name, amount: p.paid, pass: id })
  })
}
/** What is fair to give back: the part that wasn't used. */
export function fairRefund(p: Pass, currency: string, T: string) {
  const unit = parseMoney(1, currency), days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5, whole = days(p.starts_on, p.ends_on) + 1
  const part = p.kind === 'package' ? p.left / p.games! : Math.min(1, Math.max(0, days(T, p.ends_on)) / whole)
  return Math.max(0, Math.min(p.paid, Math.round((p.paid * part) / unit) * unit))
}
/** Ends one early, with what the venue gave back for it. Games that were booked with it stay booked and paid. */
export async function endPass(db: Db, user: User, venue: Venue, id: number, back: { minor: number; method?: string }) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const p = await mine(q, venue, id)
    if (!Number.isInteger(back.minor) || back.minor < 0) throw new AppError('err_money')
    if (back.minor > p.paid) throw new AppError('err_refund')
    if (back.minor && !METHODS.includes(back.method as any)) throw new AppError('err_money')
    await q.all(`update passes set cancelled_at=now() where id=$1`, [id])
    if (back.minor) await q.all(`insert into pass_payments (pass_id, amount_minor, method, taken_by) values ($1,$2,$3,$4)`, [id, -back.minor, back.method, user.id])
    await record(q, venue.id, user, 'pass_ended', { name: p.name, holder: p.customer_name, amount: back.minor, ...(back.minor ? { method: back.method } : {}), pass: id })
  })
}

// ---- Who holds one ----

/** Still good: not over, and with games left. */
const LIVE = `s.cancelled_at is null and s.ends_on >= $2 and (s.games is null or s.games > n.used)`
export type Holding = Pass & { /** It ends soon, or its last game is near. */ soon: boolean; /** Their newest booking here, which leads to their page. */ ref: number | null }
/** Everybody with a package or a membership, those to ask about the next one first. `over` are the ones that ended in the last months. */
export async function holders(db: Db, user: User, venue: Venue, f: { q?: string } = {}) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  const T = today(venue.tz), find = clip(f.q, 60).toLowerCase(), digits = find.replace(/\D/g, '')
  const rows = await db.all<Pass & { live: boolean; ref: number | null; next: boolean }>(`select x.*, (select max(b.id) from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.customer_phone=x.phone and b.kind='booking') ref,
      exists (select 1 from passes o where o.venue_id=$1 and o.phone=x.phone and o.kind=x.kind and o.id > x.id and o.cancelled_at is null and o.ends_on >= $2) as next
    from (${PASS.replace('n.used,', `(${LIVE}) live, n.used,`)} where s.venue_id=$1 and not s.gift and s.cancelled_at is null and s.ends_on > $2::date - 60) x order by ends_on, id`, [venue.id, T])
  const hit = rows.filter((r) => !find || r.customer_name.toLowerCase().includes(find) || (digits.length > 2 && r.phone.includes(digits)))
  const soon = (r: (typeof rows)[number]) => r.live && !r.next && (r.ends_on <= addDays(T, SOON) || (r.kind === 'package' && r.left <= Math.max(1, Math.floor(r.games! / 5))))
  const all = hit.map((r) => ({ ...r, soon: soon(r) }))
  return { live: all.filter((r) => r.live).sort((a, b) => +b.soon - +a.soon), over: all.filter((r) => !r.live && !r.next).reverse(), count: rows.filter((r) => r.live).length, soon: rows.filter(soon).length }
}
/** What this number holds here now, the one that ends first on top. */
export const passesOf = (q: Q, venueId: number, phone: string, day: string) => q.all<Pass>(`${PASS} where s.venue_id=$1 and ${LIVE} and s.phone=$3 order by s.gift desc, s.ends_on, s.id`, [venueId, day, phone])
/** What an account holds at any venue. Only for a number that was proven. */
export const myPasses = (db: Db, user: Pick<User, 'id'>) => db.all<Pass & { slug: string; name_en: string; name_ar: string | null; tz: string; currency: string }>(`select x.*, v.slug, v.name_en, v.name_ar, y.tz, y.currency from (${PASS} where s.phone=(select phone from users where id=$1 and phone_checked_at is not null) and s.cancelled_at is null and s.ends_on >= current_date - 1 and (s.games is null or s.games > n.used)) x
  join venues v on v.id=x.venue_id join cities y on y.id=v.city_id where v.status <> 'hidden' order by x.ends_on, x.id`, [user.id])

/** What somebody with a proven number can use for a booking they are about to make: enough games for every court of it, or a lower price. */
export async function ownOffer(db: Q, user: Pick<User, 'id'> | undefined, venueId: number, f: For, courts = 1) {
  const phone = user && (await db.one<{ phone: string }>(`select phone from users where id=$1 and phone_checked_at is not null`, [user.id]))?.phone
  if (!phone) return {}
  const list = await passesOf(db, venueId, phone, f.day), pack = list.find((p) => p.kind === 'package' && suits(p, f) && p.left >= gamesFor(f.minutes, p.minutes) * courts), percent = memberFor(list, f)?.off_percent ?? 0
  return { pack: pack && { id: pack.id, name: pack.name, gift: pack.gift, after: pack.left - gamesFor(f.minutes, pack.minutes) * courts }, percent }
}

// ---- Using one ----

export interface For { sport: string; minutes: number; /** The day of the game. */ day: string; lesson?: boolean }
const suits = (p: Pass, f: For) => p.starts_on <= f.day && p.ends_on >= f.day && (!p.sport || p.sport === f.sport) && p.lessons === !!f.lesson
/** The package that pays for a game, the one that ends first. */
export const packFor = (list: Pass[], f: For) => list.find((p) => p.kind === 'package' && suits(p, f) && p.left >= gamesFor(f.minutes, p.minutes))
/** The best membership for a game. Lessons keep their price. */
export const memberFor = (list: Pass[], f: For) => f.lesson ? undefined : list.filter((p) => p.kind === 'membership' && suits(p, f)).sort((a, b) => b.off_percent! - a.off_percent!)[0]
const of = (b: Pick<Booking, 'sport' | 'starts' | 'ends' | 'tz' | 'coach_id'>): For => ({ sport: b.sport, minutes: (+b.ends - +b.starts) / 60_000, day: localDate(b.starts, b.tz), lesson: !!b.coach_id })
/** A membership can still make this booking cheaper: nothing was paid or taken off yet. */
const canLower = (b: Pick<Booking, 'price_minor' | 'shop_minor' | 'paid_minor' | 'first_price_minor'>) => courtPrice(b) > 0 && !b.paid_minor && b.first_price_minor === null
/** What the holder of this booking's number can use for it now. */
export async function offers(q: Q, b: Booking) {
  if (b.kind !== 'booking' || !b.customer_phone || !['confirmed', 'completed'].includes(b.status) || !courtLeft(b) || b.pass_minor) return {}
  const list = await passesOf(q, b.venue_id, b.customer_phone, localDate(b.starts, b.tz)), f = of(b), pack = packFor(list, f), member = canLower(b) ? memberFor(list, f) : undefined, court = courtPrice(b)
  return { pack: pack && { ...pack, takes: gamesFor(f.minutes, pack.minutes) }, member: member && memberPriceOf(court, member.off_percent!, b.currency) < court ? { ...member, price: memberPriceOf(court, member.off_percent!, b.currency) } : undefined }
}
/** What is still to pay for the court. A package never pays for items. */
const courtLeft = (b: Pick<Booking, 'price_minor' | 'shop_minor' | 'paid_minor'>) => Math.max(0, courtPrice(b) - b.paid_minor)
/** Pays what is left of the court with games of a package. No money moves: that came in when it was sold. */
async function use(q: Q, by: User | 'guest', bookingId: number, passId: number) {
  await q.one(`select id from bookings where id=$1 for update`, [bookingId])
  const b = await getBooking(q, bookingId)
  if (!b) throw new AppError('err_not_found', 404)
  const p = await mine(q, { id: b.venue_id }, passId), f = of(b), left = courtLeft(b)
  if (b.kind !== 'booking' || !['pending', 'confirmed', 'completed'].includes(b.status) || !left || b.pass_minor || b.pool_id) throw new AppError('err_status', 409)
  if (p.phone !== b.customer_phone) throw new AppError('err_pass_other', 409)
  if (p.kind !== 'package' || !suits(p, f)) throw new AppError('err_pass_not', 409)
  const games = gamesFor(f.minutes, p.minutes)
  if (games > p.left) throw new AppError('err_pass_empty', 409)
  const pay = (await q.one<{ id: number }>(`insert into payments (booking_id, amount_minor, method, taken_by) values ($1,$2,'pass',$3) returning id`, [bookingId, left, by === 'guest' || by.desk ? null : by.id]))!.id
  await q.all(`insert into pass_uses (pass_id, booking_id, payment_id, games) values ($1,$2,$3,$4)`, [passId, bookingId, pay, games])
  await q.all(`update bookings set paid_minor=paid_minor+$2, split_n=null where id=$1`, [bookingId, left])
  await record(q, b.venue_id, by, 'pass_used', { booking: bookingId, court: b.court, name: p.name, games_left: p.left - games })
}
/** For the venue: the package this booking's number holds. */
export async function usePass(db: Db, user: User, bookingId: number, passId: number) {
  const b = await getBooking(db, bookingId)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  await db.tx((q) => use(q, user, bookingId, passId))
}
/** For whoever just booked with an account: its number has to be proven, because the number says whose package it is. */
export async function useOwn(q: Q, user: User, bookingId: number, passId: number) {
  if (!(await q.one(`select 1 from bookings b join users u on u.id=b.user_id where b.id=$1 and u.id=$2 and u.phone_checked_at is not null and u.phone=b.customer_phone`, [bookingId, user.id]))) throw new AppError('err_not_found', 404)
  await use(q, user, bookingId, passId)
}
/** The game goes back into the package, and the booking is open again. */
export async function giveBack(q: Q, user: User, b: Pick<Booking, 'id' | 'venue_id' | 'court'>) {
  const u = await q.one<{ id: number; payment_id: number; amount_minor: number; name: string }>(`select x.id, x.payment_id, p.amount_minor, s.name from pass_uses x join payments p on p.id=x.payment_id join passes s on s.id=x.pass_id where x.booking_id=$1 and x.undone_at is null`, [b.id])
  if (!u) throw new AppError('err_status', 409)
  await q.all(`update pass_uses set undone_at=now() where id=$1`, [u.id])
  await q.all(`insert into payments (booking_id, amount_minor, method, taken_by, undoes) values ($1,$2,'pass',$3,$4)`, [b.id, -u.amount_minor, user.desk ? null : user.id, u.payment_id])
  await q.all(`update bookings set paid_minor=paid_minor-$2 where id=$1`, [b.id, u.amount_minor])
  await record(q, b.venue_id, user, 'pass_back', { booking: b.id, court: b.court, name: u.name })
}
async function lower(q: Q, user: User, bookingId: number) {
  await q.one(`select id from bookings where id=$1 for update`, [bookingId])
  const b = await getBooking(q, bookingId)
  if (!b) throw new AppError('err_not_found', 404)
  const { member } = await offers(q, b)
  if (!member) throw new AppError('err_pass_not', 409)
  await reprice(q, user, b, courtPrice(b), member.price, true)
}
/** Gives a booking the price of its holder's membership. */
export async function toMemberPrice(db: Db, user: User, bookingId: number) {
  const b = await getBooking(db, bookingId)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  await db.tx((q) => lower(q, user, bookingId))
}
/** What a member with this number pays less for a game, in percent. */
export async function percentOff(q: Q, venueId: number, phone: string | null | undefined, f: For) { return phone ? memberFor(await passesOf(q, venueId, phone, f.day), f)?.off_percent ?? 0 : 0 }
