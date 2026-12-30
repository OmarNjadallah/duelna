/** Invite links, leaving for good, and the numbers that show whether people come back. */
import type { Db, Q } from '../db.ts'
import { AppError, clip, normalPhone, secret, sha256, western, type User } from './base.ts'
import { tellBooking } from './alerts.ts'
import { queue } from './messages.ts'
import { isTry } from './tryout.ts'
import { leaveCups } from './cups.ts'
import { record } from './history.ts'
import { returnOnline } from './pools.ts'
import { agreed, leaveGames, startSession } from './users.ts'
import { takeOff } from './venues.ts'

const HOUR = 3_600_000
/** The number a link for a new person was made for. With another label, or none, whoever opens it types their own. */
export const forNumber = (i: { kind: string; label: string | null }) => { try { return i.kind === 'new' ? numberOf(i.label ?? '') : undefined } catch { return undefined } }
/** A label that is a phone number, however it is written: 079 123 4567 is as good as +962791234567. One with a typing mistake is refused, because the link would then let anybody in. */
const numberOf = (label: string, dial?: string) => { const s = western(label).replace(/\p{Cf}/gu, '').trim(); return /^[+\d\s()./\-\u2010-\u2015]+$/.test(s) && s.replace(/\D/g, '').length >= 7 ? normalPhone(s, dial) : undefined }
export async function createInvite(db: Db, kind: 'new' | 'admin' | 'device', o: { by?: User; label?: string; /** The country of a number written the local way. */ dial?: string; userId?: number; /** This venue comes with it, once the link is opened. Everybody else in the account is signed out then. */ takesOver?: number }) {
  if (o.by && !o.by.is_admin && (kind !== 'device' || o.userId !== o.by.id)) throw new AppError('err_forbidden', 403)
  const token = secret(24), hours = kind === 'admin' ? 24 : kind !== 'device' ? 14 * 24 : o.by && o.by.id !== o.userId ? 24 : 1
  // One link at a time, so an older one nobody used cannot be found and opened later.
  if (kind === 'admin') await db.all(`delete from invites where kind='admin' and used_at is null`)
  // The same for somebody who asked with their number: one request opens one account.
  const number = kind === 'new' ? numberOf(o.label ?? '', o.dial) : undefined
  if (number) await db.all(`delete from invites where kind='new' and label=$1 and used_at is null`, [number])
  // Somebody's own link never replaces one an admin made for them.
  if (kind === 'device') await db.all(`delete from invites where user_id=$1 and used_at is null and ($2::bigint is null or created_by=$2)`, [o.userId, o.by && !o.by.is_admin ? o.by.id : null])
  await db.all(`insert into invites (token_hash,kind,user_id,label,created_by,expires_at,takes_over,alone) values ($1,$2,$3,$4,$5,$6,$7,$8 and exists (select 1 from users where id=$3 and phone_checked_at is null))`,
    [sha256(token), kind, o.userId ?? null, number ?? clip(o.label, 60), o.by?.id ?? null, new Date(Date.now() + hours * HOUR), o.by?.is_admin && kind === 'device' ? o.takesOver ?? null : null, kind === 'device' && !!o.by?.is_admin && o.by.id !== o.userId])
  return token
}
export const findInvite = async (db: Db, token: string) => {
  const i = await db.one(`select i.*, u.name, v.slug, (select a.name from venue_asks a where a.venue_id=i.takes_over and a.phone=u.phone and a.approved order by a.id desc limit 1) asked_name from invites i left join users u on u.id=i.user_id left join venues v on v.id=i.takes_over where token_hash=$1 and used_at is null and i.expires_at > now()`, [sha256(token)])
  if (!i) throw new AppError('err_invite', 404)
  return i
}
export interface NewPerson { phone?: string; name?: string; agree?: string; lang: string; cityId: number; dial: string }
/** A new account. The number is not checked here, so it can open a new account but never an existing one. */
export async function openAccount(q: Q, f: NewPerson, admin = false) {
  const phone = normalPhone(f.phone ?? '', f.dial), name = clip(f.name, 60)
  if (name.length < 2) throw new AppError('err_name_short')
  if (f.agree !== '1') throw new AppError('err_agree')
  const u = await q.one(`insert into users (phone,name,lang,city_id,is_admin) values ($1,$2,$3,$4,$5) on conflict (phone) do nothing returning id`, [phone, name, f.lang, f.cityId, admin])
  if (!u) throw new AppError('err_phone_used', 409)
  await agreed(q, u.id as number, f.lang)
  return u.id as number
}
export async function useInvite(db: Db, token: string, f: NewPerson) {
  const userId = await db.tx(async (q) => {
    const i = await q.one(`update invites set used_at=now() where token_hash=$1 and used_at is null and expires_at > now() returning id, kind, label, user_id, takes_over, alone`, [sha256(token)])
    if (!i) throw new AppError('err_invite', 404)
    let id = i.user_id as number | null
    if (i.kind !== 'device') {
      const only = forNumber({ kind: i.kind, label: i.label })
      if (only && normalPhone(f.phone ?? '', f.dial) !== only) throw new AppError('err_mgr_other', 403)
      id = await openAccount(q, f, i.kind === 'admin')
    }
    if (i.alone || i.takes_over) await signOutEverywhere(q, id!)
    if (i.takes_over) {
      // The name in the account came from whoever typed the number first. The one from the request is of the person who was called.
      await q.all(`update users u set name=a.name from venue_asks a where u.id=$1 and a.id=(select max(id) from venue_asks where venue_id=$2 and phone=u.phone and approved)`, [id, i.takes_over])
      if (await q.one(`insert into venue_staff values ($1,$2) on conflict do nothing returning user_id`, [i.takes_over, id])) await record(q, i.takes_over, { id: id! } as User, 'person_added', { user_id: id! })
    }
    if (i.kind === 'admin') await q.all(`delete from invites where kind='admin' and used_at is null`)
    await q.all(`update invites set used_by=$2 where id=$1`, [i.id, id])
    return id!
  })
  return startSession(db, userId)
}

