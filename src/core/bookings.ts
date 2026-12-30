import type { Db, Q, Row } from '../db.ts'
import { AppError, addDays, at, clip, hhmm, intIn, isDate, localDate, normalPhone, parseMoney, secret, sha256, today, type User } from './base.ts'
import { playersIn, tellBooking, tellMatch } from './alerts.ts'
import { record, type Change } from './history.ts'
import { queue, sentByHand, toTell } from './messages.ts'
import { HOLD, collecting, endPool, returnOnline, startPool, tellBack, wantPeople, type Pool } from './pools.ts'
import { dayOf, onDates, openMinutes } from './rules.ts'
import { onDay, type DayCourt } from './prices.ts'
import { coachFor, lessonPrice, teaches, worksOn, type Coach } from './coaches.ts'
import { putItems, sumOf, type Line, type Want } from './shop.ts'
import { giveBack, memberPriceOf, percentOff, useOwn } from './passes.ts'
import { TIES, courts, fits, nonstop, requireStaff, type Court, type Venue } from './venues.ts'

export const STEP = 30
/** The usual lengths, and every length somebody can ask for. */
export const DURATIONS = [60, 90, 120]
export const LENGTHS = [60, 90, 120, 150, 180, 210, 240]
/** How far ahead players can book. */
export const MAX_DAYS = 30
const MAX_UPCOMING = 6
/** How many courts one press can book at the same time. */
export const MAX_COURTS = 4
const HOLDS = `('pending','confirmed','completed','no_show')`

export interface Booking {
  id: number; court_id: number; starts: Date; ends: Date; /** When it was booked. */ created: Date; kind: 'booking' | 'block'
  status: 'pending' | 'confirmed' | 'completed' | 'no_show' | 'cancelled' | 'declined' | 'expired'
  source: 'web' | 'assistant' | 'venue' | 'calendar'; user_id: number | null; customer_name: string; customer_phone: string | null
  note: string; /** What the customer wrote for the venue while booking. */ customer_note: string; price_minor: number; /** What was agreed at first, when the venue has lowered it since. */ first_price_minor: number | null; paid_minor: number; paid_by: string | null; /** How many people share the price, those who have paid included, and how many of them have paid. */ split_n: number | null; shares_in: number; series_id: string | null
  expires_at: Date | null; court: string; sport: string; side: number | null; cover: 'indoor' | 'outdoor' | null; venue_id: number; slug: string; name_en: string; name_ar: string | null; area: string | null; cancel_hours: number; tz: string; currency: string; city_id: number
  no_shows?: number
  channel: Channel | null; guest_token: string | null; guest_lang: string | null; tell: News | null; /** The venue gave it another time. */ moved: boolean; /** Asked for beforehand, as part of the price. */ deposit_minor: number; reminded_at: Date | null; /** How the app reminded them by itself. */ reminded_how: 'app' | 'message' | 'practice' | null; pay_asked_at: Date | null; receipt_at: Date | null; pay_to: string
  /** The mark of courts booked in one go, and the names of the others that still stand. */ party: string | null; beside: string[] | null
  /** Friends pay for it together before it is confirmed. */ pool: Pool | null; pool_id: number | null
  /** How much of what was paid came from a package. That is no money to give back. */ pass_minor: number
  /** Who teaches, when it is a lesson. */ coach_id: number | null; coach: string | null
  /** The part of `price_minor` that is for items, what they are, and when they were handed over. */ shop_minor: number; items: Line[] | null; items_given_at: Date | null
}
type News = 'yes' | 'no' | 'off' | 'moved'
/** Where a booking link can be put. The link says which, so the venue sees what brings bookings. */
export const CHANNELS = ['link', 'whatsapp', 'instagram', 'google', 'website', 'qr', 'facebook', 'tiktok'] as const
export type Channel = (typeof CHANNELS)[number]
export const isChannel = (s: unknown): s is Channel => CHANNELS.includes(s as Channel)
/** Somebody who books from a venue's link without an account. Nobody has checked the number. */
export interface Guest { /** Which visitor this is, from visitorKey(). */ visitor?: string; guest: true; name: string; phone: string; lang: string }
/** One number holds only a few times, and a crowd of made-up requests cannot fill a venue. */
const GUEST_UPCOMING = 3, GUEST_HOURLY = 20, /** The sample venues are there to try things out, by many people at once. */ SAMPLE_HOURLY = 500
/** Requests without an account that still wait for an answer hold their time, so only so many can wait for one day of a venue: made-up ones never take a whole evening. */
const GUEST_WAITING = (courts: number) => 3 + 2 * courts
/** And only so many of them from one visitor. A phone network can show many people as one, so a venue with more courts takes more. */
const VISITOR_WAITING = (courts: number) => Math.max(2, courts)
/** What a booking says about the friends who pay for it together. */
const POOL = `case when b.pool_id is not null then (select jsonb_build_object('id',p.id,'token',p.token,'people',p.people,'sum',p.sum_minor,'done',p.done_at is not null,'in',coalesce(sum(s.people) filter (where s.state='in'),0),'sent',coalesce(sum(s.people) filter (where s.state='sent'),0)) from pools p left join pool_shares s on s.pool_id=p.id where p.id=b.pool_id group by p.id) end pool`
const SELECT = `select b.id, b.court_id, lower(b.during) starts, upper(b.during) ends, b.created_at created, b.kind, b.status, b.source, b.user_id,
  b.customer_name, b.customer_phone, b.note, b.customer_note, b.price_minor, b.first_price_minor, b.paid_minor, (select string_agg(method, ',' order by method) from (select method from payments where booking_id=b.id group by method having sum(amount_minor) > 0) m) paid_by, b.split_n, (select coalesce(sum(p.people),0)::int from payments p where p.booking_id=b.id and p.share and not exists (select 1 from payments u where u.undoes=p.id)) shares_in, b.series_id, b.expires_at, b.channel, b.guest_token, b.guest_lang, b.tell, b.moved, b.deposit_minor, b.reminded_at, b.reminded_how, b.pay_asked_at, b.receipt_at, v.pay_to, b.party, case when b.party is not null then (select array_agg(k.name order by k.id) from bookings o join courts k on k.id=o.court_id where o.party=b.party and o.id<>b.id and o.status in ('pending','confirmed','completed')) end beside, ${POOL},
  b.pool_id, coalesce((select p.amount_minor from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=b.id and x.undone_at is null),0) pass_minor, b.shop_minor, b.items_given_at, (select jsonb_agg(jsonb_build_object('id',i.item_id,'kind',i.kind,'name',i.name,'price',i.price_minor,'qty',i.qty) order by i.created_at, i.item_id) from booking_items i where i.booking_id=b.id) items, b.coach_id, (select name from coaches where id=b.coach_id) coach,
  c.name court, c.sport, c.side, c.cover, v.id venue_id, v.slug, v.name_en, v.name_ar, v.area, v.cancel_hours, v.city_id, y.tz, y.currency
  from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id`

/** Requests the venue never answered stop holding the court. */
export const expire = (q: Q) => q.all(`with late as (update bookings set status='expired' where status='pending' and expires_at <= now() returning id, court_id)
  insert into history (venue_id, via, action, booking_id, data) select c.venue_id, 'system', 'expired', late.id, jsonb_build_object('court', c.name) from late join courts c on c.id=late.court_id`)

export function priceFor(c: Court, start: number, minutes: number) {
  let total = 0
  for (let m = start; m < start + minutes; m += STEP) {
    const peak = c.peak_price_minor !== null && c.peak_from_min !== null && m >= c.peak_from_min
    total += ((c.hours?.find((h) => m >= h.from_min && m < h.to_min)?.price_minor ?? (peak ? c.peak_price_minor! : c.price_minor)) * STEP) / 60
  }
  return Math.round(total)
}

/** What the court costs, without the items that were added. Everything about times, courts, members and packages counts with this. */
export const courtPrice = (b: Pick<Booking, 'price_minor'> & { shop_minor?: number }) => b.price_minor - (b.shop_minor ?? 0)
/** A share of the price in whole units of money, because nobody sends 13.37. Never more than the price. */
export function depositFor(price: number, percent: number, currency: string) {
  const unit = parseMoney(1, currency)
  return Math.min(price, Math.ceil((price * percent) / 100 / unit) * unit)
}
/** What is still missing of the deposit. */
export const depositLeft = (b: Pick<Booking, 'deposit_minor' | 'price_minor' | 'paid_minor'>) => Math.max(0, Math.min(b.deposit_minor, b.price_minor) - b.paid_minor)

const taken = (e: any) => e?.code === '23P01' || e?.code === '40P01'
/** The court is taken, or only the coach is. */
const clash = (e: any) => new AppError(e?.constraint === 'no_double_coach' || /no_double_coach/.test(String(e?.message)) ? 'err_coach_busy' : 'err_taken', 409)
async function insert(q: Q, v: Row): Promise<number> {
  try {
    const r = await q.one(
      `insert into bookings (court_id, during, kind, status, source, user_id, customer_name, customer_phone, note, price_minor, series_id, expires_at, channel, guest_token, guest_lang, deposit_minor, party, customer_note, first_price_minor, coach_id, coach_percent, coach_minor)
       values ($1, tstzrange($2,$3), $4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) returning id`,
      [v.court_id, v.from, v.to, v.kind ?? 'booking', v.status, v.source, v.user_id ?? null, v.customer_name ?? '', v.customer_phone ?? null,
        v.note ?? '', v.price_minor ?? 0, v.series_id ?? null, v.expires_at ?? null, v.channel ?? null, v.guest_token ?? null, v.guest_lang ?? null, v.deposit_minor ?? 0, v.party ?? null, v.customer_note ?? '', v.first_price_minor ?? null, v.coach?.id ?? null, v.coach?.pay_percent ?? null, v.coach?.pay_minor ?? null])
    return r!.id
  } catch (e) {
    if (taken(e)) throw clash(e)
    throw e
  }
}

