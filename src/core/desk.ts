/**
 * The front desk of a venue: a screen on the counter for somebody without an account.
 *
 * A manager makes a link. Opening it on a device and typing the PIN connects that device, which from then on holds a
 * secret of its own; the link is not needed there again. Everything a desk may do is in this file. The rest of the app
 * asks `requireStaff`, which knows a desk only for its own venue and only while its device is connected. The person
 * that stands for a desk is made here and never leaves this file, so no other page can be reached with one.
 */
import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import type { Db, Q } from '../db.ts'
import { AppError, DAY, addDays, at, clip, intIn, isDate, normalPhone, secret, sha256, today, type User } from './base.ts'
import { settle } from './accounts.ts'
import * as B from './bookings.ts'
import { coaches } from './coaches.ts'
import * as P from './passes.ts'
import { handOver, orderFor, shelf, type Want } from './shop.ts'
import { cardOf, codeAt, giveCard, ruleOf } from './loyalty.ts'
import { markShare } from './pools.ts'
import { cash, countCash, tookOut, undoCount, type Count } from './customers.ts'
import { dayOf } from './rules.ts'
import { CHEAPER, record } from './history.ts'
import { onDay } from './prices.ts'
import { courts, fits, getVenue, requireStaff, type Venue } from './venues.ts'

/** The days a desk sees: yesterday, because its courts can be open past midnight, and two weeks from today. */
export const DESK_DAYS = { back: 1, ahead: 14 }
export const DESK_LIMITS = { /** Wrong PINs before a pause. */ tries: 5, pauseMinutes: 15, /** Wrong PINs before the link stops. */ stop: 20, devices: 10, /** People with a phone of their own, in one venue. */ cashiers: 20, /** Days a cashier's link waits to be opened. */ linkDays: 7, /** Changes in a minute from one device. */ perMinute: 30, /** Bookings in an hour from all of a venue's desks. */ adds: 40, /** A device nobody uses is forgotten after so many days. */ idleDays: 30, /** Whoever took over at a shared counter is asked again after so many hours. */ shiftHours: 12, /** Wrong numbers before a cashier's link stops. */ numbers: 5 }

export interface Desk { id: number; name: string; /** Who is at the counter now: the owner of this phone, or whoever took over a shared device with their PIN. */ person: string; /** A cashier's own phone, or a desk opened from an account. */ own: boolean; /** Opened from this account, and open only while it is signed in here. */ user: number | null; /** A shared counter where nobody has taken over yet. It shows and does nothing until a cashier types their PIN, also after the last of them was removed. */ locked: boolean; venue: Venue; /** The cookie should be given again, so it lasts as long as the device does. */ renew: boolean }
export interface Device { id: number; name: string; created_at: Date; seen_at: Date }
/** How the front desk of a venue is set up, for its managers. */
export interface DeskState { link?: { token: string; pin: boolean; /** Too many wrong PINs. */ stopped: boolean }; /** A link of the old kind, which only answers requests. */ old: boolean; devices: Device[] }

/** How the key of an assistant's row begins. */
const ASSISTANT = 'assistant:'
/** On the counter for whoever stands there: nobody's phone, and opened from nobody's account. */
const SHARED = 'cashier_id is null and user_id is null'

const kdf = (pin: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pin, salt, 32, { N: 16_384, r: 8, p: 1 }, (e, k) => (e ? no(e) : ok(k))))
const hashPin = async (pin: string) => { const salt = randomBytes(16); return `${salt.toString('base64url')}.${(await kdf(pin, salt)).toString('base64url')}` }
const pinIs = async (pin: string, kept: string) => { const [salt, key] = kept.split('.').map((s) => Buffer.from(s, 'base64url')); return timingSafeEqual(await kdf(pin, salt!), key!) }
const digits = (s: unknown) => String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\s/g, '')
/** 4 to 6 numbers, and not the ones everybody tries first. */
export function readPin(raw: unknown) {
  const pin = digits(raw)
  if (!/^\d{4,6}$/.test(pin)) throw new AppError('err_pin_form')
  if (/^(\d)\1+$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin)) throw new AppError('err_pin_easy')
  return pin
}

// ---- What the managers do ----

export async function deskState(db: Db, user: User, venue: Venue): Promise<DeskState> {
  await requireStaff(db, user, venue.id)
  const l = await db.one(`select token, pin_hash is not null pin, tries from desk_links where venue_id=$1`, [venue.id])
  return {
    link: l && { token: l.token, pin: l.pin, stopped: l.tries >= DESK_LIMITS.stop }, old: !l && !!venue.desk_token,
    devices: await db.all<Device>(`select id, name, created_at, seen_at from desk_devices where venue_id=$1 and ${SHARED} and closed_at is null and expires_at > now() order by seen_at desc`, [venue.id]),
  }
}
/** The shared devices. A cashier's own phone is connected and disconnected with its cashier. */
const closeAll = (q: Q, venueId: number) => q.all(`update desk_devices set closed_at=now() where venue_id=$1 and ${SHARED} and closed_at is null`, [venueId])
/** A new link. The one before stops, of either kind, and every device has to connect again. */
export async function makeDeskLink(db: Db, user: User, venue: Venue, pin?: string) {
  await requireStaff(db, user, venue.id)
  const token = secret(24), hash = pin === undefined ? null : await hashPin(readPin(pin))
  await db.tx(async (q) => {
    // The same lock as removing a manager and connecting a device.
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    await requireStaff(q, user, venue.id)
    await q.all(`update venues set desk_token=null where id=$1`, [venue.id])
    await q.all(`insert into desk_links (venue_id, token, pin_hash, created_by) values ($1,$2,$3,$4)
      on conflict (venue_id) do update set token=$2, pin_hash=$3, created_by=$4, tries=0, tried_at=null, created_at=now()`, [venue.id, token, hash, user.id])
    await closeAll(q, venue.id)
    await record(q, venue.id, user, 'desk_on')
  })
  return token
}
export async function stopDesk(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const had = [await q.one(`delete from desk_links where venue_id=$1 returning 1`, [venue.id]), await q.one(`update venues set desk_token=null where id=$1 and desk_token is not null returning 1`, [venue.id])].some(Boolean)
    await closeAll(q, venue.id)
    if (had) await record(q, venue.id, user, 'desk_off')
  })
}
/** Disconnects one device, or every one of them. The link goes on working. */
export async function closeDevices(db: Db, user: User, venue: Venue, id?: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const gone = await q.all(`update desk_devices set closed_at=now() where venue_id=$1 and ${SHARED} and closed_at is null and ($2::bigint is null or id=$2) returning name`, [venue.id, id ?? null])
    if (id && !gone.length) throw new AppError('err_not_found', 404)
    for (const d of gone) await record(q, venue.id, user, 'desk_out', { device: d.name })
  })
}

