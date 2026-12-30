/**
 * Proving a phone number by writing to us on WhatsApp. The page shows a message with a word in it; the person sends it from
 * their own WhatsApp, and we answer there with a link. The word alone proves nothing to the page that showed it, because
 * anybody could get somebody else to send it. Only what we answer does: the link signs in where it is opened, and its page
 * shows a code for the computer where it began.
 */
import { createHash } from 'node:crypto'
import type { Db } from '../db.ts'
import { AppError, normalPhone, secret, sha256 } from './base.ts'
import { countUp } from './visitors.ts'

/** What it is for: signing in, or a booking without an account. A proof for one is none for the other. */
export type Why = 'D' | 'B'
export const MINUTES = 10
const ABC = 'BCDFGHJKMNPQRSTVWXZ23456789', TRIES = 5
/** Each answer costs money, so nobody gets many, and neither do all together. */
const EACH = [[5, 60], [12, 24 * 60]] as const, DAY = 600, ALL = [[DAY, 24 * 60]] as const

/** The word for the message, from the key this browser keeps. */
export const wordOf = (key: string, why: Why) => { const s = [...createHash('sha256').update(`word:${why}:${key}`).digest().subarray(0, 7)].map((b) => ABC[b % ABC.length]).join(''); return `${why}${s.slice(0, 3)}-${s.slice(3)}` }
const WORD = new RegExp(`(?<![A-Z0-9-])[DB][${ABC}]{3}-[${ABC}]{4}(?![A-Z0-9-])`)
export const codeOf = (token: string) => String(parseInt(sha256(`code:${token}`).slice(0, 12), 16) % 1_000_000).padStart(6, '0')

// ---- The switches ----
/** `signIn`, `guests` and `managers` are the admin's switches. The last one only lets managers who are signed in confirm their own number, and signs nobody in. `number` is the one people write to, and `heard` says that a message from somebody has reached us there. */
export interface Switches { signIn: boolean; guests: boolean; managers: boolean; number?: string; heard: boolean }
const KEYS = { signIn: 'proof_sign_in', guests: 'proof_guests', managers: 'proof_managers' } as const
export type Switch = keyof typeof KEYS
/** `phoneId` is how WhatsApp numbers our number. With another one, what we knew about the last one says nothing. */
export async function switches(db: Db, phoneId?: string): Promise<Switches> {
  const all = new Map((await db.all<{ key: string; value: string }>(`select key, value from settings where key = any($1)`, [[...Object.values(KEYS), 'proof_number', 'proof_heard']])).map((r) => [r.key, r.value]))
  const [id, number] = (all.get('proof_number') ?? '').split(' ')
  return { signIn: all.get(KEYS.signIn) === 'on', guests: all.get(KEYS.guests) === 'on', managers: all.get(KEYS.managers) === 'on', number: phoneId && id === phoneId ? number : undefined, heard: !!phoneId && all.get('proof_heard') === phoneId }
}
const put = (db: Db, key: string, value: string) => db.all(`insert into settings values ($1,$2) on conflict (key) do update set value=excluded.value`, [key, value])
export const setSwitch = (db: Db, which: Switch, on: boolean) => put(db, KEYS[which], on ? 'on' : 'off')
export const setNumber = (db: Db, phoneId: string, number: string) => put(db, 'proof_number', `${phoneId} ${number.replace(/\D/g, '')}`)
export const setHeard = (db: Db, phoneId: string) => put(db, 'proof_heard', phoneId)

