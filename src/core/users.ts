import { randomInt } from 'node:crypto'
import type { Db, Q } from '../db.ts'
import { signOutEverywhere } from './account.ts'
import { leaveCupsFor } from './cups.ts'
import { cancelMatch, dropRival, leave } from './matches.ts'
import { record } from './history.ts'
import { takeOff } from './venues.ts'
import { AppError, clip, intIn, isSport, normalPhone, secret, sha256, western, type User } from './base.ts'

const USER = 'id, phone, name, gender, lang, city_id, xp, is_admin'
const MIN = 60_000

/** Creates a code and returns it so the caller can deliver it. One made for a booking doesn't sign anybody in, and the other way round. */
export async function requestCode(db: Db, rawPhone: string, dial?: string, use: '' | 'book' = '') {
  const phone = normalPhone(rawPhone, dial)
  const recent = await db.one(`select count(*)::int n from login_codes where phone=$1 and use=$2 and created_at > now() - interval '15 minutes'`, [phone, use])
  if (recent!.n >= 4) throw new AppError('err_too_many_codes', 429)
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await db.all(`insert into login_codes (phone, code_hash, expires_at, use) values ($1,$2,$3,$4)`, [phone, sha256(phone + use + code), new Date(Date.now() + 10 * MIN), use])
  return { phone, code }
}

/** Uses a code up, or says that it is wrong. */
export async function useCode(db: Db, phone: string, code: string, use: '' | 'book' = '') {
  const digits = code.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '')
  // Count the attempt before checking it, so parallel guesses can't get around the limit.
  const row = await db.one(
    `update login_codes set attempts = attempts + 1
      where id = (select id from login_codes where phone=$1 and use=$2 and not used and expires_at > now() order by id desc limit 1) and attempts < 5
      returning id, code_hash`, [phone, use])
  if (!row || row.code_hash !== sha256(phone + use + digits)) throw new AppError('err_code')
  const claimed = await db.one(`update login_codes set used=true where id=$1 and not used returning id`, [row.id])
  if (!claimed) throw new AppError('err_code')
}

// ---- Numbers that were checked in this browser ----
/** For how long a browser is remembered. */
export const KNOWN_DAYS = 180
export interface Known { name: string; phone: string }
/** Call it only after a code was right. Gives back what the browser keeps; what it kept before stops working. */
export async function rememberPhone(db: Db, who: Known, before?: string) {
  const key = secret(24)
  await db.tx(async (q) => {
    if (before) await q.all(`delete from known_phones where secret_hash=$1`, [sha256(before)])
    // A number is remembered in a few browsers at most, the newest ones.
    await q.all(`delete from known_phones where secret_hash in (select secret_hash from known_phones where phone=$1 order by created_at desc offset 9)`, [who.phone])
    await q.all(`insert into known_phones (secret_hash, phone, name, expires_at) values ($1,$2,$3,$4)`, [sha256(key), who.phone, who.name, new Date(Date.now() + KNOWN_DAYS * 24 * 60 * MIN)])
  })
  return key
}
export const knownPhone = async (db: Db, key?: string) => (key ? db.one<Known>(`select name, phone from known_phones where secret_hash=$1 and expires_at > now()`, [sha256(key)]) : undefined)
export const forgetPhone = (db: Db, key: string) => db.all(`delete from known_phones where secret_hash=$1`, [sha256(key)])