/** True when a booking of that court stops this one from being used. */
export const uses = (c: Pick<Court, 'id' | 'ties'>, courtId: number) => c.id === courtId || c.ties.includes(courtId)
export interface Slot { start_min: number; time: string; price_minor: number; /** The usual price, when today's is lower. */ usual_minor?: number }
export async function availability(db: Db, venue: Venue, date: string, minutes = 60, sport?: string, now = new Date(), without: number[] = []) {
  return (await openDays(db, venue, [date], minutes, sport, now, without)).get(date) ?? []
}
type Open = { court: DayCourt; slots: Slot[]; taken: number[] }[]
/** The free times of several days at once. `taken` are the times still to come that somebody has. `without` are bookings that hold nothing here, because they are being changed. */
export async function openDays(db: Db, venue: Venue, dates: string[], minutes = 60, sport?: string, now = new Date(), without: number[] = []) {
  const out = new Map<string, Open>()
  if (venue.status !== 'live' || !dates.length) return out
  for (const d of dates) checkRange(d, minutes, venue.tz, now)
  await expire(db)
  const times = await timesOn(db, (await courts(db, venue.id)).filter((c) => !sport || c.sport === sport), dates, venue.tz, now, without)
  for (const d of dates) out.set(d, times(d, minutes))
  return out
}
/** The free times of one day at many venues of one city, for every length somebody can ask for: everything is read once, however many venues there are.
    `of` gives the courts of each venue that take bookings. */
export async function openEverywhere(db: Db, of: Map<number, Court[]>, date: string, tz: string, now = new Date(), without: number[] = []) {
  checkRange(date, 60, tz, now)
  await expire(db)
  const times = await timesOn(db, [...of.values()].flat(), [date], tz, now, without)
  return (venueId: number, minutes: number) => times(date, minutes, of.get(venueId) ?? [])
}
/** Reads what these courts have on some days, and works out the free times of one of those days for a length. */
async function timesOn(db: Db, all: Court[], dates: string[], tz: string, now: Date, without: number[]) {
  const sorted = [...dates].sort(), rows = await db.all<{ court_id: number; s: Date; e: Date }>(
    `select court_id, lower(during) s, upper(during) e from bookings
      where court_id = any($1) and during && tstzrange($2,$3) and status in ${HOLDS} and not (id = any($4::bigint[]))`,
    [[...new Set(all.flatMap((c) => [c.id, ...c.ties]))], at(sorted[0]!, 0, tz), at(sorted.at(-1)!, 1800, tz), without])
  const busy = Map.groupBy(rows, (b) => b.court_id), byId = (list: DayCourt[]) => new Map(list.map((c) => [c.id, c]))
  // A court that never closes needs the day after too, because a late game ends in it.
  const always = all.some(nonstop), read = async (days: string[]) => new Map(await Promise.all(days.map(async (d) => [d, byId(await onDay(db, all, d))] as const)))
  const on = await read(dates), after = always ? await read(dates.map((d) => addDays(d, 1))) : undefined
  return (date: string, minutes: number, list = all): Open => list.map(({ id }) => {
    const court = on.get(date)!.get(id)!, next = after?.get(addDays(date, 1))?.get(id), held = [id, ...court.ties].flatMap((k) => busy.get(k) ?? []), slots: Slot[] = [], taken: number[] = []
    if (!court.off) for (let m = court.open_min; fits(court, m, minutes, next); m += STEP) {
      const s = at(date, m, tz), e = at(date, m + minutes, tz)
      if (s <= now) continue
      if (held.some((b) => b.s < e && b.e > s)) { taken.push(m); continue }
      const price = priceFor(court, m, minutes), usual = court.usual ? priceFor(court.usual, m, minutes) : price
      slots.push({ start_min: m, time: hhmm(m), price_minor: price, ...(usual > price ? { usual_minor: usual } : {}) })
    }
    return { court, slots, taken }
  })
}
function checkRange(date: string, minutes: number, tz: string, now: Date) {
  if (!isDate(date)) throw new AppError('err_date')
  if (!LENGTHS.includes(minutes)) throw new AppError('err_duration')
  const t = today(tz, now)
  // Yesterday still counts, because its courts can be open past midnight.
  if (date < addDays(t, -1) || date > addDays(t, MAX_DAYS)) throw new AppError('err_date_range')
}

interface Wanted { court_id: number; start_min: number; /** The price and the deposit the person was shown. */ seen_minor?: number; seen_deposit?: number }
/** How much time a venue gets at least, while somebody is there, to answer a request. */
const TO_ANSWER = 3_600_000
/** Until when a venue can answer a request: `lead` minutes before the game. When nobody is there at that moment, the end of the time before it counts.
    It always gets an hour in which somebody is there, so a request at 5 in the morning can wait, but never past the start of the game. */
export function answerBy(now: Date, start: Date, lead: number, open: (readonly [Date, Date])[]): Date {
  const spans: [number, number][] = []
  for (const [a, b] of open.map(([a, b]) => [Math.max(+a, +now), Math.min(+b, +start)] as [number, number]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0])) { const l = spans.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else spans.push([a, b]) }
  let left = TO_ANSWER, soonest = +start
  for (const [a, b] of spans) { if (b - a >= left) { soonest = a + left; break } left -= b - a }
  const last = +start - lead * 60_000
  if (soonest >= last) return new Date(soonest)
  return new Date(spans.some(([a, b]) => a <= last && last <= b) ? last : spans.findLast(([, b]) => b <= last)![1])
}
/** By day somebody answers the phone, also while the courts are closed. */
const AWAKE = [600, 1320] as const
/** When somebody is there to answer, on the last days before the game: by day, and as long as one of these courts is open. */
async function answerHours(q: Q, list: Court[], date: string, tz: string, now: Date) {
  const T = addDays(today(tz, now), -1), days = Array.from({ length: 3 }, (_, n) => addDays(date, -n)).filter((d) => d >= T)
  return [...await onDates(q, list, days)].flatMap(([d, l]) => [AWAKE, ...l.filter((c) => c.close_min > c.open_min).map((c) => [c.open_min, c.close_min] as const)].map(([a, b]) => [at(d, a, tz), at(d, b, tz)] as const))
}

/** The same for courts that are booked already, all of one venue. */
export async function answerTime(q: Q, ids: number[], now: Date) {
  const b = (await q.one<{ venue_id: number; tz: string; starts: Date; hold_minutes: number; courts: number[] }>(`select v.id venue_id, y.tz, v.hold_minutes, min(lower(b.during)) starts, array_agg(c.id) courts from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where b.id = any($1::bigint[]) group by v.id, y.tz`, [ids]))!
  const list = (await courts(q, b.venue_id)).filter((c) => b.courts.includes(c.id))
  return answerBy(now, b.starts, b.hold_minutes, await answerHours(q, list, localDate(b.starts, b.tz), b.tz, now))
}

type Bookable = Court & { tz: string; dial: string; currency: string; deposit_percent: number; status: Venue['status']; is_sample: boolean; auto_confirm: boolean; guest_auto: boolean; hold_minutes: number }
/** The courts somebody asks for, all of one venue that takes bookings, and what each game costs at that time. */
async function gamesOf(q: Q, list: Wanted[], date: string, minutes: number, now: Date) {
  const ids = list.map((w) => w.court_id)
  if (ids.length > MAX_COURTS || new Set(ids).size < ids.length) throw new AppError('err_input')
  const raws = await q.all<Bookable>(
    `select c.*, ${TIES}, v.status, v.is_sample, v.auto_confirm, v.guest_auto, v.hold_minutes, v.deposit_percent, y.tz, y.dial, y.currency from courts c join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where c.id=any($1::bigint[]) and c.active`, [ids]), raw = raws[0]
  if (!raw || raws.length < ids.length || raw.status !== 'live' || raws.some((r) => r.venue_id !== raw.venue_id)) throw new AppError('err_not_bookable')
  // Two courts on the same ground can't be played at once.
  if (raws.some((r) => ids.some((k) => k !== r.id && uses(r, k)))) throw new AppError('err_taken', 409)
  // Whoever is closing one of these courts right now goes first.
  await q.all(`select id from courts where id=any($1::bigint[]) order by id for key share`, [ids])
  checkRange(date, minutes, raw.tz, now)
  const days = await onDay(q, raws, date), after = raws.some(nonstop) ? await onDay(q, raws, addDays(date, 1)) : []
  const games = list.map((w) => {
    const c = days.find((k) => k.id === w.court_id)!, { start_min } = w
    if (c.off) throw new AppError('err_court_off', 409)
    if (!Number.isInteger(start_min) || !fits(c, start_min, minutes, after.find((k) => k.id === c.id)) || (start_min - c.open_min) % STEP) throw new AppError('err_closed')
    const from = at(date, start_min, c.tz), price = priceFor(c, start_min, minutes), deposit = depositFor(price, c.deposit_percent, c.currency)
    if (from <= now) throw new AppError('err_past')
    // Nobody pays another price than the one they pressed Book on.
    if ((w.seen_minor !== undefined && price !== w.seen_minor) || (w.seen_deposit !== undefined && deposit !== w.seen_deposit)) throw new AppError('err_price_moved', 409)
    return { c, from, to: at(date, start_min + minutes, c.tz), price, deposit }
  })
  return { raw, raws, games }
}

