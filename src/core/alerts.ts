/** Telling people what changed: a list on the site, and a push to phones that asked for one. */
import * as webpush from 'web-push'
import type { Db, Q, Row } from '../db.ts'
import { AppError, type User } from './base.ts'

export const KINDS = ['joined', 'left', 'full', 'moved_up', 'invited', 'found', 'off', 'rival', 'result_ask', 'result_yes', 'result_no', 'book_yes', 'book_no', 'book_off', 'book_less', 'book_free', 'pool_check', 'pool_back', 'pool_done', 'pool_late', 'request', 'booked', 'freed', 'moved', 'change_ask', 'change_yes', 'change_no', 'soon', 'how', 'cup_entry', 'cup_next', 'cup_decided', 'cup_won', 'cup_done', 'cup_off', 'asking', 'let_in', 'let_wait', 'not_in', 'cup_ask', 'cup_yes', 'cup_no', 'book_moved', 'shifted', 'tax', 'book_soon', 'remind', 'book_changed', 'book_late', 'ran_out', 'shop_added'] as const
export type Kind = (typeof KINDS)[number]
export interface Alert { id: number; kind: Kind; match_id: number | null; booking_id: number | null; cup_id: number | null; vars: { who?: string; cup?: string; sport?: string; at?: string; tz?: string; slug?: string; from?: number; to?: number; cur?: string; n?: number }; read_at: Date | null; created_at: Date; from_name: string | null }

/** Written in the same transaction as the change itself, so nobody hears about something that did not happen. */
export async function tellMatch(q: Q, matchId: number, users: number[], kind: Kind, who?: string | User) {
  if (!users.length) return
  await q.all(`insert into alerts (user_id,kind,match_id,from_id,vars) select u, $2, m.id, $5::bigint, jsonb_strip_nulls(jsonb_build_object('who',$4::text,'sport',m.sport,'at',to_char(m.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'tz',y.tz))
    from matches m join cities y on y.id=m.city_id, unnest($3::bigint[]) u where m.id=$1 on conflict do nothing`, [matchId, kind, [...new Set(users)], typeof who === 'string' ? who : null, typeof who === 'object' ? who.id : null])
}
export const tellCup = (q: Q, cupId: number, users: number[], kind: Kind, who?: string) =>
  q.all(`insert into alerts (user_id,kind,cup_id,vars) select u, $2, c.id, jsonb_strip_nulls(jsonb_build_object('who',$4::text,'cup',c.name,'sport',c.sport)) from cups c, unnest($3::bigint[]) u where c.id=$1`, [cupId, kind, [...new Set(users)], who ?? null])
export async function tellBooking(q: Q, bookingId: number, to: 'player' | 'venue', kind: Kind, price?: { from: number; to: number }) {
  await q.all(`insert into alerts (user_id,kind,booking_id,from_id,vars) select u.id, $2, b.id, case when $3='venue' then b.user_id end, jsonb_build_object('who', case when $3='player' then v.name_en when b.user_id is null then b.customer_name end,'sport',c.sport,'at',to_char(lower(b.during) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'tz',y.tz,'slug',v.slug) || case when $4::jsonb is null then '{}'::jsonb else $4::jsonb || jsonb_build_object('cur', y.currency) end
    from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id
    join users u on case when $3='venue' then u.id in (select user_id from venue_staff where venue_id=v.id) else u.id=b.user_id end where b.id=$1`, [bookingId, kind, to, price ? JSON.stringify(price) : null])
}
export const playersIn = async (q: Q, matchId: number, state = ['in']) => (await q.all(`select user_id from match_players where match_id=$1 and state = any($2)`, [matchId, state])).map((r) => r.user_id as number)

export const linkOf = (a: Pick<Alert, 'kind' | 'match_id' | 'booking_id' | 'cup_id' | 'vars'>) =>
  a.cup_id ? `/cups/${a.cup_id}` : a.match_id ? `/games/${a.match_id}${['how', 'result_ask', 'result_no', 'result_yes'].includes(a.kind) ? '#result' : ''}` : a.kind === 'tax' ? `/manage/${a.vars.slug}/setup?open=tax#tax` : a.kind === 'remind' ? `/manage/home?venue=${a.vars.slug}#remind` : ['request', 'booked', 'book_changed', 'ran_out', 'pool_check', 'pool_back', 'shop_added'].includes(a.kind) ? `/manage/${a.vars.slug}/bookings/${a.booking_id}` : a.kind === 'freed' ? `/manage/home?venue=${a.vars.slug}#waiting` : `/bookings/${a.booking_id}`
/** A request that got its answer is no news any more, whoever answered it. */
const READ = `(a.read_at is not null or (a.kind='request' and exists(select 1 from bookings b where b.id=a.booking_id and b.status<>'pending')))`
/** Without the players' side there is no news about games. */
const ABOUT = `($2 or (a.match_id is null and a.cup_id is null))`
export const unread = async (db: Db, user: User, players = true) => (await db.one(`select count(*)::int n from alerts a where a.user_id=$1 and ${ABOUT} and not ${READ}`, [user.id, players]))!.n as number
export const listAlerts = (db: Db, user: User) => db.all<Alert>(`select a.*, f.name from_name from alerts a left join users f on f.id=a.from_id where a.user_id=$1 order by a.id desc limit 50`, [user.id])
/** One of somebody's own alerts, however old. */
export const alertOf = (db: Db, user: User, id: number) => db.one<Alert>(`select a.*, f.name from_name from alerts a left join users f on f.id=a.from_id where a.user_id=$1 and a.id=$2`, [user.id, id])
/** An alert with what its booking is like now. */
export type News = Alert & { read: boolean; b: { status: string; starts: string; ends: string; price: number; court: string; court_id: number; sport: string; slug: string; venue_id: number; mine: boolean; cur: string; tz: string } | null }
export const news = (db: Db, user: User, players = true) => db.all<News>(`select a.*, f.name from_name, ${READ} as read, (select jsonb_build_object('status',b.status,'starts',to_char(lower(b.during) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'ends',to_char(upper(b.during) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'price',b.price_minor,'court',c.name,'court_id',c.id,'sport',c.sport,'slug',v.slug,'venue_id',v.id,'cur',y.currency,'tz',y.tz,
    'mine',exists(select 1 from venue_staff s where s.venue_id=v.id and s.user_id=a.user_id)) from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where b.id=a.booking_id) b
  from alerts a left join users f on f.id=a.from_id where a.user_id=$1 and ${ABOUT} order by a.id desc limit 60`, [user.id, players])
