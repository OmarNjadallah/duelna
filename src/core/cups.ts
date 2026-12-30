/** Knockout tournaments. The bracket fills itself in as results are confirmed. */
import type { Db, Q, Row } from '../db.ts'
import { tellCup, tellMatch } from './alerts.ts'
import { AppError, DEFAULT_SPOTS, addDays, at, clip, intIn, isSport, today, type City, type User } from './base.ts'
import { asksHost, blockedWith, checkWho, findPlace } from './matches.ts'

export const SIZES = [4, 8, 16]
export interface Cup {
  id: number; name: string; sport: string; size: number; who: string; host_id: number; host: string; /** The host works at the venue, so the venue is the organiser. */ by_venue: boolean; starts_at: Date; tz: string; minutes: number; gap: number; courts: number; note: string
  status: 'open' | 'running' | 'done' | 'cancelled'; winner_id: number | null; winner: string | null; teams: number; area: string | null; place_en: string | null; place_ar: string | null; place_slug: string | null
}
export interface CupGame { round: number; slot: number; team_a: number | null; team_b: number | null; a: string | null; b: string | null; winner_id: number | null; walkover: boolean; match_id: number | null; starts_at: Date | null; score: string | null }

const SELECT = `select c.id, c.name, c.sport, c.size, c.who, c.host_id, h.name host, exists (select 1 from venue_staff s where s.venue_id=v.id and s.user_id=c.host_id) by_venue, c.starts_on::timestamp at time zone y.tz + c.start_min * interval '1 minute' starts_at, y.tz, c.minutes, c.gap, c.courts, c.note, c.status, c.winner_id, w.name winner,
    (select count(*)::int from cup_teams where cup_id=c.id and state='in' and not withdrawn) teams, c.area, v.name_en place_en, v.name_ar place_ar, v.slug place_slug
  from cups c join users h on h.id=c.host_id join cities y on y.id=c.city_id left join teams w on w.id=c.winner_id left join venues v on v.id=c.venue_id and v.status<>'hidden'`
export const listCups = (db: Db, city: City, sport?: string) =>
  db.all<Cup>(`${SELECT} where c.city_id=$1 and ($2::text is null or c.sport=$2) and (c.status='running' or c.status='open' and c.starts_on >= (now() at time zone y.tz)::date or c.status='done' and c.starts_on > now() - interval '30 days') order by c.status='done', c.starts_on, c.id limit 50`, [city.id, sport ?? null])
export async function getCup(db: Db, id: number, viewer?: User) {
  const cup = await db.one<Cup>(`${SELECT} where c.id=$1`, [id])
  if (!cup) throw new AppError('err_not_found', 404)
  const all = await db.all<{ id: number; name: string; level: number; captain_id: number; captain: string; withdrawn: boolean; state: string }>(`select t.id, t.name, t.level, t.captain_id, u.name captain, x.withdrawn, x.state from cup_teams x join teams t on t.id=x.team_id join users u on u.id=t.captain_id where x.cup_id=$1 order by x.joined_at`, [id])
  const games = await db.all<CupGame>(`select g.*, a.name a, b.name b, m.starts_at, case when r.status='confirmed' then r.score end score from cup_games g left join teams a on a.id=g.team_a left join teams b on b.id=g.team_b
    left join matches m on m.id=g.match_id left join results r on r.match_id=m.id where g.cup_id=$1 order by g.round, g.slot`, [id])
  // Who asked and was not answered is between them and the organiser.
  const asking = all.filter((t) => t.state === 'asking' && viewer && [cup.host_id, t.captain_id].includes(viewer.id))
  return { cup, teams: all.filter((t) => t.state === 'in'), asking, games }
}

