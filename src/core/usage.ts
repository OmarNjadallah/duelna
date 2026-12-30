/** Usage statistics. They are kept here, in our own database. Nothing leaves unless an outside service is connected with POSTHOG_KEY. */
import { createHash, randomUUID } from 'node:crypto'
import type { Db } from '../db.ts'
import { forgetAsks } from './asks.ts'
import { forgetRequests } from './requests.ts'
import { forgetCalls } from './assistants.ts'
import { forgetMessages } from './messages.ts'
import { forgetAdmin } from './admin-login.ts'
import { forgetTries } from './visitors.ts'
import { forgetProofs } from './proofs.ts'
import type { User } from './base.ts'

export type Kind = 'page' | 'action' | 'problem' | 'assistant'
/** Pages and buttons we count. A new page or button is not counted until it is named here. */
export const PAGES: Record<string, string> = {
  '/': 'play', '/venues': 'venues', '/venues/:slug': 'venue', '/games/new': 'new_game', '/games/:id{[0-9]+}': 'game', '/ranks': 'ranks', '/u/:id': 'player', '/me': 'me', '/teams': 'teams', '/players': 'players',
  '/cups': 'cups', '/cups/:id{[0-9]+}': 'cup', '/for-venues': 'for_venues', '/try': 'try', '/for-venues/claim/:slug': 'venue_ask', '/for-venues/add': 'venue_ask', '/ask/:token': 'court_request', '/mine': 'own_bookings', '/card/:token{[\\w-]{32}}': 'loyalty_card', '/book': 'book', '/b/:slug': 'booking_page', '/b/:slug/lesson': 'lesson', '/r/:token': 'guest_booking', '/r/:id{[0-9]+}/:key{[0-9a-f]{64}}': 'guest_booking', '/manage/:slug/bookings/:id{[0-9]+}': 'venue_booking', '/manage/:slug/regulars': 'regulars', '/alerts': 'alerts', '/login': 'login', '/login/whatsapp': 'login_whatsapp', '/login/yours': 'login_yours', '/login/venue': 'login_yours', '/join/:token': 'invite', '/run/:token': 'manager_invite', '/manage/home': 'manage_home', '/manage': 'owner_home', '/manage/prices': 'prices', '/manage/money': 'money', '/manage/history': 'history', '/manage/new': 'new_venue', '/manage/settings': 'all_settings', '/feedback': 'feedback', '/manage/:slug': 'desk', '/manage/:slug/customers': 'customers', '/manage/:slug/customers/:id': 'customer', '/manage/:slug/cash': 'cash_count', '/manage/:slug/setup': 'venue_setup', '/manage/customers': 'customers', '/manage/customers/:id': 'customer', '/desk': 'front_desk', '/desk/connect': 'desk_connect', '/manage/:slug/offers': 'offers', '/manage/:slug/packages': 'packages', '/coach/:token{[\\w-]{32}}': 'coach_page', '/me/profile': 'profile', '/bookings/:id': 'own_booking', '/b/:slug/wait': 'waiting', '/w/:token': 'waiting',
  '/duels': 'duels', '/duels/:id{[0-9]+}': 'duel', '/duels/:id{[0-9]+}/score': 'counter', '/public/:slug': 'public_court', '/score': 'counter',
  '/desk/bookings/:id{[0-9]+}': 'desk_bookings', '/desk/card': 'desk_card', '/desk/c/:code{[\\w-]{16}}': 'loyalty_card', '/manage/:slug/card': 'manage_card', '/manage/:slug/poster': 'manage_poster', '/manage/:slug/offers/send': 'manage_offers_send', '/privacy': 'privacy', '/test/join/:key': 'test_join', '/test/tasks': 'test_tasks', '/test/end': 'test_end',
}
/** What a page asks for by itself when somebody opens a thing on it. Counted as an action, because no page is opened. */
export const LOOKS: Record<string, string> = { '/venues/:slug/mine': 'open_courts', '/venues/:slug/times': 'see_day' }
export const ACTIONS: Record<string, string> = {
  '/try': 'start_try', '/manage/:slug/packages': 'sell_package', '/manage/:slug/loyalty': 'save_loyalty', '/manage/:slug/loyalty/card': 'give_card', '/card': 'get_card', '/manage/:slug/coaches': 'save_coach', '/manage/:slug/coaches/:id': 'change_coach', '/coach/:token{[\\w-]{32}}': 'coach_day_off',
  '/queue': 'find_match', '/queue/leave': 'stop_looking', '/games': 'post_game', '/games/:id/join': 'join_game', '/games/:id/answer-player': 'answer_player', '/games/:id/remove': 'remove_player', '/u/:id/block': 'block_player', '/games/:id/leave': 'leave_game', '/games/:id/cancel': 'cancel_game', '/games/:id/invite': 'invite_player', '/games/:id/accept': 'accept_team',
  '/games/:id/result': 'send_result', '/games/:id/answer': 'answer_result', '/games/:id/card': 'play_card', '/games/:id/power': 'use_power', '/book': 'book_court', '/bookings/:id/cancel': 'cancel_booking', '/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/cancel': 'cancel_booking', '/manage/:slug/hours': 'set_hours', '/manage/:slug/regulars': 'change_regular', '/manage/:slug/hours/remove': 'set_hours', '/manage/:slug/hours/normal': 'set_hours', '/manage/:slug/hours/tell': 'set_hours', '/manage/:slug/bookings/:id/tell': 'tell_customer', '/manage/:slug/bookings/:id/message': 'message_customer', '/players': 'be_invited',
  '/teams': 'create_team', '/teams/join/:code': 'join_team', '/cups': 'create_cup', '/cups/:id/enter': 'enter_cup', '/cups/:id/answer': 'answer_team', '/push': 'alerts_on', '/venues/:slug/claim': 'claim_venue', '/venues/:slug/report': 'report_venue',
  '/manage/prices': 'change_prices', '/manage/:slug/undo-prices': 'undo_prices', '/manage/end-prices': 'end_prices', '/manage/new': 'new_venue', '/manage/:slug/details': 'venue_details', '/manage/:slug/links': 'venue_links', '/manage/:slug/found': 'found_step', '/manage/:slug/link-style': 'link_style', '/manage/:slug/live': 'bookings_switch', '/manage/:slug/remind': 'auto_remind', '/manage/:slug/news': 'whatsapp_news', '/feedback': 'send_feedback', '/for-venues/ask': 'ask_venue', '/ask': 'ask_time', '/ask/:token': 'answer_time', '/login/link': 'ask_link',
  '/manage/:slug/add': 'add_booking', '/manage/:slug/courts/:id{[0-9]+}/stop': 'stop_court', '/manage/:slug/courts/:id{[0-9]+}/open': 'open_court', '/manage/:slug/bookings/:id': 'update_booking', '/manage/expenses': 'add_expense', '/manage/:slug/expenses/:id/repeat': 'repeat_expense', '/manage/:slug/recurring/:id/stop': 'stop_repeat', '/manage/:slug/owed': 'mark_paid', '/manage/:slug/courts': 'save_court', '/manage/:slug/courts/:id/whole': 'save_court', '/manage/:slug/first-courts': 'save_court', '/manage/:slug/calendar': 'connect_calendar', '/manage/:slug/open': 'open_hour', '/manage/:slug/people': 'invite_manager', '/run/:token': 'accept_manager', '/manage/:slug/invoices/connect': 'connect_tax', '/manage/:slug/invoices/send': 'send_invoice', '/manage/:slug/cash': 'count_cash',
  '/public/:slug/games': 'post_game', '/duels/:id/join': 'join_game', '/duels/:id/leave': 'leave_game', '/duels/:id/cancel': 'cancel_game', '/duels/:id/remove': 'remove_player', '/duels/:id/let': 'answer_player', '/duels/:id/start': 'start_game', '/duels/:id/finish': 'send_result', '/duels/:id/result': 'send_result', '/duels/:id/answer': 'answer_result', '/duels/:id/say': 'say_who',
  '/desk/connect': 'connect_desk', '/desk/open': 'open_desk', '/desk/person': 'desk_pin', '/desk/lock': 'desk_lock', '/desk/leave': 'leave_desk', '/desk/add': 'desk_add', '/desk/bookings/:id{[0-9]+}': 'desk_update', '/desk/bookings/:id{[0-9]+}/tell': 'desk_tell', '/desk/bookings/:id{[0-9]+}/message': 'desk_message', '/desk/count': 'desk_count', '/desk/:token{[\\w-]{20,}}/:id{[0-9]+}': 'desk_answer',
  '/manage/add': 'add_booking', '/manage/:slug/hour-price': 'hour_price', '/manage/:slug/hour-price/end': 'end_hour_price', '/manage/:slug/owed/undo': 'undo_paid', '/manage/:slug/offers': 'make_offer', '/manage/:slug/offers/send': 'send_offer', '/manage/:slug/upkeep': 'add_upkeep', '/manage/:slug/settings': 'save_settings', '/manage/settings/:what{rules|deposit|period|remind|tax}': 'save_settings', '/manage/settings/people': 'invite_manager', '/manage/:slug/map': 'move_court', '/manage/:slug/cashiers': 'add_cashier', '/manage/:slug/cashiers/:id/pin': 'cashier_pin', '/manage/:slug/cashiers/:id/link': 'cashier_link', '/manage/:slug/desk': 'set_up_desk', '/manage/:slug/waiting/:id/offer': 'offer_place',
  '/b/:slug/wait': 'wait_for_time', '/b/:slug/lesson': 'book_lesson', '/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/change': 'change_booking', '/bookings/:id/change': 'change_booking', '/login': 'sign_in', '/login/code': 'sign_in_code', '/login/whatsapp': 'sign_in_whatsapp', '/login/whatsapp/:token': 'sign_in_whatsapp', '/login/yours': 'sign_in_whose', '/login/venue': 'sign_in_whose', '/join/:token': 'accept_invite', '/me/profile': 'save_profile', '/test/join/:key': 'test_start', '/test/step/:n{[1-4]}': 'test_step', '/test/how': 'test_how', '/test/tasks': 'test_task', '/test/end': 'test_finish',
}
/** What kind of visitor it was, never who. People who are not signed in stay one group. */
export type Who = 'robot' | 'tester' | 'admin' | 'desk' | 'venue' | 'person' | 'visitor'
export const isRobot = (agent = '') => /bot\b|crawl|spider|claude|gptbot|headless|curl|wget|python|node-fetch|undici|preview|facebookexternal|whatsapp/i.test(agent)
/** Which route an address belongs to. A fixed name wins over a place for a name. With `loose`, "x" may stand for a number too. */
export function matcher(routes: Iterable<string>, loose = false) {
  const list = [...routes].map((r) => ({ r, open: (r.match(/:/g) ?? []).length, re: new RegExp(`^${r.replace(/:\w+(?:\{((?:[^{}]|\{\d+\})+)\})?/g, (_, k) => (k && !loose ? `(?:${k})` : '[^/]+'))}$`) })).sort((a, b) => a.open - b.open)
  return (path: string) => list.find((l) => l.re.test(path))?.r
}
const routeOf = matcher(Object.keys(PAGES))
/** The page somebody came from, by its name in PAGES. Empty when they came from outside. The address itself is not kept. */
export function cameFrom(referer: string | undefined, baseUrl: string) {
  try { const u = new URL(referer ?? ''); return u.origin === new URL(baseUrl).origin ? PAGES[routeOf(u.pathname) ?? ''] ?? '' : '' } catch { return '' }
}
/** Never gets in the way of what the person was doing. */
export const track = (db: Db, user: User | undefined, kind: Kind, name: string, props: Record<string, string> = {}) =>
  db.all(`insert into events (user_id, kind, name, props) values ($1,$2,$3,$4)`, [user?.id ?? null, kind, name, JSON.stringify(props)]).catch((e) => console.error('usage', e))
