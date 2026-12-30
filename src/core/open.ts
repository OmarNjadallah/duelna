/** Weekly hours a venue gives to open games. They fill quiet courts, and never cost the venue a sale. */
import type { Db, Row } from '../db.ts'
import { AppError, DAY, addDays, at, intIn, today, weekday, type User } from './base.ts'
import { priceFor } from './bookings.ts'
import { playersIn, tellMatch } from './alerts.ts'
import { deal } from './play.ts'
import { record } from './history.ts'
import { onDay } from './prices.ts'
import { courts, fits, requireStaff, type Court, type Venue } from './venues.ts'

const NOTICE = DAY, AHEAD = 8

export async function addOpenHour(db: Db, user: User, venue: Venue, i: { court_id: number; weekday: unknown; start_min: number; minutes: unknown; mode?: string; spots: unknown; min_players: unknown; share_minor?: number }) {
  await requireStaff(db, user, venue.id)
  if (venue.status !== 'live') throw new AppError('err_not_bookable')
  const c = (await courts(db, venue.id)).find((k) => k.id === i.court_id)
  if (!c) throw new AppError('err_not_found', 404)
  const minutes = intIn(i.minutes, 30, 240), spots = intIn(i.spots, 2, 40), need = intIn(i.min_players, 1, spots, 'err_open_need')
  const mode = ['ranked', 'arcade'].includes(i.mode ?? '') ? i.mode! : 'casual'
  if (mode === 'ranked' && spots % 2) throw new AppError('err_ranked_guests')
  // The hours of the next day it would run.
  const T = today(venue.tz), next = addDays(T, 1 + ((intIn(i.weekday, 0, 6) - weekday(T) + 6) % 7)), that = (await onDay(db, [c], next))[0]!
  let start = i.start_min
  if (start < that.open_min && start + 1440 < that.close_min) start += 1440
  if (!fits(that, start, minutes, that)) throw new AppError('err_closed')
  await db.all(`insert into open_hours (court_id,added_by,weekday,start_min,minutes,mode,spots,min_players,share_minor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [c.id, user.id, intIn(i.weekday, 0, 6), start, minutes, mode, spots, need, i.share_minor ?? Math.ceil(priceFor(that, start, minutes) / spots)])
  await record(db, venue.id, user, 'weekly_on', { court: c.name, weekday: Number(i.weekday), time: start })
  await runOpenHours(db)
}
export const listOpenHours = (db: Db, venueId: number) =>
  db.all(`select o.*, c.name court, c.sport,
      (select m.id from matches m where m.open_hour_id=o.id and m.status='open' and m.starts_at > now() order by m.starts_at limit 1) next_id
    from open_hours o join courts c on c.id=o.court_id where c.venue_id=$1 and o.active order by o.weekday, o.start_min`, [venueId])
/** Stops the weekly hour. Games somebody has joined still go ahead. */
export async function endOpenHour(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  const o = await db.one(`update open_hours o set active=false from courts c where o.id=$1 and c.id=o.court_id and c.venue_id=$2 returning c.name court, o.weekday, o.start_min`, [id, venue.id])
  if (!o) throw new AppError('err_not_found', 404)
  await record(db, venue.id, user, 'weekly_off', { court: o.court, weekday: o.weekday, time: o.start_min })
  for (const m of await db.all(`select id from matches where open_hour_id=$1 and status='open' and starts_at > now()`, [id])) await release(db, m.id, 1)
}

/** Cancels the game and frees the court when fewer than `need` people are in. */
const release = (db: Db, id: number, need: number) => db.tx(async (q) => {
  const m = await q.one(`select booking_id from matches where id=$1 and status='open' for update`, [id])
  if (!m) return
  const n = (await q.one(`select count(*)::int n from match_players where match_id=$1 and state='in'`, [id]))!.n
  if (n >= need) { await q.all(`update matches set open_kept=true where id=$1`, [id]); return }
  await q.all(`update matches set status='cancelled' where id=$1`, [id])
  await tellMatch(q, id, await playersIn(q, id), 'off')
  await q.all(`update bookings set status='cancelled' where id=$1 and status='confirmed'`, [m.booking_id])
  const c = await q.one(`select c.name, c.venue_id from bookings b join courts c on c.id=b.court_id where b.id=$1`, [m.booking_id])
  if (c) await record(q, c.venue_id, 'system', 'open_game_off', { booking: m.booking_id, court: c.name })
})

/** Runs every few minutes: opens the coming week's games, and gives back courts that did not fill. */
export async function runOpenHours(db: Db) {
  const now = Date.now()
  const late = await db.all(`select m.id, o.min_players from matches m join open_hours o on o.id=m.open_hour_id where m.status='open' and not m.open_kept and m.starts_at > now() and m.starts_at <= $1`, [new Date(now + NOTICE)])
  for (const m of late) await release(db, m.id, m.min_players)
  const hours = await db.all(`select o.*, c.sport, c.venue_id, v.name_en, v.area, v.city_id, y.tz from open_hours o join courts c on c.id=o.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id
    where o.active and c.active and v.status='live'`)
  for (const o of hours) for (let d = 0; d <= AHEAD; d++) {
    const day = addDays(today(o.tz), d), from = at(day, o.start_min, o.tz)
    if (weekday(day) !== o.weekday || from.getTime() <= now + NOTICE) continue
    await db.tx((q) => openGame(q, o, day, from)).catch((e) => { if (!['23P01', '23505', '40P01'].includes(e?.code)) throw e }) // The court is taken that week, or another copy of the app got here first.
  }
}
async function openGame(q: Pick<Db, 'one' | 'all'>, o: Row, day: string, from: Date) {
  if (await q.one(`select 1 from matches where open_hour_id=$1 and open_day=$2`, [o.id, day])) return
  const c = (await onDay(q, [(await q.one<Court>(`select * from courts where id=$1`, [o.court_id]))!], day))[0]!
  // Closed that day, or the hours have changed since.
  if (c.off || o.start_min < c.open_min || o.start_min + o.minutes > c.close_min) return
  const b = (await q.one(`insert into bookings (court_id,during,status,source,customer_name,price_minor) values ($1,tstzrange($2,$3),'confirmed','venue','Open game',$4) returning id`,
    [o.court_id, from, new Date(from.getTime() + o.minutes * 60_000), o.share_minor ? o.share_minor * o.spots : priceFor(c, o.start_min, o.minutes)]))!
  const m = (await q.one(`insert into matches (city_id,kind,mode,sport,host_id,booking_id,starts_at,minutes,area,spots,share_minor,open_hour_id,open_day) values ($1,'players',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [o.city_id, o.mode, o.sport, o.added_by, b.id, from, o.minutes, o.area, o.spots, o.share_minor, o.id, day]))!
  if (o.mode === 'arcade') await deal(q, m.id, o.sport)
  await record(q, o.venue_id, 'system', 'open_game', { booking: b.id, court: c.name })
}