/** Somebody has proven this number. `user` is signed in now. `ask` means that an account with this number was never proven: nobody is signed in, and whoever holds `ask` says first whether it is theirs. */
export type Entered = { user: User; token: string; ask?: undefined } | { ask: string; user?: undefined; token?: undefined }
export interface Entering { lang: string; adminPhones?: string[]; cityId?: number; /** Who is signed in where it was proven. */ now?: User }
const ASK_MINUTES = 10
export async function verifyCode(db: Db, rawPhone: string, code: string, lang: string, adminPhones: string[] = [], cityId?: number, now?: User): Promise<Entered> {
  const phone = normalPhone(rawPhone)
  await useCode(db, phone, code)
  return enterProven(db, phone, { lang, adminPhones, cityId, now })
}
/** Call it only once the number is proven, by a code or by a message from it. */
export async function enterProven(db: Db, phone: string, o: Entering): Promise<Entered> {
  const got = await db.tx(async (q) => {
    // One at a time, and before any row is locked: two admins at the same moment would each count on the other one staying.
    await q.all(`select pg_advisory_xact_lock(hashtext('proven'))`)
    // Until now anyone could have typed this number on an invite. Unless the same person is confirming it (`now`),
    // whoever typed it is signed out everywhere, and what they were trusted with does not pass to the number's owner.
    const before = await q.one(`select id, is_admin from users where phone=$1 and phone_checked_at is null for update`, [phone])
    if (before && before.id !== o.now?.id) {
      // The only one who can get in as admin confirms the number while signed in there. From outside it would take the site away from them, and nobody could give it back.
      if (before.is_admin && !(await q.one(`select 1 from admin_keys k join users u on u.id=k.user_id where u.is_admin and u.id<>$1`, [before.id]))) throw new AppError('err_admin_first', 403)
      await signOutEverywhere(q, before.id)
      const admin = await q.one<User>(`select ${USER} from users where is_admin and id<>$1 order by id limit 1`, [before.id])
      const ran = await q.all<{ venue_id: number }>(`select venue_id from venue_staff where user_id=$1`, [before.id])
      for (const v of ran) {
        await takeOff(q, v.venue_id, before.id, admin)
        await record(q, v.venue_id, 'system', 'person_removed', { user_id: before.id })
      }
      await q.all(`update desk_devices set closed_at=now() where user_id=$1 and closed_at is null`, [before.id])
      await q.all(`update cashiers set user_id=null where user_id=$1`, [before.id])
      await q.all(`delete from venue_claims where user_id=$1 and status='pending'`, [before.id])
      await q.all(`update users set is_admin=false where id=$1`, [before.id])
      // A question nobody answered took the venues before this one, so it hands them on.
      const lost = await q.all<{ id: number }>(`select distinct unnest(venues) id from whose where user_id=$1`, [before.id])
      // Its name and bookings may be somebody else's, so nothing of it is shown before they answer.
      const ask = secret()
      await q.all(`insert into whose (token_hash, user_id, phone, venues, expires_at) values ($1,$2,$3,$4,$5)`, [sha256(ask), before.id, phone, [...new Set([...lost.map((v) => v.id), ...ran.map((v) => v.venue_id)])], new Date(Date.now() + ASK_MINUTES * MIN)])
      return { ask }
    }
    return { user: await proven(q, phone, o) }
  })
  return got.user ? { user: got.user, token: await startSession(db, got.user.id) } : { ask: got.ask! }
}
const proven = async (q: Q, phone: string, o: Entering) => (await q.one<User>(
  `insert into users (phone, lang, is_admin, city_id, phone_checked_at) values ($1,$2,$3,coalesce($4, (select min(id) from cities)), now())
   on conflict (phone) do update set is_admin = users.is_admin or excluded.is_admin, phone_checked_at = coalesce(users.phone_checked_at, now()) returning ${USER}`,
  [phone, o.lang, (o.adminPhones ?? []).includes(phone), o.cityId ?? null]))!