/** One of them, or all. */
export const markRead = (db: Db, user: User, id?: number) => db.all(`update alerts set read_at=now() where user_id=$1 and read_at is null and ($2::bigint is null or id=$2)`, [user.id, id ?? null])

/** A nudge three hours before a game, and a question about the score once it is over. */
export async function remind(db: Db) {
  const due = await db.all(`select m.id, m.starts_at > now() as ahead, m.host_id, m.kind, m.home_team_id, m.away_team_id from matches m where m.status='open'
    and (m.starts_at between now() + interval '15 minutes' and now() + interval '3 hours'
      or m.starts_at + m.minutes * interval '1 minute' between now() - interval '12 hours' and now() and not exists (select 1 from results where match_id=m.id))`)
  for (const m of due) {
    const who = m.kind === 'teams' ? (m.away_team_id ? (await db.all(`select captain_id from teams where id in ($1,$2)`, [m.home_team_id, m.away_team_id])).map((t) => t.captain_id as number) : []) : await playersIn(db, m.id)
    // Nobody played if only one person turned up on the list.
    if (who.length > 1) await tellMatch(db, m.id, who, m.ahead ? 'soon' : 'how')
  }
}

// ---- Push ----
/** Browsers hand out push addresses at a few known services, so nothing else is ever contacted. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/
export async function pushKeys(db: Db) {
  const get = async () => (await db.one(`select value from settings where key='push_keys'`))?.value as string | undefined
  if (!(await get())) await db.all(`insert into settings values ('push_keys',$1) on conflict do nothing`, [JSON.stringify(webpush.generateVAPIDKeys())])
  return JSON.parse((await get())!) as { publicKey: string; privateKey: string }
}
export async function addDevice(db: Db, user: User, d: { endpoint?: string; p256dh?: string; auth?: string }) {
  const u = URL.canParse(d.endpoint ?? '') ? new URL(d.endpoint!) : null
  if (!u || u.protocol !== 'https:' || u.port || !PUSH_HOSTS.test(u.hostname) || !/^[\w-]{40,120}=*$/.test(d.p256dh ?? '') || !/^[\w-]{10,40}=*$/.test(d.auth ?? '')) throw new AppError('err_input')
  await db.all(`insert into push_devices (endpoint,user_id,p256dh,auth) values ($1,$2,$3,$4) on conflict (endpoint) do update set user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`, [u.href, user.id, d.p256dh, d.auth])
}
export const removeDevice = (db: Db, user: User, endpoint: string) => db.all(`delete from push_devices where user_id=$1 and endpoint=$2`, [user.id, endpoint])

type Send = (device: Row, payload: string) => Promise<{ gone: boolean }>
export const sender = (keys: { publicKey: string; privateKey: string }, baseUrl: string): Send => async (d, payload) => {
  try {
    await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 6 * 3600, timeout: 10_000, vapidDetails: { subject: baseUrl.startsWith('https:') ? baseUrl : 'mailto:push@example.com', ...keys } })
    return { gone: false }
  } catch (e: any) { return { gone: e?.statusCode === 404 || e?.statusCode === 410 } }
}
/** Sends what has not gone out yet. Each alert is claimed first, so two copies of the app never send it twice. */
export async function pushNew(db: Db, words: (a: Alert, lang: string) => { title: string; body: string }, send: Send) {
  const rows = await db.all<Alert & { user_id: number; lang: string }>(`with mine as (update alerts set pushed=true where id in (select id from alerts where not pushed order by id limit 200 for update skip locked) returning *)
    select mine.*, u.lang, f.name from_name from mine join users u on u.id=mine.user_id left join users f on f.id=mine.from_id where mine.read_at is null and mine.created_at > now() - interval '1 hour' order by mine.id`)
  const devices = await db.all(`select * from push_devices where user_id = any($1::bigint[])`, [rows.map((a) => a.user_id)])
  const todo = rows.flatMap((a) => devices.filter((d) => d.user_id === a.user_id).map((d) => ({ a, d })))
  // Many at a time, so the last person in a crowd does not wait for everybody before them.
  await Promise.all(Array.from({ length: 25 }, async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      const { a, d } = next
      const { gone } = await send(d, JSON.stringify({ ...words(a, a.lang), url: linkOf(a), tag: a.cup_id ? `cup-${a.cup_id}` : a.match_id ? `game-${a.match_id}` : a.kind === 'tax' ? 'tax' : a.kind === 'remind' ? `remind-${a.vars.slug}` : `booking-${a.booking_id}` }))
      if (gone) await db.all(`delete from push_devices where endpoint=$1`, [d.endpoint])
    }
  }))
}
