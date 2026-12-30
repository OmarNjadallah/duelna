/** A game from the first person waiting for others to what everybody says about it afterwards: who came, the score as it is played, and who played well. */
import type { Db, Q, Row } from '../db.ts'
import { count, isLog } from '../../public/score.js'
import { AppError, sha256, type City, type User } from './base.ts'
import * as M from './matches.ts'
import * as P from './play.ts'

/** Somebody says when they will be at a public court. It moves ranks when everybody has an account and both sides can be the same size. */
export const createDuel = (db: Db, user: User, city: City, i: Row) => {
  const spots = Number(i.spots), guests = Number(i.guests) || 0
  return M.createMatch(db, user, city, { ...i, kind: 'players', booking_id: undefined, place: undefined, mode: guests || spots % 2 ? 'casual' : 'ranked' })
}

const lockOne = async (q: Q, id: number) => {
  const m = await q.one(`select m.*, r.status result from matches m left join results r on r.match_id=m.id where m.id=$1 for update of m`, [id])
  if (!m) throw new AppError('err_not_found', 404)
  if (m.status !== 'open') throw new AppError('err_match_off', 409)
  if (m.kind !== 'players') throw new AppError('err_team_match')
  return m
}
const stateOf = async (q: Q, id: number, userId: number) => (await q.one(`select state from match_players where match_id=$1 and user_id=$2`, [id, userId]))?.state as string | undefined
const playing = async (q: Q, id: number, user: User) => { if ((await stateOf(q, id, user.id)) !== 'in') throw new AppError('err_not_in_match', 403) }

/** How long before the time a game may begin, because everybody is there already. */
export const EARLY = 60
/** The game begins with whoever came. The sides are made even again without the ones who didn't. */
export const kickOff = (db: Db, user: User, id: number, missing: number[]) => db.tx(async (q) => {
  const m = await lockOne(q, id); await playing(q, id, user)
  if (m.result) throw new AppError('err_reported', 409)
  if (await q.one(`select 1 from live_scores where match_id=$1`, [id])) return
  if (+m.starts_at - Date.now() > EARLY * 60_000) throw new AppError('du_early', 409)
  await q.all(`update match_players set state='absent', side=null where match_id=$1 and state='in' and user_id = any($2::bigint[]) and user_id <> $3`, [id, missing, user.id])
  const here = (await q.one(`select count(*)::int n from match_players where match_id=$1 and state='in'`, [id]))!.n
  if (here + m.guests < 2) throw new AppError('du_alone', 409)
  await q.all(`update matches set planned_at=starts_at, starts_at=now() where id=$1 and starts_at > now()`, [id])
  await P.balance(q, id)
  await q.all(`insert into live_scores (match_id, keeper_id) values ($1,$2)`, [id, user.id])
})
/** Somebody marked as missing came after all. They join the smaller side. */
export const iCame = (db: Db, user: User, id: number) => db.tx(async (q) => {
  const m = await lockOne(q, id)
  if (m.result || (await stateOf(q, id, user.id)) !== 'absent') throw new AppError('err_not_in_match', 409)
  const n = (await q.one(`select count(*) filter (where side='a')::int a, count(*) filter (where side='b')::int b from match_players where match_id=$1 and state='in'`, [id]))!
  await q.all(`update match_players set state='in', side=$3 where match_id=$1 and user_id=$2`, [id, user.id, n.a <= n.b ? 'a' : 'b'])
})

export interface Live { log: string; keeper_id: number | null; keeper: string | null; started_at: Date; updated_at: Date }
export const live = (q: Q, id: number) => q.one<Live>(`select l.*, u.name keeper from live_scores l left join users u on u.id=l.keeper_id where l.match_id=$1`, [id])
/** One person counts at a time. Anybody else in the game can take over. */
export const takeOver = (db: Db, user: User, id: number) => db.tx(async (q) => { await lockOne(q, id); await playing(q, id, user); if (!(await q.one(`update live_scores set keeper_id=$2 where match_id=$1 returning match_id`, [id, user.id]))) throw new AppError('err_not_found', 404) })
export const saveScore = (db: Db, user: User, id: number, log: unknown) => db.tx(async (q) => {
  if (!isLog(log)) throw new AppError('err_input')
  const m = await lockOne(q, id); await playing(q, id, user)
  if (m.result) throw new AppError('err_reported', 409)
  if (!(await q.one(`update live_scores set log=$3, updated_at=now() where match_id=$1 and keeper_id=$2 returning match_id`, [id, user.id, log]))) throw new AppError('du_other_counts', 409)
})
/** The counted score becomes the result. The other side still has to say that it is right. */
export async function finish(db: Db, user: User, id: number, log: unknown) {
  await saveScore(db, user, id, log)
  const m = (await db.one(`select sport from matches where id=$1`, [id]))!, s = count(m.sport, log as string)
  if (s.empty) throw new AppError('du_no_score')
  await P.report(db, user, id, { winner: s.winner, score: s.text })
}

