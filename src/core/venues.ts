import { readFileSync } from 'node:fs'
import type { Db, Q, Row } from '../db.ts'
import { AppError, SPLITS, SPORTS, clip, hhmm, intIn, isSport, major, normalPhone, parseMoney, parseTime, secret, type City, type User } from './base.ts'
import type { Draft } from './drafts.ts'
import { record } from './history.ts'
import { putLogo, type Picture } from './logos.ts'

export interface Venue {
  city_id: number; tz: string; currency: string; dial: string; tax_percent: number; feed_token: string | null; desk_token: string | null; email: string | null; facebook: string | null; tiktok: string | null; /** Their place on Google Maps. */ maps_url: string | null
  /** When its logo was put in, which is also the number in the logo's address. */ logo: number | null
  id: number; slug: string; name_en: string; name_ar: string | null; area: string | null; address: string | null
  lat: number | null; lng: number | null; phones: string[]; whatsapp: string | null; instagram: string | null
  website: string | null; booking_url: string | null; sports: string[]; hours_note: string | null; courts_note: string | null
  /** What public sources say about its courts, until the venue draws them itself. */ draft: Draft | null; public_booking: 'yes' | 'likely' | 'unconfirmed' | 'members'; sources: string[]; checked_on: Date | null; status: 'listed' | 'live' | 'hidden'
  auto_confirm: boolean; /** Bookings from the link are confirmed at once too, with a number nobody checked. */ guest_auto: boolean; cancel_hours: number; hold_minutes: number; is_sample: boolean; /** Until when it is the practice venue of somebody who opened the demo link. */ demo_until: Date | null; /** How the booking page looks. */ link_style: 'pro' | 'night'; /** Steps of "Get found on Google" somebody ticked. */ found_done: string[]
  /** Customers are reminded by themselves, this many hours before they play. */ remind_auto: boolean; remind_hours: number
  /** Booking news for the venue on WhatsApp, and the manager it goes to instead of the first one. */ wa_on: boolean; wa_user: number | null; /** Front desk staff with an account may let an assistant do their work. */ desk_assistants: boolean
  /** The owner's own description. */ about: string; /** Part of the price asked for beforehand, and where to send it. */ deposit_percent: number; pay_to: string; details_by_venue: boolean; added_by: number | null
}
export interface Court {
  id: number; venue_id: number; name: string; sport: string; open_min: number; close_min: number
  price_minor: number; peak_price_minor: number | null; peak_from_min: number | null; active: boolean
  /** Players on each side, for sports that name their courts by it. */ side: number | null; /** With a roof or in the open. Empty when nobody has said it. */ cover: Cover | null
  map_x: number | null; map_y: number | null; map_w: number | null; map_h: number | null
  calendar_url: string | null; calendar_synced_at: Date | null; calendar_error: string | null
  /** The smaller courts this one is made of. */
  parts: number[]
  /** Hours of this very day with their own price, over the daytime and evening ones. */
  hours?: { from_min: number; to_min: number; price_minor: number }[]
  /** Courts that cannot be used while this one is. */
  ties: number[]
}

/** How many play on each side, for the sports whose courts are named by it. */
export const SIDES: Record<string, number[]> = { soccer: [5, 6, 7, 8, 9, 10, 11], rugby: [7, 10, 13, 15] }
export type Cover = 'indoor' | 'outdoor'
export const COVERS: Cover[] = ['indoor', 'outdoor']
/** The home city comes first: it is where somebody lands who chose none (`npm run city`). */
export const cities = (db: Db) => db.all<City>(`select * from cities order by slug = coalesce((select value from settings where key='home_city'), '') desc, id`)

const VENUE = `select v.*, (select floor(extract(epoch from l.updated) * 1000)::bigint from venue_logos l where l.venue_id=v.id) logo, v.tax_percent::float8 tax_percent, c.tz, c.currency, c.dial from venues v join cities c on c.id=v.city_id`
/** The Arabic name of each area. Areas themselves are kept in English. */
export const AREAS_AR: Record<string, string> = JSON.parse(readFileSync(new URL('../../venues/areas_ar.json', import.meta.url), 'utf8'))
const loose = (s: string) => s.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
/** The areas somebody means who types an Arabic name, or part of one. */
const areasOf = (q?: string) => q && /[\u0600-\u06ff]/.test(q) ? Object.keys(AREAS_AR).filter((a) => loose(AREAS_AR[a]!).includes(loose(q))) : []
export function listVenues(db: Db, f: { city?: number; sport?: string; area?: string; q?: string; bookable?: boolean } = {}) {
  return db.all<Venue>(
    `${VENUE} where status <> 'hidden' and v.demo_until is null and ($5::bigint is null or v.city_id=$5)
       and ($1::text is null or $1 = any(sports))
       and ($2::text is null or area ilike '%' || $2 || '%')
       and ($3::text is null or v.name_en ilike '%' || $3 || '%' or v.name_ar ilike '%' || $3 || '%' or area ilike '%' || $3 || '%' or area = any($6))
       and (not $4::boolean or status = 'live')
     order by (status = 'live') desc, v.name_en limit 500`,
    [f.sport || null, f.area || null, f.q || null, !!f.bookable, f.city ?? null, areasOf(f.q)])
}
export async function getVenue(db: Db, slug: string) {
  const v = await db.one<Venue>(`${VENUE} where v.slug=$1 and v.status <> 'hidden'`, [slug])
  if (!v) throw new AppError('err_not_found', 404)
  return v
}
export const TIES = `array(select part_id::int from court_parts where whole_id=c.id order by 1) parts, array(select other_id::int from court_ties where court_id=c.id order by 1) ties`
/** The courts by sport and name. A court made of smaller ones stands right before them, so every list, map and calendar keeps them together. */
export const courts = async (db: Q, venueId: number, all = false) => together(await db.all<Court>(`select c.*, ${TIES} from courts c where venue_id=$1 and (active or $2) order by sport, name`, [venueId, all]))
/** The courts of many venues at once, by venue, also the ones that are switched off. */
export const courtsOf = async (db: Q, venueIds: number[]) => new Map([...Map.groupBy(await db.all<Court>(`select c.*, ${TIES} from courts c where venue_id = any($1::bigint[]) order by sport, name`, [venueIds]), (c) => c.venue_id)].map(([id, list]) => [id, together(list)]))
/** Puts each court made of smaller ones right before them. The list comes by sport and name. */
export function together(list: Court[]) {
  const big = wholes(list)
  if (!big.length) return list
  const out: Court[] = [], put = (c: Court) => { if (out.includes(c)) return; out.push(c); if (big.includes(c)) for (const o of list) if (inside(o, c) && !big.some((h) => inside(h, c) && inside(o, h))) put(o) }
  // The largest come first in `big`.
  for (const c of list) put(big.find((w) => w === c || inside(c, w)) ?? c)
  return out
}
/** A short mark for each court, for customers: the letter or number its name ends with, such as A for Pitch A, or else the next free letter. A court made of smaller ones is called by theirs: A–D.
    They follow the order in which the courts were made and count those that are switched off, so a mark stays what it is. `own` says that it comes from the name. */