export async function createCup(db: Db, user: User, city: City, i: Row) {
  if (!user.name) throw new AppError('err_name')
  const name = clip(i.name, 60), size = Number(i.size)
  if (name.length < 2 || !isSport(i.sport) || !SIZES.includes(size)) throw new AppError('err_input')
  const start = intIn(i.start_min, 0, 1799, 'err_time'), first = at(i.date, start, city.tz)
  if (first <= new Date()) throw new AppError('err_past')
  if (first > at(addDays(today(city.tz), 120), 0, city.tz)) throw new AppError('err_cup_far')
  const who = ['women', 'men'].includes(i.who) ? i.who : 'anyone', place = await findPlace(db, city.id, i.place)
  return (await db.one(`insert into cups (city_id,host_id,name,sport,size,who,starts_on,start_min,minutes,gap,courts,venue_id,area,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [city.id, user.id, name, i.sport, size, who, i.date, start, intIn(i.minutes ?? 60, 30, 240), intIn(i.gap ?? 1, 0, 14), intIn(i.courts ?? 1, 1, 16), place?.id ?? null, place ? null : clip(i.place, 60) || null, clip(i.note, 500)]))!.id as number
}

const lock = async (q: Q, id: number, status: string[], host?: User) => {
  const c = await q.one(`select * from cups where id=$1 for update`, [id])
  if (!c) throw new AppError('err_not_found', 404)
  if (host && c.host_id !== host.id) throw new AppError('err_forbidden', 403)
  if (!status.includes(c.status)) throw new AppError('err_cup_state', 409)
  return c
}
const captainsOf = async (q: Q, teams: (number | null)[]) => (await q.all(`select captain_id from teams where id = any($1::bigint[])`, [teams.filter((t) => t)])).map((t) => t.captain_id as number)
const everyone = async (q: Q, id: number) => captainsOf(q, (await q.all(`select team_id from cup_teams where cup_id=$1 and state='in'`, [id])).map((t) => t.team_id))

export const enterCup = (db: Db, user: User, id: number, teamId: number) => db.tx(async (q) => {
  const c = await lock(q, id, ['open'])
  const t = await q.one(`select * from teams where id=$1 and captain_id=$2 and sport=$3`, [teamId, user.id, c.sport])
  if (!t) throw new AppError('err_captain', 403)
  checkWho(c.who, user)
  const inside = await q.all(`select x.team_id, x.state, t.captain_id from cup_teams x join teams t on t.id=x.team_id where x.cup_id=$1`, [id])
  // One team for each captain, because two captains have to agree on every result.
  if (inside.some((x) => x.captain_id === user.id && x.state !== 'refused')) throw new AppError('err_cup_twice', 409)
  if (inside.some((x) => x.captain_id === user.id) || (await blockedWith(q, user.id)).includes(c.host_id)) throw new AppError('err_not_welcome', 403)
  if (inside.filter((x) => x.state === 'in').length >= c.size) throw new AppError('err_cup_full', 409)
  const state = asksHost(c) && c.host_id !== user.id ? 'asking' as const : 'in' as const
  await q.all(`insert into cup_teams (cup_id,team_id,state) values ($1,$2,$3)`, [id, teamId, state])
  if (c.host_id !== user.id) await tellCup(q, id, [c.host_id], state === 'in' ? 'cup_entry' : 'cup_ask', t.name)
  return state
})
/** The organiser of a women-only tournament answers a team. The captains who meet see each other's numbers. */
export const acceptTeam = (db: Db, user: User, id: number, teamId: number, yes: boolean) => db.tx(async (q) => {
  const c = await lock(q, id, ['open'], user)
  if (yes && (await q.one(`select count(*)::int n from cup_teams where cup_id=$1 and state='in'`, [id]))!.n >= c.size) throw new AppError('err_cup_full', 409)
  if (!(await q.one(`update cup_teams set state=$3 where cup_id=$1 and team_id=$2 and state='asking' returning team_id`, [id, teamId, yes ? 'in' : 'refused']))) throw new AppError('err_not_asking', 409)
  await tellCup(q, id, await captainsOf(q, [teamId]), yes ? 'cup_yes' : 'cup_no')
})
/** Before the draw the team is taken off the list. After it, whoever they were to play goes through. */
export const withdraw = (db: Db, user: User, id: number, teamId: number) => db.tx(async (q) => {
  const c = await lock(q, id, ['open', 'running'])
  if (c.host_id !== user.id && !(await q.one(`select 1 from teams where id=$1 and captain_id=$2`, [teamId, user.id]))) throw new AppError('err_forbidden', 403)
  // A team the organiser takes out of a women-only tournament cannot walk back in.
  if (c.status === 'open' && asksHost(c) && !(await captainsOf(q, [teamId])).includes(user.id)) {
    if (await q.one(`update cup_teams set state='refused' where cup_id=$1 and team_id=$2 and state<>'refused' returning team_id`, [id, teamId])) await tellCup(q, id, await captainsOf(q, [teamId]), 'cup_no')
    return
  }
  await takeOut(q, c, teamId)
})
async function takeOut(q: Q, c: Row, teamId: number) {
  if (c.status === 'open') { await q.all(`delete from cup_teams where cup_id=$1 and team_id=$2 and state<>'refused'`, [c.id, teamId]); return }
  await q.all(`update cup_teams set withdrawn=true where cup_id=$1 and team_id=$2`, [c.id, teamId])
  const g = await q.one<CupGame>(`select * from cup_games where cup_id=$1 and winner_id is null and $2 in (team_a, team_b)`, [c.id, teamId])
  if (g) await fill(q, c, g)
}

/** Where each seed starts, so that the first two can only meet in the final and empty places are spread out. */
export const bracket = (size: number): number[] => (size === 1 ? [1] : bracket(size / 2).flatMap((s) => [s, size + 1 - s]))
export const drawCup = (db: Db, user: User, id: number) => db.tx(async (q) => {
  const c = await lock(q, id, ['open'], user)
  const teams = (await q.all(`select team_id from cup_teams where cup_id=$1 and state='in' order by random()`, [id])).map((t) => t.team_id as number)
  if (teams.length < 3) throw new AppError('err_cup_few')
  const size = 2 ** Math.ceil(Math.log2(teams.length)), order = bracket(size)
  await q.all(`update cups set status='running' where id=$1`, [id])
  const late = (await q.all(`update cup_teams set state='refused' where cup_id=$1 and state='asking' returning team_id`, [id])).map((t) => t.team_id as number)
  await tellCup(q, id, await captainsOf(q, late), 'cup_no')
  for (let round = 1, n = size / 2; n >= 1; round++, n /= 2) for (let slot = 0; slot < n; slot++)
    await q.all(`insert into cup_games (cup_id,round,slot,team_a,team_b) values ($1,$2,$3,$4,$5)`, [id, round, slot, ...(round === 1 ? [teams[order[slot * 2]! - 1] ?? null, teams[order[slot * 2 + 1]! - 1] ?? null] : [null, null])])
  for (const g of await q.all<CupGame>(`select * from cup_games where cup_id=$1 and round=1 order by slot`, [id])) await fill(q, { ...c, status: 'running' }, g)
})

const rounds = async (q: Q, id: number) => (await q.one(`select max(round) n from cup_games where cup_id=$1`, [id]))!.n as number
/** When a place in the bracket is played: courts side by side, then the next group after them. */
async function slotTime(q: Q, c: Row, round: number, slot: number) {
  const { tz, day } = (await q.one(`select y.tz, c.starts_on::text as day from cups c join cities y on y.id=c.city_id where c.id=$1`, [c.id]))!
  let min = c.start_min + Math.floor(slot / c.courts) * c.minutes
  const all = await rounds(q, c.id)
  if (!c.gap) for (let r = 1; r < round; r++) min += Math.ceil(2 ** (all - r) / c.courts) * c.minutes
  let date = addDays(day, (round - 1) * c.gap), t = at(date, min, tz)
  // A late result pushes the next round back.
  if (t <= new Date() && !c.gap) return new Date(Date.now() + 10 * 60_000)
  while (t <= new Date()) { date = addDays(date, 1); t = at(date, min, tz) }
  return t
}
/** Makes the game once both teams are known, or sends one through when there is nobody to play. */
async function fill(q: Q, c: Row, g: CupGame) {
  const out = new Set((await q.all(`select team_id from cup_teams where cup_id=$1 and withdrawn`, [c.id])).map((t) => t.team_id))
  const here = [g.team_a, g.team_b].filter((t): t is number => !!t)
  if (g.round > 1 && here.length < 2) return // Waiting for the round before.
  const left = here.filter((t) => !out.has(t))
  // If both have gone, one still has to move on for the bracket to finish. The next round deals with it.
  if (left.length < 2) return through(q, c, g, left[0] ?? here[0]!, true)
  if (g.match_id) return
  const captain = (await captainsOf(q, [g.team_a]))[0]!
  const m = await q.one(`insert into matches (kind,sport,host_id,home_team_id,away_team_id,starts_at,minutes,area,spots,who,note,mode,city_id,venue_id,cup_id) values ('teams',$1,$2,$3,$4,$5,$6,$7,$8,$9,'','ranked',$10,$11,$12) returning id`,
    [c.sport, captain, g.team_a, g.team_b, await slotTime(q, c, g.round, g.slot), c.minutes, c.area, DEFAULT_SPOTS[c.sport as keyof typeof DEFAULT_SPOTS], c.who, c.city_id, c.venue_id, c.id])
  await q.all(`update cup_games set match_id=$4 where cup_id=$1 and round=$2 and slot=$3`, [c.id, g.round, g.slot, m!.id])
  await tellMatch(q, m!.id, await captainsOf(q, [g.team_a, g.team_b]), 'cup_next', c.name)
}
async function through(q: Q, c: Row, g: CupGame, winner: number, walkover: boolean) {
  await q.all(`update cup_games set winner_id=$4, walkover=$5 where cup_id=$1 and round=$2 and slot=$3`, [c.id, g.round, g.slot, winner, walkover])
  if (walkover && g.match_id) {
    await q.all(`update matches set status='cancelled' where id=$1`, [g.match_id])
    await tellMatch(q, g.match_id, await captainsOf(q, [g.team_a, g.team_b]), 'cup_decided', c.name)
  }
  if (g.round === await rounds(q, c.id)) {
    await q.all(`update cups set status='done', winner_id=$2 where id=$1`, [c.id, winner])
    const best = await captainsOf(q, [winner])
    await tellCup(q, c.id, best, 'cup_won')
    await tellCup(q, c.id, [c.host_id, ...(await everyone(q, c.id))].filter((u) => !best.includes(u)), 'cup_done', (await q.one(`select name from teams where id=$1`, [winner]))!.name)
    return
  }
  const next = await q.one<CupGame>(`update cup_games set ${g.slot % 2 ? 'team_b' : 'team_a'}=$4 where cup_id=$1 and round=$2 and slot=$3 returning *`, [c.id, g.round + 1, g.slot >> 1, winner])
  await fill(q, c, next!)
}
/** Called when both captains agree on a result. */
export async function advance(q: Q, m: Row, side: string) {
  const c = await q.one(`select * from cups where id=$1 for update`, [m.cup_id]), g = await q.one<CupGame>(`select * from cup_games where cup_id=$1 and match_id=$2`, [m.cup_id, m.id])
  if (c?.status === 'running' && g && !g.winner_id) await through(q, c, g, side === 'a' ? m.home_team_id : m.away_team_id, false)
}
/** For a team that did not turn up, or captains who can't agree. */
export const decide = (db: Db, user: User, id: number, matchId: number, teamId: number) => db.tx(async (q) => {
  // The match goes first, the way a confirmed result locks them.
  await q.one(`select id from matches where id=$1 for update`, [matchId])
  const c = await lock(q, id, ['running'], user)
  const g = await q.one<CupGame>(`select * from cup_games where cup_id=$1 and match_id=$2`, [id, matchId])
  if (!g || g.winner_id || ![g.team_a, g.team_b].includes(teamId)) throw new AppError('err_input')
  await through(q, c, g, teamId, true)
})
async function stop(q: Q, id: number) {
  await q.all(`update cups set status='cancelled' where id=$1`, [id])
  await q.all(`update matches set status='cancelled' where cup_id=$1 and status='open' and not exists (select 1 from results where match_id=matches.id and status='confirmed')`, [id])
  await tellCup(q, id, await everyone(q, id), 'cup_off')
}
/** Takes this person's teams out of tournaments they can no longer play in. */
export async function leaveCupsFor(q: Q, user: User, who: string) {
  for (const x of await q.all(`select x.cup_id, x.team_id from cup_teams x join teams t on t.id=x.team_id join cups c on c.id=x.cup_id where t.captain_id=$1 and c.who=$2 and c.status in ('open','running') and x.state<>'refused' and not x.withdrawn order by x.cup_id`, [user.id, who]))
    await takeOut(q, (await q.one(`select * from cups where id=$1 for update`, [x.cup_id]))!, x.team_id)
}
export const cancelCup = (db: Db, user: User, id: number) => db.tx(async (q) => { await lock(q, id, ['open', 'running'], user); await stop(q, id) })

/** Before an account goes: what it organised is called off, its team plays on under a new captain or drops out. */
export async function leaveCups(q: Q, user: User) {
  for (const c of await q.all(`select id from cups where host_id=$1 and status in ('open','running') order by id`, [user.id])) await stop(q, c.id)
  for (const x of await q.all(`select x.cup_id, x.team_id, (select m.user_id from team_members m where m.team_id=t.id and m.user_id<>$1 limit 1) heir from cup_teams x join teams t on t.id=x.team_id join cups c on c.id=x.cup_id
    where t.captain_id=$1 and c.status in ('open','running') and x.state<>'refused' and not x.withdrawn order by x.cup_id`, [user.id])) {
    if (x.heir) await q.all(`update matches set host_id=$3 where cup_id=$1 and home_team_id=$2 and status='open' and starts_at > now()`, [x.cup_id, x.team_id, x.heir])
    else await takeOut(q, (await q.one(`select * from cups where id=$1 for update`, [x.cup_id]))!, x.team_id)
  }
}