// ---- What the others say ----
export interface Ask { a: number; b: number; a_name: string; b_name: string }
/** The more people were there, the more there is to ask, and never more than four. */
export const howMany = (players: number) => players < 3 ? 0 : players <= 4 ? 2 : players <= 8 ? 3 : 4
/** For two days after a game people can answer. */
const OPEN_FOR = 48
interface In { user_id: number; name: string; side: P.Side | null }
const whoPlayed = (q: Q, id: number) => q.all<In>(`select p.user_id, u.name, p.side from match_players p join users u on u.id=p.user_id where p.match_id=$1 and p.state='in' order by p.user_id`, [id])
/** Which pairs somebody is asked about: always the same ones for the same person and game, and different ones for each person.
 *  Two people of one side come first, because the result says nothing about which of them was better. */
export function pairsFor(id: number, voter: number, players: In[]): [In, In][] {
  const mine = players.find((p) => p.user_id === voter)?.side, others = players.filter((p) => p.user_id !== voter).map((p) => ({ p, k: sha256(`${id}/${voter}/${p.user_id}`) })).sort((x, y) => x.k < y.k ? -1 : 1).map((x) => x.p)
  const own = others.filter((p) => p.side === mine), them = others.filter((p) => p.side !== mine), out: [In, In][] = [], used = new Set<string>(), want = howMany(players.length)
  const add = (a?: In, b?: In) => { if (!a || !b || a === b || out.length >= want) return; const [x, y] = a.user_id < b.user_id ? [a, b] : [b, a], k = `${x.user_id}/${y.user_id}`; if (!used.has(k)) { used.add(k); out.push([x, y]) } }
  for (let i = 0; i < others.length; i += 2) { add(own[i], own[i + 1]); add(them[i], them[i + 1]) }
  for (let gap = 1; gap < others.length; gap++) for (let i = 0; i + gap < others.length; i++) add(others[i], others[i + gap])
  return out
}
const mayAsk = (r: Row | undefined) => !!r && r.status !== 'disputed' && !r.votes_at && Date.now() - +r.created_at < OPEN_FOR * 3_600_000
/** What this person can still be asked about this game, or nothing. */
export async function asksFor(q: Q, id: number, userId: number): Promise<Ask[] | undefined> {
  const r = await q.one(`select * from results where match_id=$1`, [id])
  if (!mayAsk(r) || await q.one(`select 1 from match_feels where match_id=$1 and user_id=$2`, [id, userId])) return
  const all = await whoPlayed(q, id)
  if (all.length < 2 || !all.some((p) => p.user_id === userId)) return
  return pairsFor(id, userId, all).map(([a, b]) => ({ a: a.user_id, b: b.user_id, a_name: a.name, b_name: b.name }))
}
/** Saves the answers of one person, once. Pairs nobody asked them about are refused. */
export const say = (db: Db, user: User, id: number, i: { again?: boolean; better: Record<string, string> }) => db.tx(async (q) => {
  await lockOne(q, id)
  const asks = await asksFor(q, id, user.id)
  if (!asks) throw new AppError('du_said', 409)
  const known = new Set(asks.map((k) => `${k.a}-${k.b}`))
  for (const [pair, better] of Object.entries(i.better)) {
    if (!known.has(pair) || !['a', 'b', 'same', 'skip'].includes(better)) throw new AppError('err_input')
    const [a, b] = pair.split('-').map(Number)
    await q.all(`insert into peer_votes (match_id,voter_id,a_id,b_id,better) values ($1,$2,$3,$4,$5)`, [id, user.id, a, b, better])
  }
  await q.all(`insert into match_feels (match_id,user_id,again) values ($1,$2,$3)`, [id, user.id, i.again ?? null])
  await countVotes(q, id)
})
/** What people say can move somebody by this much in one game, so a few friends can't lift or sink anyone. */
export const MOST = 1.5
/**
 * The answers go into the levels in one go, when everybody has answered or the time is over. Because they arrive together,
 * nobody can see from their own level who said what. The result has to be confirmed first.
 */
