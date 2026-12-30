/**
 * The game around the game: results, ranks, streaks, quests, power-ups and power cards.
 *
 * Two rules hold everywhere. Nothing counts until the other side confirms it, and
 * nothing a player earns or uses can change a rank. Only ranked results do that, and what the
 * people who were in a game say about how the others played (core/duels.ts).
 */
import type { Db, Q, Row } from '../db.ts'
import { playersIn, tellMatch } from './alerts.ts'
import { advance } from './cups.ts'
import { rulesOf } from '../../public/score.js'
import { AppError, addDays, clip, western, localDate, today, weekOf, type User } from './base.ts'

export type Side = 'a' | 'b'
export const RACKET = ['padel', 'pickleball', 'tennis', 'squash', 'badminton']

// ---- Ratings (Weng and Lin's Bayesian rating for team games, the method OpenSkill uses) ----

export interface Rating { mu: number; sigma: number }
const bySets = (sport: string) => rulesOf(sport).kind !== 'goals'
const BETA = 25 / 6, MIN_SIGMA = 2
export const PLACEMENT = 5
/** A win where nobody wrote the score down says as much as a usual one: neither close nor one-sided. */
const USUAL_WIN = 1.4
/** How clear the score was, seen from side a: 6-4 is close, 6-1 6-0 is not. It is undefined when the text holds no score, or one that says the other side won. */
export function margin(score: string, winner: Side | 'draw', sport = ''): number | undefined {
  if (winner === 'draw') return 0
  const sets = [...western(score).matchAll(/(\d{1,3})\s*[-–:]\s*(\d{1,3})/g)].map((m) => [+m[1]!, +m[2]!] as const)
  if (!sets.length) return
  const won = sets.reduce((n, [a, b]) => n + Math.sign(a - b), 0), sum = (i: 0 | 1) => sets.reduce((n, k) => n + k[i], 0), a = sum(0), b = sum(1)
  if (Math.sign(won) !== (winner === 'a' ? 1 : -1)) return
  // "2-0" in padel counts sets, which are far bigger steps than games.
  if (sets.length === 1 && Math.max(a, b) <= 3 && bySets(sport)) return (a - b) / (a + b) * 1.7
  return (a - b) / Math.sqrt(a + b)
}
/** `by` is how clear the score was (margin). A clear win moves a rating more than a close one, and winning never costs anything. */
export function rate(a: Rating[], b: Rating[], winner: Side | 'draw', by?: number): [Rating[], Rating[]] {
  const sum = (t: Rating[], f: (r: Rating) => number) => t.reduce((n, r) => n + f(r), 0)
  const va = sum(a, (r) => r.sigma ** 2), vb = sum(b, (r) => r.sigma ** 2)
  const c = Math.sqrt(va + vb + 2 * BETA ** 2)
  const pa = 1 / (1 + Math.exp((sum(b, (r) => r.mu) - sum(a, (r) => r.mu)) / c))
  const clear = winner === 'draw' ? 0 : by ?? (winner === 'a' ? USUAL_WIN : -USUAL_WIN), step = 1 / (1 + Math.exp(-0.7 * clear)) - pa
  const change = winner === 'a' ? Math.max(step, 0.03) : winner === 'b' ? Math.min(step, -0.03) : step
  const move = (team: Rating[], v: number, p: number, by: number) => team.map(({ mu, sigma }) => {
    const shrink = (Math.sqrt(v) / c) * (v / c ** 2) * p * (1 - p)
    return { mu: mu + (sigma ** 2 / c) * by, sigma: Math.max(MIN_SIGMA, sigma * Math.sqrt(Math.max(1 - (sigma ** 2 / v) * shrink, 1e-4))) }
  })
  return [move(a, va, pa, change), move(b, vb, 1 - pa, -change)]
}
/** What somebody who watched says about two players: a small game between the two. It is less sure than a result, so it moves less. */
export function vote(a: Rating, b: Rating, better: Side | 'same'): [Rating, Rating] {
  const c = Math.sqrt(a.sigma ** 2 + b.sigma ** 2 + 2 * 8 ** 2), p = 1 / (1 + Math.exp((b.mu - a.mu) / c)), got = better === 'a' ? 1 : better === 'b' ? 0 : 0.5
  const move = (r: Rating, by: number) => ({ mu: r.mu + (r.sigma ** 2 / c / 2) * by, sigma: Math.max(MIN_SIGMA, r.sigma * Math.sqrt(Math.max(1 - (r.sigma / c) ** 3 / 2 * p * (1 - p), 1e-4))) })
  return [move(a, got - p), move(b, p - got)]
}
/** The number players see. It starts low while we are unsure and climbs as games are played. */
export const points = (r: Rating) => Math.max(0, Math.round(1000 + 40 * (r.mu - 3 * r.sigma)))
export const TIERS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'legend'] as const
export function tier(p: number) {
  const i = Math.min(5, Math.max(0, Math.floor((p - 1000) / 200)))
  const within = Math.min(199, Math.max(0, p - 1000 - i * 200))
  return { name: TIERS[i]!, division: i === 5 ? null : 3 - Math.floor(within / (200 / 3)), progress: i === 5 ? 1 : (within % (200 / 3)) / (200 / 3) }
}

