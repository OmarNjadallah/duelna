/** Customers who asked to hear when a taken hour frees up. The venue sees who waits, in order, and writes to them itself. */
import type { Db } from '../db.ts'
import { AppError, at, clip, normalPhone, secret, type User } from './base.ts'
import { LENGTHS, openDays } from './bookings.ts'
import { record } from './history.ts'
import { requireStaff, type Venue } from './venues.ts'

export interface Waiter { id: number; token: string; court_id: number; court: string; sport: string; day: string; start_min: number; minutes: number; starts: Date; name: string; phone: string; lang: string; created_at: Date; told_at: Date | null; slug: string }
/** One hour that is free again, with everybody who waits for it. Who asked first comes first. */
export interface Freed { court_id: number; court: string; sport: string; day: string; start_min: number; minutes: number; starts: Date; people: Waiter[] }
const SELECT = `select w.id, w.token, w.court_id, c.name court, c.sport, w.day::text as day, w.start_min, w.minutes, w.starts, w.name, w.phone, w.lang, w.created_at, w.told_at, v.slug
  from waiting w join courts c on c.id=w.court_id join venues v on v.id=w.venue_id`
/** One number waits for a few hours at a time, and nobody can fill a venue's list with made-up names. */
const EACH = 5, JOINS = 10, HOURLY = 20

/** The name and number are only kept until the hour is over. */
const clean = (db: Db, venue: number) => db.all(`delete from waiting where venue_id=$1 and starts < now() - interval '1 day'`, [venue])

/** What somebody waits for. It has to be an hour of that court that is taken now: a free one can simply be booked. */
export async function wanted(db: Db, venue: Venue, i: { court_id: number; date: string; start_min: number; minutes: number }, now = new Date()) {
  if (venue.status !== 'live' || !LENGTHS.includes(i.minutes) || !Number.isInteger(i.start_min)) throw new AppError('err_not_bookable')
  const day = (await openDays(db, venue, [i.date], i.minutes, undefined, now)).get(i.date)?.find((k) => k.court.id === i.court_id)
  if (!day) throw new AppError('err_not_bookable')
  return { court: day.court, starts: at(i.date, i.start_min, venue.tz), taken: day.taken.includes(i.start_min), free: day.slots.some((s) => s.start_min === i.start_min) }
}
export async function wait(db: Db, venue: Venue, by: { name: string; phone: string; lang: string; /** The number is known to be theirs, by a code or an account. */ proven?: boolean }, i: { court_id: number; date: string; start_min: number; minutes: number }, now = new Date()) {
  const w = await wanted(db, venue, i, now), name = clip(by.name, 60), phone = normalPhone(by.phone, venue.dial)
  if (name.length < 2) throw new AppError('err_name')
  if (w.free) throw new AppError('wl_free', 409)
  if (!w.taken) throw new AppError('err_closed')
  await clean(db, venue.id)
  return db.tx(async (q) => {
    // Everybody at one venue takes turns here, so many at once cannot pass the limits together.
    await q.one(`select id from venues where id=$1 for no key update`, [venue.id])
    const had = await q.one(`select token from waiting where venue_id=$1 and phone=$2 and court_id=$3 and starts=$4 and minutes=$5 and left_at is null`, [venue.id, phone, i.court_id, w.starts, i.minutes])
    // The page of whoever waits already is only for them, and a typed number proves nothing.
    if (had) { if (by.proven) return had.token as string; throw new AppError('wl_already', 409) }
    const n = (await q.one(`select count(*) filter (where phone=$2 and left_at is null)::int mine, count(*) filter (where phone=$2 and created_at > now() - interval '1 day')::int joins, count(*) filter (where created_at > now() - interval '1 hour')::int lately from waiting where venue_id=$1`, [venue.id, phone]))!
    if (n.mine >= EACH) throw new AppError('wl_many', 429)
    // Leaving does not give a new turn.
    if (n.joins >= JOINS || n.lately >= HOURLY) throw new AppError('err_guest_busy', 429)
    const token = secret(24)
    await q.all(`insert into waiting (token, venue_id, court_id, day, start_min, minutes, starts, name, phone, lang) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [token, venue.id, i.court_id, i.date, i.start_min, i.minutes, w.starts, name, phone, by.lang])
    await record(q, venue.id, 'guest', 'waiting', { court: w.court.name, day: i.date, time: i.start_min })
    return token
  })
}
export async function waiter(db: Db, token: string) {
  const w = await db.one<Waiter & { venue_id: number }>(`${SELECT} where w.token=$1 and w.left_at is null`, [token])
  if (!w) throw new AppError('err_not_found', 404)
  return w
}
/** What one number waits for, wherever that is. Only for whoever has proven the number. */
export const waitsOf = (db: Db, phone: string, now = new Date()) => db.all<Waiter>(`${SELECT} where w.phone=$1 and w.left_at is null and w.starts > $2 order by w.starts`, [phone, now])
export const leave = (db: Db, token: string) => db.all(`update waiting set left_at=now(), name='-' where token=$1 and left_at is null`, [token])

/** Everybody who still waits at a venue. */
const list = (db: Db, venue: Venue, now: Date) => db.all<Waiter>(`${SELECT} where w.venue_id=$1 and w.left_at is null and w.starts > $2 order by w.starts, w.created_at, w.id`, [venue.id, now])
/** Hours somebody waits for that are free now, soonest first. It is worked out from what is booked, so however an hour becomes free, it shows. */
export async function freed(db: Db, user: User, venue: Venue, now = new Date()): Promise<Freed[]> {
  await requireStaff(db, user, venue.id)
  const all = await list(db, venue, now), out = new Map<string, Freed>()
  if (!all.length || venue.status !== 'live') return []
  for (const minutes of new Set(all.map((w) => w.minutes))) {
    const mine = all.filter((w) => w.minutes === minutes), open = await openDays(db, venue, [...new Set(mine.map((w) => w.day))], minutes, undefined, now)
    for (const w of mine) {
      if (!open.get(w.day)?.some((k) => k.court.id === w.court_id && k.slots.some((s) => s.start_min === w.start_min))) continue
      const key = [w.court_id, +w.starts, minutes].join(), f = out.get(key) ?? { court_id: w.court_id, court: w.court, sport: w.sport, day: w.day, start_min: w.start_min, minutes, starts: w.starts, people: [] }
      f.people.push(w); out.set(key, f)
    }
  }
  return [...out.values()].sort((a, b) => +a.starts - +b.starts || a.court_id - b.court_id)
}
/** The message for one of them, who then counts as told. Only while the hour is still free. */
export async function offerHour(db: Db, user: User, venue: Venue, id: number) {
  const w = (await freed(db, user, venue)).flatMap((f) => f.people).find((k) => k.id === id)
  if (!w) throw new AppError('err_taken', 409)
  await db.tx(async (q) => {
    await q.all(`update waiting set told_at=now() where id=$1`, [id])
    await record(q, venue.id, user, 'waiter_told', { court: w.court, day: w.day, time: w.start_min })
  })
  return w
}
/** The venue takes somebody off the list. */
export async function dropWaiter(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.all(`update waiting set left_at=now(), name='-' where id=$1 and venue_id=$2 and left_at is null`, [id, venue.id])
}
