import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, weekday } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import { syncCourt } from '../src/core/calendars.ts'
import { history } from '../src/core/history.ts'
import { glance } from '../src/core/owner.ts'
import * as R from '../src/core/regulars.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const D = tomorrow(), group = { name: 'Thursday group', phone: '0795556677', minutes: 90, start_min: 1200 }

test('a weekly group changes, stops and carries on from one date', async () => {
  const { staff, venue, court } = await liveVenue(db, 'weeks')
  await B.addByVenue(db, staff, venue, { ...group, court_id: court.id, date: D, weeks: 4, price_minor: 40000 })
  const all = async () => R.regulars(db, staff, venue), one = async () => (await all())[0]!
  assert.equal(await code(R.regulars(db, await person(db), venue)), 'err_not_staff')
  let r = await one()
  assert.deepEqual([(await all()).length, r.coming.length, r.now.day, r.last.day, r.ends_soon], [1, 4, D, addDays(D, 21), false])
  // The third week is taken at the new time, so it stays. A new weekday is looked for in the same week, Sunday to Saturday.
  const to = addDays(D, 1), week = weekday(D) === 6 ? -6 : 1
  await B.addByVenue(db, staff, venue, { name: 'Other', court_id: court.id, date: addDays(D, 14 + week), start_min: 1260, minutes: 60 })
  const res = await R.changeFrom(db, staff, venue, r.series, { from: r.coming[1]!.id, weekday: weekday(to), court_id: court.id, start_min: 1260, minutes: 90, price_minor: 45000 })
  assert.equal(res.moved, 2)
  assert.deepEqual(res.clashes, [addDays(D, 14)])
  r = await one()
  assert.deepEqual(r.coming.map((b) => [b.day, b.price_minor]), [[D, 40000], [addDays(D, 7 + week), 45000], [addDays(D, 14), 40000], [addDays(D, 21 + week), 45000]])
  const other = await liveVenue(db, 'weeks2')
  assert.equal(await code(R.renew(db, other.staff, other.venue, r.series, 4)), 'err_not_found')
  assert.equal(await code(R.renew(db, staff, venue, r.series, 40)), 'err_input')
  const more = await R.renew(db, staff, venue, r.series, 4)
  assert.deepEqual([more.booked.length, (await one()).coming.length, (await one()).last.price_minor], [4, 8, 45000])
  await B.updateByVenue(db, staff, (await one()).coming[3]!.id, 'cancel_series')
  assert.equal((await one()).coming.length, 3)
  assert.ok((await history(db, staff, [venue.id], {})).list.some((e) => e.action === 'series_moved' && e.data.weeks === 2))
})

test('a group that plays after midnight keeps its day when it is moved or renewed', async () => {
  const { staff, venue, court } = await liveVenue(db, 'lateweeks')
  await B.addByVenue(db, staff, venue, { ...group, court_id: court.id, date: D, start_min: 0, minutes: 60, weeks: 2 })
  const [r] = await R.regulars(db, staff, venue)
  assert.equal(r!.now.day, D)
  await R.renew(db, staff, venue, r!.series, 1)
  const [s] = await R.regulars(db, staff, venue)
  assert.deepEqual([+s!.last.starts, s!.coming.length], [+at(addDays(D, 14), 1440, TZ), 3])
})

test('a month is paid in one press, once', async () => {
  const { staff, venue, court } = await liveVenue(db, 'months')
  await B.addByVenue(db, staff, venue, { ...group, court_id: court.id, date: D, weeks: 6, price_minor: 40000 })
  const [r] = await R.regulars(db, staff, venue), m = r!.owed[0]!
  assert.equal(r!.owed.reduce((n, o) => n + o.minor, 0), 240000)
  assert.equal(await code(R.payMonth(db, staff, venue, r!.series, m.month, 'cash', m.minor + 1)), 'err_sum_moved')
  // By card, the page first says what to type on the machine, and nothing is saved.
  const boss = `session=${await startSession(db, staff.id)}`, card = await app.request(`${BASE}/manage/months/regulars`, { method: 'POST', body: new URLSearchParams({ action: 'pay', by: 'card', series: r!.series, month: m.month, seen: String(m.minor) }), headers: { origin: BASE, cookie: boss } })
  const step = await (await app.request(BASE + card.headers.get('location')!, { headers: { cookie: boss } })).text()
  assert.match(step, /Did the card terminal approve it/); assert.match(step, /action="\/manage\/months\/regulars"/); assert.equal((await db.one(`select count(*)::int n from payments`))!.n, 0)
  assert.equal(await R.payMonth(db, staff, venue, r!.series, m.month, 'cliq', m.minor), m.n)
  assert.equal(await code(R.payMonth(db, staff, venue, r!.series, m.month, 'cliq', m.minor)), 'err_sum_moved')
  assert.equal((await db.one(`select sum(amount_minor)::int n from payments`))!.n, m.minor)
  const cookie = `session=${await startSession(db, staff.id)}`, get = async (p: string, lang = 'en') => { const res = await app.request(BASE + p, { headers: { cookie: `${cookie}; lang=${lang}` } }); assert.equal(res.status, 200); return res.text() }
  assert.match(await get('/manage/months?view=weekly'), /Thursday group/)
  assert.match(await get('/manage/months?view=weekly', 'ar'), /متكررة/)
  // The page it used to be, and the same view over all venues.
  assert.equal((await app.request(`${BASE}/manage/months/regulars`, { headers: { cookie } })).headers.get('location'), '/manage/months?view=weekly')
  assert.match(await get('/manage/months?weekly=1'), /<option value="8" selected/)
})

