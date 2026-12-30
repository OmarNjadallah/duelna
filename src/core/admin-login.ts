/** The way in for whoever runs the site: number, password and the code of an authenticator app, all at once.
 * An admin's session is its own thing. Nothing that opens an ordinary account can open it, and only a link made on the server sets the first password. */
import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import type { Db, Q } from '../db.ts'
import { openApp, sealApp } from './app-secret.ts'
import { AppError, normalPhone, secret, sha256, western, type User } from './base.ts'
import { countUp } from './visitors.ts'

const USER = 'u.id, u.phone, u.name, u.gender, u.lang, u.city_id, u.xp, u.is_admin'
/** A session ends when nobody used it for so many hours, and after so many days in any case. */
export const IDLE_HOURS = 12, MOST_DAYS = 7
/** How long a link for a new password works, in minutes. */
export const LINK_MIN = 15
export const RECOVERY = 10, MIN_LENGTH = 12
type What = 'link' | 'set' | 'in' | 'in_recovery' | 'wrong' | 'out' | 'out_all'
const note = (q: Q, userId: number, what: What) => q.all(`insert into admin_log (user_id, what) values ($1,$2)`, [userId, what])

// ---- The password ----
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 2 ** 20 }
/** Checking a password is slow on purpose, so only two run at once and a few wait. More than that would slow the whole site down. */
let running = 0
const queue: (() => void)[] = []
async function slow(password: string, salt: Buffer) {
  if (running >= 2) {
    if (queue.length >= 6) throw new AppError('err_admin_busy', 429)
    await new Promise<void>((go) => queue.push(go)) // Whoever finishes hands over their place.
  } else running++
  try {
    return await new Promise<Buffer>((done, fail) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, key) => (e ? fail(e) : done(key))))
  } finally { const next = queue.shift(); if (next) next(); else running-- }
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await slow(password, salt)).toString('base64')}`
}
/** Checked when there is no such admin, so the answer takes as long as for one that exists. */
const NOBODY = `${randomBytes(16).toString('base64')}.${randomBytes(32).toString('base64')}`
async function rightPassword(password: string, hash: string) {
  const [salt, key] = hash.split('.').map((s) => Buffer.from(s, 'base64')) as [Buffer, Buffer]
  return timingSafeEqual(await slow(password, salt), key)
}
const COMMON = /^(password|passwort|passw(or)?d|qwerty(uiop)?|qwertz|azerty|asdfgh(jkl)?|zxcvbnm?|admin(istrator)?|welcome|letmein|iloveyou|football|padel|duelna|changeme|secret|login|amman|jordan)+$/
/** Why a password will not do, as the name of the message, or nothing. */
export function weak(password: string, who: { name: string; phone: string }) {
  // The digits and signs people put at the end come off first, so that p@ssw0rd1234! is read as the word it is.
  const low = password.normalize('NFKC').toLowerCase(), letters = low.replace(/^[^\p{L}]+(?=.*\p{L})|(?<=\p{L}.*)[^\p{L}]+$/gu, '').replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/[^\p{L}]/gu, ''), plain = low.replace(/[^\p{L}]/gu, '')
  if ([...password].length < MIN_LENGTH) return 'err_pw_short'
  if (password.length > 200) return 'err_pw_long'
  // The next or the same character over and over, as in abcdefgh or 12345678, and one piece repeated.
  const steps = [...low].slice(1).map((c, i) => c.codePointAt(0)! - low.codePointAt(i)!), even = steps.filter((d, i) => Math.abs(d) <= 1 && (i === 0 || d === steps[i - 1])).length
  if (even > steps.length / 2 || /^(.{1,6}?)\1+.{0,5}$/u.test(low)) return 'err_pw_common'
  const names = who.name.toLowerCase().split(/\s+/).filter((n) => n.length > 2)
  // Only numbers and signs, a few characters again and again, or a word everybody tries first with something behind it.
  const left = [plain, letters].map((s) => names.reduce((a, n) => a.replaceAll(n, ''), s))
  if (!plain || new Set(low).size < 6 || left.some((s) => s.length < 3 || COMMON.test(s)) || low.replace(/\D/g, '').includes(who.phone.slice(-8))) return 'err_pw_common'
}

// ---- The app's codes (RFC 6238: SHA-1, six digits, half a minute) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', STEP = 30_000
const base32 = (b: Buffer) => [...b].map((x) => x.toString(2).padStart(8, '0')).join('').match(/.{5}/g)!.map((x) => B32[parseInt(x, 2)]).join('')
const raw = (s: string) => Buffer.from([...s].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g)!.map((x) => parseInt(x, 2)))
export function appCode(key: string, step: number) {
  const at = Buffer.alloc(8)
  at.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', raw(key)).update(at).digest(), o = h[19]! & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const stepNow = (now = Date.now()) => Math.floor(now / STEP)
/** The step a code belongs to: this one, the one before or the one after. Phones' clocks are a little off. */
const stepOf = (key: string, digits: string) => { const n = stepNow(); return [n, n - 1, n + 1].find((s) => timingSafeEqual(Buffer.from(sha256(appCode(key, s))), Buffer.from(sha256(digits)))) }
/** What the authenticator app reads from the picture. */
export const appUri = (key: string, name: string) => `otpauth://totp/${encodeURIComponent(name)}:admin?secret=${key}&issuer=${encodeURIComponent(name)}&algorithm=SHA1&digits=6&period=30`

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
const newRecovery = () => Array.from({ length: RECOVERY }, () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('').replace(/(.{4})(?=.)/g, '$1-'))
const recoveryHash = (userId: number, code: string) => sha256(`${userId}:${code.toLowerCase().replace(/[^a-z0-9]/g, '')}`)