// ---- Cashiers, each with a phone of their own ----

export interface Cashier { id: number; name: string; phone: string | null; /** For the counter that others share. */ pin: string | null; /** Their link, while nobody has opened it. */ token: string | null; token_until: Date | null; /** When their phone was last used, while it is connected. */ seen_at: Date | null }
export async function cashiers(db: Db, user: User, venue: Venue): Promise<Cashier[]> {
  await requireStaff(db, user, venue.id)
  return db.all<Cashier>(`select c.id, c.name, c.phone, c.pin, case when c.token_until > now() then c.token end token, c.token_until, (select max(d.seen_at) from desk_devices d where d.cashier_id=c.id and d.secret_hash not like '${ASSISTANT}%' and d.closed_at is null and d.expires_at > now()) seen_at
    from cashiers c where c.venue_id=$1 and c.closed_at is null order by c.id`, [venue.id])
}
/** The names to choose from on a shared device. */
export const cashierNames = (db: Db, d: Desk) => db.all<{ id: number; name: string }>(`select id, name from cashiers where venue_id=$1 and closed_at is null and pin is not null order by id`, [d.venue.id])
const newPin = (): string => { for (;;) try { return readPin(randomInt(1000, 10_000)) } catch { /* One that is too easy. */ } }
/** Another PIN, for when somebody else knows it. Whoever took over with the one before is asked again. */
export async function renewPin(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const c = await q.one<{ name: string }>(`update cashiers set pin=$3, pin_tries=0, pin_tried_at=null where id=$1 and venue_id=$2 and closed_at is null returning name`, [id, venue.id, newPin()])
    if (!c) throw new AppError('err_not_found', 404)
    await offShift(q, id)
    await record(q, venue.id, user, 'cashier_pin', { name: c.name })
  })
}
const offShift = (q: Q, id: number) => q.all(`update desk_devices set person_id=null, person_at=null where person_id=$1`, [id])
const until = `now() + interval '${DESK_LIMITS.linkDays} days'`, offline = (q: Q, id: number) => q.all(`update desk_devices set closed_at=now() where cashier_id=$1 and closed_at is null`, [id])
export async function addCashier(db: Db, user: User, venue: Venue, i: { name?: string; phone?: string }) {
  await requireStaff(db, user, venue.id)
  const name = clip(i.name, 40), phone = i.phone?.trim() ? normalPhone(i.phone, venue.dial) : null
  if (name.length < 2) throw new AppError('err_cashier_name')
  return db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    await requireStaff(q, user, venue.id)
    const all = await q.all<{ name: string }>(`select name from cashiers where venue_id=$1 and closed_at is null`, [venue.id])
    // History knows them by name, so two can't share one.
    if (all.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new AppError('err_cashier_here')
    if (all.length >= DESK_LIMITS.cashiers) throw new AppError('err_cashier_many', 429)
    const { id } = (await q.one<{ id: number }>(`insert into cashiers (venue_id, name, phone, token, token_until, created_by, pin) values ($1,$2,$3,$4,${until},$5,$6) returning id`, [venue.id, name, phone, secret(24), user.id, newPin()]))!
    await record(q, venue.id, user, 'cashier_added', { name })
    return id
  })
}
/** For another phone, or when the link was lost. The phone they used until now is disconnected. */
export async function renewCashier(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    await requireStaff(q, user, venue.id)
    const c = await q.one<{ name: string; phone: string | null }>(`update cashiers set token=$3, token_until=${until}, user_id=null, link_tries=0 where id=$1 and venue_id=$2 and closed_at is null returning name, phone`, [id, venue.id, secret(24)])
    if (!c) throw new AppError('err_not_found', 404)
    await offline(q, id)
    await record(q, venue.id, user, 'cashier_link', { name: c.name })
  })
}
export async function removeCashier(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const c = await q.one<{ name: string }>(`select name from cashiers where id=$1 and venue_id=$2 and closed_at is null`, [id, venue.id])
    if (!c) throw new AppError('err_not_found', 404)
    await closeCashier(q, id)
    await record(q, venue.id, user, 'cashier_removed', { name: c.name })
  })
}
/** A tester's place at the counter of a sample venue, with a link of its own that is used at once. The same place again when they come back. */
export async function placeFor(q: Q, slug: string, name: string, id?: number) {
  const p = await q.one<{ id: number; token: string }>(`update cashiers set token=$2, token_until=${until} where id=$1 and closed_at is null returning id, token`, [id ?? null, secret(24)])
    ?? await q.one<{ id: number; token: string }>(`insert into cashiers (venue_id, name, token, token_until) select id, $2, $3, ${until} from venues where slug=$1 and is_sample returning id, token`, [slug, name, secret(24)])
  if (!p) throw new AppError('err_not_found', 404)
  return p
}
/** Their place is gone, and their phone is out. */
export async function closeCashier(q: Q, id: number) {
  await q.all(`update cashiers set token=null, user_id=null, closed_at=now() where id=$1 and closed_at is null`, [id])
  await offline(q, id); await offShift(q, id)
}
/** Whose link this is, or nothing. It changes nothing, so opening the page does not use the link up. */
export async function findCashierLink(db: Db, raw: unknown) {
  const c = await db.one<{ name: string; token: string; phone: string | null; slug: string }>(`select c.name, c.token, c.phone, v.slug from cashiers c join venues v on v.id=c.venue_id where c.token=$1 and c.token_until > now() and c.closed_at is null and v.status <> 'hidden'`, [readLink(raw)])
  return c && { name: c.name, token: c.token, phone: c.phone, venue: await getVenue(db, c.slug) }
}
/** Connects a cashier's phone. The link is used up in the same step, so it connects one phone and never a second. `account` is whoever is signed in there and wants the front desk in their account too. A link made for a phone number opens only for that number: typed, or of the account that is signed in. */
export async function connectCashier(db: Db, raw: unknown, account?: User, typed?: string) {
  const link = await findCashierLink(db, raw), mine = secret(32)
  if (!link) throw new AppError('err_desk_link', 404)
  if (link.phone && account?.phone !== link.phone) {
    if (!typed?.trim()) throw new AppError('err_phone')
    let same = false; try { same = normalPhone(typed, link.venue.dial) === link.phone } catch { /* Not a number, so not theirs. */ }
    if (!same) { await db.all(`update cashiers set link_tries=link_tries+1, token=case when link_tries+1 >= ${DESK_LIMITS.numbers} then null else token end where token=$1`, [link.token]); throw new AppError('err_ca_other', 403) }
    // A typed number proves nothing about the account that happens to be signed in here.
    account = undefined
  }
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [link.venue.id])
    const c = await q.one<{ id: number; name: string }>(`update cashiers set token=null where token=$1 and token_until > now() and closed_at is null returning id, name`, [link.token])
    if (!c) throw new AppError('err_desk_link', 404)
    await offline(q, c.id)
    // A manager who tries a cashier's link stays a manager, and does not become that cashier.
    if (account && !(await runs(q, account.id, link.venue.id))) await q.all(`update cashiers set user_id=$2 where id=$1`, [c.id, account.id])
    await q.all(`insert into desk_devices (venue_id, secret_hash, name, person, cashier_id, expires_at) values ($1,$2,$3,$3,$4, now() + interval '${DESK_LIMITS.idleDays} days')`, [link.venue.id, sha256(mine), c.name, c.id])
    await record(q, link.venue.id, 'desk', 'cashier_in', { name: c.name })
  })
  return mine
}

