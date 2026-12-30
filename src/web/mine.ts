/** The bookings made in this browser without an account. A cookie holds their private links, so the venue's page can lead back to them,
 * and whoever joins afterwards with the same number finds them in their account. */
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import * as B from '../core/bookings.ts'
import { addDays, localDate, localMin, type User } from '../core/base.ts'
import { poolPage } from '../core/pools.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'

const NAME = 'mine', MOST = 8, DAYS = 60
const tokens = (c: Context) => (getCookie(c, NAME) ?? '').split('.').filter((k) => /^[\w-]{10,64}$/.test(k))

export const keepBooking = (c: Context, token: string, secure: boolean) =>
  setCookie(c, NAME, [token, ...tokens(c).filter((k) => k !== token)].slice(0, MOST).join('.'), { path: '/', httpOnly: true, sameSite: 'Lax', secure, maxAge: DAYS * 86_400 })
/** For when another person takes over this browser. */
export const forgetBookings = (c: Context) => deleteCookie(c, NAME, { path: '/' })

/** A tester who goes on as another kind of user finds what they booked when they come back. */
export const carryBookings = (c: Context, secure: boolean) => { const kept = tokens(c); if (kept.length) setCookie(c, NAME, kept.join('.'), { path: '/', httpOnly: true, sameSite: 'Lax', secure, maxAge: DAYS * 86_400 }) }

/** While friends still pay, their page is the page of the booking. */
const paying = (b: B.Booking) => (b.pool && !b.pool.done ? poolPage(b.pool.token) : undefined)
export interface Own { b: B.Booking; to: string }
/** What somebody booked, the next one first: from their account, and from this browser. In an account only what was booked with its own number counts, because somebody else may have used the browser before. */
export async function ownBookings(db: Db, c: Context, user?: User): Promise<Own[]> {
  const guest = (await B.guestBookings(db, tokens(c))).filter((b) => !user || (!!user.phone && b.customer_phone === user.phone && b.user_id !== user.id))
  return [...(user ? await B.myBookings(db, user) : []).map((b) => ({ b, to: paying(b) ?? `/bookings/${b.id}` })), ...guest.map((b) => ({ b, to: paying(b) ?? B.pageOf(b) }))].sort((x, y) => +x.b.starts - +y.b.starts)
}
/** Whether a booking made without an account belongs to whoever is looking: it was made in this browser, or its private link was opened here, or it moved into their account. Everybody else only sees its page. */
export const ownsBooking = async (db: Db, c: Context, b: B.Booking, user?: User) => (!!user && b.user_id === user.id) || (await B.guestBookings(db, tokens(c))).some((k) => k.id === b.id)
/** The booking somebody opened to change it, when it is theirs and still can be changed. All courts that were booked in one go change together. */
export async function changing(db: Db, c: Context, id: string | undefined, v: V.Venue, user?: User) {
  const one = /^\d{1,15}$/.test(id ?? '') ? await B.getBooking(db, Number(id)) : undefined
  if (!one || one.venue_id !== v.id || !(await ownsBooking(db, c, one, user))) return
  const all = (await B.partyOf(db, one)).filter((k) => ['pending', 'confirmed'].includes(k.status)), b = all.find((k) => k.id === one.id) ?? all[0], page = user && one.user_id === user.id ? `/bookings/${one.id}` : B.pageOf(one)
  if (!b || !all.every((k) => B.canChange(k) && B.changesAlone(k, v))) return { page }
  // An hour after midnight belongs to the evening before, as on the day line.
  const court = (await V.courts(db, v.id)).find((k) => k.id === b.court_id), min = localMin(b.starts, b.tz), late = !!court && min < court.open_min && min + 1440 < court.close_min, day = localDate(b.starts, b.tz)
  return { page, change: { id: b.id, all, court: b.court_id, also: all.filter((k) => k !== b).map((k) => k.court_id), date: late ? addDays(day, -1) : day, start: late ? min + 1440 : min, minutes: (+b.ends - +b.starts) / 60_000, less: all.reduce((n, k) => n + B.takenOff(k), 0), /** What was added to it stays, at its price. */ items: all.reduce((n, k) => n + k.shop_minor, 0) } }
}
export type Changing = NonNullable<NonNullable<Awaited<ReturnType<typeof changing>>>['change']>
/** Courts booked in one go are one line. */
export const once = (list: Own[]) => list.filter((o, i) => !o.b.party || list.findIndex((k) => k.b.party === o.b.party && k.b.status === o.b.status) === i)
/** For whoever signs in where they booked without an account: what they booked here with their own number moves into it. */
export async function adoptBookings(db: Db, c: Context, user: User) {
  const ids = (await B.guestBookings(db, tokens(c))).map((b) => b.id)
  if (ids.length && user.phone) await B.giveTo(db, user, ids)
}
export const isNext = ({ b }: Own, now = new Date()) => b.ends > now && ['pending', 'confirmed'].includes(b.status)