const split = async (slug: string) => {
  const { staff, venue, court } = await liveVenue(db, slug), make = (name: string, parts?: number[]) => V.saveCourt(db, staff, venue.id, { name, sport: 'padel', open: '16:00', close: '01:00', price: '20', parts })
  await make('Half B')
  const b = (await V.courts(db, venue.id)).find((c) => c.name === 'Half B')!
  await make('Full', [court.id, b.id])
  return { staff, venue, a: court, b, full: (await V.courts(db, venue.id)).find((c) => c.name === 'Full')!, make }
}
const web = (court_id: number, start_min: number) => ({ court_id, date: D, start_min, minutes: 60, source: 'web' as const })

test('a full pitch and its halves are never booked together', async () => {
  const { staff, venue, a, b, full, make } = await split('halves'), free = async (id: number, m: number) => (await B.availability(db, venue, D)).find((k) => k.court.id === id)!.slots.some((s) => s.start_min === m)
  assert.deepEqual([full.parts, full.ties], [[a.id, b.id], [a.id, b.id]])
  const half = await B.book(db, await person(db), web(a.id, 960))
  assert.deepEqual([await free(full.id, 960), await free(b.id, 960), await free(full.id, 1020)], [false, true, true])
  assert.equal(await code(B.book(db, await person(db), web(full.id, 960))), 'err_taken')
  await B.book(db, await person(db), web(b.id, 960))
  await B.book(db, await person(db), web(full.id, 1080))
  assert.equal(await code(B.addByVenue(db, staff, venue, { name: 'X', court_id: b.id, date: D, start_min: 1110, minutes: 60 })), 'err_taken')
  assert.equal(await code(B.moveBooking(db, staff, half.id, web(a.id, 1080))), 'err_taken')
  // Two people at once, one for a half and one for the whole.
  const both = await Promise.all([code(B.book(db, await person(db), web(a.id, 1260))), code(B.book(db, await person(db), web(full.id, 1260)))])
  assert.deepEqual(both.sort(), ['err_taken', 'ok'])
  // A cancelled half gives the whole back.
  await B.updateByVenue(db, staff, half.id, 'cancel')
  assert.equal(await free(full.id, 960), false)
  // A quarter list works: another whole over the same half clashes with the first.
  assert.equal(await make('Three', [b.id, a.id]), 0)
  const three = (await V.courts(db, venue.id)).find((c) => c.name === 'Three')!
  assert.ok(three.ties.includes(full.id))
  assert.equal(await code(make('Bad', [full.id, a.id])), 'err_parts')
  assert.equal(await code(make('Bad', [a.id])), 'err_parts')
  const other = await liveVenue(db, 'halves2')
  assert.equal(await code(make('Bad', [a.id, other.court.id])), 'err_not_found')
  const cookie = `session=${await startSession(db, staff.id)}`
  for (const p of [`/manage/halves?date=${D}`, '/manage/halves/setup', '/manage/history']) assert.equal((await app.request(BASE + p, { headers: { cookie } })).status, 200)
})

test('outside calendars respect the split, and hours are not counted twice', async () => {
  const { staff, venue, a, full } = await split('counted')
  await B.book(db, await person(db), web(full.id, 960))
  const z = (m: number) => at(D, m, TZ).toISOString().replace(/[-:]|\.\d+/g, ''), ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTAMP:${z(0)}\r\nDTSTART:${z(960)}\r\nDTEND:${z(1020)}\r\nEND:VEVENT\r\nEND:VCALENDAR`
  assert.deepEqual(await syncCourt(db, { id: a.id, calendar_url: 'https://x.example/a.ics' }, TZ, async () => ics), { closed: 0, clashes: 1 })
  assert.equal((await glance(db, staff, venue, at(tomorrow(), 240, TZ))).week.open_minutes, 7 * 2 * 540)
})