// ---- A new password and app ----
/** Only the server makes one, or an admin who just typed the password and a code again. */
export async function newLink(q: Q, userId: number) {
  const token = secret(24)
  await q.all(`delete from admin_links where user_id=$1`, [userId])
  await q.all(`insert into admin_links (token_hash, user_id, app_secret, expires_at) select $1, id, $3, now() + $4::int * interval '1 minute' from users where id=$2 and is_admin`, [sha256(token), userId, sealApp(userId, base32(randomBytes(20))), LINK_MIN])
  await note(q, userId, 'link')
  return token
}
export interface Link { user_id: number; app_secret: string; name: string; phone: string; expires_at: Date }
/** Opening it changes nothing. */
export async function findLink(db: Q, token: string) {
  const l = await db.one<Link>(`select l.user_id, l.app_secret, l.expires_at, u.name, u.phone from admin_links l join users u on u.id=l.user_id where l.token_hash=$1 and l.expires_at > now() and u.is_admin`, [sha256(token)])
  const key = l && openApp(l.user_id, l.app_secret)
  if (!key) throw new AppError('err_admin_link', 404)
  return { ...l, app_secret: key }
}
/** Sets both, and ends everything from before: sessions, the old password, the old app and its recovery codes. It signs nobody in. */
export async function setKeys(db: Db, token: string, f: { password: string; again: string; code: string }) {
  const l = await findLink(db, token), bad = weak(f.password, l)
  if (bad) throw new AppError(bad)
  if (f.password !== f.again) throw new AppError('err_pw_again')
  const step = stepOf(l.app_secret, western(f.code).replace(/\D/g, ''))
  if (step === undefined) throw new AppError('err_app_code')
  const hash = await hashPassword(f.password), codes = newRecovery(), browser = secret(24)
  await db.tx(async (q) => {
    if (!(await q.one(`delete from admin_links where token_hash=$1 and expires_at > now() returning user_id`, [sha256(token)]))) throw new AppError('err_admin_link', 404)
    await q.all(`delete from admin_keys where user_id=$1`, [l.user_id]) // Sessions and recovery codes go with it.
    await q.all(`delete from admin_browsers where user_id=$1`, [l.user_id])
    await q.all(`insert into admin_keys (user_id, password_hash, app_secret, last_step) values ($1,$2,$3,$4)`, [l.user_id, hash, sealApp(l.user_id, l.app_secret), step])
    await q.all(`insert into admin_recovery (user_id, code_hash) select $1, unnest($2::text[])`, [l.user_id, codes.map((c) => recoveryHash(l.user_id, c))])
    await q.all(`insert into admin_browsers (token_hash, user_id) values ($1,$2)`, [sha256(browser), l.user_id])
    await note(q, l.user_id, 'set')
  })
  return { codes, browser, phone: l.phone }
}