/** Books one court, or several of the same venue in one go: then all of them or none. Gives back the booking of the first. */
export async function book(db: Db, by: User | Guest, input: Wanted & { channel?: Channel; date: string; minutes: number; source: 'web' | 'assistant'; /** More courts for the same game. */ also?: Wanted[]; /** A wish for the venue, such as an extra parking spot. */ note?: string; /** So many friends pay for it together, and it is confirmed once all have. */ friends?: number; /** Paid with a game of this package of theirs. */ pass?: number; /** Water, balls and the like, to be ready when they come. */ items?: Want[]; /** A lesson with this coach. It costs what the coach costs, court included. */ coach?: number }, now = new Date()) {
  const user = 'guest' in by ? undefined : by, name = user ? user.name : clip(by.name, 60)
  if (name.length < (user ? 1 : 2)) throw new AppError('err_name')
  const { date, minutes, source } = input, list: Wanted[] = [input, ...(input.also ?? [])], ids = list.map((w) => w.court_id)
  await expire(db)
  const id = await db.tx(async (q) => {
    // Locking the user keeps two requests at once from passing the limit together.
    if (user) await q.one(`select id from users where id=$1 for update`, [user.id])
    if (input.coach && (list.length > 1 || input.friends !== undefined)) throw new AppError('err_input')
    // The price they saw is that of the lesson, and not of the court it is on.
    const { raw, raws, games } = await gamesOf(q, input.coach ? [{ court_id: input.court_id, start_min: input.start_min }] : list, date, minutes, now), coach = input.coach ? await coachFor(q, raw.venue_id, input.coach, localDate(games[0]!.from, raw.tz)) : undefined
    if (coach) { const g = games[0]!; if (!coach.online || !teaches(coach, g.c.sport)) throw new AppError('err_not_bookable'); g.price = lessonPrice(coach, minutes); g.deposit = depositFor(g.price, raw.deposit_percent, raw.currency); if ((input.seen_minor !== undefined && g.price !== input.seen_minor) || (input.seen_deposit !== undefined && g.deposit !== input.seen_deposit)) throw new AppError('err_price_moved', 409) }
    const phone = user ? user.phone : normalPhone((by as Guest).phone, raw.dial), sure = raw.auto_confirm && (!!user || raw.guest_auto), friends = input.friends === undefined ? 0 : wantPeople(input.friends), sum = games.reduce((n, g) => n + g.price, 0), auto = sure && !friends
    // A venue that answers every request itself would have to say yes before anybody pays.
    if (friends && (!sure || !sum)) throw new AppError('err_pool_not')
    // Courts booked in one go count as one booking, and nobody holds more than twice as many courts as bookings.
    const count = `count(distinct coalesce(party, id::text))::int n, count(*)::int courts from bookings`, full = (r: Row, most: number) => r.n >= most || r.courts + ids.length > most * 2
    if (user) {
      if (full((await q.one(`select ${count} where user_id=$1 and status in ('pending','confirmed') and upper(during) > $2`, [user.id, now]))!, MAX_UPCOMING)) throw new AppError('err_many_bookings')
    } else {
      // Guests of one venue take turns here, so many at once cannot pass the limits together.
      await q.one(`select id from venues where id=$1 for no key update`, [raw.venue_id])
      const mine = (await q.one(`select ${count} where customer_phone=$1 and guest_token is not null and status in ('pending','confirmed') and upper(during) > $2`, [phone, now]))!
      const here = (await q.one(`select count(*)::int n from bookings b join courts k on k.id=b.court_id where k.venue_id=$1 and b.guest_token is not null and b.created_at > now() - interval '1 hour'`, [raw.venue_id]))!
      if (full(mine, GUEST_UPCOMING)) throw new AppError('err_guest_many', 429)
      if (here.n + ids.length > (raw.is_sample ? SAMPLE_HOURLY : GUEST_HOURLY)) throw new AppError('err_guest_busy', 429)
      if (!auto) {
        const own = (by as Guest).visitor, held = (await q.one(`select count(*)::int n, count(distinct coalesce(b.party, b.id::text)) filter (where b.visitor=$4)::int own, (select count(*)::int from courts where venue_id=$1 and active) courts from bookings b join courts k on k.id=b.court_id where k.venue_id=$1 and b.guest_token is not null and b.status='pending' and b.expires_at > now() and lower(b.during) >= $2 and lower(b.during) < $3`, [raw.venue_id, at(date, 0, raw.tz), at(addDays(date, 1), 0, raw.tz), own ?? null]))!
        if (!raw.is_sample && held.n + ids.length > GUEST_WAITING(held.courts) || !raw.is_sample && held.own >= VISITOR_WAITING(held.courts)) throw new AppError('err_guest_wait', 429)
      }
    }
    // Courts booked in one go get their answer together.
    const until = auto ? null : friends ? new Date(Math.min(+now + HOLD.first * 60_000, ...games.map((g) => +g.from))) : answerBy(now, new Date(Math.min(...games.map((g) => +g.from))), raw.hold_minutes, await answerHours(q, raws, date, raw.tz, now))
    if (input.pass && (!user || friends)) throw new AppError('err_input')
    const party = ids.length > 1 ? secret(12) : null, made: number[] = [], known = !!user && !!(await q.one(`select 1 from users where id=$1 and phone_checked_at is not null`, [user.id]))
    for (const { c, from, to, price: usual, deposit: asked } of games) {
      // Only a proven number gets a member's price by itself. Anybody can type one.
      const price = known && !friends ? memberPriceOf(usual, await percentOff(q, c.venue_id, user!.phone, { sport: c.sport, minutes, day: localDate(from, c.tz), lesson: !!coach }), c.currency) : usual, deposit = Math.min(asked, price)
      const bid = await insert(q, {
        court_id: c.id, from, to, source, user_id: user?.id, customer_name: name, customer_phone: phone, channel: input.channel, guest_token: user ? null : secret(24), guest_lang: user ? null : (by as Guest).lang,
        status: auto ? 'confirmed' : 'pending', expires_at: until, price_minor: price, first_price_minor: price < usual ? usual : null, deposit_minor: deposit, party, customer_note: clip(input.note, 200), coach,
      })
      await record(q, c.venue_id, user ?? 'guest', auto ? 'booked' : 'asked', { booking: bid, court: c.name, price, ...(coach ? { name: coach.name } : {}) })
      made.push(bid)
    }
    if (!user && (by as Guest).visitor) await q.all(`update bookings set visitor=$2 where id = any($1)`, [made, (by as Guest).visitor])
    if (input.pass) for (const bid of made) await useOwn(q, user!, bid, input.pass)
    // Whatever is added stands on the first court. Friends who pay together pay for it too.
    const extra = input.items?.length ? sumOf((await putItems(q, { id: made[0]!, venue_id: raw.venue_id }, input.items))?.lines ?? []) : 0
    // The venue hears of it once the money is there, and not of every court that somebody looks at with friends.
    if (friends) { await startPool(q, made, friends, sum + extra); return made[0]! }
    for (const bid of made) { await tellBooking(q, bid, 'venue', auto ? 'booked' : 'request'); await queue(q, bid, auto ? 'v_booked' : 'v_request'); if (auto) await queue(q, bid, 'booked', undefined, true) }
    return made[0]!
  })
  return (await getBooking(db, id))!
}
/** All courts that were booked in one go with this one, itself included. */
export const partyOf = async (db: Db, b: Booking) => (b.party ? db.all<Booking>(`${SELECT} where b.party=$1 order by c.id`, [b.party]) : [b])

export async function getBooking(db: Q, id: number) {
  await expire(db)
  return db.one<Booking>(`${SELECT} where b.id=$1`, [id])
}
export async function myBookings(db: Db, user: User) {
  await expire(db)
  return db.all<Booking>(`${SELECT} where b.user_id=$1 and upper(b.during) > now() - interval '14 days' order by lower(b.during) desc limit 50`, [user.id])
}
/** Whoever books by mistake can take it back for so many minutes, however close the game is. */
const SECOND_THOUGHTS = 30
/** Until when that is: never past the start. */
export const thoughtsEnd = (b: Pick<Booking, 'created' | 'starts'>) => new Date(Math.min(+b.created + SECOND_THOUGHTS * 60_000, +b.starts))
/** When the venue's notice begins. A booking that the venue has moved has none. */
export const noticeFrom = (b: Pick<Booking, 'starts' | 'moved' | 'cancel_hours'>) => new Date(+b.starts - (b.moved ? 0 : b.cancel_hours) * 3_600_000)
/** A request can be withdrawn until it starts. A confirmed booking follows the venue's cancellation rule, unless the venue has moved it or it was booked a moment ago. */
export const canCancel = (b: Booking, now = new Date()) =>
  (b.status === 'pending' && b.starts > now) || (b.status === 'confirmed' && (noticeFrom(b) > now || thoughtsEnd(b) > now))
export async function cancelMine(db: Db, user: User, id: number) {
  const b = await getBooking(db, id)
  if (!b || b.user_id !== user.id) throw new AppError('err_not_found', 404)
  await cancelBy(db, b, user)
}
/** A booking made without an account, by its private link. Whoever has that link may cancel, so it never goes into a page or message that people pass on. */
export async function guestBooking(db: Db, token: string) {
  await expire(db)
  const b = await db.one<Booking>(`${SELECT} where b.guest_token=$1`, [token])
  if (!b) throw new AppError('err_not_found', 404)
  return b
}
/** Several of them, by their private links. Links that lead nowhere any more are left out. */
export async function guestBookings(db: Db, tokens: string[]) {
  if (!tokens.length) return []
  await expire(db)
  // Courts booked in one go belong together, whichever of them the link is for.
  return db.all<Booking>(`${SELECT} where b.guest_token is not null and (b.guest_token = any($1) or b.party in (select party from bookings where guest_token = any($1) and party is not null))`, [tokens])
}
/** Somebody who booked without an account has one now. What they booked with the same number is theirs from here on, on every device. The private links keep working. */
export const giveTo = (db: Db, user: User, ids: number[]) => db.all(`update bookings set user_id=$1 where id = any($2::bigint[]) and user_id is null and guest_token is not null and customer_phone=$3`, [user.id, ids, user.phone])
/** The key of the page of a guest's booking. It says nothing about the private link. */
const showKey = (token: string) => sha256(`show:${token}`)
/** The page of a guest's booking, for everybody who gets its address. Only a browser that holds the private link can also cancel there. */
export const pageOf = (b: Pick<Booking, 'id' | 'guest_token'>) => `/r/${b.id}/${showKey(b.guest_token!)}`
export async function shownBooking(db: Db, id: number, key: string) {
  await expire(db)
  const b = await getBooking(db, id)
  if (!b?.guest_token || showKey(b.guest_token) !== key) throw new AppError('err_not_found', 404)
  return b
}
export const cancelGuest = async (db: Db, token: string) => cancelBy(db, await guestBooking(db, token), 'guest')
async function cancelBy(db: Db, b: Booking, by: User | 'guest') {
  const id = b.id, paying = collecting(b)
  await db.tx(async (q) => {
    const r = canCancel(b) && (await q.one(`update bookings set status='cancelled', tell=null where id=$1 and status=$2 returning id`, [id, b.status]))
    if (!r) throw new AppError('err_cannot_cancel', 409)
    if (paying) { await endPool(q, b, 'cancelled'); await tellBack(q, b.pool!.id) }
    else { await returnOnline(q, id); await tellBooking(q, id, 'venue', 'freed'); await queue(q, id, 'v_freed'); await queue(q, id, 'own_off') }
    await record(q, b.venue_id, by, 'player_cancelled', { booking: id, court: b.court })
  })
}

