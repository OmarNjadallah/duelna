/** Quick match: say when you are free, and get grouped with people at your level. */
import type { Db, Q, Row } from '../db.ts'
import { AppError, addDays, at, intIn, isDate, isSport, localMin, today, type City, type User } from './base.ts'
import { tellMatch } from './alerts.ts'
import { deal, ratings, season } from './play.ts'
import { setLevel } from './users.ts'

export const SIZE: Record<string, number> = { padel: 4, soccer: 10, pickleball: 4, tennis: 2, basketball: 6, volleyball: 8, rugby: 14, squash: 2, badminton: 4, cricket: 12 }
const LENGTH = 90, NOTICE = 60

export async function enqueue(db: Db, user: User, city: City, i: Row) {
  if (!user.name) throw new AppError('err_name')
  if (!isSport(i.sport)) throw new AppError('err_sport')
  const mode = ['casual', 'ranked', 'arcade'].includes(i.mode) ? i.mode : 'casual'
  const who = ['women', 'men'].includes(i.who) ? i.who : 'anyone'
  if ((who === 'women' && user.gender !== 'woman') || (who === 'men' && user.gender !== 'man')) throw new AppError(who === 'women' ? 'err_women' : 'err_men', 403)
  const now = today(city.tz)
  if (!isDate(i.day) || i.day < now || i.day > addDays(now, 14)) throw new AppError('err_date_range')
  const from = intIn(i.from_min, 0, 1439, 'err_time')
  let to = intIn(i.to_min, 0, 1799, 'err_time')
  if (to <= from) to += 1440
  if (to > 1800 || to - from < LENGTH) throw new AppError('err_window')
  if (at(i.day, to - LENGTH, city.tz).getTime() < Date.now() + NOTICE * 60_000) throw new AppError('err_past')
  if (i.level || i.outside) await setLevel(db, user.id, i.sport, i.level, i.outside)
  if (!(await db.one(`select 1 from user_sports where user_id=$1 and sport=$2`, [user.id, i.sport]))) throw new AppError('err_level_needed')
  await db.all(`insert into tickets (user_id,city_id,sport,mode,who,day,from_min,to_min) values ($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (user_id) do update set city_id=excluded.city_id, sport=excluded.sport, mode=excluded.mode, who=excluded.who, day=excluded.day, from_min=excluded.from_min, to_min=excluded.to_min, match_id=null, created_at=now()`,
    [user.id, city.id, i.sport, mode, who, i.day, from, to])
  await matchUp(db, { city, sport: i.sport, mode, day: i.day })
  return ((await db.one(`select match_id from tickets where user_id=$1`, [user.id]))?.match_id ?? null) as number | null
}

interface Queue { city: Pick<City, 'id' | 'tz'>; sport: string; mode: string; day: string }
const busy = new WeakMap<Db, Map<string, { now: Promise<void>; next?: Promise<void> }>>()
/**
 * Goes through one queue. A thousand people pressing the button together share a few passes: whoever
 * arrives during a pass waits for the next one, which covers everybody who arrived by then.
 */
function matchUp(db: Db, k: Queue): Promise<void> {
  if (!busy.has(db)) busy.set(db, new Map())
  const all = busy.get(db)!, key = [k.city.id, k.sport, k.mode, k.day].join(), run = all.get(key)
  if (run) return (run.next ??= run.now.then(() => matchUp(db, k)))
  // The people are safely in the queue already, so a failed pass is not their problem. The next one tries again.
  const now = (async () => { while ((await db.tx((q) => makeMatches(q, k))) === BATCH); })().catch((e) => console.error('matchmaking', e)).finally(() => all.delete(key))
  all.set(key, { now })
  return now
}
/** Waiting longer widens the range of levels, so queues are looked at again even when nobody new comes. */
export async function runQueues(db: Db) {
  for (const w of await db.all(`select t.city_id id, y.tz, t.sport, t.mode, t.day::text as day from tickets t join cities y on y.id=t.city_id where t.match_id is null and t.day >= (now() at time zone y.tz)::date group by 1,2,3,4,5 having count(*) > 1`))
    await matchUp(db, { city: { id: w.id, tz: w.tz }, sport: w.sport, mode: w.mode, day: w.day })
}