export function marks(all: Pick<Court, 'id' | 'name' | 'parts'>[]) {
  const list = all.toSorted((a, b) => a.id - b.id), out = new Map<number, { mark: string; own: boolean }>(), single = list.filter((c) => !c.parts.length), end = (c: { name: string }) => /^[^_]*[\p{L}\d] ([A-Za-z]|\d{1,2})$/u.exec(c.name)?.[1]?.toUpperCase()
  const ends = single.map(end), taken = new Set(ends); let n = 0
  const next = () => { for (;;) { const k = n++, mark = String.fromCharCode(65 + (k % 26)) + (k < 26 ? '' : Math.floor(k / 26) + 1); if (!taken.has(mark)) return mark } }
  single.forEach((c, i) => { const e = ends[i], own = !!e && ends.indexOf(e) === ends.lastIndexOf(e); out.set(c.id, { mark: own ? e : next(), own }) })
  for (const c of list) if (c.parts.length) {
    const of = c.parts.map((p) => out.get(p)?.mark ?? '').filter(Boolean).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)), row = of.every((m, i) => !i || (m.length === 1 && m.charCodeAt(0) === of[i - 1]!.charCodeAt(0) + 1))
    out.set(c.id, { mark: row && of.length > 2 ? `${of[0]}–${of.at(-1)}` : of.join('+'), own: false })
  }
  return out
}
/** Whether a court lies wholly on a larger one. */
export const inside = (c: Court, big: Court) => c.id !== big.id && (c.parts.length ? c.parts.length < big.parts.length && c.parts.every((p) => big.parts.includes(p)) : big.parts.includes(c.id))
export interface Nest<K> { c: K; /** How many larger ones it lies on. */ depth: number; kids: Nest<K>[] }
/** The courts with those that lie on them under each, in their own order. */
export function nest<K extends Court>(list: K[]): Nest<K>[] {
  const big = wholes(list), over = (c: Court) => big.filter((w) => inside(c, w)).at(-1), put = (up: Court | undefined, depth: number): Nest<K>[] => list.filter((c) => over(c) === up).map((c) => ({ c, depth, kids: big.includes(c) ? put(c, depth + 1) : [] }))
  return put(undefined, 0)
}
/** The same as one list, each court under the one it lies on. */
export const nested = <K extends Court>(list: K[]): Nest<K>[] => { const flat = (l: Nest<K>[]): Nest<K>[] => l.flatMap((n) => [n, ...flat(n.kids)]); return flat(nest(list)) }
/** The courts that were chosen. A big court is chosen with all that lies on it: on its own it brings them along, and without one of them it is not chosen. */
export function ground(list: Court[], ids: number[]): number[] {
  const big = wholes(list), on = new Set(ids)
  for (const w of big) if (on.has(w.id) && !list.some((c) => on.has(c.id) && inside(c, w))) for (const p of w.parts) on.add(p)
  return list.filter((c) => (big.includes(c) ? c.parts.every((p) => on.has(p) || !list.some((o) => o.id === p)) : on.has(c.id))).map((c) => c.id)
}
/** The courts made of at least two of the others in this list, the largest first. Two that share only some of their parts can't be drawn around them both, so then only the first one counts. */
export function wholes(list: Court[]): Court[] {
  const here = (c: Court) => c.parts.filter((p) => list.some((o) => o.id === p)), out: Court[] = []
  for (const c of list.filter((c) => here(c).length > 1).sort((a, b) => b.parts.length - a.parts.length || a.id - b.id))
    if (out.every((o) => !c.parts.some((p) => o.parts.includes(p)) || (c.parts.length < o.parts.length && c.parts.every((p) => o.parts.includes(p))))) out.push(c)
  return out
}

export const isStaff = async (db: Q, user: User | undefined, venueId: number) => user?.desk
  // A front desk counts at its own venue, for as long as its device is connected.
  ? user.desk.venue === venueId && !!(await db.one(`select 1 from desk_devices where id=$1 and venue_id=$2 and closed_at is null and expires_at > now()`, [user.desk.device, venueId]))
  : !!user && (user.is_admin || !!(await db.one(`select 1 from venue_staff where venue_id=$1 and user_id=$2`, [venueId, user.id])))
export async function requireStaff(db: Q, user: User | undefined, venueId: number) {
  if (!user) throw new AppError('err_sign_in', 401)
  if (!(await isStaff(db, user, venueId))) throw new AppError('err_not_staff', 403)
}
export async function staffVenues(db: Db, user: User): Promise<(Venue & { /** Courts of each sport in this person's earlier venues, so colours go on from there. */ hue: Record<string, number> })[]> {
  const list = await db.all<Venue>(`${VENUE} join venue_staff s on s.venue_id=v.id where s.user_id=$1 order by v.name_en`, [user.id])
  if (list.length < 2) return list.map((v) => ({ ...v, hue: {} }))
  const n = await db.all<{ venue_id: number; sport: string; n: number }>(`select venue_id, sport, count(*)::int n from courts where active and venue_id = any($1::bigint[]) group by 1, 2`, [list.map((v) => v.id)])
  return list.map((v) => { const hue: Record<string, number> = {}; for (const r of n) if (r.venue_id < v.id) hue[r.sport] = (hue[r.sport] ?? 0) + r.n; return { ...v, hue } })
}

export async function claimVenue(db: Db, user: User, venueId: number, note: string) {
  if (await isStaff(db, user, venueId)) return
  await db.all(`insert into venue_claims (venue_id, user_id, note) values ($1,$2,$3) on conflict do nothing`, [venueId, user.id, clip(note, 500)])
}
export const reportVenue = (db: Db, venueId: number, note: string, contact: string) => {
  if (!clip(note, 1000)) throw new AppError('err_input')
  return db.all(`insert into venue_reports (venue_id,note,contact) values ($1,$2,$3)`, [venueId, clip(note, 1000), clip(contact, 100)])
}
export const openReports = (db: Db) => db.all(`select r.*, v.name_en, v.slug from venue_reports r join venues v on v.id=r.venue_id where not done order by r.id limit 100`)
export async function closeReport(db: Db, admin: User, id: number, hide: boolean) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  const r = await db.one(`update venue_reports set done=true where id=$1 returning venue_id`, [id])
  // A hidden venue stays hidden when the list is imported again.
  if (r && hide) await db.all(`update venues set status='hidden' where id=$1`, [r.venue_id])
}
export const pendingClaims = (db: Db) =>
  db.all(`select c.id, c.note, c.ran, c.created_at, v.name_en, v.slug, v.phones venue_phones, u.name, u.phone, u.phone_checked_at is not null checked
          from venue_claims c join venues v on v.id=c.venue_id join users u on u.id=c.user_id where c.status='pending' order by c.id`)
/** True when somebody runs this venue here, also while it takes no bookings. */
export const joined = async (db: Db, v: Venue) => v.is_sample || !!(await db.one(`select 1 from venue_staff where venue_id=$1 limit 1`, [v.id]))
/** The venues somebody asked for and that are still being checked. */
export const waitingClaims = (db: Db, user: User) => db.all<{ name_en: string; name_ar: string | null }>(`select v.name_en, v.name_ar from venue_claims c join venues v on v.id=c.venue_id where c.user_id=$1 and c.status='pending' order by c.id`, [user.id])
/** Opens the venues that people added themselves and that still wait. For the environments where nothing is checked. */
export const openAdded = (db: Db) => db.tx(async (q) => {
  for (const c of await q.all(`update venue_claims c set status='approved' from venues v where v.id=c.venue_id and v.added_by=c.user_id and c.status='pending' returning c.venue_id, c.user_id`)) {
    await q.all(`insert into venue_staff values ($1,$2) on conflict do nothing`, [c.venue_id, c.user_id])
    await q.all(`update venues set status='listed' where id=$1 and status='hidden'`, [c.venue_id])
  }
})
export async function decideClaim(db: Db, admin: User, claimId: number, approve: boolean) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  await db.tx(async (q) => {
    const c = await q.one(`update venue_claims set status=$2 where id=$1 and status='pending' returning venue_id, user_id`, [claimId, approve ? 'approved' : 'rejected'])
    if (!c) throw new AppError('err_not_found', 404)
    if (!approve) return
    await q.all(`insert into venue_staff values ($1,$2) on conflict do nothing`, [c.venue_id, c.user_id])
    // A venue somebody added themselves stays out of sight until we have checked who they are.
    await q.all(`update venues set status='listed' where id=$1 and status='hidden' and added_by=$2`, [c.venue_id, c.user_id])
    await record(q, c.venue_id, admin, 'person_added', { user_id: c.user_id })
  })
}

