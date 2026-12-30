import { createHash, randomBytes } from 'node:crypto'

/** An error the person can act on. `key` is looked up in the translations. */
export class AppError extends Error {
  constructor(public key: string, public status: 400 | 401 | 403 | 404 | 409 | 429 = 400) {
    super(key)
  }
}

export interface User {
  id: number
  phone: string
  name: string
  gender: 'woman' | 'man' | null
  lang: string
  city_id: number | null
  xp: number
  is_admin: boolean
  /** Set while an AI assistant is acting for this person, or when it is a front desk. */
  via?: 'assistant' | 'desk'
  /** Set for the front desk, which is nobody's account: the device, and the one venue it is for. Only core/desk.ts makes one. */
  desk?: { device: number; venue: number }
}

export const SPORTS = ['padel', 'soccer', 'pickleball', 'tennis', 'basketball', 'volleyball', 'rugby', 'squash', 'badminton', 'cricket'] as const
export type Sport = (typeof SPORTS)[number]
/** Usual number of players for a new game. */
export const DEFAULT_SPOTS: Record<Sport, number> = {
  padel: 4, soccer: 12, pickleball: 4, tennis: 2, basketball: 10, volleyball: 12, rugby: 14, squash: 2, badminton: 4, cricket: 22,
}
/** Half the court is still a game in these. The others need their whole court, because of the net or the walls. */
export const SPLITS: readonly string[] = ['soccer', 'basketball', 'rugby', 'cricket']
export const isSport = (s: unknown): s is Sport => SPORTS.includes(s as Sport)

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const secret = (bytes = 32) => randomBytes(bytes).toString('base64url')

/** Stores numbers as +<country><number>. A number typed the local way gets the city's dialling code. */
export function normalPhone(raw: string, dial = '962'): string {
  const western = raw.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  let p = western.replace(/[^\d+]/g, '').replace(/^00/, '+')
  if (!p.startsWith('+')) p = p.startsWith(dial) && p.length > 10 ? `+${p}` : `+${dial}${p.replace(/^0/, '')}`
  // Jordanian mobiles have one shape, so catch typing mistakes there. 0700 000 is what the practice venues use: it belongs to nobody.
  if (p.startsWith('+962') ? !/^\+962(7[789]\d{7}|700000\d{3}|[2-6]\d{7})$/.test(p) : !/^\+\d{9,15}$/.test(p)) throw new AppError('err_phone')
  return p
}

export interface Place { tz: string; currency: string }
export interface City extends Place { id: number; slug: string; name_en: string; name_ar: string | null; country: string; dial: string }
export const DAY = 86_400_000

export function isDate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
}
const clocks = new Map<string, Intl.DateTimeFormat>()
/** What the clock on the wall in `tz` reads at `d`, as if it were UTC. */
function wall(d: Date, tz: string): number {
  let f = clocks.get(tz)
  if (!f) clocks.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })))
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!)
}
/** The instants worked out so far. The same quarters of an hour are asked for again and again, for every court. */
const instants = new Map<string, number>()
/** The instant the clock in `tz` shows `min` minutes past midnight on `date`. Minutes past 1440 run into the next day. */
export function at(date: string, min: number, tz: string): Date {
  const key = `${tz} ${date} ${min}`, known = instants.get(key)
  if (known !== undefined) return new Date(known)
  if (!isDate(date)) throw new AppError('err_date')
  const want = Date.parse(date) + min * 60_000
  let t = want
  for (let i = 0; i < 2; i++) t += want - wall(new Date(t), tz) // Twice, because the first guess can land across a clock change.
  if (instants.size >= 20_000) instants.clear()
  instants.set(key, t)
  return new Date(t)
}
export const localDate = (d: Date, tz: string) => new Date(wall(d, tz)).toISOString().slice(0, 10)
export const today = (tz: string, now = new Date()) => localDate(now, tz)
export const localMin = (d: Date, tz: string) => { const l = new Date(wall(d, tz)); return l.getUTCHours() * 60 + l.getUTCMinutes() }
export const localTime = (d: Date, tz: string) => hhmm(localMin(d, tz))
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10)
export const weekday = (date: string) => new Date(date).getUTCDay()
/** The Sunday that starts the week. Streaks and quests run Sunday to Saturday. */
export const weekOf = (date: string) => addDays(date, -weekday(date))

export const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
/** Reads 24-hour times. Hours past 24 mean after midnight on the same playing day. */
export function parseTime(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim())
  if (!m || +m[1]! > 29 || +m[2]! > 59) throw new AppError('err_time')
  return +m[1]! * 60 + +m[2]!
}

const digits = (currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
/** 11250 minor is "11.25". */
export const major = (minor: number, currency: string) => String(minor / 10 ** digits(currency))
export const western = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.')
export function parseMoney(s: string | number, currency: string): number {
  // Arabic keyboards write ٢٠٫٥ for 20.5.
  const n = Number(typeof s === 'string' ? western(s) : s), out = Math.round(n * 10 ** digits(currency))
  if (String(s).trim() === '' || !Number.isFinite(n) || n < 0 || out > 1_000_000_000) throw new AppError('err_money')
  return out
}
/** A tidy amount to move a price by: about a twentieth of it, so 1 on 20 and 10 on 200. */
export function priceStep(minor: number, currency: string) {
  const unit = 10 ** digits(currency), aim = Math.max(1, minor / unit / 20)
  return unit * [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10_000].findLast((n) => n <= aim)!
}
/** A page of this site. Two slashes lead to another one, and browsers drop tabs and the like from a link, so nothing of that kind may stand in it. */
export const isPage = (s: unknown): s is string => typeof s === 'string' && /^\/(?![/\\])[^\s\\\x00-\x1f\x7f]*$/.test(s)
export const clip = (s: unknown, max: number) => String(s ?? '').trim().slice(0, max)
export const intIn = (v: unknown, lo: number, hi: number, key = 'err_input') => {
  const n = Number(typeof v === 'string' ? western(v) : v)
  if (v === '' || v == null || !Number.isInteger(n) || n < lo || n > hi) throw new AppError(key)
  return n
}

/** One plain address. Nothing in it can add a second reader, or a copy, when it goes into a `mailto:` link. */
export const isMail = (s: string) => /^[^\s@,;:?&%#"'<>\\]+@[^\s@,;:?&%#"'<>\\]+\.[^\s@,;:?&%#"'<>\\]+$/.test(s)