/** The details go after 400 days, which leaves a year to compare with. */
export async function forgetOld(db: Db) {
  // Whoever waited for an hour is forgotten once it is over.
  await db.all(`delete from waiting where starts < now() - interval '1 day'`)
  await db.all(`delete from events where at < now() - interval '400 days'`)
  await forgetCalls(db)
  await forgetTries(db)
  await forgetAdmin(db)
  await forgetAsks(db)
  await forgetRequests(db)
  await forgetMessages(db)
  await forgetProofs(db)
  for (const t of ['sessions', 'login_codes', 'oauth_tokens', 'known_phones']) await db.all(`delete from ${t} where expires_at < now() - interval '1 day'`)
  await db.all(`update bookings set customer_name='-', customer_phone=null, guest_token=null, customer_note='' where guest_token is not null and upper(during) < now() - interval '400 days'`)
  await db.all(`delete from no_offers n where not exists (select 1 from bookings b join courts c on c.id=b.court_id where c.venue_id=n.venue_id and b.customer_phone=n.phone)`)
  await db.all(`delete from manager_invites where created_at < now() - interval '30 days'`)
  await db.all(`delete from invites where used_at is null and expires_at < now() - interval '1 day'`)
}

// Made-up people and the people who run the site would bend the numbers.
const PEOPLE = `coalesce(e.props->>'who','') not in ('admin','robot')`
const REAL = `not u.is_admin and u.phone not like 'deleted-%' and u.phone not like 'try:%' and u.name not like '%(sample)%'`
export interface Stats {
  funnel: { new_people: number; looked: number; joined: number; played: number; back: number }
  fast: number; minutes: number | null; full_week: number; back_full_week: number
  days: { day: string; n: number }[]
  counts: { kind: Kind; name: string; reason: string; n: number; people: number }[]
}
/** People who joined in the last `days` days, and everything done in that time. */
export async function stats(db: Db, days: number): Promise<Stats> {
  const f = (await db.one(`with p as (
      select u.id, u.created_at, (u.created_at at time zone coalesce(c.tz,'UTC'))::date born,
        (select min(joined_at) from match_players m where m.user_id=u.id and m.state='in' and joined_at >= u.created_at) first
      from users u left join cities c on c.id=u.city_id where u.created_at > now() - make_interval(days => $1) and ${REAL}),
    q as (select p.*, exists (select 1 from visits v where v.user_id=p.id and v.day > p.born and v.day <= p.born + 7) back from p)
    select count(*)::int new_people,
      count(*) filter (where first is not null or exists (select 1 from events e where e.user_id=q.id and ((e.kind='page' and e.name in ('game','venue','venues')) or (e.kind='action' and e.name in ('find_match','post_game')))))::int looked,
      count(first)::int joined,
      count(*) filter (where exists (select 1 from match_players m join results r on r.match_id=m.match_id where m.user_id=q.id and m.state='in' and r.status='confirmed'))::int played,
      count(*) filter (where back)::int back,
      count(*) filter (where first <= created_at + interval '2 minutes')::int fast,
      count(*) filter (where created_at < now() - interval '7 days')::int full_week,
      count(*) filter (where back and created_at < now() - interval '7 days')::int back_full_week,
      round((extract(epoch from percentile_cont(0.5) within group (order by first - created_at)) / 60)::numeric, 1)::float minutes
    from q`, [days]))!
  const { fast, minutes, full_week, back_full_week, ...funnel } = f
  return {
    funnel: funnel as Stats['funnel'], fast, minutes, full_week, back_full_week,
    days: await db.all(`select to_char(d, 'YYYY-MM-DD') as day, (select count(*)::int from visits v join users u on u.id=v.user_id where v.day=d::date and ${REAL}) n from generate_series(current_date - ($1::int - 1), current_date, interval '1 day') d order by d`, [days]),
    counts: await db.all(`select e.kind, e.name, case when e.kind='problem' then coalesce(e.props->>'reason','') else '' end reason, count(*)::int n, count(distinct e.user_id)::int people from events e left join users u on u.id=e.user_id where e.at > now() - make_interval(days => $1) and ${PEOPLE} and (u.id is null or (${REAL})) group by 1,2,3 order by n desc, 2,3`, [days]),
  }
}