// ---- A message came in ----
export interface Came { /** Missing when WhatsApp hides the number of somebody who has a user name. */ from?: string; /** What it calls them instead. */ hidden?: string; text: string; id: string; at?: Date }
/** What to answer, if anything. `token` is missing when their number is hidden, which we can only tell them. */
export async function hearWord(db: Db, m: Came, o: { on: Switches; /** Outside production, the only numbers that are answered. */ only?: string[] }, now = new Date()): Promise<{ why: Why; phone?: string; token?: string; lang: 'en' | 'ar' } | undefined> {
  const word = WORD.exec(m.text.slice(0, 300).toUpperCase())?.[0], why = word?.[0] as Why | undefined
  if (!word || !why || !(why === 'D' ? o.on.signIn || o.on.managers : o.on.guests)) return
  // An old message that WhatsApp brings late: whoever wrote it is long gone.
  if (m.at && +m.at < +now - MINUTES * 60_000) return
  const lang = /\p{Script=Arabic}/u.test(m.text) ? 'ar' as const : 'en' as const
  // People whose number was proven before today have a share of their own, so strangers can't use up the answers they need to get in.
  const few = async (who: string) => { try { await countUp(db, 'proof', sha256(who), EACH, 'err_visitor'); await countUp(db, 'proof', await db.one(`select 1 from users where phone=$1 and phone_checked_at < now() - interval '1 day'`, [who]) ? 'known' : 'all', ALL, 'err_visitor'); return true } catch (e) { if (e instanceof AppError) return false; throw e } }
  if (!m.from) return m.hidden && (why === 'B' || o.on.signIn) && !o.only && await few(m.hidden) ? { why, lang } : undefined
  let phone: string
  try { phone = normalPhone(`+${m.from.replace(/\D/g, '')}`) } catch { return }
  if (o.only && !o.only.includes(phone)) return
  // Before people can sign in this way, only managers and admins who still have to confirm their number get an answer.
  if (why === 'D' && !o.on.signIn && !(await db.one(`select 1 from users u where u.phone=$1 and u.phone_checked_at is null and (u.is_admin or exists (select 1 from venue_staff where user_id=u.id))`, [phone]))) return
  if (await db.one(`select 1 from proofs where wamid=$1`, [m.id])) return
  if (!await few(phone)) return
  const token = secret(24)
  const made = await db.one(`insert into proofs (wamid, word, phone, token_hash, code_hash, expires_at) values ($1,$2,$3,$4,$5,$6) on conflict (wamid) do nothing returning id`, [m.id, word, phone, sha256(token), sha256(word + codeOf(token)), new Date(+now + MINUTES * 60_000)])
  return made && { why, phone, token, lang }
}

/** For the admin, once half of a day's answers are used in one of the two shares. */
export async function nearFull(db: Db) {
  const { n } = (await db.one<{ n: number }>(`select coalesce(max(n), 0)::int n from (select count(*) n from visitor_tries where kind='proof' and visitor in ('all','known') and at > now() - interval '1 day' group by visitor) k`))!
  return n >= DAY / 2 ? { n, m: DAY } : undefined
}

// ---- The answer comes back to us ----
export interface Proof { phone: string; word: string; why: Why }
const proof = (r?: { phone: string; word: string }): Proof | undefined => r && { phone: r.phone, word: r.word, why: r.word[0] as Why }
/** The link was opened. Looking uses nothing up, because the preview in a chat looks too. */
export const lookProof = async (db: Db, token: string) => proof(await db.one(`select phone, word from proofs where token_hash=$1 and used_at is null and attempts < ${TRIES} and expires_at > now()`, [sha256(token)]))
export const takeProof = async (db: Db, token: string) => proof(await db.one(`update proofs set used_at=now() where token_hash=$1 and used_at is null and attempts < ${TRIES} and expires_at > now() returning phone, word`, [sha256(token)]))
/** The code was typed where it began. Gives back the number it proves. */
export async function takeCode(db: Db, key: string | undefined, why: Why, typed: string) {
  if (!key) throw new AppError('err_code')
  const word = wordOf(key, why), code = typed.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '')
  // Counted before it is checked, so guesses at the same time can't get around the limit.
  const row = await db.one(`update proofs set attempts=attempts+1 where id=(select id from proofs where word=$1 and used_at is null and expires_at > now() order by id desc limit 1) and attempts < ${TRIES} returning id, code_hash`, [word])
  if (!row || row.code_hash !== sha256(word + code)) throw new AppError('err_code')
  const got = await db.one<{ phone: string }>(`update proofs set used_at=now() where id=$1 and used_at is null returning phone`, [row.id])
  if (!got) throw new AppError('err_code')
  return got.phone
}
/** The numbers are only needed for a few minutes. A question that took venues away stays until somebody answers the next one. */
export async function forgetProofs(db: Db) { for (const t of ['proofs', 'whose']) await db.all(`delete from ${t} where expires_at < now() - interval '1 day'${t === 'whose' ? ` and venues = '{}'` : ''}`) }