/** How many points are missing to the next step, and which step that is. Nothing above the last one. */
export function nextStep(p: number) {
  const now = tier(p); if (now.division === null) return undefined
  let by = 1; while (tier(p + by).name === now.name && tier(p + by).division === now.division) by++
  return { by, ...tier(p + by) }
}
export const season = async (q: Q) => (await q.one<{ id: number; starts_at: Date }>(`select * from seasons where starts_at <= now() order by starts_at desc limit 1`)) ?? { id: 0, starts_at: new Date(0) }
/** This season's rating, carried over in part from the last one, or guessed from the level the player gave. */
export async function ratings(q: Q, users: number[], sport: string, seasonId: number) {
  const rows = await q.all(`select u id, r.mu, r.sigma, r.played, r.won, r.season, (select case when outside is null then level else greatest(1, least(5.5, outside)) end::float8 from user_sports where user_id=u and sport=$2) l
    from unnest($1::bigint[]) u left join lateral (select * from ratings where user_id=u and sport=$2 and season <= $3 order by season desc limit 1) r on true`, [users, sport, seasonId])
  return new Map(rows.map((r) => [r.id as number, (r.season === seasonId ? { mu: r.mu, sigma: r.sigma, played: r.played, won: r.won }
    : r.mu !== null ? { mu: 25 + (r.mu - 25) * 0.75, sigma: Math.max(r.sigma, 5), played: 0, won: 0 }
    : { mu: 25 + ((r.l ?? 3) - 3) * 2.5, sigma: 25 / 3, played: 0, won: 0 }) as Rating & { played: number; won: number }]))
}
export const rating = async (q: Q, userId: number, sport: string, seasonId: number) => (await ratings(q, [userId], sport, seasonId)).get(userId)!

