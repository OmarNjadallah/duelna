/** Who teaches at a venue: their lessons, their days off, and what the venue owes them. docs/how-it-works.md "Coaches and lessons". */
import type { Db, Q } from '../db.ts'
import { AppError, addDays, at, clip, intIn, isDate, normalPhone, secret, today, type User } from './base.ts'
import { MAX_DAYS, getBooking, openDays } from './bookings.ts'
import { record } from './history.ts'
import { courts, getVenue, requireStaff, type Venue } from './venues.ts'

export interface Coach { id: number; venue_id: number; name: string; phone: string | null; /** An hour with them, court included. */ price_minor: number; /** What they get: a part of the price, or so much an hour. */ pay_percent: number | null; pay_minor: number | null; token: string; /** What they teach. Empty means every sport here. */ sports: string[]; /** Customers can book them by themselves. */ online: boolean }
const COACH = `select id, venue_id, name, phone, price_minor, pay_percent, pay_minor, token, sports, online from coaches`
/** What the coach gets for a lesson `b`. */
const PAY = `(case when b.coach_percent is not null then round((b.price_minor - b.shop_minor) * b.coach_percent / 100.0) else round(b.coach_minor * extract(epoch from upper(b.during)-lower(b.during)) / 3600) end)::int`
/** A lesson counts once it is over. Of one nobody came to, the coach gets their part when the customer paid all the same. */
const GIVEN = `upper(b.during) <= now() and (b.status in ('confirmed','completed') or (b.status='no_show' and b.price_minor > 0 and b.paid_minor >= b.price_minor))`

/** The price of a lesson of this length. */
export const lessonPrice = (c: Pick<Coach, 'price_minor'>, minutes: number) => Math.round((c.price_minor * minutes) / 60)

