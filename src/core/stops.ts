/** Turning one court off for one day, from the court itself. */
import type { Db } from '../db.ts'
import { AppError, addDays, isDate, today, type User } from './base.ts'
import { cancelIn, daySheet, declineIn, uses, type Booking } from './bookings.ts'
import { record } from './history.ts'
import type { Stop } from './prices.ts'
import { courts, requireStaff, type Venue } from './venues.ts'

/** Bookings that go when the court closes, among those of that day. A pitch that shares the space counts too. A game being played goes on. */
export const affected = (court: { id: number; ties: number[] }, bookings: Booking[], now = new Date()) =>
  bookings.filter((b) => b.kind === 'booking' && uses(court, b.court_id) && ['pending', 'confirmed'].includes(b.status) && b.starts > now)

/** `seen` are the bookings the person was shown, so nobody is cancelled unseen. */
export async function stopCourt(db: Db, user: User, venue: Venue, i: { court_id: number; day: string; mode: Stop; seen?: number[] }, now = new Date()) {
  await requireStaff(db, user, venue.id)
  const court = (await courts(db, venue.id)).find((c) => c.id === i.court_id), T = today(venue.tz, now)
  if (!court) throw new AppError('err_not_found', 404)
  // Yesterday still counts, because its evening can run past midnight.
  if (!isDate(i.day) || i.day < addDays(T, -1) || i.day > addDays(T, 180)) throw new AppError('err_date')
  return db.tx(async (q) => {
    // Somebody booking this court at the same moment waits, and then finds it closed.
    await q.all(`select id from courts where id = any($1::bigint[]) order by id for update`, [[court.id, ...court.ties]])
    const list = i.mode === 'closed' ? affected(court, (await daySheet(q, user, venue, i.day)).bookings, now) : []
    if (list.some((b) => !i.seen?.includes(b.id))) throw new AppError('err_stop_seen', 409)
    await q.all(`insert into court_stops (court_id, day, mode) values ($1,$2,$3) on conflict (court_id, day) do update set mode=excluded.mode`, [court.id, i.day, i.mode])
    await record(q, venue.id, user, i.mode === 'closed' ? 'court_off' : 'court_full', { court: court.name, day: i.day })
    for (const b of list) await (b.status === 'pending' ? declineIn : cancelIn)(q, user, b)
    return list.length
  })
}
export async function openCourt(db: Db, user: User, venue: Venue, i: { court_id: number; day: string; /** With it, every court closed that day in the same way. */ all?: boolean }) {
  await requireStaff(db, user, venue.id)
  if (!isDate(i.day)) throw new AppError('err_date')
  await db.tx(async (q) => {
    const list = await q.all(`delete from court_stops s using courts c where c.id=s.court_id and c.venue_id=$1 and s.day=$3 and (s.court_id=$2 or ($4 and s.mode=(select o.mode from court_stops o join courts k on k.id=o.court_id where o.court_id=$2 and o.day=$3 and k.venue_id=$1))) returning c.name`, [venue.id, i.court_id, i.day, !!i.all])
    for (const c of list) await record(q, venue.id, user, 'court_on', { court: c.name, day: i.day })
  })
}