/** Whoever booked can give the game another time, length or court for as long as they could cancel it. */
export const canChange = (b: Booking, now = new Date()) => canCancel(b, now) && !collecting(b) && b.kind === 'booking' && !b.series_id && b.source !== 'calendar' && /* Another time needs the coach too, so the venue does it. */ !b.coach_id
/** A venue that confirms every booking itself has said yes to this very time, so only the venue can move it. A request it has not answered yet can still change. */
export const changesAlone = (b: Pick<Booking, 'status' | 'user_id'>, v: Pick<Venue, 'status' | 'auto_confirm' | 'guest_auto'>) => v.status === 'live' && (b.status === 'pending' || (v.auto_confirm && (!!b.user_id || v.guest_auto)))
/** What the venue took off the price of a booking. It stays off when the game changes. */
export const takenOff = (b: Pick<Booking, 'price_minor' | 'first_price_minor'>) => Math.max(0, (b.first_price_minor ?? b.price_minor) - b.price_minor)
/** How often a customer changes one booking. After that the venue does it, so nobody can keep a venue's phone ringing. */
const CHANGES = 5
/** What a booking would cost at another time, when that time is open and free. It changes nothing. */
export const quoteOwn = (db: Db, b: Booking, i: Wanted & { date: string; minutes: number }, now = new Date()) => db.tx(async (q) => {
  await expire(q)
  const { raw, raws, games: [g] } = await gamesOf(q, [i], i.date, i.minutes, now)
  if (raw.venue_id !== b.venue_id) throw new AppError('err_not_found', 404)
  if (await q.one(`select 1 from bookings where court_id = any($1::bigint[]) and during && tstzrange($2,$3) and status in ${HOLDS} and id<>$4 limit 1`, [[i.court_id, ...raws[0]!.ties], g!.from, g!.to, b.id])) throw new AppError('err_taken', 409)
  return { court: g!.c.name, full: g!.price }
})
/** Gives a booking, with all courts that were booked in one go with it, another time, length or other courts. All of it or nothing, so nobody loses the old time without having the new one. */
export async function changeOwn(db: Db, one: Booking, by: User | 'guest', i: Wanted & { date: string; minutes: number; also?: Wanted[] }, now = new Date()) {
  const list: Wanted[] = [i, ...(i.also ?? [])]
  await expire(db)
  await db.tx(async (q) => {
    // The venue changes prices and answers requests at the same moment as anybody else, so what counts is read once it is ours.
    await q.all(`select id from bookings where id=$1 or party=$2 order by id for update`, [one.id, one.party])
    const old = (await q.all<Booking>(`${SELECT} where (b.id=$1 or b.party=$2) and b.status in ('pending','confirmed') order by b.id`, [one.id, one.party]))
    if (!old.length || !old.every((b) => canChange(b, now))) throw new AppError('err_cannot_change', 409)
    if (list.length !== old.length) throw new AppError('err_change_courts')
    const { raw, raws, games } = await gamesOf(q, list, i.date, i.minutes, now)
    if (raw.venue_id !== old[0]!.venue_id) throw new AppError('err_not_found', 404)
    if (!old.every((b) => changesAlone(b, raw))) throw new AppError('err_change_ask', 409)
    // A court that stays keeps its booking, and the others take what is left.
    const left = old.filter((b) => !games.some((g) => g.c.id === b.court_id)), pairs = games.map((g) => ({ g, b: old.find((b) => b.court_id === g.c.id) ?? left.shift()! }))
    if (pairs.every(({ g, b }) => g.c.id === b.court_id && +g.from === +b.starts && +g.to === +b.ends)) return
    const often = await q.one(`select count(*)::int n from history h join bookings b on b.id=h.booking_id where b.id = any($1::bigint[]) and h.action='moved' and (h.via='guest' or h.user_id=b.user_id) group by b.id order by n desc limit 1`, [old.map((b) => b.id)])
    if ((often?.n ?? 0) >= CHANGES) throw new AppError('err_change_often', 409)
    // A request keeps the time it was to be answered by, or gets an earlier one. Otherwise it could hold a court for good.
    const until = old.some((b) => b.status === 'pending') ? answerBy(now, new Date(Math.min(...games.map((g) => +g.from))), raw.hold_minutes, await answerHours(q, raws, i.date, raw.tz, now)) : null
    // They let go of the old times first, because one may move to where another still is.
    await q.all(`update bookings set during='empty' where id = any($1::bigint[])`, [old.map((b) => b.id)])
    for (const { g, b } of pairs) {
      const off = takenOff(b), price = Math.max(0, g.price - off), shop = b.shop_minor
      // A package goes along only to a sport and a day that it counts for. The venue, which sold it, may decide otherwise.
      if (b.pass_minor && !(await q.one(`select 1 from pass_uses x join passes s on s.id=x.pass_id where x.booking_id=$1 and x.undone_at is null and (s.sport is null or s.sport=$2) and $3::date between s.starts_on and s.ends_on`, [b.id, g.c.sport, localDate(g.from, raw.tz)]))) throw new AppError('err_pass_move', 409)
      if (price + shop < b.paid_minor - b.pass_minor) throw new AppError('err_change_paid', 409)
      await q.all(`update bookings set court_id=$2, during=tstzrange($3,$4), price_minor=$5, first_price_minor=$6, deposit_minor=$7, expires_at=case when status='pending' then least(expires_at, $8::timestamptz) else expires_at end, moved=false, tell=null,
        reminded_at=null, reminded_how=null, remind_due_at=null where id=$1`, [b.id, g.c.id, g.from, g.to, price + shop, off ? g.price + shop : null, Math.min(g.deposit, price), until])
        .catch((e) => { throw taken(e) ? clash(e) : e })
      await record(q, b.venue_id, by, 'moved', { booking: b.id, court: g.c.name, from: { court: b.court, at: b.starts.toISOString(), minutes: (+b.ends - +b.starts) / 60_000, price: courtPrice(b) }, to: { court: g.c.name, at: g.from.toISOString(), minutes: i.minutes, price } })
      await shiftMatch(q, b.id, g.from, i.minutes, b.user_id)
      await tellBooking(q, b.id, 'venue', 'book_changed')
      await queue(q, b.id, 'v_changed')
    }
  })
}
/** A game that was opened on a booking moves with it, and its players hear about it. */
async function shiftMatch(q: Q, booking: number, from: Date, minutes: number, host: number | null) {
  for (const m of await q.all(`update matches set starts_at=$2, minutes=$3 where booking_id=$1 and status='open' returning id`, [booking, from, Math.min(240, minutes)])) {
    await q.all(`delete from match_changes where match_id=$1`, [m.id])
    await tellMatch(q, m.id, (await playersIn(q, m.id)).filter((p) => p !== host), 'shifted')
  }
}

// ---- What the venue sees and does ----