// ---- The front desk of somebody's account ----

const runs = async (q: Q, userId: number, venueId: number) => !!(await q.one(`select 1 from venue_staff where user_id=$1 and venue_id=$2`, [userId, venueId]))
export interface Counter { id: number; slug: string; name_en: string; name_ar: string | null }
/** The venues where this account is a cashier. A manager has the front desk of their own venues anyway. */
export const cashierAt = (db: Db, user: User) => db.all<Counter>(`select distinct v.id, v.slug, v.name_en, v.name_ar from cashiers c join venues v on v.id=c.venue_id where c.user_id=$1 and c.closed_at is null and v.status <> 'hidden' order by v.name_en`, [user.id])
/** Venues whose manager typed this person's number for a cashier. The number has to be proven, and the job is only theirs once they say yes. One question for a venue, however often it typed the number, and none after a no or while they work there. */
const OFFERED = `c.phone=u.phone and u.phone_checked_at is not null and c.user_id is null and c.closed_at is null and not exists (select 1 from cashiers o where o.venue_id=c.venue_id and ((o.phone=c.phone and o.declined_at is not null) or (o.user_id=u.id and o.closed_at is null))) and not exists (select 1 from venue_staff s where s.venue_id=c.venue_id and s.user_id=u.id)`
export const jobOffers = (db: Db, user: User) => db.all<Counter & { cashier: number }>(`select distinct on (v.id) c.id cashier, v.id, v.slug, v.name_en, v.name_ar from cashiers c join users u on u.id=$1 join venues v on v.id=c.venue_id where ${OFFERED} and v.status <> 'hidden' and v.demo_until is null order by v.id, c.id desc`, [user.id])
/** Their answer. After a no the link still works, for a no by mistake. */
export const answerJob = (db: Db, user: User, cashier: number, yes: boolean) => db.tx(async (q) => {
  const c = await q.one<{ venue_id: number; name: string }>(`update cashiers c set user_id=case when $3 then u.id end, declined_at=case when $3 then null else now() end from users u where c.id=$2 and u.id=$1 and ${OFFERED} returning c.venue_id, c.name`, [user.id, cashier, yes])
  if (!c) throw new AppError('err_not_found', 404)
  if (yes) await record(q, c.venue_id, user, 'cashier_yes', { name: c.name })
})
/** How many requests wait for an answer at each of these venues, by its slug. */
export const waitingAt = async (db: Db, slugs: string[]) => new Map((await db.all<{ slug: string; n: number }>(`select v.slug, count(*)::int n from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id where v.slug = any($1::text[]) and ${B.WAITS} and (b.pool_id is not null or ((b.expires_at is null or b.expires_at > now()) and upper(b.during) > now())) group by v.slug`, [slugs])).map((r) => [r.slug, r.n]))
/** Opens the front desk for a manager or cashier of the venue, without a link. It ends with their sign-in, and when they are taken off the venue. */
export async function openDesk(db: Db, user: User, venue: Venue) {
  const mine = secret(32)
  await db.tx(async (q) => {
    // The same lock as removing a manager or a cashier.
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const c = await q.one<{ id: number; name: string }>(`select id, name from cashiers where venue_id=$1 and user_id=$2 and closed_at is null order by id desc limit 1`, [venue.id, user.id])
    if (!c && !(await runs(q, user.id, venue.id))) throw new AppError('err_not_staff', 403)
    const name = c?.name ?? user.name, seen = await q.one(`select 1 from desk_devices where venue_id=$1 and user_id=$2 and created_at > now() - interval '1 day' limit 1`, [venue.id, user.id])
    await q.all(`update desk_devices set closed_at=now() where id in (select id from desk_devices where venue_id=$1 and user_id=$2 and closed_at is null order by id desc offset 4)`, [venue.id, user.id])
    await q.all(`insert into desk_devices (venue_id, secret_hash, name, person, cashier_id, user_id, expires_at) values ($1,$2,$3,$3,$4,$5, now() + interval '${DESK_LIMITS.idleDays} days')`, [venue.id, sha256(mine), name, c?.id ?? null, user.id])
    // One line a day in the history, however often they go back and forth.
    if (!seen) await record(q, venue.id, user, 'desk_in', { device: name })
  })
  return mine
}

// ---- Connecting a device ----