export const people = async (db: Db, user: User, venueId: number) => {
  await requireStaff(db, user, venueId)
  return db.all<{ id: number; name: string }>(`select u.id, u.name from venue_staff s join users u on u.id=s.user_id where s.venue_id=$1 order by u.id`, [venueId])
}
/**
 * Takes a person off a venue. What they ran for it goes to someone still there, because the host of a game sees
 * the players' numbers and can call it off. They may have kept the private links, so those are replaced too, and
 * nobody they asked to help can still come in.
 * `next` takes over when nobody is left. Without one, what they ran stays theirs.
 */
export async function takeOff(q: Q, venueId: number, personId: number, next?: User) {
  await q.one(`select id from venues where id=$1 for update`, [venueId])
  if (!(await q.one(`delete from venue_staff where venue_id=$1 and user_id=$2 returning user_id`, [venueId, personId]))) throw new AppError('err_not_found', 404)
  const staff = await q.one(`select user_id from venue_staff where venue_id=$1 order by user_id=$2 desc, user_id limit 1`, [venueId, next?.id ?? null]), heir = staff?.user_id ?? next?.id
  const courts = `(select id from courts where venue_id=$1)`
  if (!staff) await q.all(`update open_hours set active=false where court_id in ${courts}`, [venueId])
  if (heir) {
    const who = [venueId, personId, heir]
    await q.all(`update open_hours set added_by=$3 where added_by=$2 and court_id in ${courts}`, who)
    await q.all(`update matches set host_id=$3 where host_id=$2 and open_hour_id in (select id from open_hours where court_id in ${courts})`, who)
    await q.all(`update cups set host_id=$3 where host_id=$2 and venue_id=$1`, who)
  }
  await q.all(`update manager_invites set closed_at=now() where venue_id=$1 and created_by=$2 and closed_at is null`, [venueId, personId])
  await q.all(`update venues set desk_token = case when desk_token is null then null else $2 end, feed_token = case when feed_token is null then null else $3 end where id=$1`, [venueId, secret(24), secret(24)])
  await q.all(`update desk_links set token=$2, tries=0, tried_at=null where venue_id=$1`, [venueId, secret(24)])
  // Cashiers stay on the list, and each needs a new link.
  await q.all(`update cashiers set token=null, user_id=null where venue_id=$1`, [venueId])
  await q.all(`update desk_devices set closed_at=now() where venue_id=$1 and closed_at is null`, [venueId])
  return !!staff
}
export async function removePerson(db: Db, user: User, venueId: number, personId: number) {
  await requireStaff(db, user, venueId)
  await db.tx(async (q) => {
    if (!(await takeOff(q, venueId, personId, user)) && !user.is_admin) throw new AppError('err_last_person')
    await record(q, venueId, user, 'person_removed', { user_id: personId })
  })
}