export async function guestsToTell(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  return db.all<Booking>(`${SELECT} where v.id=$1 and b.tell is not null and lower(b.during) > now() order by lower(b.during) limit 20`, [venue.id])
}
/** The news to send, which then counts as passed on. */
export async function tellGuest(db: Db, user: User, id: number) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (!b.customer_phone || !b.tell) throw new AppError('err_status', 409)
  await db.all(`update bookings set tell=null, told_at=now() where id=$1 and tell=$2`, [id, b.tell])
  await sentByHand(db, id)
  return { ...b, guest_lang: b.guest_lang ?? ((await db.one(`select lang from users where id=$1`, [b.user_id]))?.lang as string | undefined) ?? null }
}
/** Customers who play between now and the end of tomorrow, and have not been reminded. At a venue that reminds by itself, only those whose time has come and who need the venue to send it. */
export async function toRemind(db: Db, user: User, venue: Venue, now = new Date()) {
  await requireStaff(db, user, venue.id)
  // Somebody who booked a moment ago needs no reminder, and news comes before one.
  return db.all<Booking>(`${SELECT} where v.id=$1 and b.kind='booking' and b.status='confirmed' and b.customer_phone is not null and b.reminded_at is null and b.tell is null
    and lower(b.during) > $2 and lower(b.during) < $3 and (case when v.remind_auto then b.remind_due_at is not null else b.created_at < $2::timestamptz - interval '3 hours' end) order by lower(b.during) limit 60`, [venue.id, now, at(addDays(today(venue.tz, now), 2), 300, venue.tz)])
}
/** What can be said to a customer now: before the game, after it, and once money has arrived. */
export const SAY = ['details', 'remind', 'deposit', 'pay', 'receipt', 'off'] as const
export type Say = (typeof SAY)[number]
export function sayable(b: Booking, now = new Date()): Say[] {
  // Whoever only gave a name at the counter hears of a cancelled booking from the venue alone.
  if (b.kind === 'booking' && b.status === 'cancelled' && b.starts > now && !b.user_id && !b.guest_token) return ['off']
  if (b.kind !== 'booking' || !['confirmed', 'completed'].includes(b.status)) return []
  const ahead = b.status === 'confirmed' && b.starts > now
  return [...(ahead ? (['details', 'remind'] as const) : []), ...(ahead && depositLeft(b) ? (['deposit'] as const) : []), ...(!ahead && b.price_minor > b.paid_minor ? (['pay'] as const) : []), ...(b.paid_minor > 0 ? (['receipt'] as const) : [])]
}
const SAID = { remind: ['reminded_at', 'reminded'], pay: ['pay_asked_at', 'pay_asked'], receipt: ['receipt_at', 'receipt_sent'] } as const
/** The booking for a message the venue is about to send. The venue sends it. */
export async function toMessage(db: Db, user: User, id: number, what: Say) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (!sayable(b).includes(what)) throw new AppError('err_status', 409)
  if (what in SAID) {
    const [column, action] = SAID[what as keyof typeof SAID]
    await db.tx(async (q) => {
      if (await q.one(`update bookings set ${column}=now() where id=$1 and ${column} is null returning id`, [id])) await record(q, b.venue_id, user, action, { booking: id, court: b.court })
    })
  }
  return { ...b, lang: b.guest_lang ?? ((await db.one(`select lang from users where id=$1`, [b.user_id]))?.lang as string | undefined) }
}
/** A number for a booking that was typed in without one, and for the rest of its weekly group. */
export async function addPhone(db: Db, user: User, id: number, raw: string) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (b.kind !== 'booking' || b.customer_phone || b.user_id) throw new AppError('err_status', 409)
  const dial = (await db.one(`select y.dial from venues v join cities y on y.id=v.city_id where v.id=$1`, [b.venue_id]))!.dial as string, phone = normalPhone(raw, dial)
  await db.tx(async (q) => {
    await q.all(`update bookings set customer_phone=$2 where customer_phone is null and user_id is null and (id=$1 or (series_id=$3 and customer_name=$4))`, [id, phone, b.series_id, b.customer_name])
    await record(q, b.venue_id, user, 'phone_added', { booking: id, court: b.court })
  })
}
/** What a venue wrote about a booking, checked. A customer who booked it themselves gave their own name and number, and those stay. */
/** How a booking stood when its form was opened. When somebody else changed it since, saving that form would undo their change without a word. */
/** A booking that was typed in without a name. Pages say it in their language, and the till asks for the name. */
export const NO_NAME = 'No name'
export const stateOf = (b: Pick<Booking, 'starts' | 'ends' | 'court_id' | 'price_minor' | 'shop_minor' | 'customer_name' | 'customer_phone' | 'note'>) => sha256([+b.starts, +b.ends, b.court_id, courtPrice(b), b.customer_name, b.customer_phone, b.note].join('|')).slice(0, 16)
export function checkState(b: Booking, seen?: string) { if (seen && seen !== stateOf(b)) throw new AppError('err_stale', 409) }
export function newDetails(b: Booking, v: Pick<Venue, 'dial'>, f: { name?: string; phone?: string; note?: string }) {
  const own = !!b.user_id || !!b.guest_token, name = own ? b.customer_name : clip(f.name, 60) || (b.kind === 'booking' ? b.customer_name || NO_NAME : ''), phone = own || b.kind === 'block' ? b.customer_phone : f.phone?.trim() ? normalPhone(f.phone, v.dial) : null
  return { name, phone, note: clip(f.note, 200) }
}
export async function saveDetails(db: Db, user: User, id: number, d: { name: string; phone: string | null; note: string }) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (b.source === 'calendar' || !['confirmed', 'completed'].includes(b.status)) throw new AppError('err_status', 409)
  if (d.name === b.customer_name && d.phone === b.customer_phone && d.note === b.note) return
  // The book says that it was changed. The old name and number are not kept there.
  await db.tx(async (q) => { await q.all(`update bookings set customer_name=$2, customer_phone=$3, note=$4 where id=$1`, [id, d.name, d.phone, d.note]); await record(q, b.venue_id, user, 'edited', { booking: id, court: b.court }) })
}
/** Writes down who somebody without a name is. What is left empty stays as it is. */
export async function nameIt(db: Db, user: User, b: Booking, v: Pick<Venue, 'dial'>, f: { name?: string; phone?: string }) {
  if (b.customer_name !== NO_NAME || !(f.name?.trim() || f.phone?.trim())) return
  await saveDetails(db, user, b.id, newDetails(b, v, { name: f.name, phone: f.phone?.trim() ? f.phone : b.customer_phone ?? '', note: b.note }))
}
/** Played bookings that were settled in the last hours, paid or not come. They stay in the list for a while, so a wrong press can be taken back. */
export async function justSettled(db: Db, user: User, venue: Venue, now = new Date()) {
  await requireStaff(db, user, venue.id)
  return db.all<Booking>(`${SELECT} where v.id=$1 and b.kind='booking' and upper(b.during) between $2::timestamptz - interval '14 days' and $2 and (b.status='no_show' or (b.status in ('confirmed','completed') and b.paid_minor > 0 and b.paid_minor >= b.price_minor))
    and exists (select 1 from history h where h.booking_id=b.id and h.action in ('paid','no_show') and h.at > $2::timestamptz - interval '12 hours') order by lower(b.during) desc`, [venue.id, now])
}
const UNDO = '12 hours'
/** Takes back the last payment of the day, or the no-show. The history keeps both steps. */
export async function undoSettle(db: Db, user: User, id: number, /** One part of several. Without it, the last. */ part?: number, now = new Date()) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (b.status === 'no_show' && !part) return updateByVenue(db, user, id, 'played')
  await db.tx(async (q) => {
    // Locked first, so a second press finds nothing left to take back.
    await q.one(`select id from bookings where id=$1 for update`, [id])
    const last = await q.one<{ id: number; amount_minor: number; method: string }>(`select id, amount_minor, method from payments p where booking_id=$1 and created_at > $2::timestamptz - interval '${UNDO}' and undoes is null and method <> 'online'
      and not exists (select 1 from payments u where u.undoes=p.id) and ($3::bigint is null or id=$3) order by id desc limit 1`, [id, now, part ?? null])
    if (!last || last.amount_minor < 0) throw new AppError('err_status', 409)
    if (last.method === 'pass') return giveBack(q, user, b)
    await pay(q, user, id, -last.amount_minor, last.method, { undoes: last.id })
    await q.all(`update bookings set receipt_at=null where id=$1`, [id])
  })
}
/** Asks for a deposit on a booking the venue typed in. Online, the customer agrees to the venue's rule before booking, so it can only come down after that. */
export async function askDeposit(db: Db, user: User, id: number, minor: number) {
  const seen = await getBooking(db, id)
  if (!seen) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, seen.venue_id)
  await db.tx(async (q) => {
    const b = (await q.one<Booking>(`select kind, status, price_minor - shop_minor price_minor, deposit_minor, user_id, guest_token from bookings where id=$1 for update`, [id]))!
    if (b.kind !== 'booking' || b.status !== 'confirmed') throw new AppError('err_status', 409)
    if (!Number.isInteger(minor) || minor < 0 || minor > b.price_minor) throw new AppError('err_deposit_high')
    if ((b.user_id || b.guest_token) && minor > b.deposit_minor) throw new AppError('err_deposit_up', 409)
    if (minor === b.deposit_minor) return
    await q.all(`update bookings set deposit_minor=$2 where id=$1`, [id, minor])
    await record(q, seen.venue_id, user, 'deposit_asked', { booking: id, court: seen.court, from: b.deposit_minor, to: minor })
  })
}
/** Bookings from the link in the last 30 days, by where it was opened. */
export async function linkStats(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  return db.all<{ channel: Channel; n: number }>(`select b.channel, count(*)::int n from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.channel is not null and b.status in ('confirmed','completed','no_show') and b.created_at > now() - interval '30 days' group by 1 order by 2 desc, 1`, [venue.id])
}

export async function daySheet(db: Q, user: User, venue: Venue, date: string) {
  await requireStaff(db, user, venue.id)
  await expire(db)
  const all = await courts(db, venue.id), list = await onDay(db, all, date), before = await onDay(db, all, addDays(date, -1))
  const from = at(date, 0, venue.tz), to = at(date, 1800, venue.tz)
  const rows = await db.all<Booking>(
    `select x.*, (select count(*)::int from bookings p join courts pc on pc.id=p.court_id
                   where pc.venue_id=$1 and p.status='no_show' and p.customer_phone=x.customer_phone and p.id<>x.id) no_shows
       from (${SELECT} where v.id=$1 and b.status in ${HOLDS} and b.during && tstzrange($2,$3)) x order by starts, court`, [venue.id, from, to])
  // Bookings after midnight belong to the night before when the court is open that late.
  const mine = rows.filter((b) => {
    const c = list.find((c) => c.id === b.court_id)
    const m = (b.starts.getTime() - from.getTime()) / 60_000
    if (!c || m < 0) return false
    if (m >= 1440) return m < c.close_min
    return m >= c.open_min || m + 1440 >= before.find((k) => k.id === c.id)!.close_min
  })
  // A court that never closes can still be busy with a game from the evening before. It counts for that day, and only takes the time here.
  const early = rows.filter((b) => { const c = list.find((c) => c.id === b.court_id); return !!c && b.starts < from && +b.ends > +at(date, c.open_min, venue.tz) })
  const real = mine.filter((b) => b.kind === 'booking')
  return {
    courts: list, bookings: mine, early,
    totals: {
      count: real.length, pending: real.filter((b) => b.status === 'pending').length,
      due: real.filter((b) => ['confirmed', 'completed'].includes(b.status)).reduce((n, b) => n + b.price_minor, 0),
      paid: real.reduce((n, b) => n + b.paid_minor, 0),
    },
  }
}
/** Played in the last two weeks and not fully paid yet. Taking the money or marking a no-show closes them. */
export async function toClose(db: Db, user: User, venue: Venue, now = new Date()) {
  await requireStaff(db, user, venue.id)
  return db.all<Booking>(`${SELECT} where v.id=$1 and b.kind='booking' and b.status in ('confirmed','completed') and b.price_minor > b.paid_minor and upper(b.during) between $2::timestamptz - interval '14 days' and $2 order by lower(b.during) desc`, [venue.id, now])
}
/** Everything booked between two days, each on the day it belongs to. Enough for a month at a glance. */
export async function monthSheet(db: Db, user: User, venue: Venue, from: string, to: string) {
  await requireStaff(db, user, venue.id)
  await expire(db)
  const list = await courts(db, venue.id)
  const rows = await db.all<{ court_id: number; starts: Date; status: string }>(`select court_id, lower(during) starts, status from bookings where court_id = any($1::bigint[]) and kind='booking' and status in ${HOLDS} and lower(during) >= $2 and lower(during) < $3 order by 2`,
    [list.map((c) => c.id), at(from, 0, venue.tz), at(addDays(to, 1), 360, venue.tz)])
  const days = await dayOf(db, list, rows, venue.tz)
  return { courts: list, days: Map.groupBy(rows.map((r, i) => ({ ...r, day: days[i]! })), (r) => r.day) }
}
/** Every booking from this day on, each with the day it belongs to: whole days, and the day after the last of them when there are more. `to` is the last day that may be seen. */
export async function listFrom(db: Db, user: User, venue: Venue, from: string, to?: string, most = 150) {
  await requireStaff(db, user, venue.id)
  await expire(db)
  const list = await courts(db, venue.id), rows = await db.all<Booking>(`${SELECT} where v.id=$1 and b.status in ${HOLDS} and lower(b.during) >= $2 and ($3::timestamptz is null or lower(b.during) < $3) order by lower(b.during), c.name limit $4`, [venue.id, at(from, 0, venue.tz), to ? at(addDays(to, 1), 360, venue.tz) : null, most + 1])
  const of = await dayOf(db, list, rows, venue.tz), all = rows.map((b, i) => ({ b, day: of[i]! })).filter((r) => r.day >= from && (!to || r.day <= to)), last = all.at(-1)?.day
  // A day that may go on after the last line waits for the next part, unless it is the only one.
  const next = rows.length > most && last! > from && all.some((r) => r.day < last!) ? last : undefined
  return { rows: next ? all.filter((r) => r.day < next) : all, next }
}
/** Something for the venue to do: a share to look for in the bank app, or, once the court was let go, money to give back. One row for all courts of the pool. */
const TO_CHECK = `(b.id=(select min(o.id) from bookings o where o.pool_id=b.pool_id) and exists (select 1 from pools p join pool_shares s on s.pool_id=p.id where p.id=b.pool_id and p.done_at is null and s.method='cliq' and (s.state='sent' or (s.state='in' and b.status in ('expired','declined','cancelled')))))`
/** What waits for the venue: a request, or shares of friends to look for. A court that friends are still paying for is nobody's turn. */
export const WAITS = `((b.status='pending' and b.pool_id is null) or ${TO_CHECK})`
/** Requests waiting for an answer on any day, soonest first. */
export async function pendingRequests(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  await expire(db)
  return db.all<Booking>(`${SELECT} where v.id=$1 and ${WAITS} order by lower(b.during)`, [venue.id])
}