/** Reads a link, or its last part, as somebody pasted it. */
export const readLink = (raw: unknown) => /(?:^|#)([\w-]{32})$/.exec(String(raw ?? '').trim())?.[1] ?? ''
/** What the link is for. It changes nothing. */
export async function findDeskLink(db: Db, raw: unknown) {
  const l = await db.one(`select l.venue_id, l.token, l.pin_hash, l.tries, v.slug from desk_links l join venues v on v.id=l.venue_id where l.token=$1 and v.status <> 'hidden'`, [readLink(raw)])
  if (!l) throw new AppError('err_desk_link', 404)
  if (l.tries >= DESK_LIMITS.stop) throw new AppError('err_desk_stopped', 403)
  return { token: l.token as string, pin: l.pin_hash !== null, venue: await getVenue(db, l.slug) }
}
/** Checks the PIN and connects this device. Answers with what goes in its cookie. */
export async function connectDesk(db: Db, raw: unknown, typed: unknown, name: unknown) {
  const link = await findDeskLink(db, raw), L = DESK_LIMITS, pin = digits(typed)
  if (link.pin) {
    if (!pin) throw new AppError('err_pin_wrong', 403)
    // Counted before it is checked, in one step, so many at once are counted too.
    const l = await db.one(`update desk_links set tries=tries+1, tried_at=now() where token=$1 and tries < ${L.stop} and not (tries > 0 and tries % ${L.tries} = 0 and tried_at > now() - interval '${L.pauseMinutes} minutes') returning pin_hash, tries`, [link.token])
    if (!l) throw new AppError((await findDeskLink(db, raw)) && 'err_desk_wait', 429)
    if (!l.pin_hash || !(await pinIs(pin, l.pin_hash))) throw new AppError(l.tries >= L.stop ? 'err_desk_stopped' : l.tries % L.tries === 0 ? 'err_desk_wait' : 'err_pin_wrong', 403)
  }
  const mine = secret(32), called = clip(name, 40) || 'Front desk'
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [link.venue.id])
    // The link may have been replaced, or got a PIN, while this one was being checked.
    if (!(await q.one(`update desk_links set tries=0, tried_at=null where token=$1 and (pin_hash is not null) = $2 returning 1`, [link.token, link.pin]))) throw new AppError('err_desk_link', 404)
    if ((await q.one(`select count(*)::int n from desk_devices where venue_id=$1 and ${SHARED} and closed_at is null and expires_at > now()`, [link.venue.id]))!.n >= L.devices) throw new AppError('err_desk_full', 429)
    await q.all(`insert into desk_devices (venue_id, secret_hash, name, expires_at) values ($1,$2,$3, now() + interval '${L.idleDays} days')`, [link.venue.id, sha256(mine), called])
    await record(q, link.venue.id, 'desk', 'desk_in', { device: called })
  })
  return mine
}
/** The desk behind a cookie, or nothing. One that was opened from an account needs that account: `userId` is whoever is signed in here. */
export async function findDesk(db: Db, cookie: string | undefined, userId?: number): Promise<Desk | undefined> {
  if (!cookie) return
  const d = await db.one(`select d.id, d.name, d.person, d.cashier_id, d.user_id, d.seen_at, d.expires_at, v.slug, w.name shift, exists (select 1 from cashiers where venue_id=d.venue_id and pin is not null and (closed_at is null or closed_at > d.created_at)) named
    from desk_devices d join venues v on v.id=d.venue_id left join cashiers w on w.id=d.person_id and w.closed_at is null and d.person_at > now() - interval '${DESK_LIMITS.shiftHours} hours' where d.secret_hash=$1 and d.closed_at is null and d.expires_at > now() and v.status <> 'hidden'`, [sha256(cookie)])
  if (!d || (d.user_id !== null && d.user_id !== userId)) return
  if (+d.seen_at < Date.now() - 60_000) await db.all(`update desk_devices set seen_at=now(), expires_at=now() + interval '${DESK_LIMITS.idleDays} days' where id=$1 and closed_at is null`, [d.id])
  const own = d.cashier_id !== null || d.user_id !== null
  return { id: d.id, name: d.name, person: own ? d.person : d.shift ?? '', own, locked: !own && d.named && !d.shift, user: d.user_id, venue: await getVenue(db, d.slug), renew: +d.seen_at < Date.now() - DAY / 2 }
}
/** Somebody at the counter disconnects the device themselves. */
export const leaveDesk = (db: Db, d: Desk) => db.tx(async (q) => { if (await q.one(`update desk_devices set closed_at=now() where id=$1 and closed_at is null returning 1`, [d.id])) await record(q, d.venue.id, 'desk', 'desk_out', { device: d.name }) })

// ---- An assistant of somebody who works at the desk ----

/** The venues where this account is at the front desk and the manager lets its assistant in. */
export const assistantDesks = (db: Db, user: Pick<User, 'id'>) => db.all<Counter>(`select distinct v.id, v.slug, v.name_en, v.name_ar from cashiers c join venues v on v.id=c.venue_id where c.user_id=$1 and c.closed_at is null and v.desk_assistants and v.status <> 'hidden' order by v.name_en`, [user.id])
/** The desk an assistant works at. Looked up again for every call, so it ends the moment the person leaves or the manager turns it off. It has a row of its own like a phone, for the same limits and the same history. No cookie can match its key, because those are hashed. */
export async function assistantDesk(db: Db, user: User, venue: Venue, grant: number): Promise<Desk> {
  return db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const c = await q.one<{ id: number; name: string }>(`select c.id, c.name from cashiers c join venues v on v.id=c.venue_id where c.venue_id=$1 and c.user_id=$2 and c.closed_at is null and v.desk_assistants and v.status <> 'hidden' order by c.id desc limit 1`, [venue.id, user.id])
    if (!c) throw new AppError('err_not_staff', 403)
    const name = `${c.name}, AI`
    const d = (await q.one<{ id: number }>(`insert into desk_devices (venue_id, secret_hash, name, person, cashier_id, expires_at) values ($1,$2,$3,$3,$4, now() + interval '1 day')
      on conflict (secret_hash) do update set name=$3, person=$3, cashier_id=$4, closed_at=null, seen_at=now(), expires_at=now() + interval '1 day' returning id`, [venue.id, `${ASSISTANT}${grant}:${venue.id}`, name, c.id]))!
    return { id: d.id, name, person: name, own: true, locked: false, user: null, venue, renew: false }
  })
}
export async function letAssistants(db: Db, user: User, venue: Venue, on: boolean) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    if (await q.one(`update venues set desk_assistants=$2 where id=$1 and desk_assistants <> $2 returning 1`, [venue.id, on])) await record(q, venue.id, user, 'settings', { changed: [['desk_assistants', !on, on]] })
  })
}