export interface Move { from: string; to: string; n: number; people: number }
/** How people went from page to page, and how often each page was opened. `all` also counts made-up people and admins, for a copy of the site that has nobody else.
 *  Visits before 26 December 2026 don't say where somebody came from, and are left out. */
export async function moves(db: Db, days: number, all = false): Promise<{ moves: Move[]; seen: Map<string, number> }> {
  const list = await db.all<Move>(`select e.props->>'from' "from", e.name "to", count(*)::int n, count(distinct e.user_id)::int people from events e left join users u on u.id=e.user_id
    where e.kind='page' and e.props ? 'from' and e.at > now() - make_interval(days => $1) and ($2 or (${PEOPLE} and (u.id is null or (${REAL})))) group by 1,2 order by n desc, 1, 2`, [days, all])
  const seen = new Map<string, number>()
  for (const m of list) seen.set(m.to, (seen.get(m.to) ?? 0) + m.n)
  return { moves: list.filter((m) => m.from && m.from !== m.to), seen }
}

const ZONE = 'Asia/Amman'
/** One line for the log per day, for the agent that learns from how people use the site. It holds names from the lists above and numbers, nothing that somebody wrote and nobody's name.
 *  `rows`: who, kind, name, reason (or the tester's step or task), times, people signed in. `ways`: who, from, to, times. `days` back from today, the newest last. */