// ---- Signing in ----
export interface Try { phone: string; password: string; code: string; /** What a browser that signed in before keeps. */ browser?: string; /** Which visitor this is, from visitorKey(). */ visitor?: string }
/** One answer for every mistake: it never says which of the three was wrong. */
async function prove(db: Db, f: Try, dial?: string) {
  let phone = ''
  try { phone = normalPhone(f.phone, dial) } catch { /* counts as a number nobody has */ }
  const known = f.browser ? await db.one<{ user_id: number }>(`select b.user_id from admin_browsers b join users u on u.id=b.user_id where b.token_hash=$1 and u.phone=$2`, [sha256(f.browser), phone]) : undefined
  // Counted before the slow part. A browser the admin used before has its own count, so tries from elsewhere never make it wait.
  if (known) await countUp(db, 'admin-known', sha256(f.browser!).slice(0, 32), [[10, 15]], 'err_admin_wait')
  else {
    if (f.visitor) await countUp(db, 'admin', f.visitor, [[10, 15]], 'err_admin_wait')
    await countUp(db, 'admin-number', sha256(`admin:${phone}`).slice(0, 32), [[20, 15]], 'err_admin_wait')
  }
  const key = await db.one<{ user_id: number; password_hash: string; app_secret: string }>(`select k.user_id, k.password_hash, k.app_secret from admin_keys k join users u on u.id=k.user_id where u.phone=$1 and u.is_admin`, [phone])
  const right = await rightPassword(f.password.slice(0, 200), key?.password_hash ?? NOBODY) && !!key
  const typed = western(f.code), digits = typed.replace(/\D/g, ''), opened = key && openApp(key.user_id, key.app_secret), found = stepOf(opened ?? 'A'.repeat(32), digits), app = /^[\d\s-]*$/.test(typed) && digits.length === 6
  // Without a secret there is no right code: the stand-in above is only there so that the answer takes as long.
  const step = opened ? found : undefined
  // The same steps whatever was wrong. With a wrong password they look for an account that does not exist.
  const userId = right ? key!.user_id : 0
  const ok = await db.tx(async (q) => {
    const same = await q.one(`select 1 from admin_keys where user_id=$1 and password_hash=$2 for update`, [userId, key?.password_hash ?? ''])
    // Taking the code and moving on from it is one step, so the same code cannot pass twice at the same moment.
    const hit = app ? await q.one(`update admin_keys set last_step=$2 where user_id=$1 and last_step < $2 returning user_id`, [userId, step ?? 0])
      : await q.one(`update admin_recovery set used_at=now() where user_id=$1 and code_hash=$2 and used_at is null returning user_id`, [userId, recoveryHash(userId, typed)])
    return !!same && !!hit && (!app || step !== undefined)
  })
  if (!ok) { await db.all(`insert into admin_log (user_id, what) select $1::bigint, 'wrong' where $1::bigint is not null`, [key?.user_id ?? null]); throw new AppError('err_admin_no') }
  return { userId: key!.user_id, app }
}
export async function signIn(db: Db, f: Try, dial?: string) {
  const { userId, app } = await prove(db, f, dial), token = secret(), browser = secret(24)
  const wrong = await db.tx(async (q) => {
    const { n } = (await q.one<{ n: number }>(`select count(*)::int n from admin_log where user_id=$1 and what='wrong' and id > coalesce((select max(id) from admin_log where user_id=$1 and what in ('in','in_recovery','set')), 0)`, [userId]))!
    await q.all(`insert into admin_sessions (token_hash, user_id) values ($1,$2)`, [sha256(token), userId])
    if (f.browser) await q.all(`delete from admin_browsers where token_hash=$1`, [sha256(f.browser)])
    await q.all(`delete from admin_browsers where token_hash in (select token_hash from admin_browsers where user_id=$1 order by created_at desc offset 9)`, [userId])
    await q.all(`insert into admin_browsers (token_hash, user_id) values ($1,$2)`, [sha256(browser), userId])
    await note(q, userId, app ? 'in' : 'in_recovery')
    return n
  })
  return { userId, token, browser, wrong }
}
/** An admin who is signed in types the password and a code again before anything about the sign-in changes. */
export async function changeLink(db: Db, admin: User, f: Omit<Try, 'phone'>) {
  const { userId } = await prove(db, { ...f, phone: admin.phone })
  if (userId !== admin.id) throw new AppError('err_admin_no')
  return db.tx((q) => newLink(q, admin.id))
}