// ---- What a desk sees and does ----

/** History says who was at the counter, and always on which device. */
const actor = (d: Desk): User => ({ id: 0, phone: '', name: d.own ? d.person : [d.person, d.name].filter(Boolean).join(', '), gender: null, lang: 'en', city_id: d.venue.city_id, xp: 0, is_admin: false, via: 'desk', desk: { device: d.id, venue: d.venue.id } })
export const deskRange = (v: Venue) => { const t = today(v.tz); return { today: t, min: addDays(t, -DESK_DAYS.back), max: addDays(t, DESK_DAYS.ahead) } }
/** Every change passes here: the device has to be connected at this moment, and not go too fast. */
async function change(db: Db, d: Desk) {
  if (d.locked) throw new AppError('err_desk_who', 403)
  const r = await db.one(`update desk_devices set acts = case when acts_at < now() - interval '1 minute' then 1 else acts + 1 end, acts_at = case when acts_at < now() - interval '1 minute' then now() else acts_at end
    where id=$1 and venue_id=$2 and closed_at is null and expires_at > now() returning acts`, [d.id, d.venue.id])
  if (!r) throw new AppError('err_desk_off', 401)
  if (r.acts > DESK_LIMITS.perMinute) throw new AppError('err_desk_fast', 429)
  return actor(d)
}
/** The day that is being played. After midnight that is still yesterday, until its last court closes. */
async function running(db: Db, v: Venue, now = new Date()) {
  const t = today(v.tz, now), before = addDays(t, -1), late = await onDay(db, await courts(db, v.id), before)
  return late.some((c) => c.close_min > c.open_min && at(before, c.close_min, v.tz) > now) ? before : t
}
/** A day on the counter: the courts and who plays. No sums of money, and nothing about how often somebody stayed away. */
export async function deskDay(db: Db, d: Desk, day?: string) {
  const shy = (list: B.Booking[]) => list.map(({ no_shows, ...b }) => b as B.Booking)
  const r = { ...deskRange(d.venue), today: await running(db, d.venue) }, date = isDate(day) && day >= r.min && day <= r.max ? day : r.today, sheet = await B.daySheet(db, actor(d), d.venue, date)
  return { ...r, date, courts: sheet.courts, bookings: shy(sheet.bookings), early: shy(sheet.early) }
}
/** The days of the calendar on the counter: one, or a week, as far as the desk can see. */
export async function deskDays(db: Db, d: Desk, from: string, n: number) {
  const { max } = deskRange(d.venue), days = Array.from({ length: n }, (_, i) => addDays(from, i)).filter((k, i) => !i || k <= max)
  return Promise.all(days.map(async (date) => ({ date, sheet: await deskDay(db, d, date) })))
}
/** How full each day is, for the days between these two that the desk can see. */
export async function deskMonth(db: Db, d: Desk, from: string, to: string) { const r = deskRange(d.venue); return (await B.monthSheet(db, actor(d), d.venue, from < r.min ? r.min : from, to > r.max ? r.max : to)).days }
/** The same list the managers have, up to the last day the counter can see. */
export const deskList = (db: Db, d: Desk, from: string) => B.listFrom(db, actor(d), d.venue, from, deskRange(d.venue).max)
/** Requests to answer, and customers who are still to hear about theirs. */
export async function deskWaiting(db: Db, d: Desk) {
  const by = actor(d)
  return { requests: await B.pendingRequests(db, by, d.venue), tell: await B.guestsToTell(db, by, d.venue) }
}
/** One booking of this venue, on a day the desk can see. A request can be for any day. */
export async function deskBooking(db: Db, d: Desk, id: number) {
  const b = await B.getBooking(db, id), r = deskRange(d.venue)
  if (!b || b.venue_id !== d.venue.id || (b.status !== 'pending' && !b.tell && !(b.pool && !b.pool.done) && (b.ends <= at(r.min, 0, d.venue.tz) || b.starts >= at(addDays(r.max, 1), 360, d.venue.tz)))) throw new AppError('err_not_found', 404)
  return b
}
/** What was done last with a booking at a desk, when that can still be taken back there. Managers' steps stay theirs. */
export async function deskUndoable(db: Db, d: Desk, b: B.Booking): Promise<{ what: 'payment'; id: number; minor: number; method: string } | { what: 'no_show' | 'added' } | undefined> {
  const last = (actions: string[]) => db.one(`select via, action from history where booking_id=$1 and action = any($2) order by id desc limit 1`, [b.id, actions])
  if (b.kind !== 'booking') return
  if (b.status === 'no_show') { const h = await last(['no_show']); return h?.via === 'desk' ? { what: 'no_show' } : undefined }
  const paid = (await B.payments(db, actor(d), b)).at(-1), h = await last(['paid', 'refunded', 'payment_undone', 'pass_used', 'pass_back'])
  // Once the booking is cancelled or was made cheaper, taking the money back would hide it from the count. From then on that is a refund, by a manager.
  if (paid?.undo && h?.via === 'desk' && ['paid', 'pass_used'].includes(h.action) && ['confirmed', 'completed'].includes(b.status) && !(await db.one(`select 1 from history h where h.booking_id=$1 and h.at >= $2 and ${CHEAPER} limit 1`, [b.id, paid.at]))) return { what: 'payment', id: paid.id, minor: paid.amount_minor, method: paid.method }
  // A booking typed in by mistake. Once money came in, or it has begun, it is for a manager.
  if (b.status === 'confirmed' && b.source === 'venue' && !b.series_id && !b.paid_minor && b.starts > new Date() && (await last(['added']))?.via === 'desk') return { what: 'added' }
}

