/**
 * Calendar connections. Most booking software can publish a calendar link (iCal), so
 * this is the one connection that works with nearly all of it:
 *  - in: a link per court, whose events close that court here
 *  - out: one private link per venue, for Google Calendar or any other calendar
 */
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import ICAL from 'ical.js'
import ipaddr from 'ipaddr.js'
import type { Db } from '../db.ts'
import { AppError, DAY, secret, type User } from './base.ts'
import { readBusy } from './busy.ts'
import { record } from './history.ts'
import { requireStaff, type Court, type Venue } from './venues.ts'

const AHEAD = 60 * DAY, MAX_BYTES = 3_000_000
type Fetch = (url: string) => Promise<string>

/** Resolves a name and refuses it unless every address is on the public internet. */
const publicOnly = (host: string, _o: unknown, done: (e: Error | null, address?: any, family?: number) => void) => {
  lookup(host, { all: true }).then((ips) => {
    if (!ips.length || ips.some((a) => ipaddr.process(a.address).range() !== 'unicast')) throw new AppError('err_calendar_url')
    ;(_o as { all?: boolean }).all ? done(null, ips) : done(null, ips[0]!.address, ips[0]!.family)
  }).catch((e) => done(e instanceof AppError ? e : new AppError('err_calendar_url')))
}
const getOnce = (url: URL) => new Promise<{ next?: string; text?: string }>((ok, fail) => {
  const bad = () => fail(new AppError('err_calendar_fetch'))
  // The check runs inside the connection itself, so the address we approve is the address we reach.
  const r = request(url, { lookup: publicOnly as any, agent: false, signal: AbortSignal.timeout(10_000), headers: { accept: 'text/calendar', 'user-agent': 'calendar-sync' } }, (res) => {
    const code = res.statusCode ?? 0
    if (code >= 300 && code < 400 && res.headers.location) { res.destroy(); return ok({ next: res.headers.location }) }
    if (code !== 200) { res.destroy(); return bad() }
    const parts: Buffer[] = []
    let size = 0
    res.on('data', (d: Buffer) => { if ((size += d.length) > MAX_BYTES) { res.destroy(); bad() } else parts.push(d) })
    res.on('end', () => ok({ text: Buffer.concat(parts).toString('utf8') })).on('error', bad)
  })
  r.on('error', (e) => (e instanceof AppError ? fail(e) : bad())).end()
})
/** Fetches a link somebody typed in, without letting it reach machines inside our own network. */
export const fetchCalendar: Fetch = async (raw) => {
  let url = new URL(raw)
  for (let hop = 0; hop < 4; hop++) {
    const host = url.hostname.replace(/^\[|\]$/g, '')
    // A plain address skips the name lookup, so it is checked here.
    if (url.protocol !== 'https:' || url.username || url.port || (ipaddr.isValid(host) && ipaddr.process(host).range() !== 'unicast')) throw new AppError('err_calendar_url')
    const r = await getOnce(url)
    if (r.text !== undefined) return r.text
    url = new URL(r.next!, url)
  }
  throw new AppError('err_calendar_fetch')
}