/** Splits the players into the two most even sides, and saves it. */
export async function balance(q: Q, matchId: number) {
  const m = (await q.one(`select sport, spots, guests from matches where id=$1`, [matchId]))!
  const s = await season(q)
  const list = await q.all(`select user_id, pos from match_players where match_id=$1 and state='in' order by joined_at`, [matchId])
  const known = await ratings(q, list.map((p) => p.user_id), m.sport, s.id)
  const rated = list.map((p) => ({ id: p.user_id as number, keeper: p.pos === 'keeper', mu: known.get(p.user_id)!.mu }))
  const half = Math.ceil(rated.length / 2), total = rated.reduce((n, p) => n + p.mu, 0)
  // One keeper each comes before even levels.
  const keepers = rated.filter((p) => p.keeper).map((p) => p.id), split = (s: number[]) => (keepers.length === 2 && s.includes(keepers[0]!) === s.includes(keepers[1]!) ? 1000 : 0)
  let best: Set<number> = new Set(), gap = Infinity
  if (rated.length <= 14) {
    const pick = (i: number, chosen: number[], sum: number) => {
      if (chosen.length === half) { const g = Math.abs(total - 2 * sum) + split(chosen); if (g < gap - 1e-9) { gap = g; best = new Set(chosen) } return }
      if (rated.length - i < half - chosen.length) return
      pick(i + 1, [...chosen, rated[i]!.id], sum + rated[i]!.mu)
      pick(i + 1, chosen, sum)
    }
    pick(0, [], 0)
  } else {
    // Snake order is close enough for big squads: 1st to A, 2nd and 3rd to B, 4th and 5th to A.
    best = new Set([...rated].sort((x, y) => y.mu - x.mu).filter((_, i) => i % 4 === 0 || i % 4 === 3).slice(0, half).map((p) => p.id))
  }
  for (const p of rated) await q.all(`update match_players set side=$3 where match_id=$1 and user_id=$2`, [matchId, p.id, best.has(p.id) ? 'a' : 'b'])
}

// ---- Results ----

export interface Result { match_id: number; winner: Side | 'draw'; score: string; reported_by: number; reporter: string; reporter_side: Side; status: 'pending' | 'confirmed' | 'disputed'; counted_for_rank: boolean }
export const getResult = (q: Q, id: number) => q.one<Result>(`select r.*, u.name reporter from results r join users u on u.id=r.reported_by where match_id=$1`, [id])