/** A time before opening means after midnight, so 00:30 at a place that opens at 16:00 is late that night. */
const late = (c: Court, start: number) => (start < c.open_min && start + 1440 < c.close_min ? start + 1440 : start)
/** What a booking costs once it is moved. The agreed price stays while it is the same game: another hour or another court of its sport.
 *  Another length or another sport is something else, and costs what that costs. `most` is the highest price a customer who booked it themselves can be given:
 *  on a dearer court of the same sport that is what they agreed to and the difference between the two courts at that hour, never more than the usual price there.
 *  It counts from the court and price they first agreed to, so going back and forth adds nothing up, and on the way back the difference is given back.
 *  A price the venue lowered later counts from its own court in the same way, and the lowest of these is the limit. */
function priceMoved(b: Pick<Booking, 'starts' | 'ends' | 'sport' | 'price_minor' | 'first_price_minor' | 'user_id' | 'guest_token' | 'coach_id'>, that: DayCourt, start: number, minutes: number, /** The court it is on now. */ on: number, agreed: Agreed[], /** The venue's courts on the day it goes to. */ days: DayCourt[]) {
  const long = (+b.ends - +b.starts) / 60_000
  // A lesson costs what the coach costs, whatever the court does. Longer or shorter, it costs that much more or less.
  if (b.coach_id) { const price = Math.round((b.price_minor * minutes) / long); return { usual: price, other: minutes !== long, price, most: undefined } }
  const usual = priceFor(that, start, minutes), other = that.sport !== b.sport || minutes !== long, own = !!b.user_id || !!b.guest_token
  if (other || !own) return { usual, other, price: other && b.price_minor ? usual : b.price_minor, most: own ? usual : undefined }
  const more = (a: Agreed) => { const c = days.find((d) => d.id === a.court); return c ? Math.max(0, usual - priceFor(c, start, minutes)) : 0 }
  // Only what the customer agreed to themselves may stay above the usual price of another court.
  const most = that.id === on ? b.price_minor : Math.min(Math.max(usual, ...agreed.filter((a) => a.own).map((a) => a.price)), ...agreed.map((a) => a.price + more(a)))
  return { usual, other, price: Math.min(b.price_minor, most), most }
}
/** A price and the court it was for: what the customer agreed to (`own`), or what the venue lowered it to since. */
interface Agreed { price: number; court: number; own?: boolean }
/** Written down with each move and each lower price. A change by the customer starts anew, and after another length or sport only the usual price is the limit. */
async function agreedOn(q: Q, b: Pick<Booking, 'id' | 'court_id' | 'price_minor'>): Promise<Agreed[]> {
  const last = await q.one<{ action: string; agreed: Agreed[] | null }>(`select action, data->'agreed' agreed from history where booking_id=$1 and (action='moved' or (action='booking_price' and data ? 'agreed')) order by id desc limit 1`, [b.id])
  return last?.agreed ?? [{ price: b.price_minor, court: b.court_id, own: true }]
}
/** What it cost before the venue moved it to where it costs more, when that was its last move. */
export async function dearerThan(q: Q, b: Pick<Booking, 'id' | 'moved' | 'price_minor' | 'shop_minor'>) {
  const was = b.moved ? (await q.one<{ was: number | null }>(`select (data->'from'->>'price')::int was from history where booking_id=$1 and action='moved' order by id desc limit 1`, [b.id]))?.was ?? 0 : 0
  return was > 0 && was < courtPrice(b) ? was + b.shop_minor : undefined
}
/** The venue lowered it: nothing agreed before is higher than that, and here it is that price. */
const lowered = (agreed: Agreed[], price: number, court: number): Agreed[] => [...agreed.map((a) => ({ ...a, price: Math.min(a.price, price) })), ...(agreed.some((a) => a.court === court && a.price <= price) ? [] : [{ price, court }])]
/** A booking as if nothing had been added to it. Moving it and changing its price are about the court. */
const courtOnly = <T extends Pick<Booking, 'price_minor' | 'first_price_minor' | 'shop_minor'>>(b: T): T => ({ ...b, price_minor: courtPrice(b), first_price_minor: b.first_price_minor === null ? null : b.first_price_minor - b.shop_minor })
/** The same, to show before it is saved. */
export async function movedPrice(db: Q, b: Booking, i: { court_id: number; date: string; start_min: number; minutes: number }) {
  const list = await courts(db, b.venue_id), court = list.find((c) => c.id === i.court_id)
  if (!court) throw new AppError('err_not_found', 404)
  if (!isDate(i.date)) throw new AppError('err_date')
  const days = await onDay(db, list, i.date), that = days.find((c) => c.id === court.id)!
  const alone = courtOnly(b)
  return priceMoved(alone, that, late(that, i.start_min), intIn(i.minutes, 30, 1440), b.court_id, await agreedOn(db, alone), days)
}
/** Gives a booking another time, court or length. The price stays what was agreed, unless the venue says otherwise or it becomes another length or sport. */
export async function moveBooking(db: Db, user: User, id: number, i: { court_id: number; date: string; start_min: number; minutes: number; price_minor?: number; /** What it looked like to whoever is changing it, from stateOf. */ was?: string }, now = new Date(), /** One of many moved together, which is written down once. */ quiet = false) {
  const seen = await getBooking(db, id)
  if (!seen) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, seen.venue_id)
  const list = await courts(db, seen.venue_id), court = list.find((c) => c.id === i.court_id)
  if (!court || (quiet && seen.kind === 'booking' && court.sport !== seen.sport)) throw new AppError('err_not_found', 404)
  if (!isDate(i.date)) throw new AppError('err_date')
  const minutes = intIn(i.minutes, 30, 1440), days = await onDay(db, list, i.date), that = days.find((c) => c.id === court.id)!, start = late(that, i.start_min), from = at(i.date, start, seen.tz), to = at(i.date, start + minutes, seen.tz)
  if (to <= now) throw new AppError('err_past')
  if (that.off === 'closed' && seen.kind === 'booking') throw new AppError('err_court_off', 409)
  await db.tx(async (q) => {
    const b = courtOnly((await q.one<Booking>(`select b.*, lower(during) starts, upper(during) ends, c.name court from bookings b join courts c on c.id=b.court_id where b.id=$1 for update of b`, [id]))!), shop = b.shop_minor
    // Somebody who didn't come gets another time: the same booking, confirmed again, with what was paid for it.
    if (!(b.status === 'confirmed' && b.ends > now) && !(b.status === 'no_show' && !quiet) || b.source === 'calendar') throw new AppError('err_status', 409)
    checkState({ ...b, shop_minor: 0 }, i.was)
    const agreed = await agreedOn(q, b), time = +from !== +b.starts || +to !== +b.ends, { usual, other, price: follows, most } = priceMoved({ ...b, sport: seen.sport }, that, start, minutes, b.court_id, agreed, days), price = b.kind === 'block' ? 0 : i.price_minor ?? (quiet ? b.price_minor : follows)
    if (!time && court.id === b.court_id && price === b.price_minor) return
    if (!Number.isInteger(price) || price < 0) throw new AppError('err_money')
    // Somebody who booked it themselves agreed to a price. Only another length, another sport or a dearer court can cost more, never more than its usual price, and then they hear the new price and can cancel until it starts.
    const own = !!b.user_id || !!b.guest_token, up = price > b.price_minor
    if (most !== undefined && price > (quiet ? b.price_minor : most)) throw new AppError('err_price_up', 409)
    // Moved to where it usually costs more, for less: the venue can see that, because the difference could be taken in cash and never written down.
    const old = list.find((c) => c.id === b.court_id), was = localDate(b.starts, seen.tz), dearer = b.kind === 'booking' && !quiet && !!old && usual > priceFor((await onDay(q, [old], was))[0]!, Math.round((+b.starts - +at(was, 0, seen.tz)) / 60_000), (+b.ends - +b.starts) / 60_000)
    if (b.coach_id && localDate(from, seen.tz) !== was) await worksOn(q, b.coach_id, localDate(from, seen.tz))
    // Other players came for this sport.
    if (b.kind === 'booking' && court.sport !== seen.sport && await q.one(`select 1 from matches where booking_id=$1 and status='open'`, [id])) throw new AppError('err_sport_game', 409)
    // Only the price: nothing moved, so nobody hears that it did.
    if (!time && court.id === b.court_id && !quiet) return reprice(q, user, seen, b.price_minor, price)
    // What the venue took off stays off, whatever the court costs. A lower price than this one would have is taken off as well.
    const off = other ? Math.max(0, usual - price) : Math.min(takenOff(b), follows < b.price_minor ? Math.max(0, usual - follows) : Infinity) + (quiet ? 0 : Math.max(0, follows - price)), full = own ? off ? price + off : null : price < b.price_minor ? b.first_price_minor ?? b.price_minor : price > b.price_minor ? null : b.first_price_minor
    await q.all(`update bookings set court_id=$2, during=tstzrange($3,$4), status='confirmed', price_minor=$5::int+$10::int, first_price_minor=$9::int+$10::int, moved=moved or $6, told_at=case when $7 then $8 else told_at end,
      reminded_at=case when $7 then null else reminded_at end, reminded_how=case when $7 then null else reminded_how end, remind_due_at=case when $7 then null else remind_due_at end where id=$1`, [id, court.id, from, to, price, own && (time || up), time || court.id !== b.court_id, now, full, shop])
      .catch((e) => { throw taken(e) ? clash(e) : e })
    if (!quiet) await record(q, seen.venue_id, user, 'moved', { booking: id, court: court.name, from: { court: b.court, at: b.starts.toISOString(), minutes: (+b.ends - +b.starts) / 60_000, price: b.price_minor }, to: { court: court.name, at: from.toISOString(), minutes, price, ...(dearer && price < usual ? { usual } : {}) }, ...(own ? { agreed: other ? [] : price < follows ? lowered(agreed, price, court.id) : agreed } : {}) })
    await shiftMatch(q, id, from, minutes, b.user_id)
    await tellBooking(q, id, 'player', 'book_moved', up ? { from: b.price_minor, to: price } : undefined)
    await toTell(q, id, 'moved')
    if (time || court.id !== b.court_id) await (quiet && seen.series_id ? queue(q, id, 'weekly_moved', `s${seen.series_id}`) : queue(q, id, 'moved'))
  })
}