/** Replaces what this court's calendar closed last time with what it says now. */
export async function syncCourt(db: Db, court: Pick<Court, 'id' | 'calendar_url'>, tz: string, get: Fetch = fetchCalendar) {
  const now = new Date()
  try {
    const text = await get(court.calendar_url!)
    let busy
    try { busy = await readBusy(text, now, new Date(now.getTime() + AHEAD), tz) } catch { throw new AppError('err_calendar_read') }
    const clashes = await db.tx(async (q) => {
      await q.one(`select id from courts where id=$1 for update`, [court.id])
      await q.all(`delete from bookings where court_id=$1 and source='calendar' and upper(during) > $2`, [court.id, now])
      let n = 0
      for (const b of busy) {
        const r = await q.one(
          `insert into bookings (court_id,during,kind,status,source,customer_name) select $1, tstzrange($2,$3), 'block','confirmed','calendar',''
            where not exists (select 1 from bookings where (court_id=$1 or court_id in (select other_id from court_ties where court_id=$1)) and during && tstzrange($2,$3) and status in ('pending','confirmed','completed','no_show')) returning id`, [court.id, b.start, b.end])
        if (!r) n++
      }
      await q.all(`update courts set calendar_synced_at=now(), calendar_error=null where id=$1`, [court.id])
      return n
    })
    return { closed: busy.length - clashes, clashes }
  } catch (e) {
    // Keep the last good closures: an unreachable calendar must not open a court that is taken.
    await db.all(`update courts set calendar_error=$2 where id=$1`, [court.id, e instanceof AppError ? e.key : 'err_calendar_fetch'])
    if (e instanceof AppError) throw e
    throw new AppError('err_calendar_fetch')
  }
}
export async function connectCalendar(db: Db, user: User, venue: Venue, courtId: number, url: string, get: Fetch = fetchCalendar) {
  await requireStaff(db, user, venue.id)
  const clean = url.trim().replace(/^webcal:/i, 'https:')
  const c = await db.one<Court>(`select * from courts where id=$1 and venue_id=$2`, [courtId, venue.id])
  if (!c) throw new AppError('err_not_found', 404)
  if (!clean) {
    await db.all(`update courts set calendar_url=null, calendar_synced_at=null, calendar_error=null where id=$1`, [courtId])
    await db.all(`delete from bookings where court_id=$1 and source='calendar' and upper(during) > now()`, [courtId])
    if (c.calendar_url) await record(db, venue.id, user, 'calendar_off', { court: c.name })
    return null
  }
  if (!/^https:\/\//.test(clean) || !URL.canParse(clean) || clean.length > 1000) throw new AppError('err_calendar_url')
  const r = await syncCourt(db, { id: courtId, calendar_url: clean }, venue.tz, get)
  await db.all(`update courts set calendar_url=$2 where id=$1`, [courtId, clean])
  if (c.calendar_url !== clean) await record(db, venue.id, user, 'calendar_on', { court: c.name })
  return r
}
export async function syncAll(db: Db, get: Fetch = fetchCalendar) {
  const due = await db.all(`select c.id, c.calendar_url, y.tz from courts c join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where c.calendar_url is not null and c.active and v.status <> 'hidden'`)
  for (const c of due) await syncCourt(db, c as any, c.tz, get).catch(() => {}) // The error is stored on the court for its owner to see.
}

export async function feedLink(db: Db, user: User, venue: Venue, renew = false, off = false) {
  await requireStaff(db, user, venue.id)
  if (off) {
    if (venue.feed_token) { await db.all(`update venues set feed_token=null where id=$1`, [venue.id]); await record(db, venue.id, user, 'feed_off') }
    return null
  }
  if (venue.feed_token && !renew) return venue.feed_token
  const token = secret(24)
  await db.all(`update venues set feed_token=$2 where id=$1`, [venue.id, token])
  await record(db, venue.id, user, 'feed')
  return token
}
/** One booking, for the customer's own calendar. */
export function bookingFile(b: { id: number; starts: Date; ends: Date; status: string }, title: string, place: string, link: string) {
  const cal = new ICAL.Component(['vcalendar', [], []]), e = new ICAL.Event(new ICAL.Component('vevent'))
  cal.updatePropertyWithValue('version', '2.0'); cal.updatePropertyWithValue('prodid', '-//Bookings//EN')
  e.uid = `guest-${b.id}@bookings`; e.summary = title; e.location = place; e.description = link
  e.startDate = ICAL.Time.fromJSDate(b.starts, true); e.endDate = ICAL.Time.fromJSDate(b.ends, true)
  e.component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true))
  cal.addSubcomponent(e.component)
  return cal.toString()
}
/** The lessons of one coach, for the calendar on their own phone. Names and courts, no numbers. */
export async function coachFeed(db: Db, coach: { id: number }, venue: Pick<Venue, 'name_en'>) {
  const rows = await db.all(`select b.id, lower(during) s, upper(during) e, b.status, b.customer_name, c.name court from bookings b join courts c on c.id=b.court_id where b.coach_id=$1 and b.status in ('pending','confirmed') and upper(during) > now() order by lower(during) limit 500`, [coach.id])
  const cal = new ICAL.Component(['vcalendar', [], []])
  cal.updatePropertyWithValue('version', '2.0'); cal.updatePropertyWithValue('prodid', '-//Bookings//EN')
  for (const r of rows) {
    const e = new ICAL.Event(new ICAL.Component('vevent'))
    e.uid = `lesson-${r.id}@bookings`; e.summary = `${r.customer_name}${r.status === 'pending' ? ' (not confirmed)' : ''}`; e.location = `${r.court}, ${venue.name_en}`
    e.startDate = ICAL.Time.fromJSDate(r.s, true); e.endDate = ICAL.Time.fromJSDate(r.e, true)
    e.component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true))
    cal.addSubcomponent(e.component)
  }
  return cal.toString()
}
/** Names are included but phone numbers are not, since calendars get shared around. */
export async function feed(db: Db, token: string) {
  const v = await db.one(`select id, name_en from venues where feed_token=$1 and status <> 'hidden'`, [token])
  if (!v) throw new AppError('err_not_found', 404)
  const rows = await db.all(`select b.id, lower(during) s, upper(during) e, b.kind, b.status, b.customer_name, c.name court from bookings b join courts c on c.id=b.court_id
    where c.venue_id=$1 and b.status in ('pending','confirmed','completed') and upper(during) > now() - interval '30 days' and b.source <> 'calendar' order by lower(during) limit 5000`, [v.id])
  const cal = new ICAL.Component(['vcalendar', [], []])
  cal.updatePropertyWithValue('version', '2.0'); cal.updatePropertyWithValue('prodid', '-//Bookings//EN'); cal.updatePropertyWithValue('x-wr-calname', v.name_en)
  for (const r of rows) {
    const e = new ICAL.Event(new ICAL.Component('vevent'))
    e.uid = `booking-${r.id}@bookings`
    e.summary = `${r.court}: ${r.kind === 'block' ? 'closed' : r.customer_name}${r.status === 'pending' ? ' (not confirmed)' : ''}`
    e.startDate = ICAL.Time.fromJSDate(r.s, true); e.endDate = ICAL.Time.fromJSDate(r.e, true)
    e.component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(), true))
    cal.addSubcomponent(e.component)
  }
  return cal.toString()
}