async function sideOf(q: Q, m: Row, userId: number): Promise<Side | null> {
  if (m.kind === 'teams') {
    const t = await q.one(`select id from teams where id in ($1,$2) and captain_id=$3`, [m.home_team_id, m.away_team_id, userId])
    return !t ? null : t.id === m.home_team_id ? 'a' : 'b'
  }
  return (await q.one(`select side from match_players where match_id=$1 and user_id=$2 and state='in'`, [m.id, userId]))?.side ?? null
}
async function lockPlayed(q: Q, id: number) {
  const m = await q.one(`select * from matches where id=$1 for update`, [id])
  if (!m) throw new AppError('err_not_found', 404)
  if (m.status !== 'open') throw new AppError('err_match_off', 409)
  if (m.starts_at > new Date()) throw new AppError('err_not_played', 409)
  if (m.kind === 'teams' && !m.away_team_id) throw new AppError('err_not_played', 409)
  return m
}
export const report = (db: Db, user: User, id: number, i: { winner: string; score?: string }) => db.tx(async (q) => {
  const m = await lockPlayed(q, id)
  if (Date.now() - m.starts_at.getTime() > 7 * 86_400_000) throw new AppError('err_too_late', 409)
  if (m.kind === 'players' && (await q.one(`select 1 from match_players where match_id=$1 and state='in' and side is null`, [id]))) await balance(q, id)
  const side = await sideOf(q, m, user.id)
  if (!side) throw new AppError('err_not_in_match', 403)
  if (!['a', 'b', 'draw'].includes(i.winner)) throw new AppError('err_input')
  if (m.cup_id && i.winner === 'draw') throw new AppError('err_cup_draw')
  const old = await getResult(q, id)
  if (old && old.status !== 'disputed') throw new AppError('err_reported', 409)
  if (m.mode === 'ranked' && m.kind === 'players') {
    const n = (await q.one(`select count(*)::int n from match_players where match_id=$1 and state='in'`, [id]))!.n
    if (n !== m.spots) {
      // On a public court whoever came plays. With as many on both sides it still counts, otherwise it was a friendly.
      if (!m.public_id) throw new AppError('err_not_full', 409)
      const even = await q.one(`select 1 from match_players where match_id=$1 and state='in' having count(*) filter (where side='a') = count(*) filter (where side='b') and count(*) > 1`, [id])
      if (!even) await q.all(`update matches set mode='casual' where id=$1`, [id])
    }
  }
  await q.all(`insert into results (match_id,winner,score,reported_by,reporter_side,status) values ($1,$2,$3,$4,$5,'pending')
    on conflict (match_id) do update set winner=excluded.winner, score=excluded.score, reported_by=excluded.reported_by, reporter_side=excluded.reporter_side, status='pending', created_at=now()`,
    [id, i.winner, clip(i.score, 40), user.id, side])
  const them = m.kind === 'teams' ? (await q.all(`select captain_id from teams where id = $1`, [side === 'a' ? m.away_team_id : m.home_team_id])).map((t) => t.captain_id)
    : (await q.all(`select user_id from match_players where match_id=$1 and state='in' and side<>$2`, [id, side])).map((p) => p.user_id)
  await tellMatch(q, id, them.length ? them : (await playersIn(q, id)).filter((u) => u !== user.id), 'result_ask', user)
})
export const canAnswer = async (q: Q, m: Row, r: Result, userId: number) => {
  if (r.status !== 'pending' || r.reported_by === userId) return false
  const side = await sideOf(q, m, userId)
  if (!side) return false
  if (side !== r.reporter_side) return true
  // In a friendly where the other side has no accounts, any other player can vouch for it.
  return m.mode !== 'ranked' && m.kind === 'players' && !(await q.one(`select 1 from match_players where match_id=$1 and state='in' and side<>$2`, [m.id, r.reporter_side]))
}
export const answer = (db: Db, user: User, id: number, agree: boolean) => db.tx(async (q) => {
  const m = await lockPlayed(q, id), r = await getResult(q, id)
  if (!r || !(await canAnswer(q, m, r, user.id))) throw new AppError('err_cannot_answer', 403)
  if (!agree) { await q.all(`update results set status='disputed' where match_id=$1`, [id]); await tellMatch(q, id, [r.reported_by], 'result_no', user); return }
  const counted = await settle(q, m, r)
  await q.all(`update results set status='confirmed', confirmed_by=$2, confirmed_at=now(), counted_for_rank=$3 where match_id=$1`, [id, user.id, counted])
  if (m.cup_id) await advance(q, m, r.winner)
  await tellMatch(q, id, (m.kind === 'teams' ? [r.reported_by] : await playersIn(q, id)).filter((u) => u !== user.id), 'result_yes')
})