const WHOSE = `from whose w join users u on u.id=w.user_id and u.phone=w.phone and u.phone_checked_at is null where w.token_hash=$1 and w.expires_at > now()`
export const isAsked = async (db: Db, ask: string) => !!(await db.one(`select 1 ${WHOSE}`, [sha256(ask)]))
/** "There is already an account with this number. Is it yours?" With a no the number moves to a new, empty account. The old one can't be signed in to any more, and its bookings stay with the venues. */
export async function sayWhose(db: Db, ask: string, yours: boolean, o: Entering) {
  const user = await db.tx(async (q) => {
    const w = await q.one<{ user_id: number; phone: string }>(`select w.user_id, w.phone ${WHOSE} for update of w, u`, [sha256(ask)])
    if (!w) throw new AppError('err_whose', 404)
    // A number that was only typed gives nobody a venue. The admin hears of it and gives it back with one press.
    const back = yours ? await q.all(`insert into venue_claims (venue_id, user_id, note, ran) select id, $1, '', true from venues where id in (select unnest(venues) from whose where user_id=$1) on conflict do nothing returning id`, [w.user_id]) : []
    await signOutEverywhere(q, w.user_id)
    // Every question about it is answered, also one that was asked in another browser.
    await q.all(`delete from whose where user_id=$1`, [w.user_id])
    if (!yours) {
      await q.all(`update users set phone='deleted-' || id where id=$1`, [w.user_id])
    }
    return { user: await proven(q, w.phone, o), left: yours ? undefined : w.user_id, waits: back.length > 0 }
  })
  // Nobody is behind the old account, so its coming games don't wait for them.
  if (user.left) await leaveGames(db, { ...user.user, id: user.left })
  return { user: user.user, token: await startSession(db, user.user.id), waits: user.waits }
}
/** Takes somebody who won't come back out of the games that are still ahead. */
export async function leaveGames(db: Db, user: User) {
  const next = await db.all(`select m.id, m.host_id from matches m where m.status='open' and m.cup_id is null and m.starts_at > now() and (m.host_id=$1 or exists (select 1 from match_players where match_id=m.id and user_id=$1))`, [user.id])
  for (const m of next) await (m.host_id === user.id ? cancelMatch(db, user, m.id) : leave(db, user, m.id))
}

export async function startSession(db: Db, userId: number) {
  const token = secret()
  await db.all(`insert into sessions values ($1,$2,$3)`, [sha256(token), userId, new Date(Date.now() + 60 * 24 * 60 * MIN)])
  return token
}
/** Whoever is signed in. An ordinary session never has the rights of an admin: those come from core/admin-login.ts alone. `demo` is for the demo on somebody's own computer, where a button is the sign-in. */
export const sessionUser = async (db: Db, token: string, demo = false) => {
  const u = await db.one<User>(`select ${USER} from users where id = (select user_id from sessions where token_hash=$1 and expires_at > now() and (used_at is null or used_at > now() - interval '${QUIET} minutes'))`, [sha256(token)])
  return u && { ...u, is_admin: demo && u.is_admin }
}
/** Minutes without a press until somebody who is signed in at a shared counter is signed out there. */
export const QUIET = 30
/** A sign-in at a shared counter: `left` is the seconds until it ends, `arrived` that it is new here. Nothing for one anywhere else. `counter`: this browser is one, and from then on the sign-in is watched wherever it goes. Only a press starts the time again, never a page that brings itself up to date. */
export async function quietLeft(db: Db, token: string, i: { counter?: boolean; pressed?: boolean }) {
  const h = sha256(token), arrived = !!i.counter && !!(await db.one(`update sessions set used_at=now() where token_hash=$1 and used_at is null returning 1`, [h]))
  if (i.pressed && !arrived) await db.all(`update sessions set used_at=now() where token_hash=$1 and used_at > now() - interval '${QUIET} minutes'`, [h])
  const s = await db.one(`select ceil(extract(epoch from used_at + interval '${QUIET} minutes' - now()))::int n from sessions where token_hash=$1 and used_at is not null`, [h])
  return s && { left: Math.max(0, s.n as number), arrived }
}
/** What the cookie `counter` says of a browser: `2` is a counter that others share, `3` the same where somebody signed in since its desk was last seen, `1` a cashier's own phone. */
export const isShared = (counter?: string) => counter === '2' || counter === '3'
export const endSession = (db: Db, token: string) => db.all(`delete from sessions where token_hash=$1`, [sha256(token)])
export const isChecked = async (db: Db, id: number) => !!(await db.one(`select 1 from users where id=$1 and phone_checked_at is not null`, [id]))
export const userById = (db: Db, id: number) => db.one<User>(`select ${USER} from users where id=$1`, [id])