export async function usageLines(db: Db, days = 2) {
  const lines: string[] = []
  for (let back = days - 1; back >= 0; back--) {
    const { day } = (await db.one<{ day: string }>(`select to_char((now() at time zone '${ZONE}')::date - $1::int, 'YYYY-MM-DD') as day`, [back]))!
    const on = `(e.at at time zone '${ZONE}')::date = $1::date`, who = `coalesce(e.props->>'who','unknown')`
    const rows = await db.all(`select ${who} who, e.kind, e.name, coalesce(e.props->>'reason',e.props->>'at','') reason, count(*)::int n, count(distinct e.user_id)::int people from events e where ${on} and ${who} <> 'robot' group by 1,2,3,4 order by n desc, 1,2,3,4 limit 80`, [day])
    if (!rows.length) continue
    const ways = await db.all(`select ${who} who, e.props->>'from' "from", e.name "to", count(*)::int n from events e where ${on} and e.kind='page' and coalesce(e.props->>'from','') <> '' and ${who} not in ('robot','admin') group by 1,2,3 order by n desc, 1,2,3 limit 40`, [day])
    const lang = await db.all(`select ${who} who, e.props->>'lang' lang, count(*)::int n from events e where ${on} and e.kind='page' and ${who} not in ('robot','admin') group by 1,2 order by 1,2`, [day])
    lines.push(`USAGE ${JSON.stringify({ day, rows: rows.map((r) => [r.who, r.kind, r.name, r.reason, r.n, r.people]), ways: ways.map((w) => [w.who, w.from, w.to, w.n]), lang: lang.map((l) => [l.who, l.lang, l.n]) })}`)
  }
  return lines
}
/** Gives back only the lines that changed since the last time it was asked. */
export function usageLog(db: Db) {
  const said = new Map<string, string>()
  return async () => (await usageLines(db)).filter((l) => { const day = l.slice(0, 30); if (said.get(day) === l) return false; said.set(day, l); return true })
}

export interface Outside { key: string; host: string; env?: string; send?: typeof fetch }
/** Copies new events to PostHog. People go by a code made with the key, never by name, number or our own id. */
export async function sendOutside(db: Db, o: Outside) {
  const list = await db.all(`select id, at, user_id, kind, name, props from events where sent_at is null order by id limit 500`)
  if (!list.length) return 0
  const batch = list.map((e) => ({
    event: `${e.kind}: ${e.name}`, timestamp: new Date(e.at).toISOString(),
    distinct_id: e.user_id ? createHash('sha256').update(`${o.key}:${e.user_id}`).digest('hex').slice(0, 32) : randomUUID(),
    properties: { ...e.props, ...(o.env ? { environment: o.env } : {}), $process_person_profile: false, $geoip_disable: true },
  }))
  const r = await (o.send ?? fetch)(`${o.host}/batch/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: o.key, batch }), signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`Statistics service answered ${r.status}`)
  await db.all(`update events set sent_at=now() where id = any($1::bigint[])`, [list.map((e) => e.id)])
  return list.length
}