type Times = Pick<Court, 'open_min' | 'close_min'>
/** Open around the clock. */
export const nonstop = (c: Times) => c.close_min - c.open_min >= 1440
/** Whether a court is open for the whole of a game. Around the clock a game may run into `next`, the same court a day later, when that is open by then. */
export const fits = (c: Times, start: number, minutes: number, next?: Times & { off?: unknown }) => start >= c.open_min && (start + minutes <= c.close_min || (nonstop(c) && start < c.close_min && !!next && !next.off && next.open_min + 1440 <= c.close_min && start + minutes <= next.close_min + 1440))
/** Closing at or before opening means the court closes after midnight. Games start every half hour from opening, so 12:01 is taken as 12:00, or two courts would never be free at the same time. */
export function hours(open: string, close: string) {
  const quarter = (s: string) => Math.round(parseTime(s) / 15) * 15, given = parseTime(open), o = given < 1440 ? quarter(open) % 1440 : given
  let c = quarter(close)
  if (c <= o) c += 1440
  if (o >= 1440 || c > 1800) throw new AppError('err_hours')
  return [o, c] as const
}
/** How many smaller courts one form can add. */
export const PIECES = 6
const eveningOf = (open: number, from?: unknown) => { const m = parseTime(String(from || '17:00')); return m < open ? m + 1440 : m }
/** A smaller court that is added together with the one it lies on. It takes the sport and the hours from there. */
export interface Piece { name?: string; price?: string; peak_price?: string }
/** Two courts of a venue never carry the same name: the second one gets a number. */
async function ownName(q: Q, venueId: number, name: string, id = 0) {
  const taken = new Set((await q.all(`select lower(name) n from courts where venue_id=$1 and id<>$2`, [venueId, id])).map((r) => r.n as string))
  for (let n = 1; ; n++) { const said = n === 1 ? name : `${name.slice(0, 40 - ` ${n}`.length)} ${n}`; if (!taken.has(said.toLowerCase())) return said }
}
/** Into how many parts a court can be split at once. */
export const CUTS = [2, 3, 4] as const
/** What the parts of a court are called: "Pitch 1 A", but "Pitch A 1". */
export const partNames = (name: string, n = 2) => (/(^|\s)\p{L}$/u.test(name) ? ['1', '2', '3', '4'] : ['A', 'B', 'C', 'D']).slice(0, n).map((s) => `${name.slice(0, 38)} ${s}`)
/** An equal share of a price: an exact half where that is a round amount, otherwise the nearest half of a dinar, riyal and so on. public/guide.js does the same. */
export const shareOf = (minor: number, n: number, currency: string) => { const half = parseMoney('1', currency) / 2; return Math.max(half, Math.round(minor / n / half) * half) }
/** The courts that lie right on it, without the smaller ones on those. */
export const kidsOf = (c: Court, all: Court[]) => all.filter((k) => inside(k, c) && !all.some((b) => inside(k, b) && inside(b, c)))
/** Whether it was made by joining courts that were there before it. Then those stay when it goes; the parts of a split court go. */
export const isJoined = (c: Court, all: Court[]) => kidsOf(c, all).some((k) => k.id < c.id)
/** A court that can also be rented in parts from now on, each at an equal share of its price or at the price given. Bookings that are there keep the whole court. Returns the names of the parts. */
export async function splitCourt(db: Db, user: User, venueId: number, id: number, n = 2, own: { price?: string; peak_price?: string } = {}): Promise<string[]> {
  await requireStaff(db, user, venueId)
  const all = await courts(db, venueId, true), c = all.find((k) => k.id === id), { currency } = (await db.one(`select c.currency from venues v join cities c on c.id=v.city_id where v.id=$1`, [venueId]))!
  if (!c) throw new AppError('err_not_found', 404)
  if (c.parts.length || !SPLITS.includes(c.sport) || !(CUTS as readonly number[]).includes(n)) throw new AppError('err_halves')
  const names = partNames(c.name, n), back = names.map((n) => all.find((k) => !k.active && !k.parts.length && k.sport === c.sport && k.name === n && !all.some((w) => w.parts.includes(k.id)))), share = (minor: number) => major(shareOf(minor, n, currency), currency), cost = { price: own.price || share(c.price_minor), peak_price: c.peak_price_minor === null ? '' : own.peak_price || share(c.peak_price_minor) }, clock = (m: number) => hhmm(m % 1440)
  await saveCourt(db, user, venueId, { id, name: c.name, sport: c.sport, open: clock(c.open_min), close: clock(c.close_min), price: major(c.price_minor, currency), peak_price: c.peak_price_minor === null ? '' : major(c.peak_price_minor, currency), peak_from: c.peak_from_min === null ? '' : clock(c.peak_from_min), parts: back.flatMap((k) => k?.id ?? []), pieces: names.filter((_, i) => !back[i]).map((name) => ({ name, ...cost })) })
  // Parts that were there before come back, at the price that was asked for now.
  for (const k of back) if (k) { await useCourt(db, user, venueId, k.id, true); if (own.price) await saveCourt(db, user, venueId, { id: k.id, name: k.name, sport: k.sport, open: clock(c.open_min), close: clock(c.close_min), peak_from: c.peak_from_min === null ? '' : clock(c.peak_from_min), ...cost }) }
  return names
}
/** The way back: a court that is rented only whole again. Its smaller courts go, unless they have bookings to come; those are counted, and nothing changes. One that was ever booked stays, out of service, because its bookings do. */
export async function joinCourt(db: Db, user: User, venueId: number, id: number): Promise<{ name: string; n: number; gone: string[] }> {
  await requireStaff(db, user, venueId)
  return db.tx(async (q) => {
    await q.all(`select pg_advisory_xact_lock(20260014, $1::int)`, [venueId])
    await q.all(`select id from courts where venue_id=$1 order by id for update`, [venueId])
    const all = await courts(q, venueId, true), c = all.find((k) => k.id === id)
    if (!c) throw new AppError('err_not_found', 404)
    const kids = all.filter((k) => inside(k, c)), ids = kids.map((k) => k.id), gone = kids.map((k) => k.name)
    // A piece that another combined court is made of too cannot go.
    if (!kids.length || all.some((o) => o !== c && !kids.includes(o) && !inside(c, o) && o.parts.some((p) => c.parts.includes(p)))) throw new AppError('err_parts')
    const n = (await q.one(`select count(*)::int n from bookings where court_id=any($1::bigint[]) and status in ('pending','confirmed') and upper(during) > now()`, [ids]))!.n as number
    if (n) return { name: c.name, n, gone }
    await saveParts(q, user, venueId, id, c.name, [])
    await q.all(`delete from court_parts where whole_id=any($1::bigint[]) or part_id=any($1::bigint[])`, [ids])
    await q.all(`delete from courts k where id=any($1::bigint[]) and not exists (select 1 from bookings b where b.court_id=k.id)`, [ids])
    await q.all(`update courts set active=false where id=any($1::bigint[])`, [ids])
    return { name: c.name, n: 0, gone }
  })
}
/** Two or more courts that are also rented as one. It opens when all of them are open, and each of them stays as it is. */
export async function joinCourts(db: Db, user: User, venueId: number, input: { parts: number[]; name?: string; price?: string; peak_price?: string; mixed?: boolean }): Promise<{ name: string; n: number }> {
  await requireStaff(db, user, venueId)
  const all = await courts(db, venueId), parts = [...new Set(input.parts)], list = parts.flatMap((id) => all.find((c) => c.id === id) ?? [])
  if (list.length !== parts.length || list.length < 2 || (!input.mixed && new Set(list.map((c) => c.sport)).size > 1)) throw new AppError('err_join')
  const ground = [...new Set(list.flatMap((c) => (c.parts.length ? c.parts : [c.id])))].sort((a, b) => a - b), open = Math.max(...list.map((c) => c.open_min)), close = Math.min(...list.map((c) => c.close_min)), late = list.find((c) => c.peak_from_min !== null)?.peak_from_min ?? 1020
  if (all.some((c) => String([...c.parts].sort((a, b) => a - b)) === String(ground))) throw new AppError('err_join_twice')
  if (close <= open) throw new AppError('err_join')
  const same = <K extends 'cover'>(k: K) => (new Set(list.map((c) => c[k])).size === 1 ? list[0]![k] ?? '' : ''), clock = (m: number) => hhmm(m % 1440), name = clip(input.name, 40) || clip(list.map((c) => c.name).join(' + '), 40), flat = !input.peak_price || input.peak_price === input.price || late <= open || late >= close
  return { name, n: await saveCourt(db, user, venueId, { name, sport: list[0]!.sport, cover: same('cover'), open: clock(open), close: clock(close), price: input.price, peak_price: flat ? '' : input.peak_price, peak_from: flat ? '' : clock(late), parts, pieces: [] }) }
}
/** The way back: the big court goes and the courts it joined stay as they are. With bookings to come nothing changes, and they are counted. */
export async function apartCourt(db: Db, user: User, venueId: number, id: number): Promise<{ name: string; n: number }> {
  await requireStaff(db, user, venueId)
  return db.tx(async (q) => {
    await q.all(`select pg_advisory_xact_lock(20260014, $1::int)`, [venueId])
    await q.all(`select id from courts where venue_id=$1 and id=$2 for update`, [venueId, id])
    const all = await courts(q, venueId, true), c = all.find((k) => k.id === id)
    if (!c) throw new AppError('err_not_found', 404)
    if (!isJoined(c, all)) throw new AppError('err_parts')
    const n = (await q.one(`select count(*)::int n from bookings where court_id=$1 and status in ('pending','confirmed') and upper(during) > now()`, [id]))!.n as number
    if (n) return { name: c.name, n }
    await record(q, venueId, user, 'court_parts', { court: c.name, courts: [] })
    await q.all(`delete from court_parts where whole_id=$1`, [id])
    await q.all(`delete from courts k where id=$1 and not exists (select 1 from bookings b where b.court_id=k.id)`, [id])
    await q.all(`update courts set active=false where id=$1`, [id])
    return { name: c.name, n: 0 }
  })
}
/** Returns how many bookings to come already clash because of the parts chosen. They stay until the venue moves them. */
export async function saveCourt(db: Db, user: User, venueId: number, input: Row): Promise<number> {
  await requireStaff(db, user, venueId)
  const { currency } = (await db.one(`select c.currency from venues v join cities c on c.id=v.city_id where v.id=$1`, [venueId]))!
  let name = clip(input.name, 40)
  if (!name || !isSport(input.sport)) throw new AppError('err_input')
  const [open, close] = hours(input.open, input.close)
  const peak = input.peak_price ? parseMoney(input.peak_price, currency) : null
  let peakFrom: number | null = null
  if (peak !== null) {
    peakFrom = eveningOf(open, input.peak_from)
  }
  name = await ownName(db, venueId, name, Number(input.id) || 0)
  const price = parseMoney(input.price, currency), vals = [venueId, name, input.sport, open, close, price, peak, peakFrom]
  const sizes = SIDES[input.sport as string], side = Number(input.side) || null
  if (side && !sizes?.includes(side)) throw new AppError('err_input')
  const cover = (input.cover || null) as Cover | null
  if (cover && !COVERS.includes(cover)) throw new AppError('err_input')
  return db.tx(async (q) => {
    let id = Number(input.id) || 0, roof = cover
    if (input.id) {
      const old = await q.one<Court>(`select * from courts where venue_id=$1 and id=$2 for update`, [venueId, Number(input.id)])
      if (!old) throw new AppError('err_not_found', 404)
      // Whoever doesn't send the size leaves it as it is, unless the sport is another one now.
      const now = input.side !== undefined ? side : sizes?.includes(old.side ?? 0) ? old.side : null
      if (input.cover === undefined) roof = old.cover
      await q.all(`update courts set name=$2, sport=$3, open_min=$4, close_min=$5, price_minor=$6, peak_price_minor=$7, peak_from_min=$8, active=$9, side=$11, cover=$12 where venue_id=$1 and id=$10`, [...vals, input.active ?? old.active, old.id, now, roof])
      if (old.price_minor !== price || old.peak_price_minor !== peak) await record(q, venueId, user, 'price', { court: name, court_id: old.id, from: [old.price_minor, old.peak_price_minor], to: [price, peak], peak_from: peakFrom })
      const changed = diff({ court_name: [old.name, name], sport: [old.sport, input.sport], opens: [hhmm(old.open_min), hhmm(open)], closes: [hhmm(old.close_min), hhmm(close)], peak_from: [old.peak_from_min === null ? null : hhmm(old.peak_from_min), peakFrom === null ? null : hhmm(peakFrom)], active: [old.active, input.active ?? old.active], court_side: [old.side, now], court_cover: [old.cover ?? '', roof ?? ''] })
      if (changed.length) await record(q, venueId, user, 'court', { court: name, changed })
    } else {
      id = (await q.one(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor,peak_price_minor,peak_from_min,side,cover,active) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) returning id`, [...vals, side, roof]))!.id
      await record(q, venueId, user, 'court_added', { court: name, price })
    }
    await q.all(`update venues set sports = array(select distinct unnest(sports || $2::text)) where id=$1`, [venueId, input.sport])
    if (input.parts === undefined) return 0
    const made: number[] = []
    for (const p of ((input.pieces ?? []) as Piece[]).filter((p) => clip(p.name, 40)).slice(0, PIECES)) {
      const cost = parseMoney(p.price ?? '', currency), said = await ownName(q, venueId, clip(p.name, 40)), late = p.peak_price ? parseMoney(p.peak_price, currency) : null
      made.push((await q.one(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor,peak_price_minor,peak_from_min,cover,active) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,true) returning id`, [venueId, said, input.sport, open, close, cost, late, late === null ? null : peakFrom ?? eveningOf(open), roof]))!.id)
      await record(q, venueId, user, 'court_added', { court: said, price: cost })
    }
    return saveParts(q, user, venueId, id, name, [...input.parts, ...made])
  })
}
/** Takes a court out of use, or back in. Returns how many bookings to come still stand on it. */
/** Returns how many bookings to come keep it in service. The calendar shows only courts in service, so they have to go first. */
export async function useCourt(db: Db, user: User, venueId: number, id: number, on: boolean): Promise<number> {
  await requireStaff(db, user, venueId)
  return db.tx(async (q) => {
    const c = await q.one<Court>(`select * from courts where venue_id=$1 and id=$2 for update`, [venueId, id])
    if (!c) throw new AppError('err_not_found', 404)
    const n = on ? 0 : (await q.one(`select count(*)::int n from bookings where court_id=$1 and kind='booking' and status in ('pending','confirmed') and upper(during) > now()`, [id]))!.n as number
    if (c.active !== on && !n) {
      await q.all(`update courts set active=$2 where id=$1`, [id, on])
      await record(q, venueId, user, 'court', { court: c.name, changed: diff({ active: [c.active, on] }) })
    }
    return n
  })
}
/** What a court is made of. Only the smallest pieces are kept, so a full pitch, a half and a quarter all work out from the same list: a chosen court that is made of others itself stands for its own pieces. */
async function saveParts(q: Q, user: User, venueId: number, id: number, name: string, parts: number[]) {
  await q.all(`select pg_advisory_xact_lock(20260014, $1::int)`, [venueId])
  const all = await q.all<Court>(`select c.*, ${TIES} from courts c where venue_id=$1`, [venueId]), was = all.find((c) => c.id === id)!.parts
  const chosen = [...new Set(parts)].map((n) => all.find((c) => c.id === n && c.id !== id))
  if (chosen.some((c) => !c)) throw new AppError('err_not_found', 404)
  const piecesOf = (c: Court) => (c.parts.length ? c.parts : [c.id]), next = [...new Set(chosen.flatMap((c) => piecesOf(c!)))].sort((a, b) => a - b)
  if (String(was) === String(next)) return 0
  // One court that already covers all of them would be the same ground twice, and a court cannot lie on itself.
  const over = all.filter((o) => o.id !== id && (was.length ? o.parts.length > was.length && was.every((p) => o.parts.includes(p)) : o.parts.includes(id)))
  if (next.includes(id) || chosen.some((c) => over.includes(c!)) || (next.length && chosen.some((c) => piecesOf(c!).length === next.length))) throw new AppError('err_parts')
  const set = async (whole: number, list: number[]) => {
    await q.all(`delete from court_parts where whole_id=$1`, [whole])
    for (const n of list) await q.all(`insert into court_parts (whole_id, part_id) values ($1,$2)`, [whole, n])
  }
  await set(id, next)
  // The courts this one is part of keep covering it, whatever it is made of now.
  for (const o of over) await set(o.id, [...new Set([...o.parts.filter((p) => p !== id), ...(next.length ? next : [id])])].filter((p) => p !== o.id))
  await record(q, venueId, user, 'court_parts', { court: name, courts: chosen.map((c) => c!.name) })
  return (await q.one(`select count(distinct a.id)::int n from bookings a join court_ties t on t.court_id=a.court_id join bookings b on b.court_id=t.other_id and b.during && a.during
    where a.court_id=any($1::bigint[]) and a.status in ('pending','confirmed') and b.status in ('pending','confirmed') and lower(a.during) > now()`, [[id, ...over.map((o) => o.id)]]))!.n as number
}
/** Only what is different, as [what, before, after]. */
const diff = (o: Record<string, [unknown, unknown]>) => Object.entries(o).filter(([, [a, b]]) => (a ?? '') !== (b ?? '')).map(([k, [a, b]]) => [k, a ?? '', b ?? ''])