const XP = { played: 100, won: 50, drew: 20, hosted: 30, newPerson: 20, quest: 50 }
async function settle(q: Q, m: Row, r: Result): Promise<boolean> {
  const s = await season(q)
  const { tz } = (await q.one(`select tz from cities where id=$1`, [m.city_id]))!
  const week = weekOf(localDate(m.starts_at, tz))
  if (m.kind === 'teams') {
    const [h, w] = [await q.one(`select * from teams where id=$1 for update`, [m.home_team_id]), await q.one(`select * from teams where id=$1 for update`, [m.away_team_id])]
    if (m.mode === 'ranked') {
      const [[a], [b]] = rate([h as any], [w as any], r.winner, margin(r.score, r.winner, m.sport))
      for (const [t, x, side] of [[h, a, 'a'], [w, b, 'b']] as const) await q.all(`update teams set mu=$2, sigma=$3, played=played+1, won=won+$4 where id=$1`, [t!.id, x!.mu, x!.sigma, r.winner === side ? 1 : 0])
    }
    for (const [t, side] of [[h, 'a'], [w, 'b']] as const) await reward(q, m, week, t!.captain_id, outcome(r.winner, side), 0, false)
    return m.mode === 'ranked'
  }
  // Locking accounts in id order keeps two matches settling at once from deadlocking.
  const players = await q.all(`select p.user_id, p.side, p.double_xp from match_players p join users u on u.id=p.user_id where p.match_id=$1 and p.state='in' order by u.id for update of u`, [m.id])
  const ids = players.map((p) => p.user_id as number)
  let counted = m.mode === 'ranked'
  if (counted) {
    // The same group can move ranks three times a week, so nobody can farm points with friends.
    if ((await sameGroup(q, m.sport, ids, 'counted_for_rank')) >= 3) counted = false
  }
  const moved = new Map<number, [number, number]>()
  if (counted) {
    const withRating = await Promise.all(players.map(async (p) => ({ id: p.user_id as number, side: p.side as Side, r: await rating(q, p.user_id, m.sport, s.id) })))
    const A = withRating.filter((p) => p.side === 'a'), B = withRating.filter((p) => p.side === 'b')
    const [a, b] = rate(A.map((p) => p.r), B.map((p) => p.r), r.winner, margin(r.score, r.winner, m.sport))
    for (const [team, next, side] of [[A, a, 'a'], [B, b, 'b']] as const) for (const [i, p] of team.entries()) {
      const n = next[i]!
      await q.all(`insert into ratings values ($1,$2,$3,$4,$5,$6,$7) on conflict (user_id,sport,season) do update set mu=excluded.mu, sigma=excluded.sigma, played=excluded.played, won=excluded.won`,
        [p.id, m.sport, s.id, n.mu, n.sigma, p.r.played + 1, p.r.won + (r.winner === side ? 1 : 0)])
      moved.set(p.id, [points(p.r), points(n)])
    }
  }
  for (const p of players) {
    const met = await q.one(`select count(distinct x.user_id)::int n from unnest($2::bigint[]) x(user_id) where x.user_id <> $1 and not exists (
      select 1 from player_results a join player_results b on b.match_id=a.match_id where a.user_id=$1 and b.user_id=x.user_id and a.match_id <> $3)`, [p.user_id, ids, m.id])
    await reward(q, m, week, p.user_id, outcome(r.winner, p.side), met!.n, p.double_xp, moved.get(p.user_id))
  }
  return counted
}
/** How often exactly these people had a game that moved ranks in the last week. */
export const sameGroup = async (q: Q, sport: string, ids: number[], what: 'counted_for_rank' | 'votes_at is not null') => (await q.one(`select count(*)::int n from results x join matches y on y.id=x.match_id where x.${what} and y.sport=$1 and x.confirmed_at > now() - interval '7 days'
  and (select array_agg(user_id order by user_id) from match_players where match_id=y.id and state='in') = $2::bigint[]`, [sport, ids]))!.n as number
const outcome = (winner: Side | 'draw', side: Side) => (winner === 'draw' ? 'drew' : winner === side ? 'won' : 'lost')

