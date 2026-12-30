import type { Db, Q, Row } from '../db.ts'
import { AppError, addDays, at, clip, intIn, isDate, isSport, localDate, localMin, secret, today, weekday, DEFAULT_SPOTS, type City, type User } from './base.ts'
import { getBooking } from './bookings.ts'
import { playersIn, tellMatch } from './alerts.ts'
import { balance, deal } from './play.ts'
import { leaveQueue } from './queue.ts'
import { setLevel } from './users.ts'

export interface Match {
  id: number; city_id: number; tz: string; currency: string; mode: 'casual' | 'ranked' | 'arcade'; boosted: boolean; kind: 'players' | 'teams'; sport: string; host_id: number; host: string
  home_team_id: number | null; away_team_id: number | null; home: string | null; away: string | null; home_level: number | null
  starts_at: Date; /** The time it was planned for, when it started earlier. */ planned_at: Date | null; minutes: number; area: string | null; spots: number; guests: number; joined: number
  level_min: number; level_max: number; who: 'anyone' | 'women' | 'men'; share_minor: number; note: string
  status: 'open' | 'cancelled'; is_sample: boolean
  /** Who is in, in the order they joined, and the side each is on. */
  keepers: number; names: string[] | null; sides: ('a' | 'b' | null)[] | null
  booking_id: number | null; booking_status: string | null; venue_en: string | null; venue_ar: string | null; slug: string | null
  /** A venue the host named. It has confirmed nothing. */
  place_en: string | null; place_ar: string | null; place_slug: string | null; host_booked: boolean
  /** Opened by the venue itself, so its host is not one of the players. */
  by_venue: boolean
  cup_id: number | null; cup: string | null
  /** A public court, which nobody can reserve. */
  public_id: number | null; public_slug: string | null; public_en: string | null; public_ar: string | null
}
// A court only counts while its booking still holds it.
const SELECT = `select m.id, m.city_id, y.tz, y.currency, m.mode, coalesce(m.boosted_until > now(), false) boosted, m.kind, m.sport, m.host_id, h.name host, m.home_team_id, m.away_team_id, ht.name home, ht.level home_level, aw.name away,
    m.starts_at, m.planned_at, m.minutes, m.area, m.spots, m.guests, m.level_min, m.level_max, m.who, m.share_minor, m.note, m.status, m.is_sample,
    (select count(*)::int from match_players p where p.match_id=m.id and p.state='in') joined,
    (select count(*)::int from match_players p where p.match_id=m.id and p.state='in' and p.pos='keeper') keepers,
    (select array_agg(u.name order by p.joined_at, u.id) from match_players p join users u on u.id=p.user_id where p.match_id=m.id and p.state='in') names,
    (select array_agg(p.side order by p.joined_at, p.user_id) from match_players p where p.match_id=m.id and p.state='in') sides,
    m.booking_id, b.status booking_status, v.name_en venue_en, v.name_ar venue_ar, v.slug,
    pv.name_en place_en, pv.name_ar place_ar, pv.slug place_slug, m.host_booked, m.open_hour_id is not null by_venue, m.cup_id, (select name from cups where id=m.cup_id) cup,
    m.public_id, pc.slug public_slug, pc.name_en public_en, pc.name_ar public_ar
  from matches m join users h on h.id=m.host_id join cities y on y.id=m.city_id
  left join teams ht on ht.id=m.home_team_id left join teams aw on aw.id=m.away_team_id
  left join bookings b on b.id=m.booking_id and b.status in ('confirmed','completed') or b.id=m.booking_id and b.status='pending' and b.expires_at > now()
  left join courts c on c.id=b.court_id left join venues v on v.id=c.venue_id
  left join venues pv on pv.id=m.venue_id and pv.status <> 'hidden'
  left join public_courts pc on pc.id=m.public_id`

/** Football games say so while they are short of a keeper for each side. */
export const needsKeeper = (m: Match) => m.sport === 'soccer' && m.kind === 'players' && m.keepers < 2 && free(m) > 0
export const free = (m: Match) => (m.kind === 'teams' ? (m.away_team_id ? 0 : 1) : Math.max(0, m.spots - m.guests - m.joined))

export async function listMatches(db: Db, city: City, f: { mode?: string; sport?: string; kind?: string; date?: string; area?: string; level?: number; open?: boolean } = {}) {
  if (f.date && !isDate(f.date)) throw new AppError('err_date')
  const rows = await db.all<Match>(
    `${SELECT} where m.status='open' and m.cup_id is null and m.starts_at > now() and m.city_id=$7 and ($8::text is null or m.mode=$8)
       and ($1::text is null or m.sport=$1) and ($2::text is null or m.kind=$2)
       and ($3::timestamptz is null or m.starts_at >= $3 and m.starts_at < $4)
       and ($5::text is null or m.area ilike '%'||$5||'%' or v.area ilike '%'||$5||'%' or pv.area ilike '%'||$5||'%')
       and ($6::int is null or $6 between m.level_min and m.level_max)
     order by boosted desc, m.starts_at limit 200`,
    [f.sport || null, f.kind || null, f.date ? at(f.date, 0, city.tz) : null, f.date ? at(f.date, 1440, city.tz) : null, f.area || null, f.level ?? null, city.id, f.mode || null])
  return f.open ? rows.filter((m) => free(m) > 0) : rows
}