/** Change this when the privacy notice changes in a way people should agree to again. */
export const NOTICE = '2026-12-23'
export const agreed = (q: Q, userId: number, lang: string) => q.all(`insert into consents (user_id, version, lang) values ($1,$2,$3) on conflict do nothing`, [userId, NOTICE, lang])
export async function saveProfile(db: Db, user: User, input: { name: string; gender?: string; agree?: string; lang?: string }) {
  // Nobody has a name before they have agreed.
  if (!user.name && input.agree !== '1') throw new AppError('err_agree')
  const name = clip(input.name, 60)
  if (name.length < 2) throw new AppError('err_name')
  const gender = input.gender === 'woman' || input.gender === 'man' ? input.gender : null
  // Taking the answer back is free. Changing it, or giving another one later, waits for an admin.
  const free = !gender || gender === user.gender || !(await db.one(`select 1 from users where id=$1 and gender_set`, [user.id]))
  await db.all(`update users set name=$2, gender=case when $4 then $3 else gender end, gender_set=gender_set or $3::text is not null where id=$1`, [user.id, name, gender, free])
  if (!gender) await db.all(`delete from gender_requests where user_id=$1`, [user.id])
  if (!free) await db.all(`insert into gender_requests (user_id, wanted) values ($1,$2) on conflict (user_id) do update set wanted=excluded.wanted, created_at=now()`, [user.id, gender])
  if (!user.name) await agreed(db, user.id, input.lang ?? 'en')
  return { asked: !free }
}
export const genderAsked = async (db: Db, userId: number) => (await db.one(`select wanted from gender_requests where user_id=$1`, [userId]))?.wanted as 'woman' | 'man' | undefined
export const genderRequests = (db: Db) => db.all(`select r.user_id id, r.wanted, u.name, u.gender from gender_requests r join users u on u.id=r.user_id order by r.created_at`)
export async function decideGender(db: Db, admin: User, userId: number, yes: boolean) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  const r = await db.one(`delete from gender_requests where user_id=$1 returning wanted`, [userId])
  if (!r) throw new AppError('err_not_found', 404)
  if (!yes) return
  const u = (await db.one<User>(`update users set gender=$2 where id=$1 returning ${USER}`, [userId, r.wanted]))!
  // They are no longer who the coming women-only or men-only games are for.
  const who = r.wanted === 'man' ? 'women' : 'men', coming = `m.status='open' and m.starts_at > now() and m.cup_id is null and m.who=$2`
  for (const m of await db.all(`select m.id from matches m where m.host_id=$1 and ${coming}`, [userId, who])) await cancelMatch(db, u, m.id)
  for (const m of await db.all(`select m.id from matches m join match_players p on p.match_id=m.id and p.user_id=$1 where ${coming}`, [userId, who])) await leave(db, u, m.id)
  for (const m of await db.all(`select m.id from matches m join teams t on t.id=m.away_team_id and t.captain_id=$1 where ${coming}`, [userId, who])) await db.tx((q) => dropRival(q, m.id, userId))
  await db.tx((q) => leaveCupsFor(q, u, who))
  await db.all(`delete from tickets where user_id=$1 and who=$2`, [userId, who])
}
/** Padel players often hold a 0 to 7 level elsewhere. It sets ours, and gives ranked a closer first guess. */
export async function setLevel(db: Db, userId: number, sport: string, level: unknown, outside?: unknown) {
  if (!isSport(sport)) throw new AppError('err_sport')
  let held: number | null = null
  if (sport === 'padel' && outside != null && outside !== '') {
    held = Number(western(String(outside)).replace(',', '.'))
    if (!Number.isFinite(held) || held < 0 || held > 7) throw new AppError('err_outside')
    level = Math.min(5, Math.max(1, Math.round(held)))
  }
  await db.all(`insert into user_sports (user_id,sport,level,outside) values ($1,$2,$3,$4) on conflict (user_id, sport) do update set level=excluded.level, 
     outside=coalesce(excluded.outside, case when user_sports.level=excluded.level then user_sports.outside end)`,
    [userId, sport, intIn(level, 1, 5, 'err_level_needed'), held])
}
export const levels = (db: Db, userId: number) => db.all<{ sport: string; level: number; outside: number | null }>(`select sport, level, outside::float8 outside from user_sports where user_id=$1 order by sport`, [userId])