/** Only someone from the venue can turn bookings on, which is what makes a venue 'live'. */
export async function saveSettings(db: Db, user: User, venueId: number, s: { live: boolean; auto_confirm: boolean; hold_minutes: unknown; cancel_hours: unknown; tax_percent?: unknown; deposit_percent?: unknown; pay_to?: string }) {
  await requireStaff(db, user, venueId)
  if (s.live && !(await courts(db, venueId)).length) throw new AppError('err_add_court')
  const hold = intIn(s.hold_minutes, 15, 1440), cancel = intIn(s.cancel_hours, 0, 72), tax = intIn(s.tax_percent || 0, 0, 50)
  await db.tx(async (q) => {
    const old = (await q.one(`select status, auto_confirm, hold_minutes, cancel_hours, tax_percent::float8 tax_percent, deposit_percent, pay_to from venues where id=$1 for update`, [venueId]))!
    const deposit = s.deposit_percent === undefined ? old.deposit_percent : intIn(s.deposit_percent || 0, 0, 100, 'err_deposit'), payTo = s.pay_to === undefined ? old.pay_to : clip(s.pay_to, 80)
    // Nobody can send money without knowing where.
    if (deposit > 0 && !payTo) throw new AppError('err_pay_to')
    await q.all(`update venues set status=$2, auto_confirm=$3, hold_minutes=$4, cancel_hours=$5, tax_percent=$6, deposit_percent=$7, pay_to=$8 where id=$1`, [venueId, s.live ? 'live' : 'listed', s.auto_confirm, hold, cancel, tax, deposit, payTo])
    if ((old.status === 'live') !== s.live) await record(q, venueId, user, s.live ? 'live_on' : 'live_off')
    const changed = diff({ auto_confirm: [old.auto_confirm, s.auto_confirm], hold: [old.hold_minutes, hold], cancel_hours: [old.cancel_hours, cancel], tax_percent: [old.tax_percent, tax], deposit_percent: [old.deposit_percent, deposit], pay_to: [old.pay_to, payTo] })
    if (changed.length) await record(q, venueId, user, 'settings', { changed })
  })
}
export async function setGuestAuto(db: Db, user: User, v: Venue, on: boolean) {
  await requireStaff(db, user, v.id)
  await db.tx(async (q) => {
    if (await q.one(`update venues set guest_auto=$2 where id=$1 and guest_auto<>$2 returning id`, [v.id, on])) await record(q, v.id, user, 'settings', { changed: diff({ guest_auto: [!on, on] }) })
  })
}
/** Reminding customers by itself: on or off, and how many hours before. What is left out stays. */
export async function setReminders(db: Db, user: User, v: Venue, s: { on?: boolean; hours?: unknown }) {
  await requireStaff(db, user, v.id)
  const hours = s.hours === undefined ? undefined : intIn(s.hours, 1, 2)
  await db.tx(async (q) => {
    const old = (await q.one(`select remind_auto, remind_hours from venues where id=$1 for update`, [v.id]))!, on = s.on ?? old.remind_auto, h = hours ?? old.remind_hours
    const changed = diff({ remind_auto: [old.remind_auto, on], remind_hours: [old.remind_hours, h] })
    if (!changed.length) return
    await q.all(`update venues set remind_auto=$2, remind_hours=$3 where id=$1`, [v.id, on, h])
    await record(q, v.id, user, 'settings', { changed })
  })
}
/** Venues people should find in a search engine: real ones whose own people are here. */
const JOINED = `not v.is_sample and v.status <> 'hidden' and (v.status='live' or exists (select 1 from venue_staff where venue_id=v.id))`
export const joinedVenues = (db: Db) => db.all<{ slug: string }>(`select v.slug from venues v where ${JOINED} order by v.id limit 20000`)
/** Venues that take bookings and have nobody to run them, such as after their only manager's number turned out to be somebody else's. */
export const unrunVenues = (db: Db) => db.all<{ slug: string; name_en: string; name_ar: string | null }>(`select v.slug, v.name_en, v.name_ar from venues v where v.status='live' and not v.is_sample and v.demo_until is null and not exists (select 1 from venue_staff where venue_id=v.id) order by v.id limit 100`)
/** Managers who never proved their number. Proving it on a new device first takes their venue away until the admin gives it back. */
export const unprovenManagers = async (db: Db) => (await db.one<{ n: number }>(`select count(distinct u.id)::int n from venue_staff s join users u on u.id=s.user_id join venues v on v.id=s.venue_id where u.phone_checked_at is null and not v.is_sample and v.demo_until is null`))!.n
export const hasJoined = async (db: Db, id: number) => !!(await db.one(`select 1 from venues v where v.id=$1 and ${JOINED}`, [id]))
/** The one switch that matters most, on its own. */
/** Everything the first screen of a venue asks: how many courts of each sport, one price for each sport, and the same hours for all. */
export interface First { sorts: { sport: string; n: number; /** What its courts are called, before their number. */ name: string; price: string; peak_price?: string }[]; open: string; close: string; peak_from: string }
/** The most courts of one sport the first screen adds. */
export const FIRST_COURTS = 24
/** For steps that open their own transaction, when they belong to a bigger one: they join it. */
const within = (q: Q): Db => ({ ...q, tx: (fn) => fn(q), close: async () => {} })
/** The first courts of a venue, all of them or none. Pressing twice, or two managers at once, adds them once: whoever comes second gets false. */
export async function firstCourts(db: Db, user: User, venueId: number, f: First): Promise<boolean> {
  await requireStaff(db, user, venueId)
  if (!f.sorts.length || f.sorts.some((s) => !Number.isInteger(s.n) || s.n < 1 || s.n > FIRST_COURTS)) throw new AppError('err_input')
  return db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venueId])
    if (await q.one(`select 1 from courts where venue_id=$1 limit 1`, [venueId])) return false
    const same = within(q)
    for (const { sport, n, name, price, peak_price } of f.sorts) for (let i = 1; i <= n; i++) await saveCourt(same, user, venueId, { sport, name: `${clip(name, 36)} ${i}`, open: f.open, close: f.close, price, peak_price, peak_from: f.peak_from })
    return true
  })
}
export async function setLive(db: Db, user: User, v: Venue, live: boolean) {
  await saveSettings(db, user, v.id, { ...v, live })
}