/** What some courts cost together at that time, before anything is booked. Nothing when that can't be booked. */
export async function costAt(db: Q, venue: Venue, i: { courts: number[]; date: string; start_min: number; minutes: number }) {
  const list = (await courts(db, venue.id)).filter((c) => i.courts.includes(c.id))
  if (!list.length || !isDate(i.date) || !Number.isInteger(i.start_min) || !(i.minutes >= 30 && i.minutes <= 1440)) return
  const those = await onDay(db, list, i.date)
  return those.some((c) => c.off === 'closed') ? undefined : those.reduce((sum, c) => sum + priceFor(c, late(c, i.start_min), i.minutes), 0)
}

/** Somebody has one of these courts at that time, or the ground it lies on. */
export async function heldAt(db: Q, venue: Pick<Venue, 'id' | 'tz'>, i: { courts: number[]; date: string; start_min: number; minutes: number }) {
  const list = (await courts(db, venue.id)).filter((c) => i.courts.includes(c.id))
  if (!list.length || !isDate(i.date) || !Number.isInteger(i.start_min) || !(i.minutes >= 30 && i.minutes <= 1440)) return false
  for (const c of await onDay(db, list, i.date)) {
    const start = late(c, i.start_min)
    if (await db.one(`select 1 from bookings where court_id = any($1::bigint[]) and during && tstzrange($2,$3) and status in ${HOLDS} and (expires_at is null or expires_at > now()) limit 1`, [[c.id, ...c.ties], at(i.date, start, venue.tz), at(i.date, start + i.minutes, venue.tz)])) return true
  }
  return false
}

export async function addByVenue(db: Db, user: User, venue: Venue, input: {
  court_id: number; /** More courts for the same time. All of them are booked, or none. */ also?: number[]; date: string; start_min: number; minutes: number; block?: boolean
  name?: string; phone?: string; note?: string; /** For all the courts together. */ price_minor?: number; weeks?: number; /** Adds to a group that already plays every week. */ series?: string; /** A lesson, with this coach. */ coach?: number
}) {
  await requireStaff(db, user, venue.id)
  const want = new Set([input.court_id, ...(input.also ?? [])].map(Number)), list = (await courts(db, venue.id)).filter((c) => want.has(c.id)), several = list.length > 1
  if (!list.length || list.length !== want.size) throw new AppError('err_not_found', 404)
  if (list.some((c) => list.some((o) => o !== c && uses(c, o.id)))) throw new AppError('err_same_ground')
  if (!isDate(input.date)) throw new AppError('err_date')
  const minutes = intIn(input.minutes, 30, 1440)
  const weeks = intIn(input.weeks ?? 1, 1, 26)
  const name = clip(input.name, 60)
  if (!input.block && !name) throw new AppError('err_name')
  const phone = input.phone ? normalPhone(input.phone, venue.dial) : null
  if (input.coach && (several || input.block)) throw new AppError('err_coach_one')
  // Every court is a weekly booking of its own, so one of them can stop or move without the others.
  const series = new Map(list.map((c) => [c.id, input.series ?? (weeks > 1 ? secret(9) : null)]))
  await expire(db)
  const booked: string[] = [], clashes: string[] = [], ids: number[] = []
  for (let w = 0; w < weeks; w++) {
    const date = addDays(input.date, w * 7)
    try {
      const those = (await onDay(db, list, date)).map((c) => ({ c, start: late(c, input.start_min) }))
      if (!input.block && those.some(({ c }) => c.off === 'closed')) throw new AppError('err_court_off', 409)
      const coach: Coach | undefined = input.coach ? await coachFor(db, venue.id, input.coach, localDate(at(date, those[0]!.start, venue.tz), venue.tz)) : undefined
      const usual = those.map(({ c, start }) => coach ? lessonPrice(coach, minutes) : priceFor(c, start, minutes)), /** A member pays less, unless somebody typed another price. */ off = await Promise.all(those.map(({ c, start }) => input.block || input.price_minor !== undefined ? 0 : percentOff(db, venue.id, phone, { sport: c.sport, minutes, day: localDate(at(date, start, venue.tz), venue.tz), lesson: !!coach })))
      const prices = input.block ? usual.map(() => 0) : input.price_minor === undefined ? usual.map((p, i) => memberPriceOf(p, off[i]!, venue.currency)) : shareOut(input.price_minor, usual), party = several ? secret(12) : null
      ids.push(...await db.tx(async (q) => {
        const made: number[] = []
        for (const [i, { c, start }] of those.entries()) {
          const bid = await insert(q, {
            court_id: c.id, from: at(date, start, venue.tz), to: at(date, start + minutes, venue.tz), kind: input.block ? 'block' : 'booking',
            status: 'confirmed', source: 'venue', customer_name: name, customer_phone: phone, note: clip(input.note, 200),
            price_minor: prices[i]!, first_price_minor: off[i] && prices[i]! < usual[i]! ? usual[i] : null, series_id: series.get(c.id), party, coach,
          })
          if (!booked.length) await record(q, venue.id, user, input.block ? 'closed' : 'added', { booking: bid, court: c.name, ...(input.block ? {} : { price: prices[i]! }), ...(coach ? { name: coach.name } : {}), ...(weeks > 1 ? { weeks } : {}) })
          made.push(bid)
        }
        return made
      }))
      booked.push(date)
    } catch (e) {
      if (!(e instanceof AppError) || !['err_taken', 'err_court_off', 'err_coach_busy', 'err_coach_off'].includes(e.key)) throw e
      if (weeks === 1) throw several && e.key === 'err_taken' ? new AppError('err_taken_one', 409) : e
      clashes.push(date)
    }
  }
  if (!booked.length) throw new AppError('err_taken', 409)
  return { booked, clashes, ids }
}
/** One price for several courts, shared the way their usual prices are. What doesn't divide goes to the last one. */
function shareOut(total: number, usual: number[]) {
  const sum = usual.reduce((n, p) => n + p, 0), part = usual.map((p) => Math.floor(sum ? (total * p) / sum : total / usual.length))
  part[part.length - 1]! += total - part.reduce((n, p) => n + p, 0)
  return part
}

/** A front desk link of the old kind: whoever holds it can accept or decline requests, and nothing else. New ones are made in desk.ts. */
export async function deskRequests(db: Db, token: string) {
  const v = await db.one<Venue>(`select v.*, y.tz, y.currency from venues v join cities y on y.id=v.city_id where desk_token=$1 and v.status <> 'hidden'`, [token])
  if (!v) throw new AppError('err_not_found', 404)
  await expire(db)
  return { venue: v, requests: await db.all<Booking>(`${SELECT} where v.id=$1 and b.status='pending' and b.pool_id is null order by lower(b.during)`, [v.id]) }
}
export async function deskAnswer(db: Db, token: string, id: number, accept: boolean) {
  const { requests, venue } = await deskRequests(db, token), b = requests.find((b) => b.id === id)
  if (!b) throw new AppError('err_status', 409)
  await db.tx(async (q) => {
  const ok = await q.one(`update bookings set status=$2, expires_at=null where id=$1 and status='pending' returning id`, [id, accept ? 'confirmed' : 'declined'])
  if (!ok) throw new AppError('err_status', 409)
  await tellBooking(q, id, 'player', accept ? 'book_yes' : 'book_no')
  await toTell(q, id, accept ? 'yes' : 'no')
  await queue(q, id, accept ? 'booked' : 'no')
  await record(q, venue.id, 'desk', accept ? 'accepted' : 'declined', { booking: id, court: b.court })
  })
}

async function change(q: Q, user: User, b: Booking, to: string, from: string[], done: Change, extra = '') {
  const r = await q.one(`update bookings set status=$2, expires_at=null where id=$1 and status = any($3) ${extra} returning id`, [b.id, to, from])
  if (!r) throw new AppError('err_status', 409)
  await record(q, b.venue_id, user, done, { booking: b.id, court: b.court })
}
export async function declineIn(q: Q, user: User, b: Booking) {
  await change(q, user, b, 'declined', ['pending'], 'declined')
  if (collecting(b)) { await endPool(q, b, 'declined'); return tellBooking(q, b.id, 'player', 'book_no') }
  await toTell(q, b.id, 'no')
  await queue(q, b.id, 'no')
  await tellBooking(q, b.id, 'player', 'book_no')
}
export async function cancelIn(q: Q, user: User, b: Booking) {
  await change(q, user, b, 'cancelled', ['pending', 'confirmed'], b.kind === 'block' ? 'reopened' : 'cancelled')
  if (collecting(b)) { await endPool(q, b, 'cancelled'); return tellBooking(q, b.id, 'player', 'book_off') }
  await returnOnline(q, b.id)
  await tellBooking(q, b.id, 'player', 'book_off')
  await toTell(q, b.id, 'off')
  await queue(q, b.id, 'off')
  for (const m of await q.all(`update matches set status='cancelled' where booking_id=$1 and open_hour_id is not null and starts_at > now() returning id`, [b.id])) await tellMatch(q, m.id, await playersIn(q, m.id), 'off')
}

export const ACTIONS = ['confirm', 'decline', 'cancel', 'cancel_series', 'played', 'no_show', 'paid'] as const
export type Action = (typeof ACTIONS)[number]
export async function updateByVenue(db: Db, user: User, id: number, action: Action, pay?: { minor: number; by: string }) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (action === 'paid') {
    if (!pay) throw new AppError('err_money')
    return addPayment(db, user, id, pay.minor, pay.by)
  }
  if (action === 'confirm' && collecting(b)) throw new AppError('err_pool_wait', 409)
  await db.tx(async (q) => {
    const move = (to: string, from: string[], done: Change, extra = '') => change(q, user, b, to, from, done, extra)
    switch (action) {
      case 'confirm': await move('confirmed', ['pending'], 'accepted'); await toTell(q, id, 'yes'); await queue(q, id, 'booked'); await q.all(`update bookings set told_at=now() where id=$1`, [id]); return tellBooking(q, id, 'player', 'book_yes')
      case 'decline': return declineIn(q, user, b)
      case 'cancel': return cancelIn(q, user, b)
      case 'played': return move('completed', ['confirmed', 'no_show'], 'played', 'and lower(during) <= now()')
      case 'no_show': return move('no_show', ['confirmed', 'completed'], 'no_show', 'and lower(during) <= now()')
      case 'cancel_series': {
        if (!b.series_id) throw new AppError('err_status', 409)
        const gone = await q.all(`update bookings set status='cancelled' where series_id=$1 and status='confirmed' and lower(during) >= $2 returning id`, [b.series_id, b.starts])
        if (gone.length) await queue(q, id, 'weekly_off')
        return record(q, b.venue_id, user, 'series_cancelled', { booking: id, court: b.court, weeks: gone.length })
      }
      default: throw new AppError('err_input')
    }
  })
}