/** Who is signed in as admin here. `use` is false when a page only wants to know, so it doesn't keep the session alive. */
export async function adminOf(db: Db, token?: string, use = true) {
  if (!token) return
  const hash = sha256(token), s = await db.one<User & { idle: boolean }>(`select ${USER}, s.seen_at < now() - interval '1 minute' idle from admin_sessions s join users u on u.id=s.user_id
    where s.token_hash=$1 and u.is_admin and s.seen_at > now() - $2::int * interval '1 hour' and s.created_at > now() - $3::int * interval '1 day'`, [hash, IDLE_HOURS, MOST_DAYS])
  if (!s) return
  const { idle, ...user } = s
  if (use && idle) await db.all(`update admin_sessions set seen_at=now() where token_hash=$1`, [hash])
  return user as User
}
export async function signOut(db: Db, token: string) {
  const s = await db.one<{ user_id: number }>(`delete from admin_sessions where token_hash=$1 returning user_id`, [sha256(token)])
  if (s) await note(db, s.user_id, 'out')
}
/** `keep` is the session asking, and `browser` what its browser is known by. */
export async function signOutOthers(db: Db, admin: User, keep: string, browser = '') {
  await db.all(`delete from admin_sessions where user_id=$1 and token_hash<>$2`, [admin.id, sha256(keep)])
  await db.all(`delete from admin_browsers where user_id=$1 and token_hash<>$2`, [admin.id, sha256(browser)])
  await note(db, admin.id, 'out_all')
}
export interface Safety { set_at: Date; codes: number; others: number; log: { at: Date; what: What }[]; /** Wrong tries in the last 30 days, apart, so that nobody can push a real sign-in off the list. */ wrong: number; last_wrong: Date | null }
export async function safety(db: Db, admin: User): Promise<Safety | undefined> {
  const k = await db.one<Omit<Safety, 'log'>>(`select k.set_at, (select count(*)::int from admin_log where user_id=k.user_id and what='wrong' and at > now() - interval '30 days') wrong, (select max(at) from admin_log where user_id=k.user_id and what='wrong') last_wrong, (select count(*)::int from admin_recovery where user_id=k.user_id and used_at is null) codes,
    (select count(*)::int - 1 from admin_sessions where user_id=k.user_id and seen_at > now() - $2::int * interval '1 hour' and created_at > now() - $3::int * interval '1 day') others from admin_keys k where k.user_id=$1`, [admin.id, IDLE_HOURS, MOST_DAYS])
  return k && { ...k, log: await db.all<{ at: Date; what: What }>(`select at, what from admin_log where user_id=$1 and what<>'wrong' order by id desc limit 12`, [admin.id]) }
}
export async function forgetAdmin(db: Db) {
  await db.all(`delete from admin_sessions where seen_at < now() - $1::int * interval '1 hour' or created_at < now() - $2::int * interval '1 day'`, [IDLE_HOURS, MOST_DAYS])
  await db.all(`delete from admin_links where expires_at < now()`)
  await db.all(`delete from admin_browsers where created_at < now() - interval '400 days'`)
  await db.all(`delete from admin_log where at < now() - interval '400 days'`)
}