export async function deskAdd(db: Db, d: Desk, i: { court_id: number; /** More courts for the same time. */ also?: number[]; date: string; start_min: number; minutes: number; name?: string; phone?: string; /** A lesson, with this coach. */ coach?: number }) {
  const by = await change(db, d), v = d.venue, r = deskRange(v), now = new Date()
  if (!isDate(i.date)) throw new AppError('err_date')
  if (i.date < r.min || i.date > r.max) throw new AppError('err_desk_day')
  const want = new Set([i.court_id, ...(i.also ?? [])]), list = (await courts(db, v.id)).filter((c) => want.has(c.id)), minutes = intIn(i.minutes, 30, 240)
  if (list.length !== want.size) throw new AppError('err_not_found', 404)
  if (minutes % 30 || i.start_min % 30) throw new AppError('err_input')
  const name = clip(i.name, 60) || B.NO_NAME
  if (i.phone) normalPhone(i.phone, v.dial)
  for (const that of await onDay(db, list, i.date)) {
    const start = i.start_min < that.open_min && i.start_min + 1440 < that.close_min ? i.start_min + 1440 : i.start_min
    if (!fits(that, start, minutes, that)) throw new AppError('err_closed')
    if (at(i.date, start + minutes, v.tz) <= now) throw new AppError('err_past')
  }
  if ((await db.one(`select count(*)::int n from history where venue_id=$1 and via='desk' and action='added' and at > now() - interval '1 hour'`, [v.id]))!.n >= DESK_LIMITS.adds) throw new AppError('err_desk_fast', 429)
  // The usual price of that hour. It can be changed on the booking.
  const { ids } = await B.addByVenue(db, by, v, { court_id: i.court_id, also: i.also, date: i.date, start_min: i.start_min, minutes, name, phone: i.phone, coach: i.coach })
  // Whoever books a time that has begun is standing there.
  await db.all(`update bookings set arrived_at=now() where id = any($1::bigint[]) and lower(during) <= now()`, [ids])
  return ids[0]!
}
export async function deskDecide(db: Db, d: Desk, id: number, yes: boolean) { const by = await change(db, d); await deskBooking(db, d, id); await B.updateByVenue(db, by, id, yes ? 'confirm' : 'decline') }
/** One of the friends who pay together: their share arrived, did not, or went back. */
export async function deskShare(db: Db, d: Desk, id: number, share: number, to: string) { const by = await change(db, d); await deskBooking(db, d, id); await markShare(db, by, id, share, to) }
/** What came in for a booking. Only the desk's own last payment can be taken back there. */
export async function deskParts(db: Db, d: Desk, b: B.Booking) {
  if (b.kind !== 'booking') return []
  const u = await deskUndoable(db, d, b)
  return (await B.payments(db, actor(d), b)).map((p) => ({ ...p, undo: u?.what === 'payment' && u.id === p.id }))
}
/** Shares what is left between the people who still have to pay. */
export async function deskSplit(db: Db, d: Desk, id: number, people: number, seen: number) {
  const by = await change(db, d)
  await deskBooking(db, d, id)
  if (!Number.isInteger(seen)) throw new AppError('err_input')
  await B.splitBooking(db, by, id, people, seen)
}
export async function deskPay(db: Db, d: Desk, id: number, minor: number, method: string, seen: number, /** How many people's shares this is, when they split it. */ people = 0) {
  const by = await change(db, d)
  await deskBooking(db, d, id)
  if (!['cash', 'cliq', 'card'].includes(method) || !(minor > 0) || !Number.isInteger(seen)) throw new AppError('err_money')
  await B.addPayment(db, by, id, minor, method, { seen, share: people > 0, people: people || 1 })
  // Who hands over cash or a card is standing there. A transfer can come from home.
  if (method !== 'cliq') await db.all(`update bookings set arrived_at=now() where id=$1 and arrived_at is null and lower(during) < now() + interval '${ARRIVE} minutes'`, [id])
}
/** What the counter can do with packages for one booking: use a game, give the member's price, or sell one. */
export const deskOffers = async (db: Db, d: Desk, b: B.Booking) => { const by = actor(d); return { ...(await P.offers(db, b)), plans: await P.plans(db, by, d.venue) } }
export async function deskUsePass(db: Db, d: Desk, id: number, pass: number) { const by = await change(db, d); await deskBooking(db, d, id); await P.usePass(db, by, id, pass) }
export async function deskMember(db: Db, d: Desk, id: number) { const by = await change(db, d); await deskBooking(db, d, id); await P.toMemberPrice(db, by, id) }
/** Sells a package or a membership at the counter. With a booking, its game is the first one used. */
export async function deskSell(db: Db, d: Desk, i: { plan: number; name?: string; phone?: string; method: string; booking?: number }) { const by = await change(db, d); if (i.booking) await deskBooking(db, d, i.booking); return P.sell(db, by, d.venue, i) }
export async function deskUnsell(db: Db, d: Desk, id: number) { const by = await change(db, d); await P.unsell(db, by, d.venue, id) }
export async function deskCoaches(db: Db, d: Desk) { return (await coaches(db, actor(d), d.venue)).map(({ id, name, price_minor }) => ({ id, name, price_minor })) }
/** A name and a number for a booking that has none, asked for while its money is taken. */
export async function deskName(db: Db, d: Desk, id: number, f: { name?: string; phone?: string }) { const by = await change(db, d), b = await deskBooking(db, d, id); await B.nameIt(db, by, b, d.venue, f) }
/** The courts booked in one go with this one, itself included, as far as the desk sees them. */
export async function deskParty(db: Db, d: Desk, b: B.Booking) { return (await B.partyOf(db, b)).filter((k) => k.venue_id === d.venue.id && ['confirmed', 'completed'].includes(k.status)) }
/** One payment for every court they booked together. `seen` is the sum that stood on the button. */
export async function deskPayAll(db: Db, d: Desk, id: number, method: string, seen: number) {
  const by = await change(db, d), ids = (await deskParty(db, d, await deskBooking(db, d, id))).map((k) => k.id)
  if (!['cash', 'cliq', 'card'].includes(method)) throw new AppError('err_money')
  await settle(db, by, d.venue, ids, method, seen)
  if (method !== 'cliq') await db.all(`update bookings set arrived_at=now() where id = any($1::bigint[]) and arrived_at is null and lower(during) < now() + interval '${ARRIVE} minutes'`, [ids])
}
/** Somebody can be marked as here from an hour before the game until it ends. */
export const ARRIVE = 60
/** The customer came in, or that was a slip of the finger. It is for the counter only and changes nothing about the booking. */
export async function deskHere(db: Db, d: Desk, id: number, here: boolean) {
  await change(db, d)
  await deskBooking(db, d, id)
  if (!(await db.one(`update bookings set arrived_at = case when $2 then coalesce(arrived_at, now()) end where id=$1 and kind='booking' and status in ('confirmed','completed') and lower(during) < now() + interval '${ARRIVE} minutes' and upper(during) > now() returning 1`, [id, here]))) throw new AppError('err_status', 409)
}
/** Which of these bookings have somebody here already. */
export const arrivals = async (db: Db, d: Desk, ids: number[]) => new Set((await db.all<{ id: number }>(`select b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.id = any($2::bigint[]) and b.arrived_at is not null`, [d.venue.id, ids])).map((r) => r.id))
/** Bookings by a name or a number, on the days the desk sees. What is still to come stands first. */
export async function deskFind(db: Db, d: Desk, raw: string) {
  const q = clip(raw, 60), n = digits(q).replace(/\D/g, '').replace(/^0+/, ''), r = deskRange(d.venue)
  if (q.length < 2) return []
  const ids = await db.all<{ id: number }>(`select b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and b.status in ('pending','confirmed','completed','no_show')
    and upper(b.during) > $2 and lower(b.during) < $3 and (strpos(lower(b.customer_name), lower($4)) > 0 or ($5 <> '' and length($5) > 2 and strpos(b.customer_phone, $5) > 0))
    order by upper(b.during) < now(), abs(extract(epoch from lower(b.during) - now())) limit 8`, [d.venue.id, at(r.min, 0, d.venue.tz), at(addDays(r.max, 1), 0, d.venue.tz), q, n])
  return (await Promise.all(ids.map((k) => B.getBooking(db, k.id)))).filter((b) => !!b)
}
/** The loyalty card on a booking, and whether one can be given for it. */
export async function deskLoyalty(db: Db, d: Desk, b: B.Booking) {
  if (d.locked || b.kind !== 'booking' || !b.customer_phone) return
  const card = await cardOf(db, d.venue.id, b.customer_phone), on = !!(await ruleOf(db, d.venue.id))?.on
  return card || on ? { card, on } : undefined
}
export async function deskCard(db: Db, d: Desk, id: number) { const by = await change(db, d), b = await deskBooking(db, d, id); await giveCard(db, by, d.venue, { phone: b.customer_phone, name: b.customer_name }) }
/** Whose card was scanned. A card of another venue is nobody's here. */
export async function deskScan(db: Db, d: Desk, code: string) {
  if (d.locked) return
  const c = await codeAt(db, code)
  return c?.venue_id === d.venue.id ? cardOf(db, d.venue.id, c.phone) : undefined
}
/** A cashier takes over at a shared counter with their own PIN. Each try is counted before it is checked, for the cashier and not for the device. */
export async function deskEnter(db: Db, d: Desk, id: number, typed: unknown) {
  // On a cashier's own phone the name is theirs.
  if (d.own) throw new AppError('err_status', 409)
  const L = DESK_LIMITS, pin = digits(typed)
  if (!pin) throw new AppError('err_pin_wrong', 403)
  const c = await db.one<{ pin: string; pin_tries: number }>(`update cashiers set pin_tries=case when pin_tried_at < now() - interval '${L.pauseMinutes} minutes' then 1 else pin_tries+1 end, pin_tried_at=now()
    where id=$1 and venue_id=$2 and closed_at is null and pin is not null and (pin_tries < ${L.tries} or pin_tried_at < now() - interval '${L.pauseMinutes} minutes') returning pin, pin_tries`, [id, d.venue.id])
  if (!c) throw new AppError('err_desk_wait', 429)
  if (sha256(c.pin) !== sha256(pin)) throw new AppError(c.pin_tries >= L.tries ? 'err_desk_wait' : 'err_pin_wrong', 403)
  await db.tx(async (q) => {
    await q.all(`update cashiers set pin_tries=0, pin_tried_at=null where id=$1`, [id])
    // The PIN may have been changed, or the cashier removed, a moment ago.
    if (!(await q.one(`update desk_devices d set person_id=c.id, person_at=now() from cashiers c where d.id=$1 and d.venue_id=c.venue_id and d.closed_at is null and c.id=$2 and c.closed_at is null and c.pin=$3 returning 1`, [d.id, id, c.pin]))) throw new AppError('err_pin_wrong', 403)
  })
}
/** Ends a shift. The counter stays connected, and shows nothing until the next cashier types their PIN. */
export const deskLock = (db: Db, d: Desk) => db.all(`update desk_devices set person_id=null, person_at=null where id=$1 and cashier_id is null and user_id is null`, [d.id])