const CALLED = `v.status='listed' and not v.is_sample and v.public_booking in ('yes','likely') and (v.added_by is null or not exists (select 1 from venue_staff s where s.venue_id=v.id)) and (cardinality(v.phones) > 0 or v.whatsapp is not null)`
/** The sports of a city with somewhere to play, booked here or by phone, the most places first. */
export const citySports = (db: Db, city: number) => db.all<{ sport: string; n: number }>(
  `select p.sport, count(*)::int n from venues v, unnest(v.sports) p(sport) where p.sport = any($2) and v.city_id=$1 and (exists (select 1 from courts k where k.venue_id=v.id and v.status='live' and k.active and k.sport=p.sport) or (${CALLED}))
   group by 1 order by 2 desc, 1`, [city, SPORTS])
/** Places somebody can call to book: on our list, not run by anybody here, and open to everybody as far as we know. */
export const callVenues = (db: Db, f: { city: number; sport?: string; q?: string }) => db.all<Venue>(
  `${VENUE} where v.city_id=$1 and ${CALLED} and ($2::text is null or $2 = any(v.sports)) and v.sports && $4::text[]
     and ($3::text is null or v.name_en ilike '%' || $3 || '%' or v.name_ar ilike '%' || $3 || '%' or v.area ilike '%' || $3 || '%' or v.area = any($5))
   order by v.name_en limit 500`, [f.city, f.sport || null, f.q || null, SPORTS, areasOf(f.q)])

/** Words that half the list has in its name. They say little about which venue is meant. */
const COMMON = new Set(['padel', 'paddle', 'al', 'el', 'football', 'soccer', 'futsal', 'tennis', 'pickleball', 'basketball', 'club', 'sport', 'sports', 'center', 'centre', 'academy', 'court', 'courts', 'field', 'fields', 'pitch', 'stadium', 'arena', 'complex', 'the', 'بادل', 'كرة', 'قدم', 'القدم', 'تنس', 'نادي', 'رياضي', 'الرياضي', 'رياضة', 'مركز', 'ملعب', 'ملاعب', 'أكاديمية', 'اكاديمية', 'مجمع'])
const LETTERS: Record<string, string> = { ب: 'b', پ: 'b', ت: 't', ط: 't', ث: 't', ة: '', ج: 'j', ح: 'h', خ: 'k', د: 'd', ض: 'd', ذ: 'd', ر: 'r', ز: 'z', ظ: 'z', س: 's', ص: 's', ش: 's', غ: 'j', ف: 'f', ڤ: 'f', ق: 'k', ك: 'k', گ: 'j', ل: 'l', م: 'm', ن: 'n', ه: 'h' }
/** The consonants of a word, the same for "Padel" and "بادل", because most venues have a name in one script only. */
const bones = (w: string) => (/[\u0600-\u06ff]/.test(w) ? [...w.replace(/^ال(?=..)/, '')].map((c) => LETTERS[c] ?? '').join('')
  : w.replace(/ph/g, 'f').replace(/kh|ck|[cq]/g, 'k').replace(/sh/g, 's').replace(/th/g, 't').replace(/dh/g, 'd').replace(/gh|g/g, 'j').replace(/x/g, 'ks').replace(/p/g, 'b').replace(/v/g, 'f').replace(/[^bcdfhjklmnrstz]/g, '')).replace(/(.)\1+/g, '$1')
const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const arabic = (s: string) => /[\u0600-\u06ff]/.test(s)
const sameWord = (a: string, b: string) => { if (a === b || (a.length > 2 && b.startsWith(a))) return true; const k = bones(a); return k !== '' && k === bones(b) && (k.length > 2 || (arabic(a) !== arabic(b))) }
/** Venues whose name shares its telling words with what somebody typed, the closest first. */
export function alike<T extends { name_en: string; name_ar: string | null; area?: string | null }>(list: T[], typed: string, city: City, most = 8): T[] {
  const places = new Set(words(`${city.name_en} ${city.name_ar}`)), all = [...new Set(words(typed))], own = all.filter((w) => !places.has(w)), asked = own.length ? own : all, weight = (w: string) => COMMON.has(w) ? .25 : 1, total = asked.reduce((n, w) => n + weight(w), 0)
  return list.map((v) => { const has = words(`${v.name_en} ${v.name_ar ?? ''} ${v.area ?? ''} ${AREAS_AR[v.area ?? ''] ?? ''}`); return { v, n: asked.reduce((n, w) => n + (has.some((h) => sameWord(w, h)) ? weight(w) : 0), 0) / total } })
    .filter((r) => r.n >= .5).sort((a, b) => b.n - a.n).slice(0, most).map((r) => r.v)
}