export async function coaches(q: Q, user: User, venue: Pick<Venue, 'id'>) {
  await requireStaff(q, user, venue.id)
  return q.all<Coach>(`${COACH} where venue_id=$1 and closed_at is null order by name, id`, [venue.id])
}
export async function saveCoach(db: Db, user: User, venue: Venue, i: { id?: number; name?: string; phone?: string; price_minor: number; pay: 'percent' | 'hour'; percent?: unknown; hour_minor?: number; sports?: string[]; online?: boolean }) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  const name = clip(i.name, 60), phone = i.phone?.trim() ? normalPhone(i.phone, venue.dial) : null
  if (name.length < 2) throw new AppError('err_name')
  if (!Number.isInteger(i.price_minor) || i.price_minor < 0) throw new AppError('err_money')
  const percent = i.pay === 'percent' ? intIn(i.percent, 0, 100) : null, hour = i.pay === 'hour' ? i.hour_minor : null
  if (hour !== null && (!Number.isInteger(hour) || hour! < 0)) throw new AppError('err_money')
  const here = new Set((await courts(db, venue.id)).map((c) => c.sport)), some = [...new Set(i.sports ?? [])].filter((s) => here.has(s)), sports = some.length === here.size ? [] : some, online = i.online ?? true
  return db.tx(async (q) => {
    const id = i.id
      ? (await q.one<{ id: number }>(`update coaches set name=$3, phone=$4, price_minor=$5, pay_percent=$6, pay_minor=$7, sports=$8, online=$9 where id=$1 and venue_id=$2 and closed_at is null returning id`, [i.id, venue.id, name, phone, i.price_minor, percent, hour, sports, online]))?.id
      : (await q.one<{ id: number }>(`insert into coaches (venue_id, name, phone, price_minor, pay_percent, pay_minor, token, sports, online) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [venue.id, name, phone, i.price_minor, percent, hour, secret(24), sports, online]))!.id
    if (!id) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, i.id ? 'coach' : 'coach_added', { name, price: i.price_minor })
    return id
  })
}
/** Teaches here no more, or again. Lessons that are booked stay, and so does what is owed. Their page stops, and gets a new address when they come back. */
export async function closeCoach(db: Db, user: User, venue: Venue, id: number, open = false) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const c = await q.one(`update coaches set closed_at=case when $3 then null else now() end, token=$4 where id=$1 and venue_id=$2 and (closed_at is not null)=$3 returning name`, [id, venue.id, open, secret(24)])
    if (!c) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, open ? 'coach_added' : 'coach_off', { name: c.name })
  })
}
/** Another address for their page. The old one stops at once. */
export async function newLink(db: Db, user: User, venue: Venue, id: number) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const c = await q.one(`update coaches set token=$3 where id=$1 and venue_id=$2 and closed_at is null returning name`, [id, venue.id, secret(24)])
    if (!c) throw new AppError('err_not_found', 404)
    await record(q, venue.id, user, 'coach_link', { name: c.name })
  })
}

// ---- Lessons ----

/** The coach for a new lesson: teaches here, and works that day. */
export async function coachFor(q: Q, venueId: number, id: number, day?: string) {
  const c = await q.one<Coach>(`${COACH} where id=$1 and venue_id=$2 and closed_at is null`, [id, venueId])
  if (!c) throw new AppError('err_not_found', 404)
  if (day) await worksOn(q, id, day)
  return c
}
export async function worksOn(q: Q, id: number, day: string) { if (await q.one(`select 1 from coach_off where coach_id=$1 and day=$2`, [id, day])) throw new AppError('err_coach_off', 409) }
/** Another coach takes a lesson over, or it becomes a lesson. The price stays what the customer agreed to. */
export async function changeCoach(db: Db, user: User, bookingId: number, coachId: number | null) {
  const b = await getBooking(db, bookingId)
  if (!b) throw new AppError('err_not_found', 404)
  await requireStaff(db, user, b.venue_id)
  if (b.kind !== 'booking' || !['pending', 'confirmed', 'completed'].includes(b.status)) throw new AppError('err_status', 409)
  if (coachId === b.coach_id) return
  // A package for lessons pays for lessons only, and one for courts only for courts.
  if (b.pass_minor && !coachId !== !b.coach_id) throw new AppError('err_pass_not', 409)
  await db.tx(async (q) => {
    const c = coachId ? await coachFor(q, b.venue_id, coachId, dayIn(b.starts, b.tz)) : undefined
    await q.all(`update bookings set coach_id=$2, coach_percent=$3, coach_minor=$4 where id=$1`, [bookingId, c?.id ?? null, c?.pay_percent ?? null, c?.pay_minor ?? null]).catch((e) => { throw e?.code === '23P01' ? new AppError('err_coach_busy', 409) : e })
    await record(q, b.venue_id, user, 'lesson_coach', { booking: bookingId, court: b.court, name: c?.name ?? '' })
  })
}
const dayIn = (d: Date, tz: string) => today(tz, d)
export interface Lesson { id: number; coach_id: number; starts: Date; ends: Date; status: string; customer_name: string; court_id: number; court: string; sport: string; price_minor: number; paid_minor: number; /** What the coach gets for it. */ pay: number; /** It is over and counts. */ given: boolean; note: string }
const LESSON = `select b.id, b.coach_id, lower(b.during) starts, upper(b.during) ends, b.status, b.customer_name, b.court_id, c.name court, c.sport, b.price_minor, b.paid_minor, ${PAY} pay, (${GIVEN}) given, b.customer_note note from bookings b join courts c on c.id=b.court_id`
const lessons = (q: Q, ids: number[], from: Date, to: Date) => q.all<Lesson>(`${LESSON} where b.coach_id = any($1::bigint[]) and b.kind='booking' and b.status in ('pending','confirmed','completed','no_show') and lower(b.during) >= $2 and lower(b.during) < $3 order by lower(b.during), b.id`, [ids, from, to])
const owedTo = async (q: Q, ids: number[]) => new Map((await q.all<{ id: number; owed: number; n: number; since: Date | null }>(`select k.id, (e.sum - p.sum)::int owed, e.n, e.since from coaches k
    cross join lateral (select coalesce(sum(${PAY}),0) sum, count(*)::int n, min(lower(b.during)) since from bookings b where b.coach_id=k.id and b.kind='booking' and ${GIVEN}) e
    cross join lateral (select coalesce(sum(amount_minor),0) sum from expenses where coach_id=k.id) p where k.id = any($1::bigint[])`, [ids])).map((r) => [r.id, r]))
const offDays = async (q: Q, ids: number[], from: string, to: string) => (await q.all<{ coach_id: number; day: string }>(`select coach_id, day::text as day from coach_off where coach_id = any($1::bigint[]) and day between $2 and $3 order by day`, [ids, from, to]))

/** Seven days of every coach, with what each is owed. One who left stays in the list while money is owed. */
export async function coachWeek(db: Db, user: User, venue: Venue, from: string) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  if (!isDate(from)) throw new AppError('err_date')
  const all = await db.all<Coach & { closed: boolean }>(`${COACH.replace(' from', ', closed_at is not null closed from')} where venue_id=$1 order by closed_at is not null, name, id`, [venue.id]), ids = all.map((c) => c.id), owed = await owedTo(db, ids), to = addDays(from, 6)
  const list = await lessons(db, ids, at(from, 0, venue.tz), at(addDays(to, 1), 0, venue.tz)), off = await offDays(db, ids, from, to), T = today(venue.tz), free = await offDays(db, ids, T, addDays(T, 27))
  return all.map((c) => ({ ...c, owed: owed.get(c.id)?.owed ?? 0, lessons: list.filter((l) => l.coach_id === c.id), off: off.filter((o) => o.coach_id === c.id).map((o) => o.day), /** Their days off in the next four weeks. */ free: free.filter((o) => o.coach_id === c.id).map((o) => o.day) })).filter((c) => !c.closed || c.owed > 0 || c.lessons.length)
}
/** What the venue owes its coaches, for Finance. */
export async function owedCoaches(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  const all = await db.all<Coach>(`${COACH} where venue_id=$1 order by name, id`, [venue.id]), owed = await owedTo(db, all.map((c) => c.id))
  return all.map((c) => ({ ...c, owed: owed.get(c.id)!.owed })).filter((c) => c.owed > 0)
}
/** Writes down what a coach got. It is an expense under salaries, so it is in Finance once, and deleting it there makes it owed again. */
export async function payCoach(db: Db, user: User, venue: Venue, id: number, minor: number, /** What was owed on the page they pressed. */ seen: number) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    const c = await q.one<{ name: string }>(`select name from coaches where id=$1 and venue_id=$2 for update`, [id, venue.id])
    if (!c) throw new AppError('err_not_found', 404)
    const owed = (await owedTo(q, [id])).get(id)!.owed
    if (owed !== seen) throw new AppError('err_sum_moved', 409)
    if (!Number.isInteger(minor) || minor <= 0) throw new AppError('err_money')
    if (minor > owed) throw new AppError('err_over', 409)
    await q.all(`insert into expenses (venue_id, spent_on, category, amount_minor, note, added_by, coach_id) values ($1,$2,'salaries',$3,$4,$5,$6)`, [venue.id, today(venue.tz), minor, c.name, user.id, id])
    await record(q, venue.id, user, 'coach_paid', { name: c.name, amount: minor })
  })
}
/** So often a day a coach can change their days off by themselves. */
const OFF_PRESSES = 60
export async function setOff(db: Db, by: User | Coach, venue: Venue, id: number, day: string, off: boolean) {
  const own = 'token' in by
  if (own ? by.id !== id : by.desk) throw new AppError('err_not_staff', 403)
  if (!own) await requireStaff(db, by, venue.id)
  const T = today(venue.tz)
  if (!isDate(day) || day < T || day > addDays(T, 180)) throw new AppError('err_date')
  await db.tx(async (q) => {
    const c = await q.one<{ name: string }>(`select name from coaches where id=$1 and venue_id=$2 and closed_at is null for update`, [id, venue.id])
    if (!c) throw new AppError('err_not_found', 404)
    // Whoever has the address can press here, so there is an end to it.
    if (own && (await q.one<{ n: number }>(`select count(*)::int n from history where venue_id=$1 and action in ('coach_away','coach_back') and data->>'self'='true' and (data->>'coach')::bigint=$2 and at > now() - interval '1 day'`, [venue.id, id]))!.n >= OFF_PRESSES) throw new AppError('err_off_often', 429)
    const done = off ? await q.one(`insert into coach_off (coach_id, day) values ($1,$2) on conflict do nothing returning 1 ok`, [id, day]) : await q.one(`delete from coach_off where coach_id=$1 and day=$2 returning 1 ok`, [id, day])
    if (done) await record(q, venue.id, own ? 'system' : by, off ? 'coach_away' : 'coach_back', { name: c.name, day, coach: id, ...(own ? { self: true } : {}) })
  })
}

// ---- What customers can book ----

/** What the booking page says about a coach. Their number, their page and what they get stay with the venue. */
export type Teacher = Pick<Coach, 'id' | 'name' | 'price_minor' | 'sports'>
export const teaches = (c: Pick<Coach, 'sports'>, sport: string) => !c.sports.length || c.sports.includes(sport)
/** Who can be booked by customers. */
export const teachers = (q: Q, venue: Pick<Venue, 'id'>) => q.all<Teacher>(`select id, name, price_minor, sports from coaches where venue_id=$1 and closed_at is null and online order by name, id`, [venue.id])
export interface LessonTime { min: number; price: number; coach: Teacher; court: { id: number; name: string } }
/** The times of some days when a coach and a court are both free, one coach and one court for each. Of several coaches the one who costs least, then the one with the fewest lessons that day. Of several courts the cheapest, so the ones people ask for stay free. */
export async function lessonTimes(db: Db, venue: Venue, i: { sport: string; minutes: number; dates: string[]; coach?: number }, now = new Date()) {
  const out = new Map<string, LessonTime[]>(), who = (await teachers(db, venue)).filter((c) => teaches(c, i.sport) && (!i.coach || c.id === i.coach)), last = addDays(today(venue.tz, now), MAX_DAYS), dates = i.dates.filter((d) => d <= last)
  if (!who.length || !dates.length) return out
  const ids = who.map((c) => c.id), sorted = [...dates].sort(), days = await openDays(db, venue, dates, i.minutes, i.sport, now)
  const busy = await db.all<{ coach_id: number; s: Date; e: Date }>(`select coach_id, lower(during) s, upper(during) e from bookings where coach_id = any($1::bigint[]) and during && tstzrange($2,$3) and status in ('pending','confirmed','completed','no_show')`, [ids, at(sorted[0]!, 0, venue.tz), at(sorted.at(-1)!, 2880, venue.tz)])
  const off = new Set((await offDays(db, ids, sorted[0]!, addDays(sorted.at(-1)!, 1))).map((o) => `${o.coach_id} ${o.day}`)), least = [...who].sort((a, b) => a.price_minor - b.price_minor)
  for (const d of dates) {
    const free = new Map<number, { id: number; name: string; price: number }>(), load = (c: Teacher) => busy.filter((b) => b.coach_id === c.id && dayIn(b.s, venue.tz) === d).length
    for (const { court, slots } of days.get(d) ?? []) for (const s of slots) if (!(free.get(s.start_min)?.price! <= s.price_minor)) free.set(s.start_min, { id: court.id, name: court.name, price: s.price_minor })
    const order = least.map((c) => ({ c, n: load(c) })).sort((a, b) => a.c.price_minor - b.c.price_minor || a.n - b.n).map((k) => k.c)
    out.set(d, [...free].sort((a, b) => a[0] - b[0]).flatMap(([min, { id, name }]) => {
      const s = at(d, min, venue.tz), e = at(d, min + i.minutes, venue.tz), day = dayIn(s, venue.tz), coach = order.find((c) => !off.has(`${c.id} ${day}`) && !busy.some((b) => b.coach_id === c.id && b.s < e && b.e > s))
      return coach ? [{ min, price: lessonPrice(coach, i.minutes), coach, court: { id, name } }] : []
    }))
  }
  return out
}

// ---- The coach's own page ----

/** Whose page this is. Whoever has the address sees it, so it holds names and no phone numbers. */
export async function coachBy(db: Db, token: string) {
  const c = /^[\w-]{32}$/.test(token) ? await db.one<Coach & { slug: string }>(`select c.id, c.venue_id, c.name, c.phone, c.price_minor, c.pay_percent, c.pay_minor, c.token, c.sports, c.online, v.slug from coaches c join venues v on v.id=c.venue_id where c.token=$1 and c.closed_at is null and v.status <> 'hidden'`, [token]) : undefined
  if (!c) throw new AppError('err_not_found', 404)
  const { slug, ...coach } = c
  return { coach, venue: await getVenue(db, slug) }
}
/** What a customer wrote, without a phone number they put in it. */
const noNumbers = (s: string) => s.replace(/[+＋]?[\d٠-٩۰-۹](?:[\s().-]*[\d٠-٩۰-۹]){6,}/g, '…'), shy = (l: Lesson): Lesson => ({ ...l, note: noNumbers(l.note ?? '') })
/** Two weeks from a day, what is owed, and what they got before. */
export async function coachPage(db: Db, coach: Coach, venue: Venue, from: string) {
  const to = addDays(from, 6), list = await lessons(db, [coach.id], at(from, 0, venue.tz), at(addDays(to, 1), 0, venue.tz)), o = (await owedTo(db, [coach.id])).get(coach.id)!
  const paid = await db.all<{ day: string; minor: number }>(`select spent_on::text as day, amount_minor minor from expenses where coach_id=$1 order by spent_on desc, id desc limit 12`, [coach.id]), open = await db.all<Lesson>(`${LESSON} where b.coach_id=$1 and b.kind='booking' and ${GIVEN} order by lower(b.during) desc limit 60`, [coach.id])
  // The newest lessons that add up to what is owed are the ones that aren't paid yet.
  let sum = 0; const waiting = open.filter((l) => sum < o.owed && (sum += l.pay, true))
  const next = await db.one<Lesson>(`${LESSON} where b.coach_id=$1 and b.kind='booking' and b.status in ('pending','confirmed') and upper(b.during) > now() order by lower(b.during) limit 1`, [coach.id])
  return { from, lessons: list.map(shy), off: (await offDays(db, [coach.id], from, to)).map((d) => d.day), owed: o.owed, waiting: waiting.map(shy), paid, next: next && shy(next) }
}