export async function getMatch(db: Db, id: number, viewer?: User) {
  const m = await db.one<Match>(`${SELECT} where m.id=$1`, [id])
  if (!m) throw new AppError('err_not_found', 404)
  const players = await db.all<{ id: number; name: string; state: 'in' | 'waiting' | 'invited' | 'asking' | 'absent'; side: 'a' | 'b' | null; pos: string | null; double_xp: boolean; approved: boolean; level: number | null; team: string | null; phone?: string }>(
    `select u.id, u.name, p.state, p.side, p.pos, p.double_xp, p.approved, coalesce(t.level, s.level) as level, t.name team, u.phone from match_players p join users u on u.id=p.user_id left join teams t on t.id=p.team_id
       left join user_sports s on s.user_id=u.id and s.sport=$2 where p.match_id=$1 order by p.joined_at`, [id, m.sport])
  const me = players.find((p) => p.id === viewer?.id)
  const isHost = !!viewer && viewer.id === m.host_id
  const captains = m.kind === 'teams' ? await db.all(`select t.id team_id, u.id, u.name, u.phone from teams t join users u on u.id=t.captain_id where t.id in ($1,$2)`, [m.home_team_id, m.away_team_id]) : []
  const isCaptain = !!m.away_team_id && captains.some((c) => c.id === viewer?.id)
  const apart = new Set(viewer ? await blockedWith(db, viewer.id) : [])
  // Numbers go only to people who are playing together: the host sees who joined,
  // and those who joined see the host. In a team match the two captains see each other.
  for (const p of players) if (apart.has(p.id) || !(isHost && ['in', 'waiting'].includes(p.state)) && !(me?.state === 'in' && p.id === m.host_id)) delete p.phone
  for (const c of captains) if (!isCaptain || apart.has(c.id)) delete c.phone
  // Someone whose answer changed keeps no numbers from the women-only games they were in, also the old ones.
  if (m.who === 'women' && viewer?.gender !== 'woman') for (const p of [...players, ...captains]) if (p.id !== viewer?.id) delete p.phone
  const removed = isHost ? await db.all<{ id: number; name: string }>(`select u.id, u.name from match_removed r join users u on u.id=r.user_id where r.match_id=$1 order by u.name`, [id]) : []
  return { match: m, players: isHost ? players : players.filter((p) => ['in', 'waiting', 'absent'].includes(p.state) || p.id === viewer?.id), me, isHost, captains, removed }
}