/** What players read about the place. Its own people can put any of it right. */
export interface Details { name_en?: string; name_ar?: string; about?: string; area?: string; address?: string; lat?: unknown; lng?: unknown; phone?: string; whatsapp?: string; /** What can be played there. Left out, it stays as it is. */ sports?: string[] }
const sportsOf = (list: string[] = []) => SPORTS.filter((s) => list.includes(s))
function details(d: Details, dial: string) {
  const name = clip(d.name_en, 80) || clip(d.name_ar, 80)
  if (name.length < 2) throw new AppError('err_venue_name')
  const spot = (v: unknown, max: number) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > max) throw new AppError('err_spot'); return Math.round(n * 1e6) / 1e6 }
  const lat = spot(d.lat, 90), lng = spot(d.lng, 180)
  if ((lat === null) !== (lng === null)) throw new AppError('err_spot')
  return { name_en: name, name_ar: clip(d.name_ar, 80) || null, about: clip(d.about, 600), area: clip(d.area, 60) || null, address: clip(d.address, 160) || null, lat, lng, phone: d.phone ? normalPhone(d.phone, dial) : null, whatsapp: d.whatsapp ? normalPhone(d.whatsapp, dial) : null }
}
/** The middle of each area we know venues in, to find a place on the map by its name. */
export const areas = (db: Db, cityId: number) => db.all<{ area: string; lat: number; lng: number }>(`select area, avg(lat)::float8 lat, avg(lng)::float8 lng from venues where city_id=$1 and not is_sample and not details_by_venue and status <> 'hidden' and lat is not null and area !~ '[(/]' group by area order by area`, [cityId])
export async function saveDetails(db: Db, user: User, v: Venue, input: Details) {
  await requireStaff(db, user, v.id)
  // A sport with a court stays, and so does one we have no court for, such as swimming.
  let sports = v.sports
  if (input.sports) {
    const has = (await courts(db, v.id)).map((c) => c.sport), now = [...sportsOf([...input.sports, ...has]), ...v.sports.filter((s) => !isSport(s))]
    if (!now.length) throw new AppError('err_sport')
    sports = [...v.sports.filter((s) => now.includes(s)), ...now.filter((s) => !v.sports.includes(s))]
  }
  const d = details(input, v.dial), phones = d.phone ? [d.phone, ...v.phones.slice(1).filter((p) => p !== d.phone)] : v.phones.slice(1)
  const changed = diff({ name_l: [v.name_en, d.name_en], name_ar_l: [v.name_ar, d.name_ar], about_l: [v.about, d.about], sports: [v.sports.join(), sports.join()], area: [v.area, d.area], address_l: [v.address, d.address], spot_l: [v.lat === null ? null : `${v.lat}, ${v.lng}`, d.lat === null ? null : `${d.lat}, ${d.lng}`], phone: [v.phones[0], d.phone], whatsapp: [v.whatsapp, d.whatsapp] })
  if (!changed.length) return
  await db.tx(async (q) => {
    await q.all(`update venues set name_en=$2, name_ar=$3, about=$4, area=$5, address=$6, lat=$7, lng=$8, phones=$9, whatsapp=$10, sports=$11, details_by_venue=true where id=$1`, [v.id, d.name_en, d.name_ar, d.about, d.area, d.address, d.lat, d.lng, phones, d.whatsapp, sports])
    await record(q, v.id, user, 'details', { changed })
  })
}
const slugFor = (name: string) => `${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'venue'}-${secret(4).replace(/[^a-z0-9]/gi, '').toLowerCase() || '1'}`
/** A venue an admin puts on the list for somebody who asked. Nobody runs it until they open their invitation, and the number of who asked is theirs to publish. */
export async function addListed(db: Db, admin: User, city: City, input: Details) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  const d = details(input, city.dial), sports = sportsOf(input.sports), slug = slugFor(d.name_en)
  if (!sports.length) throw new AppError('err_sport')
  await db.tx(async (q) => {
    const v = (await q.one(`insert into venues (city_id,slug,name_en,address,phones,sports,status,added_by,details_by_venue) values ($1,$2,$3,$4,$5,$6,'listed',$7,true) returning id`, [city.id, slug, d.name_en, d.address, [], sports, admin.id]))!
    await record(q, v.id, admin, 'venue_added')
  })
  return slug
}
/** Somebody who already runs a venue here gets the next one at once, and so does everybody outside production, where only invited people are (`trust`). Anyone else is checked first, like any claim. */
export async function addVenue(db: Db, user: User, city: City, input: Details & { sport?: string; logo?: Picture }, trust = false) {
  const d = details(input, city.dial), known = trust || (await staffVenues(db, user)).length > 0
  const sports = sportsOf(input.sports ?? [input.sport ?? ''])
  if (!sports.length) throw new AppError('err_sport')
  if ((await db.one(`select count(*)::int n from venues where added_by=$1 and created_at > now() - interval '30 days'`, [user.id]))!.n >= (known ? 20 : 2)) throw new AppError('err_many_venues', 429)
  const slug = slugFor(d.name_en)
  await db.tx(async (q) => {
    const v = (await q.one(`insert into venues (city_id,slug,name_en,name_ar,about,area,address,lat,lng,phones,whatsapp,sports,status,added_by,details_by_venue) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true) returning id`,
      [city.id, slug, d.name_en, d.name_ar, d.about, d.area, d.address, d.lat, d.lng, d.phone ? [d.phone] : [], d.whatsapp, sports, known ? 'listed' : 'hidden', user.id]))!
    if (known) await q.all(`insert into venue_staff values ($1,$2)`, [v.id, user.id])
    else await q.all(`insert into venue_claims (venue_id, user_id, note) values ($1,$2,'')`, [v.id, user.id])
    if (input.logo) await putLogo(q, v.id, input.logo)
    await record(q, v.id, user, 'venue_added')
  })
  return { slug, known }
}
/** A new venue together with its first courts. When a price or an hour can't be read, neither is there. */
export const addWithCourts = (db: Db, user: User, city: City, input: Parameters<typeof addVenue>[3], first: First, trust = false) => db.tx(async (q) => {
  const all = within(q), r = await addVenue(all, user, city, input, trust)
  if (r.known) await firstCourts(all, user, (await getVenue(all, r.slug)).id, first)
  return r
})

export const MAP_W = 24, MAP_H = 16
export interface Box { x: number; y: number; w: number; h: number }
const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const around = (l: Box[]): Box => { const x = Math.min(...l.map((b) => b.x)), y = Math.min(...l.map((b) => b.y)); return { x, y, w: Math.max(...l.map((b) => b.x + b.w)) - x, h: Math.max(...l.map((b) => b.y + b.h)) - y } }
const sizeOf = (sport: string): [number, number] => ['soccer', 'rugby', 'cricket'].includes(sport) ? [10, 6] : ['basketball', 'volleyball'].includes(sport) ? [8, 5] : [6, 3]
/** Where each court lies, in steps of the map. Courts nobody has placed yet are laid out in rows, so a new venue has a sensible map from the start.
 *  A court made of smaller ones has no place of its own: it is the ground its parts lie on, so they are moved next to each other when they are far apart. */