/** For a lost phone, or when someone else may be in. `keep` is the device asking, which stays signed in. */
export async function signOutEverywhere(q: Q, userId: number, keep?: string) {
  await q.all(`delete from sessions where user_id=$1 and token_hash is distinct from $2`, [userId, keep ? sha256(keep) : null])
  await q.all(`delete from admin_sessions where user_id=$1`, [userId])
  await q.all(`delete from invites where user_id=$1 and used_at is null`, [userId])
  await q.all(`delete from push_devices where user_id=$1`, [userId])
  await q.all(`update oauth_grants set revoked=true where user_id=$1`, [userId])
}
export const PEOPLE = ['all', 'venue', 'customer', 'tester', 'admin'] as const
export type Group = (typeof PEOPLE)[number]
const GROUP: Record<Group, string> = { all: 'true', venue: 'p.venues is not null and not p.tester', customer: 'p.venues is null and not p.is_admin and not p.tester', tester: 'p.tester', admin: 'p.is_admin' }
/** People, for whoever runs the site: the newest, or the ones a name or number matches. */
export async function people(db: Db, admin: User, search = '', group: Group = 'all') {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  const s = clip(search, 60), digits = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '').replace(/^0+/, '')
  return db.all<Person>(`with p as (select id, name, phone, created_at, phone_checked_at is not null checked, is_admin, (select count(*)::int from sessions where user_id=u.id and expires_at > now()) devices,
      (select max(day)::text from visits where user_id=u.id) seen, (select count(*)::int from bookings where user_id=u.id and kind='booking') bookings, exists (select 1 from testers where user_id=u.id) tester,
      (select string_agg(v.name_en, ', ' order by v.name_en) from venue_staff s join venues v on v.id=s.venue_id where s.user_id=u.id) venues
    from users u where phone not like 'deleted-%' and phone not like 'try:%' and ($1='' or strpos(lower(name), lower($1)) > 0 or ($2 <> '' and strpos(phone, $2) > 0)))
    select p.*, count(*) over ()::int of_all from p where ${GROUP[group]} order by id desc limit 50`, [s, digits])
}
export interface Person { id: number; name: string; phone: string; checked: boolean; is_admin: boolean; devices: number; venues: string | null; created_at: Date; /** The last day they were here. */ seen: string | null; bookings: number; tester: boolean; of_all: number }
/** Links for new people that nobody has used. The link itself is not kept, so it can only be stopped. */
export async function openInvites(db: Db, admin: User) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  return db.all<{ id: number; label: string | null; expires_at: Date }>(`select id, label, expires_at from invites where kind='new' and used_at is null and expires_at > now() order by id desc limit 50`)
}
export async function stopInvite(db: Db, admin: User, id: number) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  if (!(await db.one(`delete from invites where id=$1 and kind='new' and used_at is null returning id`, [id]))) throw new AppError('err_not_found', 404)
}
export async function signOutPerson(db: Db, admin: User, userId: number) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  await db.tx((q) => signOutEverywhere(q, userId))
}