/** Bookings whose price the venue can still lower. */
export const canReprice = (b: Pick<Booking, 'kind' | 'status' | 'price_minor'> & Partial<Pick<Booking, 'pool' | 'shop_minor'>>) => b.kind === 'booking' && !(b.status === 'pending' && b.pool) && ['pending', 'confirmed', 'completed'].includes(b.status) && courtPrice(b) > 0
/** Makes the court of one booking cheaper, down to free. The court's own price stays as it is, and a player is never asked for more than they agreed to. */
export async function lowerPrice(db: Db, user: User, id: number, minor: number) {
  const seen = await getBooking(db, id)
  if (!seen) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, seen.venue_id)
  if (!Number.isInteger(minor) || minor < 0) throw new AppError('err_money')
  if (collecting(seen)) throw new AppError('err_pool_wait', 409)
  await db.tx(async (q) => {
    const b = (await q.one<Booking>(`select kind, status, price_minor - shop_minor price_minor from bookings where id=$1 for update`, [id]))!
    if (!canReprice(b)) throw new AppError('err_status', 409)
    if (minor >= b.price_minor) throw new AppError('err_price_up', 409)
    await reprice(q, user, seen, b.price_minor, minor)
  })
}
/** Gives the court of a booking another price. What was added to it stays as it is. */
export async function reprice(q: Q, user: User, b: Booking, from: number, to: number, /** The price of a membership. */ member = false) {
  const agreed = await agreedOn(q, { ...b, price_minor: from })
  await q.all(`update bookings set price_minor=$2+shop_minor, first_price_minor=case when $2+shop_minor < price_minor then coalesce(first_price_minor, price_minor) end where id=$1`, [b.id, to])
  // What each player in the game pays comes down by the same part.
  if (to < from) await q.all(`update matches set share_minor=ceil(share_minor::numeric * $2 / $3)::int where booking_id=$1`, [b.id, to, from])
  await record(q, b.venue_id, user, 'booking_price', { booking: b.id, court: b.court, from, to, ...(member ? { member } : {}), ...(to < from && (b.user_id || b.guest_token) ? { agreed: lowered(agreed, to, b.court_id) } : {}) })
  if (to < from) await tellBooking(q, b.id, 'player', to ? 'book_less' : 'book_free', { from, to })
}

export const METHODS = ['cash', 'cliq', 'card', 'transfer', 'other'] as const
/** What is still to collect. */
export const leftOf = (b: Pick<Booking, 'price_minor' | 'paid_minor'>) => Math.max(0, b.price_minor - b.paid_minor)
/** What one more person pays, in coins that exist: whole twentieths, so 0.05. Whoever pays last pays what is left. */
export function shareOf(b: Pick<Booking, 'price_minor' | 'paid_minor' | 'currency'>, people: number) {
  const left = leftOf(b), coin = Math.max(1, Math.round(parseMoney(1, b.currency) / 20))
  return people <= 1 ? left : Math.min(left, Math.ceil(left / people / coin) * coin)
}
/** How many people of a split booking still have to pay. */
export const sharesLeft = (b: Pick<Booking, 'split_n' | 'shares_in'>) => b.split_n ? Math.max(1, b.split_n - b.shares_in) : 0
/** What one person pays for the next `count` of the people who are left: their shares one after the other, so the last one always makes the price exact. */
export function sharesOf(b: Pick<Booking, 'price_minor' | 'paid_minor' | 'currency'>, people: number, count: number) {
  let paid = b.paid_minor
  for (let n = 0; n < Math.min(count, people); n++) paid += shareOf({ ...b, paid_minor: paid }, people - n)
  return paid - b.paid_minor
}
/** Every part of the money that came in or went back, without what was taken back again. */
export interface Paid { id: number; amount_minor: number; method: string; share: boolean; /** How many shares it paid. */ people: number; at: Date; undo: boolean }
export async function payments(db: Db, user: User, b: Booking, now = new Date()) {
  await requireStaff(db, user, b.venue_id)
  return db.all<Paid>(`select id, amount_minor, method, share, people, created_at at, amount_minor > 0 and created_at > $2::timestamptz - interval '${UNDO}' and method <> 'online' undo from payments p
    where booking_id=$1 and undoes is null and not exists (select 1 from payments u where u.undoes=p.id) order by id`, [b.id, now])
}
/** Shares what is left to collect between the people who still have to pay. Fewer than two takes the split away. Money that came in is a fact: no split touches it, or counts it again. */
export async function splitBooking(db: Db, user: User, id: number, people: number, /** What had been paid on the page they pressed. */ seen?: number) {
  const b = await getBooking(db, id)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  const n = intIn(people, 0, 20)
  await db.tx(async (q) => {
    await q.one(`select id from bookings where id=$1 for update`, [id])
    const now = (await q.one<Booking>(`${SELECT} where b.id=$1`, [id]))!
    if (now.kind !== 'booking' || !['confirmed', 'completed'].includes(now.status) || !leftOf(now)) throw new AppError('err_status', 409)
    // Somebody paid in the same moment, so it is no longer the same people who are left.
    if (seen !== undefined && seen !== now.paid_minor) throw new AppError('err_sum_moved', 409)
    await q.all(`update bookings set split_n=$2 where id=$1`, [id, n > 1 ? now.shares_in + n : null])
  })
}
/** Money that can come in now: never more than what is left, and only for a booking that stands. `seen` is what had been paid on the page they pressed. */
export function checkPay(b: Pick<Booking, 'kind' | 'status' | 'price_minor' | 'paid_minor'>, minor: number, seen?: number) {
  if (!Number.isInteger(minor) || minor <= 0) throw new AppError('err_money')
  if (b.kind !== 'booking' || !['confirmed', 'completed', 'no_show'].includes(b.status)) throw new AppError('err_status', 409)
  if (seen !== undefined && seen !== b.paid_minor) throw new AppError('err_sum_moved', 409)
  if (minor > leftOf(b)) throw new AppError('err_over', 409)
}
interface Why { /** One person's share. */ share?: boolean; /** Or of so many people, when one pays for others too. */ people?: number; seen?: number; /** The payment this takes back. */ undoes?: number }
/** Records money the venue took, or gave back when negative. This app never holds it. */
export async function addPayment(db: Db, user: User, bookingId: number, minor: number, method: string, why: Why = {}) {
  await db.tx((q) => pay(q, user, bookingId, minor, method, why))
}
export async function pay(q: Q, user: User, bookingId: number, minor: number, method: string, { share = false, people = 1, seen, undoes }: Why = {}) {
  if (!Number.isInteger(minor) || minor === 0 || !METHODS.includes(method as any)) throw new AppError('err_money')
  const b = await q.one(`select b.paid_minor, b.price_minor, b.kind, b.status, b.split_n, c.venue_id, c.name court, coalesce((select p.amount_minor from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=b.id and x.undone_at is null),0) pass_minor from bookings b join courts c on c.id=b.court_id where b.id=$1 for update of b`, [bookingId])
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(q, user, b.venue_id)
  // Money can go back after a cancellation, but new money needs a standing booking.
  if (b.kind !== 'booking') throw new AppError('err_status', 409)
  if (minor > 0) checkPay(b as Booking, minor, seen)
  // A game from a package goes back into it. There is no money to give back for it.
  if (b.paid_minor - b.pass_minor + minor < 0) throw new AppError('err_refund')
  const part = share && minor > 0 && b.split_n > 0, heads = part ? intIn(people, 1, 20) : 1
  await q.all(`insert into payments (booking_id,amount_minor,method,taken_by,share,undoes,people) values ($1,$2,$3,$4,$5,$6,$7)`, [bookingId, minor, method, user.desk ? null : user.id, part, undoes ?? null, heads])
  await q.all(`update bookings set paid_minor=paid_minor+$2 where id=$1`, [bookingId, minor])
  const left = b.price_minor - b.paid_minor - minor
  await record(q, b.venue_id, user, minor > 0 ? 'paid' : undoes ? 'payment_undone' : 'refunded', { booking: bookingId, court: b.court, amount: Math.abs(minor), method, ...(minor > 0 && left > 0 ? { left } : {}) })
}

/** The last 30 days: how full each court was, and what went missing. */
export async function venueStats(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  const rows = await db.all(
    `select c.id, c.name, c.open_min, c.close_min,
        coalesce(sum(extract(epoch from upper(b.during)-lower(b.during))/60) filter (where b.status in ('confirmed','completed')),0)::int + (select coalesce(sum(extract(epoch from upper(w.during)-lower(w.during))/60),0)::int from court_parts p join bookings w on w.court_id=p.whole_id where p.part_id=c.id and w.kind='booking' and w.status in ('confirmed','completed') and upper(w.during) between now() - interval '30 days' and now()) minutes,
        count(b.id) filter (where b.status='no_show')::int no_shows,
        coalesce(sum(b.paid_minor - coalesce((select p.amount_minor from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=b.id and x.undone_at is null),0)),0)::int paid,
        coalesce(sum(greatest(b.price_minor-b.paid_minor,0)) filter (where b.status in ('confirmed','completed')),0)::int unpaid
       from courts c left join bookings b on b.court_id=c.id and b.kind='booking' and upper(b.during) between now() - interval '30 days' and now()
      where c.venue_id=$1 and c.active group by c.id order by c.name`, [venue.id])
  const days = Array.from({ length: 30 }, (_, n) => addDays(today(venue.tz), -n)), list = await courts(db, venue.id)
  return Promise.all(rows.map(async (r) => ({ ...r, full: Math.round((100 * r.minutes) / Math.max(1, await openMinutes(db, list.filter((c) => c.id === r.id), days))) }))) as Promise<Row[]>
}