async function reward(q: Q, m: Row, week: string, userId: number, out: 'won' | 'lost' | 'drew', met: number, double: boolean, moved?: [number, number]) {
  await coverMissedWeeks(q, userId, week)
  const hosted = m.host_id === userId
  const xp = (XP.played + (out === 'won' ? XP.won : out === 'drew' ? XP.drew : 0) + (hosted ? XP.hosted : 0) + Math.min(met, 3) * XP.newPerson) * (double ? 2 : 1)
  const first = !(await q.one(`select 1 from player_results where user_id=$1`, [userId]))
  await q.all(`insert into player_results values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [m.id, userId, m.sport, out, hosted, met, xp, moved?.[0] ?? null, moved?.[1] ?? null, week, m.starts_at])
  let gained = xp
  if (first) { await give(q, userId, 'shield'); await give(q, userId, 'double_xp') }
  for (const quest of questsFor(week)) {
    if ((await progress(q, userId, week, quest.id)) < quest.goal) continue
    const done = await q.one(`insert into quests_done values ($1,$2,$3) on conflict do nothing returning quest`, [userId, week, quest.id])
    if (done) { gained += XP.quest; await give(q, userId, quest.gives) }
  }
  const u = (await q.one(`update users set xp=xp+$2 where id=$1 returning xp`, [userId, gained]))!
  // Every new level brings a power-up, taking turns through the three kinds.
  for (let l = playerLevel(u.xp - gained).level + 1; l <= playerLevel(u.xp).level; l++) await give(q, userId, POWER_UPS[l % 3]!)
}

// ---- Player level ----
export function playerLevel(xp: number) {
  const need = (l: number) => 75 * l * (l - 1)
  let level = 1
  while (xp >= need(level + 1)) level++
  return { level, into: xp - need(level), span: need(level + 1) - need(level) }
}

// ---- Streaks: weeks in a row with a confirmed game ----
const MAX_COVER = 2
async function weeks(q: Q, userId: number) {
  const rows = await q.all(`select week::text w, true p from player_results where user_id=$1 union select week::text, false from shielded_weeks where user_id=$1`, [userId])
  const out = new Map<string, boolean>()
  for (const r of rows) out.set(r.w, r.p || out.get(r.w) || false)
  return out
}
const run = (w: Map<string, boolean>, from: string) => { let n = 0; for (let x = from; w.has(x); x = addDays(x, -7)) if (w.get(x)) n++; return n }
/** Spends shields on missed weeks, once the player is back. Too few shields, and none are spent. */
async function coverMissedWeeks(q: Q, userId: number, week: string) {
  const w = await weeks(q, userId)
  if (!w.size || w.has(week)) return
  const missed: string[] = []
  for (let x = addDays(week, -7); !w.has(x) && missed.length <= MAX_COVER; x = addDays(x, -7)) missed.push(x)
  if (!missed.length || missed.length > MAX_COVER) return
  const paid = await q.one(`update power_ups set qty=qty-$2 where user_id=$1 and kind='shield' and qty >= $2 returning qty`, [userId, missed.length])
  if (paid) for (const x of missed) await q.all(`insert into shielded_weeks values ($1,$2) on conflict do nothing`, [userId, x])
}
export const sameWeek = (at: Date, tz: string) => weekOf(localDate(at, tz)) === weekOf(today(tz))
export async function streak(q: Q, userId: number, tz: string) {
  const w = await weeks(q, userId), now = weekOf(today(tz))
  if (w.has(now)) return { weeks: run(w, now), playedThisWeek: true, shieldsNeeded: 0 }
  const shields = (await q.one(`select qty from power_ups where user_id=$1 and kind='shield'`, [userId]))?.qty ?? 0
  for (let gap = 0; gap <= Math.min(shields, MAX_COVER); gap++) {
    const n = run(w, addDays(now, -7 * (gap + 1)))
    if (n) return { weeks: n, playedThisWeek: false, shieldsNeeded: gap }
  }
  return { weeks: 0, playedThisWeek: false, shieldsNeeded: 0 }
}

// ---- Weekly quests ----
type Kind = 'shield' | 'double_xp' | 'spotlight'
export const POWER_UPS: Kind[] = ['double_xp', 'spotlight', 'shield']
const QUESTS = [
  { id: 'play2', goal: 2, gives: 'double_xp' }, { id: 'meet3', goal: 3, gives: 'spotlight' }, { id: 'host1', goal: 1, gives: 'spotlight' },
  { id: 'play3', goal: 3, gives: 'shield' }, { id: 'sports2', goal: 2, gives: 'double_xp' }, { id: 'win1', goal: 1, gives: 'double_xp' },
] as { id: string; goal: number; gives: Kind }[]
/** Three quests each week, the same for everyone. */
export function questsFor(week: string) {
  const n = Math.round(Date.parse(week) / (7 * 86_400_000))
  return [QUESTS[n % 6]!, QUESTS[(n + 2) % 6]!, QUESTS[(n + 3) % 6]!]
}
async function progress(q: Q, userId: number, week: string, id: string): Promise<number> {
  const what = { play2: 'count(*)', play3: 'count(*)', meet3: 'coalesce(sum(new_people),0)', host1: `count(*) filter (where hosted)`, sports2: 'count(distinct sport)', win1: `count(*) filter (where outcome='won')` }[id]!
  return (await q.one(`select (${what})::int n from player_results where user_id=$1 and week=$2`, [userId, week]))!.n
}
export async function quests(q: Q, userId: number, tz: string) {
  const week = weekOf(today(tz))
  return Promise.all(questsFor(week).map(async (x) => ({ ...x, have: Math.min(x.goal, await progress(q, userId, week, x.id)) })))
}

// ---- Power-ups. Earned by playing, never sold ----
const give = (q: Q, userId: number, kind: Kind) => q.all(`insert into power_ups values ($1,$2,1) on conflict (user_id,kind) do update set qty=power_ups.qty+1`, [userId, kind])
export async function powerUps(q: Q, userId: number) {
  const rows = await q.all(`select kind, qty from power_ups where user_id=$1`, [userId])
  return POWER_UPS.map((kind) => ({ kind, qty: (rows.find((r) => r.kind === kind)?.qty ?? 0) as number }))
}
export const usePowerUp = (db: Db, user: User, id: number, kind: string) => db.tx(async (q) => {
  const m = await q.one(`select * from matches where id=$1 for update`, [id])
  if (!m || m.status !== 'open') throw new AppError('err_not_found', 404)
  if (m.starts_at <= new Date()) throw new AppError('err_match_started', 409)
  let ok
  if (kind === 'double_xp') ok = await q.one(`update match_players set double_xp=true where match_id=$1 and user_id=$2 and state='in' and not double_xp returning 1`, [id, user.id])
  else if (kind === 'spotlight') ok = m.host_id === user.id && await q.one(`update matches set boosted_until=now() + interval '24 hours' where id=$1 and (boosted_until is null or boosted_until < now()) returning id`, [id])
  if (!ok) throw new AppError('err_power_up')
  if (!(await q.one(`update power_ups set qty=qty-1 where user_id=$1 and kind=$2 and qty > 0 returning qty`, [user.id, kind]))) throw new AppError('err_no_power_up')
})

// ---- Power cards, for arcade games ----
export const CARDS = {
  racket: ['double_point', 'wrong_hand', 'extra_serve', 'replay', 'silence', 'swap_ends'],
  field: ['double_goal', 'one_short', 'two_touch', 'captain_only', 'silence', 'swap_ends'],
}
/** Deals each side three cards. The other side sees a card only once it is played. */
export async function deal(q: Q, matchId: number, sport: string) {
  const pool = RACKET.includes(sport) ? CARDS.racket : CARDS.field
  for (const side of ['a', 'b']) {
    const left = [...pool]
    for (let i = 0; i < 3; i++) await q.all(`insert into match_cards (match_id,side,card) values ($1,$2,$3)`, [matchId, side, left.splice(Math.floor(Math.random() * left.length), 1)[0]])
  }
}
export async function cards(q: Q, matchId: number, side: Side | null) {
  const rows = await q.all(`select side, card, used_at from match_cards where match_id=$1 order by used_at nulls last, card`, [matchId])
  return rows.filter((c) => c.used_at || c.side === side) as { side: Side; card: string; used_at: Date | null }[]
}
export const playCard = (db: Db, user: User, id: number, card: string) => db.tx(async (q) => {
  const m = await lockPlayed(q, id)
  const side = await sideOf(q, m, user.id)
  if (!side) throw new AppError('err_not_in_match', 403)
  if (!(await q.one(`update match_cards set used_at=now() where match_id=$1 and side=$2 and card=$3 and used_at is null returning card`, [id, side, card]))) throw new AppError('err_card')
})

// ---- Showing it ----
export interface Badge { sport: string; played: number; won: number; points: number | null; tier: string | null; division: number | null; progress: number }
const badge = (r: Row): Badge => {
  const p = points(r as any), t = tier(p), placed = r.played >= PLACEMENT
  return { sport: r.sport, played: r.played, won: r.won, points: placed ? p : null, tier: placed ? t.name : null, division: placed ? t.division : null, progress: placed ? t.progress : r.played / PLACEMENT }
}
export async function badges(q: Q, userId: number) {
  const s = await season(q)
  return (await q.all(`select * from ratings where user_id=$1 and season=$2 order by played desc`, [userId, s.id])).map(badge)
}
export async function ladder(q: Q, cityId: number, sport: string) {
  const s = await season(q)
  const rows = await q.all(`select r.*, u.name from ratings r join users u on u.id=r.user_id where r.sport=$1 and r.season=$2 and r.played >= $3 and u.city_id=$4 order by r.mu - 3*r.sigma desc, u.id limit 100`, [sport, s.id, PLACEMENT, cityId])
  return { season: s, rows: rows.map((r) => ({ ...badge(r), id: r.user_id as number, name: r.name as string })) }
}
export const teamLadder = async (q: Q, cityId: number, sport: string) =>
  (await q.all(`select id, name, mu, sigma, played, won from teams where sport=$1 and city_id=$2 and played > 0 order by mu - 3*sigma desc limit 50`, [sport, cityId])).map((r) => ({ id: r.id, name: r.name, played: r.played, won: r.won, points: points(r as any) }))
export const history = (q: Q, userId: number) =>
  q.all(`select p.*, r.score from player_results p join results r on r.match_id=p.match_id where p.user_id=$1 order by p.played_at desc limit 20`, [userId])
export const matchRewards = (q: Q, matchId: number, userId: number) => q.one(`select * from player_results where match_id=$1 and user_id=$2`, [matchId, userId])
/** What one game did to somebody's rank, as it stood right after that game. Nothing for a game that didn't count. */
export async function climb(q: Q, matchId: number, userId: number) {
  const g = await matchRewards(q, matchId, userId); if (!g || g.points_after === null) return undefined
  const from = (await q.one(`select max(starts_at) at from seasons where starts_at <= $1`, [g.played_at]))?.at ?? new Date(0), nth = (await q.one(`select count(*)::int n from player_results where user_id=$1 and sport=$2 and points_after is not null and played_at >= $3 and (played_at, match_id) <= ($4, $5)`, [userId, g.sport, from, g.played_at, matchId]))!.n as number
  if (nth < PLACEMENT) return { nth, left: PLACEMENT - nth }
  const was = tier(g.points_before), now = tier(g.points_after), first = nth === PLACEMENT, up = first || g.points_after > g.points_before && (was.name !== now.name || was.division !== now.division)
  return { nth, left: 0, points: g.points_after as number, moved: first ? undefined : (g.points_after - g.points_before) as number, tier: now.name, division: now.division, progress: now.progress, from: first ? 0 : was.name === now.name && was.division === now.division ? was.progress : up ? 0 : 1, up, next: nextStep(g.points_after) }
}
/** Started games this person played that still need a result, or an answer to one. */
export async function toSettle(q: Q, user: User) {
  const rows = await q.all(`select m.* from matches m where m.status='open' and m.starts_at < now() and m.starts_at > now() - interval '7 days'
      and (exists (select 1 from match_players where match_id=m.id and user_id=$1 and state='in') or exists (select 1 from teams where id in (m.home_team_id,m.away_team_id) and captain_id=$1 and m.away_team_id is not null))
      and not exists (select 1 from results where match_id=m.id and status='confirmed') order by m.starts_at desc limit 20`, [user.id])
  const out = []
  for (const m of rows) {
    const r = await getResult(q, m.id)
    if (!r || r.status === 'disputed') out.push({ id: m.id as number, needs: 'result' as const })
    else if (await canAnswer(q, m, r, user.id)) out.push({ id: m.id as number, needs: 'answer' as const })
  }
  return out
}
