/**
 * "Is this time free?" at a venue that hasn't joined. Somebody sends the link from their own WhatsApp, and whoever opens it at the venue answers there.
 * It is a question: nothing is booked, no time is blocked, and the answer proves nothing, because everybody who has the link can give it.
 * The link shows one request. It leads to the venue's page for joining and never into the venue.
 */
import { randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'
import { addDays, AppError, at, clip, isDate, isSport, today } from './base.ts'
import { hasJoined, type Venue } from './venues.ts'

export interface CourtRequest { id: number; token: string; slug: string; sport: string; starts: Date; ends: Date; name: string; answer: 'yes' | 'no' | null; note: string; answered_at: Date | null }
export const REQUEST_DAYS = 14, REQUEST_LONG = [60, 90, 120], FIRST = 420, LAST = 1410
/** So many a day for one venue, whoever asks. One visitor gets 6 of them (visitors.ts), so a few can't use it up. */
export const EACH = 200

export async function askVenue(db: Db, v: Venue, f: { sport?: string; day?: string; start?: string; long?: string; name?: string }) {
  if (v.status !== 'listed' || v.is_sample || !['yes', 'likely'].includes(v.public_booking) || await hasJoined(db, v.id)) throw new AppError('err_not_found', 404)
  const day = f.day ?? '', start = Number(f.start), long = Number(f.long), T = today(v.tz)
  if (!isSport(f.sport) || !v.sports.includes(f.sport)) throw new AppError('err_sport')
  if (!isDate(day) || day < T || day >= addDays(T, REQUEST_DAYS) || !Number.isInteger(start) || start < FIRST || start > LAST || start % 30 || !REQUEST_LONG.includes(long)) throw new AppError('err_input')
  const starts = at(day, start, v.tz), ends = new Date(+starts + long * 60_000)
  if (starts <= new Date()) throw new AppError('err_past')
  return db.tx(async (q) => {
    await q.all(`select pg_advisory_xact_lock(hashtext('court_requests'), $1)`, [v.id])
    if ((await q.one(`select count(*)::int n from court_requests where venue_id=$1 and created_at > now() - interval '1 day'`, [v.id]))!.n >= EACH) throw new AppError('err_visitor', 429)
    // Letters and digits only: a chat leaves a dash at the end of an address out of the link.
    const token = randomBytes(12).toString('hex')
    await q.all(`insert into court_requests (token, venue_id, sport, starts, ends, name) values ($1,$2,$3,$4,$5,$6)`, [token, v.id, f.sport, starts, ends, clip(f.name, 60)])
    return token
  })
}
export async function requestBy(db: Db, token: string) {
  const r = await db.one<CourtRequest>(`select r.*, v.slug from court_requests r join venues v on v.id=r.venue_id where r.token=$1`, [token])
  if (!r) throw new AppError('err_not_found', 404)
  return r
}
/** The answer can be changed until the time comes. */
export async function answerRequest(db: Db, token: string, answer: string | undefined, note?: string) {
  if (answer !== 'yes' && answer !== 'no') throw new AppError('err_input')
  if (!(await db.one(`update court_requests set answer=$2, note=$3, answered_at=now() where token=$1 and starts > now() returning id`, [token, answer, clip(note, 160)]))) throw new AppError('err_past')
}
/** A name is not kept longer than the question lives. */
export const forgetRequests = (db: Db) => db.all(`delete from court_requests where ends < now() - interval '7 days'`)