// ---- Counting the drawer ----

/** The last count, while whoever made it can still take it back: the same cashier, or whoever is still on at the same shared device. */
export const deskCounted = (db: Db, d: Desk) => db.one<Pick<Count, 'id' | 'at' | 'counted_minor' | 'out_minor' | 'first' | 'difference'>>(`select k.id, k.at, k.counted_minor, k.out_minor, not exists (select 1 from cash_counts e where e.venue_id=k.venue_id and e.undone_at is null and e.id < k.id) "first", k.counted_minor - (k.float_minor + k.taken_minor - k.out_minor) difference from cash_counts k join desk_devices made on made.id=k.device_id join desk_devices mine on mine.id=$2
  where k.id=(select max(id) from cash_counts where venue_id=$1 and undone_at is null) and ((made.id=mine.id and (mine.person_at is null or k.at >= mine.person_at)) or made.cashier_id=mine.cashier_id) and k.at > now() - interval '1 hour'`, [d.venue.id, d.id])
/** What should be in the drawer, without the customers' names. */
export async function deskCash(db: Db, d: Desk) { const { taken, float, known } = await cash(db, actor(d), d.venue); return { taken, float, known } }
/** A count at the end of a shift. The cashier sees what should be there, and the managers see any difference beside their own counts. */
export async function deskCount(db: Db, d: Desk, i: { counted: number; seen: number; float?: number; out?: number; note?: string }) { const by = await change(db, d); return countCash(db, by, d.venue, { counted: i.counted, seen: i.seen, float: i.float, out: i.out, note: i.note }) }
export async function deskTook(db: Db, d: Desk, id: number, out: number, note?: string) {
  const by = await change(db, d)
  if ((await deskCounted(db, d))?.id !== id) throw new AppError('err_status', 409)
  return tookOut(db, by, d.venue, id, out, note)
}
export async function deskCountOff(db: Db, d: Desk, id: number) {
  const by = await change(db, d)
  if ((await deskCounted(db, d))?.id !== id) throw new AppError('err_status', 409)
  await undoCount(db, by, d.venue, id)
}
/** The demo tells them to whoever tries it. */
export const DEMO_PINS = { Sara: '2580', Yazan: '1470' }
/** The demo opens a counter with one press, on a few devices at once. Never called anywhere else. */
export async function demoDesk(db: Db, slug: string, person: string) {
  const v = await getVenue(db, slug), mine = secret(32)
  // Two people who work there. Whoever was removed while trying things out is back when somebody presses their button.
  const any = await db.one(`select 1 from cashiers where venue_id=$1`, [v.id])
  for (const name of Object.keys(DEMO_PINS)) if (!any || (name === person && !(await db.one(`select 1 from cashiers where venue_id=$1 and name=$2 and closed_at is null`, [v.id, name])))) await db.all(`insert into cashiers (venue_id, name, token, token_until) values ($1,$2,$3,${until})`, [v.id, name, secret(24)])
  for (const [name, pin] of Object.entries(DEMO_PINS)) await db.all(`update cashiers set pin=$3 where venue_id=$1 and name=$2 and closed_at is null`, [v.id, name, pin])
  await db.all(`update desk_devices set closed_at=now() where id in (select id from desk_devices where venue_id=$1 and name='Demo counter' and closed_at is null order by id desc offset 4)`, [v.id])
  await db.all(`insert into desk_devices (venue_id, secret_hash, name, person_id, person_at, expires_at) values ($1,$2,'Demo counter',(select id from cashiers where venue_id=$1 and name=$3 and closed_at is null order by id limit 1),now(), now() + interval '${DESK_LIMITS.idleDays} days')`, [v.id, sha256(mine), person])
  return mine
}
/** Somebody at the counter gives a booking another time, court, length or price, or corrects who it is for. The customer hears of it the same way as from a manager. */
export async function deskEdit(db: Db, d: Desk, id: number, i: { court_id: number; date: string; start_min: number; minutes: number; price_minor?: number; was?: string }, who?: { name?: string; phone?: string }) {
  const by = await change(db, d), b = await deskBooking(db, d, id), v = d.venue, r = deskRange(v)
  if (b.kind !== 'booking') throw new AppError('err_status', 409)
  // Notes are for managers. The desk neither sees nor loses them.
  const words = who && B.newDetails(b, v, { ...who, note: b.note })
  if (!isDate(i.date)) throw new AppError('err_date')
  const court = (await courts(db, v.id)).find((c) => c.id === i.court_id)
  if (!court) throw new AppError('err_not_found', 404)
  const that = (await onDay(db, [court], i.date))[0]!, minutes = intIn(i.minutes, 30, 1440), start = i.start_min < that.open_min && i.start_min + 1440 < that.close_min ? i.start_min + 1440 : i.start_min
  if (court.id !== b.court_id || +at(i.date, start, v.tz) !== +b.starts || +at(i.date, start + minutes, v.tz) !== +b.ends) {
    if (i.date < r.min || i.date > r.max) throw new AppError('err_desk_day')
    if (!fits(that, start, minutes, that)) throw new AppError('err_closed')
  }
  await B.moveBooking(db, by, id, i)
  if (words) await B.saveDetails(db, by, id, words)
  return (await dayOf(db, await courts(db, v.id), [(await B.getBooking(db, id))!], v.tz))[0]!
}
export async function deskPrice(db: Db, d: Desk, id: number, minor: number) { const by = await change(db, d); await deskBooking(db, d, id); await B.lowerPrice(db, by, id, minor) }
/** What is on the shelf for somebody at the counter. */
export const deskShelf = (db: Db, d: Desk) => shelf(db, d.venue.id)
export async function deskItems(db: Db, d: Desk, id: number, wants: Want[]) { const by = await change(db, d); await deskBooking(db, d, id); await orderFor(db, by, id, wants) }
export async function deskHand(db: Db, d: Desk, id: number, given: boolean) { const by = await change(db, d); await deskBooking(db, d, id); await handOver(db, by, id, given) }
/** Calls a customer's booking off. Closed time is a manager's to open again, and money that came in is a manager's to give back. */
export async function deskCancel(db: Db, d: Desk, id: number) {
  const by = await change(db, d), b = await deskBooking(db, d, id)
  if (b.kind !== 'booking' || b.source === 'calendar' || b.ends <= new Date()) throw new AppError('err_status', 409)
  await B.updateByVenue(db, by, id, 'cancel')
}
export async function deskAbsent(db: Db, d: Desk, id: number) { const by = await change(db, d); await deskBooking(db, d, id); await B.updateByVenue(db, by, id, 'no_show') }
/** Takes back what this venue's desk did last with the booking. */
export async function deskUndo(db: Db, d: Desk, id: number) {
  const by = await change(db, d), u = await deskUndoable(db, d, await deskBooking(db, d, id))
  if (!u) throw new AppError('err_status', 409)
  if (u.what === 'added') await B.updateByVenue(db, by, id, 'cancel')
  else await B.undoSettle(db, by, id, u.what === 'payment' ? u.id : undefined)
  return u.what
}
/** Takes back a booking of several courts that was typed in by mistake: every one of them that can still go. */
export async function deskDropAll(db: Db, d: Desk, id: number) {
  const by = await change(db, d), all = await deskParty(db, d, await deskBooking(db, d, id)), can = await Promise.all(all.map((k) => deskUndoable(db, d, k)))
  if (!all.length || can.some((u) => u?.what !== 'added')) throw new AppError('err_status', 409)
  for (const k of all) await B.updateByVenue(db, by, k.id, 'cancel')
}
export async function deskPhone(db: Db, d: Desk, id: number, phone: string) { const by = await change(db, d); await deskBooking(db, d, id); await B.addPhone(db, by, id, phone) }
/** The booking behind a message somebody at the desk is about to send. */
export async function deskMessage(db: Db, d: Desk, id: number, what: B.Say) { const by = await change(db, d); await deskBooking(db, d, id); return B.toMessage(db, by, id, what) }
export async function deskTell(db: Db, d: Desk, id: number) { const by = await change(db, d); await deskBooking(db, d, id); return B.tellGuest(db, by, id) }