export async function createMatch(db: Db, user: User, city: City, i: Row) {
  if (!user.name) throw new AppError('err_name')
  const kind = i.kind === 'teams' ? 'teams' : 'players'
  let { sport, area } = i as { sport: string; area?: string }
  let starts: Date, minutes: number
  let bookingId: number | null = null, tz = city.tz, cityId = city.id
  const mode = ['ranked', 'arcade'].includes(i.mode) ? (i.mode as string) : 'casual'
  if (i.booking_id) {
    const b = await getBooking(db, Number(i.booking_id))
    if (!b || b.user_id !== user.id || !['pending', 'confirmed'].includes(b.status)) throw new AppError('err_not_found', 404)
    if (await db.one(`select 1 from matches where booking_id=$1 and status='open'`, [b.id])) throw new AppError('err_booking_used', 409)
    bookingId = b.id; sport = b.sport; area = b.area ?? undefined; starts = b.starts; tz = b.tz; cityId = b.city_id
    minutes = (b.ends.getTime() - b.starts.getTime()) / 60_000
  } else {
    starts = at(i.date, intIn(i.start_min, 0, 1799, 'err_time'), tz)
    minutes = intIn(i.minutes ?? 90, 30, 240)
  }
  if (!isSport(sport)) throw new AppError('err_sport')
  if (starts <= new Date()) throw new AppError('err_past')
  if (starts > at(addDays(today(tz), 60), 0, tz)) throw new AppError('err_date_range')
  const ground = i.public && !bookingId ? await db.one(`select id, sports, area, city_id from public_courts where slug=$1 and not hidden`, [String(i.public)]) : undefined
  if (i.public && (!ground || ground.city_id !== cityId)) throw new AppError('err_not_found', 404)
  if (ground && !ground.sports.includes(sport)) throw new AppError('err_sport')
  if (ground) area = ground.area ?? undefined
  const place = bookingId || ground ? null : await findPlace(db, cityId, i.place)
  if (i.place && !place && !area) area = i.place
  let teamId: number | null = null
  if (kind === 'teams') {
    const t = await db.one(`select id from teams where id=$1 and captain_id=$2 and sport=$3`, [Number(i.team_id) || 0, user.id, sport])
    if (!t) throw new AppError('err_captain', 403)
    teamId = t.id
  }
  const spots = kind === 'teams' ? DEFAULT_SPOTS[sport] : intIn(i.spots ?? DEFAULT_SPOTS[sport], 2, 40)
  const guests = kind === 'teams' ? 0 : intIn(i.guests ?? 0, 0, spots - 2, 'err_guests')
  if (mode === 'ranked' && kind === 'players' && (guests || spots % 2)) throw new AppError('err_ranked_guests')
  const lo = intIn(i.level_min ?? 1, 1, 5), hi = intIn(i.level_max ?? 5, 1, 5)
  if (lo > hi) throw new AppError('err_levels')
  const who = ['women', 'men'].includes(i.who) ? i.who : 'anyone'
  checkWho(who, user)
  return db.tx(async (q) => {
    const m = await q.one(
      `insert into matches (kind,sport,host_id,home_team_id,booking_id,starts_at,minutes,area,spots,guests,level_min,level_max,who,share_minor,note,mode,city_id,venue_id,public_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
      [kind, sport, user.id, teamId, bookingId, starts, minutes, clip(area, 60) || null, spots, guests, lo, hi, who, i.share_minor ?? 0, clip(i.note, 300), mode, cityId, place?.id ?? null, ground?.id ?? null])
    if (mode === 'arcade') await deal(q, m!.id, sport)
    if (kind === 'players') await q.all(`insert into match_players (match_id,user_id,state,pos) values ($1,$2,'in',$3)`, [m!.id, user.id, position(sport, i.pos)])
    if (kind === 'players') await evenOut(q, m!.id)
    return m!.id as number
  })
}

/** Finds a venue from its address on the site or the exact name in either language. */
export async function findPlace(q: Q, cityId: number, text: unknown) {
  const s = clip(text, 100)
  return s ? q.one(`select id from venues where city_id=$1 and status <> 'hidden' and (slug=$2 or lower(name_en)=lower($2) or name_ar=$2) order by (status='live') desc limit 1`, [cityId, s]) : undefined
}
export function checkWho(who: string, user: User) {
  if (who === 'women' && user.gender !== 'woman') throw new AppError('err_women', 403)
  if (who === 'men' && user.gender !== 'man') throw new AppError('err_men', 403)
}
/** Everyone this person blocked, and everyone who blocked them. */
export const blockedWith = async (q: Q, userId: number) => (await q.all(`select case when user_id=$1 then blocked_id else user_id end id from blocks where $1 in (user_id, blocked_id)`, [userId])).map((r) => r.id as number)
/** Says the same for a block and a removal, so nobody can find out who blocked them. */
async function checkWelcome(q: Q, m: Row, userId: number) {
  if ((await blockedWith(q, m.host_id)).includes(userId) || (await q.one(`select 1 from match_removed where match_id=$1 and user_id=$2`, [m.id, userId]))) throw new AppError('err_not_welcome', 403)
}
/** The host of a women-only game lets each person in. */
export const asksHost = (m: { who?: string }) => m.who === 'women'
/** Locks the match so that two people can't take the last spot at once. */
async function lock(q: Q, id: number) {
  const m = await q.one(`select * from matches where id=$1 for update`, [id])
  if (!m) throw new AppError('err_not_found', 404)
  if (m.status !== 'open') throw new AppError('err_match_off', 409)
  if (m.starts_at <= new Date()) throw new AppError('err_match_started', 409)
  return m
}
const countIn = async (q: Q, id: number) => (await q.one(`select count(*)::int n from match_players where match_id=$1 and state='in'`, [id]))!.n as number
/** Moves people up from the waiting list into any free spots. */
async function promote(q: Q, m: Row) {
  const n = m.spots - m.guests - (await countIn(q, m.id))
  if (n > 0) {
    const up = await q.all(`update match_players set state='in' where match_id=$1 and user_id in
      (select user_id from match_players where match_id=$1 and state='waiting' order by joined_at limit $2) returning user_id`, [m.id, n])
    await tellMatch(q, m.id, up.map((p) => p.user_id), 'moved_up')
  }
  await evenOut(q, m.id)
}

export const POSITIONS = ['keeper', 'defence', 'midfield', 'attack'] as const
const position = (sport: string, pos: unknown) => (sport === 'soccer' && POSITIONS.includes(pos as any) ? (pos as string) : null)
/** Changes where somebody wants to play. */
export const setPosition = (db: Db, user: User, id: number, pos: unknown) => db.tx(async (q) => {
  const m = await lock(q, id)
  if (!(await q.one(`update match_players set pos=$3 where match_id=$1 and user_id=$2 returning user_id`, [id, user.id, position(m.sport, pos)]))) throw new AppError('err_not_in_match', 403)
  await evenOut(q, id)
})
export async function join(db: Db, user: User, id: number, level?: unknown, o: { pos?: unknown; outside?: unknown } = {}) {
  if (!user.name) throw new AppError('err_name')
  const sport = (await db.one(`select sport from matches where id=$1`, [id]))?.sport
  if (sport && (level || o.outside)) await setLevel(db, user.id, sport, level, o.outside)
  return db.tx(async (q) => {
    const m = await lock(q, id)
    if (m.kind !== 'players') throw new AppError('err_team_match')
    const mine = await q.one(`select state, approved from match_players where match_id=$1 and user_id=$2`, [id, user.id])
    if (mine && mine.state !== 'invited') return mine.state as 'in' | 'waiting' | 'asking'
    await checkWelcome(q, m, user.id)
    checkWho(m.who, user)
    const lvl = (await q.one(`select level from user_sports where user_id=$1 and sport=$2`, [user.id, m.sport]))?.level
    if (!lvl) throw new AppError('err_level_needed')
    // The host chose this person, so an invitation overrides the level range.
    if (!mine && (lvl < m.level_min || lvl > m.level_max)) throw new AppError('err_level', 403)
    const state = asksHost(m) && !mine?.approved ? 'asking' : (await countIn(q, id)) + m.guests < m.spots ? 'in' : 'waiting'
    await q.all(`insert into match_players (match_id,user_id,state,pos) values ($1,$2,$3,$4) on conflict (match_id,user_id) do update set state=excluded.state, pos=excluded.pos, joined_at=clock_timestamp()`, [id, user.id, state, position(m.sport, o.pos)])
    await leaveQueue(q, user)
    if (state === 'asking') await tellMatch(q, id, [m.host_id], 'asking', user)
    await evenOut(q, id)
    if (state === 'in') {
      if (!(await tellIfFull(q, m, user.id)) && m.host_id !== user.id) await tellMatch(q, id, [m.host_id], 'joined', user)
    }
    return state as 'in' | 'waiting' | 'asking'
  })
}
async function tellIfFull(q: Q, m: Row, but: number) {
  const all = await playersIn(q, m.id)
  if (all.length + m.guests < m.spots) return false
  await tellMatch(q, m.id, [m.host_id, ...all].filter((u) => u !== but), 'full')
  return true
}
/** The host answers somebody who asked to play. Saying no keeps them out of this game. */
export const letIn = (db: Db, user: User, id: number, playerId: number, yes: boolean) => db.tx(async (q) => {
  const m = await hosted(q, user, id), p = await q.one(`select team_id from match_players where match_id=$1 and user_id=$2 and state='asking'`, [id, playerId])
  if (!p) throw new AppError('err_not_asking', 409)
  if (!yes) return takeOut(q, m, playerId)
  await checkWelcome(q, m, playerId)
  if (m.kind === 'teams') {
    if (m.away_team_id) throw new AppError('err_challenge_taken', 409)
    const rest = (await q.all(`delete from match_players where match_id=$1 returning user_id`, [id])).map((r) => r.user_id as number).filter((u) => u !== playerId)
    await q.all(`update matches set away_team_id=$2 where id=$1`, [id, p.team_id])
    await tellMatch(q, id, [playerId], 'let_in')
    await tellMatch(q, id, rest, 'not_in')
    return
  }
  const state = (await countIn(q, id)) + m.guests < m.spots ? 'in' : 'waiting'
  await q.all(`update match_players set state=$3, approved=true, joined_at=clock_timestamp() where match_id=$1 and user_id=$2`, [id, playerId, state])
  await evenOut(q, id)
  await tellMatch(q, id, [playerId], state === 'in' ? 'let_in' : 'let_wait')
  if (state === 'in') await tellIfFull(q, m, user.id)
})
async function takeOut(q: Q, m: Row, playerId: number) {
  if (playerId === m.host_id) throw new AppError('err_host_leave')
  if (!(await q.one(`delete from match_players where match_id=$1 and user_id=$2 returning state`, [m.id, playerId]))) throw new AppError('err_not_in_match', 409)
  await q.all(`insert into match_removed values ($1,$2) on conflict do nothing`, [m.id, playerId])
  await q.all(`delete from tickets where user_id=$1 and match_id=$2`, [playerId, m.id])
  await tellMatch(q, m.id, [playerId], 'not_in')
  if (m.kind === 'players') await promote(q, m)
  await applyIfAgreed(q, m.id)
}
export const removePlayer = (db: Db, user: User, id: number, playerId: number) => db.tx(async (q) => takeOut(q, await hosted(q, user, id), playerId))
/** Lets somebody who was taken out ask or join again. */
export const allowBack = (db: Db, user: User, id: number, playerId: number) => db.tx(async (q) => { await hosted(q, user, id); await q.all(`delete from match_removed where match_id=$1 and user_id=$2`, [id, playerId]) })

/** Blocking also takes them out of the games this person hosts from now on, and this person out of theirs. */
export async function block(db: Db, user: User, otherId: number) {
  if (otherId === user.id || !(await db.one(`select 1 from users where id=$1 and phone not like 'deleted-%'`, [otherId]))) throw new AppError('err_not_found', 404)
  await db.all(`insert into blocks (user_id, blocked_id) values ($1,$2) on conflict do nothing`, [user.id, otherId])
  for (const m of await db.all(`select m.id, m.host_id from matches m join match_players p on p.match_id=m.id and p.user_id = case when m.host_id=$1 then $2::bigint else $1::bigint end
      where m.host_id in ($1,$2) and m.status='open' and m.cup_id is null and m.starts_at > now()`, [user.id, otherId]))
    await (m.host_id === user.id ? removePlayer(db, user, m.id, otherId) : leave(db, user, m.id))
  // Two captains who agreed to play: the second team is out, and the challenge is open again. A tournament goes on.
  for (const m of await db.all(`select m.id, t.captain_id from matches m join teams t on t.id=m.away_team_id where m.status='open' and m.cup_id is null and m.starts_at > now() and (m.host_id=$1 and t.captain_id=$2 or m.host_id=$2 and t.captain_id=$1)`, [user.id, otherId]))
    await db.tx((q) => dropRival(q, m.id, m.captain_id))
}
export async function dropRival(q: Q, id: number, captainId: number) {
  const m = await q.one(`update matches set away_team_id=null where id=$1 and status='open' and starts_at > now() and away_team_id in (select id from teams where captain_id=$2) returning host_id`, [id, captainId])
  if (!m) return
  await q.all(`delete from match_changes where match_id=$1`, [id])
  await q.all(`insert into match_removed values ($1,$2) on conflict do nothing`, [id, captainId])
  await tellMatch(q, id, [m.host_id], 'left', (await q.one<User>(`select id from users where id=$1`, [captainId]))!)
  await tellMatch(q, id, [captainId], 'not_in')
}
export const unblock = (db: Db, user: User, otherId: number) => db.all(`delete from blocks where user_id=$1 and blocked_id=$2`, [user.id, otherId])
export const myBlocks = (db: Db, user: User) => db.all<{ id: number; name: string }>(`select u.id, u.name from blocks b join users u on u.id=b.blocked_id where b.user_id=$1 order by u.name`, [user.id])
export const leave = (db: Db, user: User, id: number) => db.tx(async (q) => {
  const m = await lock(q, id)
  if (m.host_id === user.id) throw new AppError('err_host_leave')
  const was = await q.one(`delete from match_players where match_id=$1 and user_id=$2 returning state`, [id, user.id])
  if (was?.state === 'in') await tellMatch(q, id, [m.host_id], 'left', user)
  await q.all(`delete from tickets where user_id=$1 and match_id=$2`, [user.id, id])
  if (m.kind === 'players') await promote(q, m)
  // The last person holding up a change may be the one who left.
  await applyIfAgreed(q, id)
})
/** Sides are set when the last spot fills, and set again if someone changes. */
async function evenOut(q: Q, id: number) {
  const m = (await q.one(`select spots, guests from matches where id=$1`, [id]))!
  if ((await countIn(q, id)) + m.guests >= m.spots) await balance(q, id)
  else await q.all(`update match_players set side=null where match_id=$1`, [id])
}
async function hosted(q: Q, user: User, id: number) {
  const m = await lock(q, id)
  if (m.host_id !== user.id) throw new AppError('err_forbidden', 403)
  return m
}
/** Friends sometimes want other sides than the even ones. Ranked games always keep the even split. */
export const shuffle = (db: Db, user: User, id: number) => db.tx(async (q) => {
  const m = await hosted(q, user, id)
  if (m.mode === 'ranked') throw new AppError('err_forbidden', 403)
  const ids = (await q.all(`select user_id from match_players where match_id=$1 and state='in' order by random()`, [id])).map((p) => p.user_id)
  for (const [i, u] of ids.entries()) await q.all(`update match_players set side=$3 where match_id=$1 and user_id=$2`, [id, u, i % 2 ? 'b' : 'a'])
})
export const cancelMatch = (db: Db, user: User, id: number) => db.tx(async (q) => {
  const m = await hosted(q, user, id)
  if (m.cup_id) throw new AppError('err_cup_game', 409)
  await q.all(`update matches set status='cancelled' where id=$1`, [id])
  await tellMatch(q, id, [...(await involved(q, m)), ...(await playersIn(q, id, ['asking']))].filter((u) => u !== user.id), 'off')
  // The venue's own weekly game holds its court, so the court goes back on sale with it.
  if (m.open_hour_id) await q.all(`update bookings set status='cancelled' where id=$1 and status='confirmed'`, [m.booking_id])
})
/** People the host found elsewhere, who take up spots without an account. */
export const setGuests = (db: Db, user: User, id: number, guests: unknown) => db.tx(async (q) => {
  const m = await hosted(q, user, id)
  const n = intIn(guests, 0, 40)
  if (m.mode === 'ranked' && n) throw new AppError('err_ranked_guests')
  if (n > m.guests && n + (await countIn(q, id)) > m.spots) throw new AppError('err_guests')
  await q.all(`update matches set guests=$2 where id=$1`, [id, n])
  await promote(q, { ...m, guests: n })
})
/** Everyone a change to this game matters to. */
async function involved(q: Q, m: Row) {
  if (m.kind === 'teams') return (await q.all(`select captain_id from teams where id in ($1,$2)`, [m.home_team_id, m.away_team_id])).map((t) => t.captain_id as number)
  return playersIn(q, m.id, ['in', 'waiting'])
}
const others = async (q: Q, m: Row) => (m.kind === 'teams' ? await involved(q, m) : await playersIn(q, m.id)).filter((u) => u !== m.host_id)

export interface Change { starts_at: Date; minutes: number; venue_id: number | null; area: string | null; host_booked: boolean; booking_id: number | null }
/**
 * The host changes when or where. People joined for the time and venue they saw, so once
 * somebody else is in, a new time or a different venue waits until all of them agree.
 */
export const changeMatch = (db: Db, user: User, id: number, i: { date?: string; start_min?: number; place?: string; booked?: boolean; booking_id?: number }) => db.tx(async (q) => {
  const m = await hosted(q, user, id)
  if (m.open_hour_id) throw new AppError('err_forbidden', 403)
  const { tz } = (await q.one(`select tz from cities where id=$1`, [m.city_id]))!
  const held = m.booking_id && await q.one(`select b.id, c.venue_id from bookings b join courts c on c.id=b.court_id where b.id=$1 and b.status in ('pending','confirmed')`, [m.booking_id])
  let next: Change
  if (i.booking_id) {
    const b = await q.one(`select b.id, lower(during) s, upper(during) e, c.sport, c.venue_id from bookings b join courts c on c.id=b.court_id
                            where b.id=$1 and b.user_id=$2 and b.status in ('pending','confirmed')`, [i.booking_id, user.id])
    if (!b || b.sport !== m.sport) throw new AppError('err_not_found', 404)
    if (await q.one(`select 1 from matches where booking_id=$1 and status='open' and id<>$2`, [b.id, id])) throw new AppError('err_booking_used', 409)
    next = { starts_at: b.s, minutes: (b.e - b.s) / 60_000, venue_id: b.venue_id, area: null, host_booked: false, booking_id: b.id }
  } else {
    // A court booked here has its own time. Another booking replaces it.
    if (held) throw new AppError('err_booked_here', 409)
    const place = await findPlace(q, m.city_id, i.place)
    const starts = i.date ? at(i.date, intIn(i.start_min, 0, 1799, 'err_time'), tz) : m.starts_at as Date
    if (starts <= new Date()) throw new AppError('err_past')
    if (starts > at(addDays(today(tz), 60), 0, tz)) throw new AppError('err_date_range')
    next = { starts_at: starts, minutes: m.minutes, venue_id: place?.id ?? null, area: place ? null : clip(i.place, 60) || null, host_booked: !!i.booked && !!place, booking_id: null }
  }
  const had = held ? held.venue_id : m.venue_id
  const moved = +next.starts_at !== +m.starts_at || next.minutes !== m.minutes || (had && next.venue_id !== had)
  await q.all(`delete from match_changes where match_id=$1`, [id])
  const them = await others(q, m)
  if (!moved || !them.length) {
    await apply(q, id, next)
    if (them.length && (next.venue_id !== had || next.booking_id !== m.booking_id)) await tellMatch(q, id, them, 'moved')
    return 'saved' as const
  }
  await q.all(`insert into match_changes (match_id,starts_at,minutes,venue_id,area,host_booked,booking_id) values ($1,$2,$3,$4,$5,$6,$7)`, [id, next.starts_at, next.minutes, next.venue_id, next.area, next.host_booked, next.booking_id])
  await tellMatch(q, id, them, 'change_ask', user)
  return 'asked' as const
})
const apply = async (q: Q, id: number, n: Change) => {
  await tellMatch(q, id, await playersIn(q, id, ['asking']), 'moved')
  await q.all(`update matches set starts_at=$2, minutes=$3, venue_id=$4, area=$5, host_booked=$6, booking_id=$7 where id=$1`, [id, n.starts_at, n.minutes, n.booking_id ? null : n.venue_id, n.area, n.host_booked, n.booking_id])
}
async function applyIfAgreed(q: Q, id: number) {
  const n = await q.one<Change>(`select * from match_changes where match_id=$1`, [id])
  if (!n) return
  const m = (await q.one(`select * from matches where id=$1`, [id]))!, them = await others(q, m)
  const yes = new Set((await q.all(`select user_id from match_change_votes where match_id=$1`, [id])).map((v) => v.user_id))
  if (them.some((u) => !yes.has(u))) return
  await q.all(`delete from match_changes where match_id=$1`, [id])
  // The new time can pass, or its court can be given up, while people are still answering.
  const lost = n.booking_id && !(await q.one(`select 1 from bookings where id=$1 and status in ('pending','confirmed')`, [n.booking_id]))
  if (n.starts_at <= new Date() || lost) { await tellMatch(q, id, [m.host_id], 'change_no'); return }
  await apply(q, id, n)
  await tellMatch(q, id, [m.host_id, ...them], 'change_yes')
}
export const answerChange = (db: Db, user: User, id: number, agree: boolean) => db.tx(async (q) => {
  const m = await lock(q, id)
  if (!(await q.one(`select 1 from match_changes where match_id=$1`, [id])) || !(await others(q, m)).includes(user.id)) throw new AppError('err_not_found', 404)
  if (!agree) {
    await q.all(`delete from match_changes where match_id=$1`, [id])
    await tellMatch(q, id, [m.host_id, ...(await others(q, m))].filter((u) => u !== user.id), 'change_no', user)
    return
  }
  await q.all(`insert into match_change_votes values ($1,$2) on conflict do nothing`, [id, user.id])
  await applyIfAgreed(q, id)
})
export const dropChange = (db: Db, user: User, id: number) => db.tx(async (q) => { await hosted(q, user, id); await q.all(`delete from match_changes where match_id=$1`, [id]) })
/** The change people are being asked about, and who has not answered yet. */
export async function pendingChange(db: Db, id: number, user?: User) {
  const n = await db.one(`select c.*, coalesce(v.name_en, c.area) name_en, coalesce(v.name_ar, v.name_en, c.area) name_ar from match_changes c left join venues v on v.id=c.venue_id where match_id=$1`, [id])
  if (!n) return null
  const them = await others(db, (await db.one(`select * from matches where id=$1`, [id]))!)
  const yes = new Set((await db.all(`select user_id from match_change_votes where match_id=$1`, [id])).map((v) => v.user_id))
  return { starts_at: n.starts_at as Date, name_en: n.name_en as string | null, name_ar: n.name_ar as string | null, waiting: them.filter((u) => !yes.has(u)).length, mustAnswer: !!user && them.includes(user.id) && !yes.has(user.id) }
}

/** People who asked to play this sport, on this day, at this hour, at this level. Same area comes first. */
export async function suggestPlayers(db: Db, user: User, id: number) {
  const { match: m, isHost } = await getMatch(db, id, user)
  if (!isHost || m.kind !== 'players') return []
  return db.all(
    `select u.id, u.name, s.level, p.area, p.note from player_posts p join users u on u.id=p.user_id
       join user_sports s on s.user_id=u.id and s.sport=p.sport
      where p.sport=$1 and p.city_id=$9 and p.expires_at > now() and $2 = any(p.days) and $3 between p.from_min and p.to_min
        and s.level between $4 and $5 and ($6='anyone' or u.gender = case $6 when 'women' then 'woman' else 'man' end)
        and not exists (select 1 from match_players x where x.match_id=$7 and x.user_id=u.id)
        and not (u.id = any($10::bigint[]))
      order by (p.area is not distinct from $8) desc, p.created_at desc limit 12`,
    [m.sport, weekday(localDate(m.starts_at, m.tz)), localMin(m.starts_at, m.tz), m.level_min, m.level_max, m.who, id, m.area, m.city_id, await blockedWith(db, user.id)])
}
export const invite = (db: Db, user: User, id: number, playerId: number) => db.tx(async (q) => {
  const m = await hosted(q, user, id)
  if (m.kind !== 'players') throw new AppError('err_team_match')
  if ((await blockedWith(q, user.id)).includes(playerId)) throw new AppError('err_not_looking')
  // Only people who asked to be found can be invited.
  if (!(await q.one(`select 1 from player_posts where user_id=$1 and sport=$2 and expires_at > now()`, [playerId, m.sport]))) throw new AppError('err_not_looking')
  await q.all(`delete from match_removed where match_id=$1 and user_id=$2`, [id, playerId])
  const asked = await q.one(`insert into match_players (match_id,user_id,state,approved) values ($1,$2,'invited',true) on conflict do nothing returning user_id`, [id, playerId])
  if (asked) await tellMatch(q, id, [playerId], 'invited', user)
})
export const myMatches = (db: Db, user: User) =>
  db.all<Match & { my_state: string | null }>(
    `select x.*, (select state from match_players where match_id=x.id and user_id=$1) my_state from (${SELECT}) x
      where x.starts_at > now() - interval '3 hours' and (x.status='open' or x.starts_at > now() and x.host_id<>$1) and (x.host_id=$1
        or exists (select 1 from match_players where match_id=x.id and user_id=$1)
        or exists (select 1 from team_members where team_id in (x.home_team_id,x.away_team_id) and user_id=$1))
      order by x.starts_at`, [user.id])

// ---- Players looking for a game ----

export async function savePost(db: Db, user: User, city: City, i: Row) {
  if (!user.name) throw new AppError('err_name')
  if (!isSport(i.sport)) throw new AppError('err_sport')
  const days = [...new Set((Array.isArray(i.days) ? i.days : [i.days]).filter((d) => d !== undefined).map((d) => intIn(d, 0, 6)))]
  if (!days.length) throw new AppError('err_days')
  const from = intIn(i.from_min, 0, 1439, 'err_time')
  let to = intIn(i.to_min, 0, 1799, 'err_time')
  if (to === 0) to = 1440
  if (to <= from) throw new AppError('err_hours')
  if (i.level || i.outside) await setLevel(db, user.id, i.sport, i.level, i.outside)
  if (!(await db.one(`select 1 from user_sports where user_id=$1 and sport=$2`, [user.id, i.sport]))) throw new AppError('err_level_needed')
  await db.all(
    `insert into player_posts (user_id,sport,days,from_min,to_min,area,note,city_id,expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8, now() + interval '30 days')
     on conflict (user_id,sport) do update set days=excluded.days, from_min=excluded.from_min, to_min=excluded.to_min, area=excluded.area,
       note=excluded.note, city_id=excluded.city_id, expires_at=excluded.expires_at, created_at=now()`,
    [user.id, i.sport, days, from, to, clip(i.area, 60) || null, clip(i.note, 200), city.id])
}
export const removePost = (db: Db, user: User, id: number) => db.all(`delete from player_posts where id=$1 and user_id=$2`, [id, user.id])
export const listPosts = (db: Db, city: City, f: { sport?: string; area?: string } = {}) =>
  db.all(`select p.*, u.name, s.level from player_posts p join users u on u.id=p.user_id join user_sports s on s.user_id=p.user_id and s.sport=p.sport
           where p.expires_at > now() and p.city_id=$3 and ($1::text is null or p.sport=$1) and ($2::text is null or p.area ilike '%'||$2||'%')
           order by p.created_at desc limit 100`, [f.sport || null, f.area || null, city.id])

// ---- Teams ----

export async function createTeam(db: Db, user: User, city: City, i: Row) {
  if (!user.name) throw new AppError('err_name')
  const name = clip(i.name, 40)
  if (name.length < 2 || !isSport(i.sport)) throw new AppError('err_input')
  return db.tx(async (q) => {
    const t = await q.one(`insert into teams (name,sport,level,area,captain_id,invite_code,city_id,mu) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [name, i.sport, intIn(i.level, 1, 5, 'err_level_needed'), clip(i.area, 60) || null, user.id, secret(6), city.id, 25 + (Number(i.level) - 3) * 2.5])
    await q.all(`insert into team_members values ($1,$2)`, [t!.id, user.id])
    return t!.id as number
  })
}
export async function joinTeam(db: Db, user: User, code: string) {
  if (!user.name) throw new AppError('err_name')
  const t = await db.one(`select id, name from teams where invite_code=$1`, [code])
  if (!t) throw new AppError('err_not_found', 404)
  await db.all(`insert into team_members values ($1,$2) on conflict do nothing`, [t.id, user.id])
  return t
}
export const teamByCode = (db: Db, code: string) => db.one(`select t.*, u.name captain from teams t join users u on u.id=t.captain_id where invite_code=$1`, [code])
export const listTeams = (db: Db, f: { sport?: string; captain?: number; member?: number; city?: number } = {}) =>
  db.all(`select t.id, t.name, t.sport, t.level, t.area, t.captain_id, u.name captain,
            case when exists (select 1 from team_members where team_id=t.id and user_id=$3) then t.invite_code end invite_code,
            (select count(*)::int from team_members where team_id=t.id) members
           from teams t join users u on u.id=t.captain_id
          where ($4::bigint is null or t.city_id=$4) and ($1::text is null or t.sport=$1) and ($2::bigint is null or t.captain_id=$2)
            and ($3::bigint is null or exists (select 1 from team_members where team_id=t.id and user_id=$3))
          order by t.created_at desc limit 200`, [f.sport || null, f.captain ?? null, f.member ?? null, f.city ?? null])

export const acceptChallenge = (db: Db, user: User, id: number, teamId: number) => db.tx(async (q) => {
  const m = await lock(q, id)
  if (m.kind !== 'teams') throw new AppError('err_input')
  if (m.away_team_id) throw new AppError('err_challenge_taken', 409)
  const t = await q.one(`select * from teams where id=$1 and captain_id=$2 and sport=$3`, [teamId, user.id, m.sport])
  if (!t || t.id === m.home_team_id) throw new AppError('err_captain', 403)
  if (user.id === m.host_id) throw new AppError('err_own_challenge')
  if (t.level < m.level_min || t.level > m.level_max) throw new AppError('err_level', 403)
  checkWho(m.who, user)
  await checkWelcome(q, m, user.id)
  if (asksHost(m)) {
    if (await q.one(`insert into match_players (match_id,user_id,state,team_id) values ($1,$2,'asking',$3) on conflict do nothing returning user_id`, [id, user.id, teamId])) await tellMatch(q, id, [m.host_id], 'asking', t.name)
    return 'asking' as const
  }
  await q.all(`update matches set away_team_id=$2 where id=$1`, [id, teamId])
  await tellMatch(q, id, [m.host_id], 'rival', t.name)
  return 'in' as const
})