/** Games made before the pass is saved, so the first people hear without waiting for the last. */
const BATCH = 40
async function makeMatches(q: Q, { city, sport, mode, day }: Queue): Promise<number> {
  const size = SIZE[sport]!
  // One matchmaker at a time per queue, also when several copies of the app run, so nobody lands in two games.
  await q.all(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`queue ${city.id} ${sport} ${mode} ${day}`])
  const rows = await q.all(`select t.*, u.gender from tickets t join users u on u.id=t.user_id where t.city_id=$1 and t.sport=$2 and t.mode=$3 and t.day=$4 and t.match_id is null order by t.created_at, t.id for update of t`, [city.id, sport, mode, day])
  if (rows.length < size) return 0
  const known = await ratings(q, rows.map((t) => t.user_id), sport, (await season(q)).id)
  const all = rows.map((t): Row => ({ ...t, mu: known.get(t.user_id)!.mu, since: t.created_at.getTime() }))
  // A women-only request can be filled by women who said anyone, but only when somebody asked for it.
  const pools = [['women', 'woman'], ['men', 'man']].filter(([w]) => all.some((t) => t.who === w)).map(([w, g]) => ({ who: w!, list: all.filter((t) => t.who === w || (t.who === 'anyone' && t.gender === g)) }))
  pools.push({ who: 'anyone', list: all.filter((t) => t.who === 'anyone') })
  // People who blocked each other are never put together.
  const apart = new Set((await q.all(`select user_id a, blocked_id b from blocks where user_id = any($1::bigint[]) and blocked_id = any($1::bigint[])`, [rows.map((t) => t.user_id)])).flatMap((b) => [`${b.a} ${b.b}`, `${b.b} ${b.a}`]))
  const pick = (free: Row[], from: number) => {
    if (!apart.size) return free.slice(from, from + size)
    const group: Row[] = []
    for (let i = from; i < free.length && group.length < size; i++) if (!group.some((t) => apart.has(`${t.user_id} ${free[i]!.user_id}`))) group.push(free[i]!)
    return group
  }
  const soonest = day === today(city.tz) ? localMin(new Date(), city.tz) + NOTICE : 0, taken = new Set<number>()
  let made = 0
  // The closest groups go first. Taking them out brings others side by side, so look again until nothing fits.
  for (let found = true; found && made < BATCH;) {
    found = false
    const groups: { who: string; start: number; group: Row[]; spread: number }[] = []
    for (const { who, list } of pools) for (let start = Math.ceil(soonest / 30) * 30; start + LENGTH <= 1800; start += 30) {
      const free = list.filter((t) => !taken.has(t.id) && t.from_min <= start && t.to_min >= start + LENGTH).sort((a, b) => a.mu - b.mu)
      for (let i = 0; i + size <= free.length; i++) {
        const group = pick(free, i)
        if (group.length < size) continue
        const spread = group[size - 1]!.mu - group[0]!.mu
        let first = Infinity
        for (const t of group) first = Math.min(first, t.since)
        // Start strict, and accept a wider mix of levels the longer people wait.
        if (spread <= 6 + (Date.now() - first) / 3_600_000) groups.push({ who, start, group, spread })
      }
    }
    for (const g of groups.sort((a, b) => a.spread - b.spread)) {
      if (made === BATCH || g.group.some((t) => taken.has(t.id))) continue
      for (const t of g.group) taken.add(t.id)
      await makeMatch(q, { city, sport, mode, day }, g)
      made++; found = true
    }
  }
  return made
}
async function makeMatch(q: Q, { city, sport, mode, day }: Queue, { who, start, group }: { who: string; start: number; group: Row[] }) {
  const host = group.reduce((a, b) => (a.since <= b.since ? a : b)), people = group.map((t) => t.user_id as number)
  const m = (await q.one(`insert into matches (city_id,kind,mode,sport,host_id,starts_at,minutes,spots,who) values ($1,'players',$2,$3,$4,$5,$6,$7,$8) returning id`,
    [city.id, mode, sport, host.user_id, at(day, start, city.tz), LENGTH, group.length, who]))!.id as number
  await q.all(`insert into match_players (match_id,user_id,state) select $1, u, case when u=$3 then 'in' else 'invited' end from unnest($2::bigint[]) u`, [m, people, host.user_id])
  await q.all(`update tickets set match_id=$2 where user_id = any($1::bigint[])`, [people, m])
  if (mode === 'arcade') await deal(q, m, sport)
  await tellMatch(q, m, people, 'found')
}
export async function myTicket(db: Db, user: User) {
  const t = await db.one(`select t.*, t.day::text d, m.status, m.starts_at from tickets t left join matches m on m.id=t.match_id where t.user_id=$1`, [user.id])
  if (!t) return null
  const { tz } = (await db.one(`select tz from cities where id=$1`, [t.city_id]))!
  if (at(t.d, t.to_min, tz) < new Date() || t.status === 'cancelled') { await leaveQueue(db, user); return null }
  const waiting = await db.one(`select count(*)::int n from tickets where city_id=$1 and sport=$2 and mode=$3 and day=$4 and match_id is null`, [t.city_id, t.sport, t.mode, t.d])
  return { ...t, day: t.d as string, waiting: waiting!.n as number, size: SIZE[t.sport]! } as Row
}
export const leaveQueue = (q: Q, user: User) => q.all(`delete from tickets where user_id=$1`, [user.id])