export async function countVotes(q: Q, id: number, late = false) {
  const r = await q.one(`select r.status, r.votes_at, m.sport from results r join matches m on m.id=r.match_id where r.match_id=$1 for update of r`, [id])
  if (r?.status !== 'confirmed' || r.votes_at) return false
  const players = await whoPlayed(q, id), said = (await q.one(`select count(*)::int n from match_feels where match_id=$1`, [id]))!.n
  if (!late && said < players.length) return false
  const ids = players.map((p) => p.user_id), votes = await q.all(`select * from peer_votes where match_id=$1 and better <> 'skip' order by md5(voter_id::text || a_id::text || b_id::text)`, [id])
  const often = (await P.sameGroup(q, r.sport, ids, 'votes_at is not null')) >= 3
  await q.all(`update results set votes_at=now() where match_id=$1`, [id])
  if (!votes.length || often) return true
  // Accounts are locked in the order of their number, as when a result is settled.
  await q.all(`select id from users where id = any($1::bigint[]) order by id for update`, [ids])
  const s = await P.season(q), before = await P.ratings(q, ids, r.sport, s.id), now = new Map(before)
  for (const v of votes) {
    const a = now.get(v.a_id), b = now.get(v.b_id)
    if (!a || !b) continue
    const [x, y] = P.vote(a, b, v.better)
    now.set(v.a_id, { ...a, ...x }); now.set(v.b_id, { ...b, ...y })
  }
  for (const [u, n] of now) {
    const was = before.get(u)!
    if (n.mu === was.mu && n.sigma === was.sigma) continue
    await q.all(`insert into ratings (user_id,sport,season,mu,sigma,played,won) values ($1,$2,$3,$4,$5,$6,$7) on conflict (user_id,sport,season) do update set mu=excluded.mu, sigma=excluded.sigma`, [u, r.sport, s.id, Math.min(was.mu + MOST, Math.max(was.mu - MOST, n.mu)), n.sigma, was.played, was.won])
  }
  return true
}
/** Counts what is there for games whose time to answer is over. */
export async function countLate(db: Db) {
  const due = await db.all(`select match_id id from results where status='confirmed' and votes_at is null and created_at < now() - $1 * interval '1 hour' order by match_id limit 100`, [OPEN_FOR])
  for (const { id } of due) await db.tx((q) => countVotes(q, id, true))
  return due.length
}
/** The other side answered the score. What people said before that can count now. */
export async function answer(db: Db, user: User, id: number, right: boolean) {
  await P.answer(db, user, id, right)
  if (right) await db.tx((q) => countVotes(q, id))
}
/** Games of this person that are on, coming up, or wait for something from them. */
export const mine = (db: Db, user: User) => db.all<{ id: number; needs: 'soon' | 'on' | 'score' | 'answer' | 'say' }>(`select m.id, case when m.starts_at > now() then 'soon' when r.match_id is null and l.match_id is not null and m.starts_at > now() - interval '6 hours' then 'on' when r.match_id is null or r.status='disputed' then 'score'
      when r.status='pending' and r.reporter_side <> p.side then 'answer' else 'say' end needs
    from match_players p join matches m on m.id=p.match_id left join results r on r.match_id=m.id left join live_scores l on l.match_id=m.id
    where p.user_id=$1 and p.state='in' and m.status='open' and m.kind='players' and m.cup_id is null and m.starts_at > now() - interval '7 days'
      and (r.match_id is null or r.status in ('disputed') or (r.status='pending' and r.reporter_side <> p.side) or (r.votes_at is null and r.created_at > now() - $2 * interval '1 hour' and not exists (select 1 from match_feels f where f.match_id=m.id and f.user_id=$1)))
    order by m.starts_at limit 20`, [user.id, OPEN_FOR])