export function layout(list: Court[]): Map<number, Box> {
  // What nobody has placed yet gets smaller, all of it alike, until there is room for every court.
  for (const k of [1, .85, .7, .6, .5, .4]) { const all = arrange(list, k); if (all) return all }
  return arrange(list, .4, true)!
}
/** Nothing when a court finds no room, unless they may lie on each other. */
function arrange(list: Court[], scale: number, anyway = false): Map<number, Box> | undefined {
  const out = new Map<number, Box>(), big = wholes(list), whole = new Set(big.map((c) => c.id))
  for (const c of list) if (c.map_x !== null && !whole.has(c.id)) out.set(c.id, { x: c.map_x, y: c.map_y!, w: c.map_w!, h: c.map_h! })
  // A court that was cut in pieces keeps its place: they share it, side by side.
  for (const c of [...big].reverse()) {
    const own = list.filter((o) => c.parts.includes(o.id) && !whole.has(o.id)), n = own.length, wide = (c.map_w ?? 0) >= (c.map_h ?? 0), each = Math.floor((wide ? c.map_w ?? 0 : c.map_h ?? 0) / n)
    if (c.map_x === null || each < 2 || own.some((o) => out.has(o.id))) continue
    for (const [i, o] of own.entries()) out.set(o.id, wide ? { x: c.map_x + i * each, y: c.map_y!, w: each, h: c.map_h! } : { x: c.map_x, y: c.map_y! + i * each, w: c.map_w!, h: each })
  }
  const free = (b: Box) => ![...out.values()].some((o) => meet({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 }, o))
  for (const [n, c] of big.entries()) {
    if (big.slice(0, n).some((o) => o.parts.includes(c.parts[0]!))) continue
    // Halves of a pitch in quarters keep their own quarters together.
    const half = (id: number) => big.findIndex((o, i) => i > n && o.parts.includes(id)), at = (o: Court) => out.get(o.id)
    const parts = list.filter((o) => c.parts.includes(o.id)).sort((a, b) => half(a.id) - half(b.id) || (at(a)?.y ?? 99) - (at(b)?.y ?? 99) || (at(a)?.x ?? 99) - (at(b)?.x ?? 99)), boxes = parts.flatMap((o) => at(o) ?? [])
    if (boxes.length === parts.length) {
      const all = around(boxes), rest = [...out].filter(([id]) => !c.parts.includes(id)).map(([, b]) => b)
      if (all.w * all.h <= 1.8 * boxes.reduce((n, b) => n + b.w * b.h, 0) && !rest.some((b) => meet(all, { x: b.x + b.w / 2, y: b.y + b.h / 2, w: 0.1, h: 0.1 }))) continue
    }
    for (const o of parts) out.delete(o.id)
    const from = boxes[0] ?? (c.map_x !== null ? { x: c.map_x, y: c.map_y!, w: 0, h: 0 } : { x: 1, y: 2, w: 0, h: 0 }), [w0, h0] = boxes[0] ? [boxes[0].w, boxes[0].h] : sizeOf(parts[0]!.sport)
    let best: { score: number; x: number; y: number; w: number; h: number; cols: number } | undefined
    for (let k = boxes[0] ? 1 : scale; !best && k > 0.2; k -= 0.15) {
      const w = Math.max(2, Math.round(w0 * k)), h = Math.max(2, Math.round(h0 * k))
      // Any narrower and their names can't be read. The courts around them get smaller first.
      if (w < 4 && !anyway && !boxes[0]) return
      for (let cols = 1; cols <= parts.length; cols++) {
        if (parts.length % cols && cols > 1) continue
        const W = cols * w, H = Math.ceil(parts.length / cols) * h, shape = Math.abs(Math.log(Math.max(W, H) / Math.min(W, H) / 1.6)) * 8
        for (let y = 2; y + H < MAP_H; y++) for (let x = 1; x + W < MAP_W; x++) { const score = shape + Math.abs(x - from.x) + Math.abs(y - from.y); if ((!best || score < best.score) && free({ x, y: y - 1, w: W, h: H + 1 })) best = { score, x, y, w, h, cols } }
      }
    }
    if (!best && !anyway) return
    best ??= { score: 0, x: 0, y: 0, w: 3, h: 2, cols: parts.length }
    for (const [i, o] of parts.entries()) out.set(o.id, { x: best.x + (i % best.cols) * best.w, y: best.y + Math.floor(i / best.cols) * best.h, w: best.w, h: best.h })
  }
  for (const c of list) {
    if (out.has(c.id) || whole.has(c.id)) continue
    let spot: Box | undefined
    const [w, h] = sizeOf(c.sport).map((n) => Math.max(2, Math.round(n * scale))) as [number, number]
    search: for (let y = 1; y + h <= MAP_H; y++) for (let x = 1; x + w <= MAP_W; x++) if (free({ x, y, w, h })) { spot = { x, y, w, h }; break search }
    if (!spot && !anyway) return
    out.set(c.id, spot ?? { x: 0, y: 0, w: 4, h: 2 })
  }
  for (const c of big) out.set(c.id, around(list.flatMap((o) => (c.parts.includes(o.id) && !whole.has(o.id) ? out.get(o.id)! : []))))
  return out
}
/** A court as it is drawn. `head` is the strip of a big court above its parts, where its name stands. `on` is the big court it lies on. */
export interface Place extends Box { head?: number; on?: number }
/** The map as it is drawn: a court made of smaller ones is the ground around them, with a strip for its own name. */
export function places(list: Court[]): Map<number, Place> {
  const raw = layout(list), out = new Map<number, Place>(raw), big = wholes(list)
  /** Moves what lies on a big court from the box around its parts into what is left below the strip. */
  const lay = (c: Court, to: Box, grown: boolean) => {
    const pad = Math.min(.4, to.w * .05), head = grown ? 1.3 : Math.min(1.3, to.h * .28), room = { x: to.x + pad, y: to.y + head, w: to.w - 2 * pad, h: to.h - head - pad }, from = raw.get(c.id)!, kx = room.w / from.w, ky = room.h / from.h
    const into = (b: Box): Box => ({ x: room.x + (b.x - from.x) * kx, y: room.y + (b.y - from.y) * ky, w: b.w * kx, h: b.h * ky }), subs = big.filter((o) => o !== c && o.parts.every((p) => c.parts.includes(p))), top = subs.filter((o) => !subs.some((s) => s !== o && o.parts.every((p) => s.parts.includes(p))))
    out.set(c.id, { ...to, head, on: out.get(c.id)?.on })
    for (const s of top) { out.set(s.id, { ...raw.get(s.id)!, on: c.id }); lay(s, into(raw.get(s.id)!), false) }
    for (const id of c.parts) if (raw.has(id) && !top.some((s) => s.parts.includes(id))) out.set(id, { ...into(raw.get(id)!), on: c.id })
  }
  for (const c of big) {
    if (big.some((o) => o !== c && o.parts.length > c.parts.length && o.parts.includes(c.parts[0]!))) continue
    const b = raw.get(c.id)!, more = { x: b.x - .4, y: b.y - 1.3, w: b.w + .8, h: b.h + 1.7 }, fits = more.x >= 0 && more.y >= 0 && [...out].every(([id, o]) => id === c.id || c.parts.includes(id) || big.some((k) => k.id === id && k.parts.every((p) => c.parts.includes(p))) || !meet(more, o))
    lay(c, fits ? more : b, fits)
  }
  return out
}
/** Room on the map for one more court, as big as `like` if it fits, or else smaller. */
export function freeSpot(taken: Box[], like: { w: number; h: number }): Box | undefined {
  for (const [w, h] of [[like.w, like.h], [6, 4], [4, 3]] as const) for (let y = 1; y + h < MAP_H; y++) for (let x = 1; x + w < MAP_W; x++)
    if (!taken.some((o) => x - 1 < o.x + o.w && o.x < x + w + 1 && y - 1 < o.y + o.h && o.y < y + h + 1)) return { x, y, w, h }
}
export async function saveMap(db: Db, user: User, venueId: number, boxes: (Box & { id: number })[]) {
  await requireStaff(db, user, venueId)
  await db.tx(async (q) => {
    for (const b of boxes.slice(0, 100)) {
      const w = intIn(b.w, 2, MAP_W), h = intIn(b.h, 2, MAP_H)
      await q.all(`update courts set map_x=$3, map_y=$4, map_w=$5, map_h=$6 where venue_id=$1 and id=$2`, [venueId, b.id, intIn(b.x, 0, MAP_W - w), intIn(b.y, 0, MAP_H - h), w, h])
    }
    await record(q, venueId, user, 'map')
  })
}
