/** Work that comes back on a court, such as brushing the turf: after so many hours of play, or so many days. */
import type { Db } from '../db.ts'
import { AppError, clip, intIn, type User } from './base.ts'
import { record } from './history.ts'
import { courts, requireStaff, type Venue } from './venues.ts'

export interface Task { id: number; court_id: number; court: string; sport: string; name: string; every_hours: number | null; every_days: number | null; /** When it was last done, or when it was added. */ since: Date; /** Hours played, or days gone by, since then. */ gone: number; every: number; due: boolean; done: { id: number; at: Date; who: string | null; played_min: number }[] }
const DAY = 86_400_000

/** What there is to do on a venue's courts, the most urgent first. */
export async function upkeep(db: Db, user: User, venue: Venue, now = new Date()): Promise<Task[]> {
  await requireStaff(db, user, venue.id)
  const all = await courts(db, venue.id), rows = await db.all(`select u.id, u.court_id, u.name, u.every_hours, u.every_days, u.since from upkeep u where u.court_id = any($1::bigint[]) and u.active order by u.id`, [all.map((c) => c.id)])
  if (!rows.length) return []
  const done = await db.all(`select d.id, d.upkeep_id, d.at, d.played_min, p.name who from upkeep_done d left join users p on p.id=d.user_id where d.upkeep_id = any($1::bigint[]) order by d.at desc, d.id desc`, [rows.map((r) => r.id)])
  const out: Task[] = []
  for (const r of rows) {
    const c = all.find((k) => k.id === r.court_id)!, every = (r.every_hours ?? r.every_days) as number, gone = r.every_hours ? (await played(db, c, r.since, now)) / 60 : (+now - +r.since) / DAY
    out.push({ ...(r as any), court: c.name, sport: c.sport, every, gone: Math.floor(gone), due: gone >= every, done: done.filter((d) => d.upkeep_id === r.id).slice(0, 12) as any })
  }
  return out.sort((a, b) => b.gone / b.every - a.gone / a.every)
}
/** Minutes of play on a court since then. A game on a big court is played on each of its parts too, and a game on a part wears the big one. */
const played = async (db: Db, c: { id: number; ties: number[] }, since: Date, now: Date) => (await db.one(`select coalesce(sum(extract(epoch from least(upper(during), $3) - greatest(lower(during), $2)) / 60),0)::int n from bookings
  where court_id = any($1::bigint[]) and kind='booking' and status in ('confirmed','completed') and during && tstzrange($2,$3)`, [[c.id, ...c.ties], since, now]))!.n as number

const own = async (db: Db, user: User, venue: Venue, id: number) => { const t = (await upkeep(db, user, venue)).find((k) => k.id === id); if (!t) throw new AppError('err_not_found', 404); return t }
export async function addTask(db: Db, user: User, venue: Venue, i: { court_id: number; name: string; every: unknown; by: string }) {
  await requireStaff(db, user, venue.id)
  const c = (await courts(db, venue.id)).find((k) => k.id === i.court_id), name = clip(i.name, 60)
  if (!c) throw new AppError('err_not_found', 404)
  if (!name) throw new AppError('err_input')
  const every = intIn(i.every, 1, i.by === 'hours' ? 5000 : 730)
  await db.tx(async (q) => {
    if ((await q.one(`select count(*)::int n from upkeep where court_id=$1 and active`, [c.id]))!.n >= 12) throw new AppError('err_input')
    await q.all(`insert into upkeep (court_id, name, every_hours, every_days) values ($1,$2,$3,$4)`, [c.id, name, i.by === 'hours' ? every : null, i.by === 'hours' ? null : every])
    await record(q, venue.id, user, 'upkeep_on', { court: c.name, task: name })
  })
}
/** Pressed twice in a row it still counts once: `seen` is when it was last done as the page showed it. */
export async function doneTask(db: Db, user: User, venue: Venue, id: number, seen?: number) {
  const t = await own(db, user, venue, id)
  if (seen && +t.since !== seen) return
  await db.tx(async (q) => {
    // The database counts in millionths of a second, and what was read from it only in thousandths.
    const now = (await q.one(`update upkeep set since=now() where id=$1 and date_trunc('milliseconds', since)=$2 returning since`, [id, t.since]))
    if (!now) return
    await q.all(`insert into upkeep_done (upkeep_id, user_id, at, played_min) values ($1,$2,$3,$4)`, [id, user.desk ? null : user.id, now.since, t.every_hours ? t.gone * 60 : 0])
    await record(q, venue.id, user, 'upkeep_done', { court: t.court, task: t.name })
  })
}
export async function endTask(db: Db, user: User, venue: Venue, id: number) {
  const t = await own(db, user, venue, id)
  await db.tx(async (q) => { await q.all(`update upkeep set active=false where id=$1`, [id]); await record(q, venue.id, user, 'upkeep_off', { court: t.court, task: t.name }) })
}