export async function deleteAccount(db: Db, user: User) {
  // A venue's weekly games go on without this person when somebody else is there.
  for (const v of await db.all(`select venue_id from venue_staff where user_id=$1`, [user.id])) await db.tx((q) => takeOff(q, v.venue_id, user.id))
  await leaveGames(db, user)
  await db.tx(async (q) => {
    // The venue hears that these hours are free again, as with any other cancellation.
    for (const b of await q.all(`update bookings b set status='cancelled', tell=null from courts c where c.id=b.court_id and b.user_id=$1 and b.status in ('pending','confirmed') and lower(b.during) > now() returning b.id, c.venue_id, c.name court`, [user.id])) { await returnOnline(q, b.id); await tellBooking(q, b.id, 'venue', 'freed'); await queue(q, b.id, 'v_freed'); await record(q, b.venue_id, 'guest', 'player_cancelled', { booking: b.id, court: b.court }) }
    await q.all(`update bookings set customer_name='Deleted player', customer_phone=null, guest_token=null, customer_note='' where user_id=$1`, [user.id])
    // Only a proven number says that these packages are theirs.
    await q.all(`update passes set customer_name='Deleted player', phone='', cancelled_at=coalesce(cancelled_at, now()) where phone=(select phone from users where id=$1 and phone_checked_at is not null)`, [user.id])
    await q.all(`delete from loyalty_cards where phone=(select phone from users where id=$1 and phone_checked_at is not null)`, [user.id])
    await leaveCups(q, user)
    // A team outlives its captain when it has other members.
    for (const t of await q.all(`select id, (select user_id from team_members where team_id=teams.id and user_id<>$1 limit 1) heir from teams where captain_id=$1`, [user.id]))
      if (t.heir) await q.all(`update teams set captain_id=$2 where id=$1`, [t.id, t.heir])
    await q.all(`update alerts set from_id=null where from_id=$1`, [user.id])
    for (const table of ['sessions', 'user_sports', 'venue_staff', 'venue_claims', 'team_members', 'player_posts', 'tickets', 'power_ups', 'ratings', 'quests_done', 'shielded_weeks', 'visits', 'oauth_grants', 'alerts', 'push_devices', 'match_change_votes', 'events', 'consents', 'blocks', 'gender_requests', 'match_removed', 'assistant_reports', 'match_feels'])
      await q.all(`delete from ${table} where user_id=$1`, [user.id])
    await q.all(`delete from blocks where blocked_id=$1`, [user.id])
    await q.all(`delete from peer_votes where $1 in (voter_id, a_id, b_id)`, [user.id])
    await q.all(`update live_scores set keeper_id=null where keeper_id=$1`, [user.id])
    await q.all(`update desk_devices set closed_at=now(), user_id=null where user_id=$1`, [user.id])
    await q.all(`update cashiers set user_id=null where user_id=$1`, [user.id])
    await q.all(`delete from invites where user_id=$1 or used_by=$1`, [user.id])
    await q.all(`delete from login_codes where phone=$1`, [user.phone])
    await q.all(`delete from known_phones where phone=$1`, [user.phone])
    await q.all(`delete from proofs where phone=$1`, [user.phone])
    await q.all(`delete from waiting where phone=$1`, [user.phone])
    await q.all(`update messages set phone=null, body='' where phone=$1 or (dest='venue' and booking_id in (select id from bookings where user_id=$2))`, [user.phone, user.id])
    await q.all(`delete from no_offers where phone=$1`, [user.phone])
    await q.all(`delete from manager_invites where phone=$1`, [user.phone])
    // Past games stay for the people who played them, without a name or number.
    await q.all(`update users set name='Deleted player', phone=$2, gender=null, gender_set=false, is_admin=false, xp=0 where id=$1`, [user.id, `deleted-${user.id}`])
  })
}

export const visited = (db: Db, user: User, day: string) => isTry(user) ? undefined : db.all(`insert into visits values ($1,$2) on conflict do nothing`, [user.id, day])
export const numbers = async (db: Db) => (await db.one(`select
  (select count(*)::int from users where phone not like 'deleted-%' and phone not like 'try:%') people,
  (select count(distinct user_id)::int from visits where day > current_date - 7) this_week,
  (select count(*)::int from (select user_id from visits group by user_id having count(*) > 1) x) came_back,
  (select count(*)::int from results where status='confirmed') games_finished,
  (select count(*)::int from bookings b where kind='booking' and status in ('confirmed','completed') and not exists (select 1 from courts c join venues v on v.id=c.venue_id where c.id=b.court_id and v.demo_until is not null)) bookings,
  (select round(extract(epoch from percentile_cont(0.5) within group (order by first - created_at)) / 60)::int from (select u.created_at, min(p.joined_at) first from users u join match_players p on p.user_id=u.id and p.state='in' group by u.id) y where first >= created_at) minutes_to_first_game`))!
