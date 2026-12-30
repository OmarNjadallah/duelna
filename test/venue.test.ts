import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, today, weekday, type City } from '../src/core/base.ts'
import * as A from '../src/core/accounts.ts'
import * as B from '../src/core/bookings.ts'
import { stopDesk } from '../src/core/desk.ts'
import { busyTimes, readBusy } from '../src/core/busy.ts'
import * as K from '../src/core/calendars.ts'
import * as M from '../src/core/matches.ts'
import * as G from '../src/core/open.ts'
import * as V from '../src/core/venues.ts'
import * as U from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { importVenues } from '../src/import.ts'
import { TZ, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

let db: Db, city: City
before(async () => { db = await freshDb(); city = await amman(db) })
after(() => db.close())

test('accounts: part payments, refunds, expenses, what is owed, and a safe export', async () => {
  const { venue, staff, court } = await liveVenue(db, 'money')
  const add = (name: string, start: number) => B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: start, minutes: 60, name })
  await add('=HYPERLINK("x")', 1200); await add('Late payer', 1260)
  const [a, b] = (await B.daySheet(db, staff, venue, tomorrow())).bookings
  await B.addPayment(db, staff, a!.id, 20_000, 'cash'); await B.addPayment(db, staff, a!.id, 10_000, 'cliq'); await B.addPayment(db, staff, a!.id, -5_000, 'cash')
  assert.equal(await code(B.addPayment(db, staff, a!.id, -99_000, 'cash')), 'err_refund')
  assert.equal(await code(B.addPayment(db, await person(db), a!.id, 1000, 'cash')), 'err_not_staff')
  await db.all(`update bookings set during = tstzrange(now() - interval '2 hours', now() - interval '1 hour') where id=$1`, [b!.id])
  await A.addExpense(db, staff, venue, { date: today(TZ), category: 'water', minor: 7_500, note: 'Tank, "big"' })
  assert.equal(await code(A.addExpense(db, staff, venue, { date: tomorrow(), category: 'water', minor: 1 })), 'err_date')
  const r = await A.month(db, staff, venue, today(TZ).slice(0, 7))
  assert.deepEqual([r.income, r.spent, r.left, r.byMethod], [25_000, 7_500, 17_500, { cash: 15_000, cliq: 10_000 }])
  assert.deepEqual(r.owed.map((o) => [o.customer_name, o.owed]), [['Late payer', 30_000]])
  const csv = A.toCsv([{ venue, r }])
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`) && csv.includes('"Tank, ""big"""') && csv.includes('-7.5'))
  assert.equal(await code(A.month(db, await person(db), venue, today(TZ).slice(0, 7))), 'err_not_staff')
})

test('the map gives every court its own place, and only staff can move one', async () => {
  const { venue, staff } = await liveVenue(db, 'map')
  for (const n of ['2', '3', '4']) await V.saveCourt(db, staff, venue.id, { name: `Court ${n}`, sport: 'soccer', open: '09:00', close: '23:00', price: '10' })
  const list = await V.courts(db, venue.id), boxes = [...V.layout(list).values()]
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
  await V.saveMap(db, staff, venue.id, [{ id: list[0]!.id, x: 3, y: 4, w: 5, h: 6 }])
  assert.deepEqual(V.layout(await V.courts(db, venue.id)).get(list[0]!.id), { x: 3, y: 4, w: 5, h: 6 })
  assert.equal(await code(V.saveMap(db, await person(db), venue.id, [])), 'err_not_staff')
  assert.equal(await code(V.saveMap(db, staff, venue.id, [{ id: list[0]!.id, x: 23, y: 0, w: 5, h: 5 }])), 'err_input')
})

test('a court made of smaller ones is drawn as the ground around them, wherever it was put before', async () => {
  const { venue, staff, court } = await liveVenue(db, 'big')
  const add = async (name: string, more = {}) => { await V.saveCourt(db, staff, venue.id, { name, sport: 'soccer', open: '09:00', close: '23:00', price: '10', ...more }); return (await V.courts(db, venue.id)).find((c) => c.name === name)! }
  const a = await add('Pitch A'), b = await add('Pitch B')
  // The parts lie far apart, with another court between them.
  await V.saveMap(db, staff, venue.id, [{ id: a.id, x: 0, y: 0, w: 6, h: 4 }, { id: court.id, x: 8, y: 0, w: 6, h: 4 }, { id: b.id, x: 16, y: 0, w: 6, h: 4 }])
  const big = await add('A big one', { parts: [a.id, b.id] }), list = await V.courts(db, venue.id), at = V.layout(list), out = V.places(list), inside = (o: V.Box, i: V.Box) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w + 1e-9 && i.y + i.h <= o.y + o.h + 1e-9
  const names = list.map((c) => c.name), n = names.indexOf('A big one'); assert.deepEqual(names.slice(n, n + 3), ['A big one', 'Pitch A', 'Pitch B'])
  for (const p of [a, b]) { assert.ok(inside(at.get(big.id)!, at.get(p.id)!)); assert.ok(inside(out.get(big.id)!, out.get(p.id)!)); assert.equal(out.get(p.id)!.on, big.id); assert.ok(out.get(p.id)!.y >= out.get(big.id)!.y + out.get(big.id)!.head! - 1e-9) }
  assert.deepEqual(at.get(court.id), { x: 8, y: 0, w: 6, h: 4 }); assert.ok(!inside(out.get(big.id)!, at.get(court.id)!))
  // Parts that lie together stay exactly where the venue put them.
  await V.saveMap(db, staff, venue.id, [{ id: a.id, x: 2, y: 6, w: 6, h: 4 }, { id: b.id, x: 9, y: 6, w: 6, h: 4 }])
  assert.deepEqual(V.layout(await V.courts(db, venue.id)).get(big.id), { x: 2, y: 6, w: 13, h: 4 })
})

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '')
const ics = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:x', ...events.flatMap((e) => ['BEGIN:VEVENT', 'DTSTAMP:20260101T000000Z', ...e.split('|'), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n')

test('a calendar from other software closes the court, repeats included, and keeps our bookings', async () => {
  const { venue, staff, court } = await liveVenue(db, 'cal')
  const u = await person(db)
  await B.book(db, u, { court_id: court.id, date: tomorrow(), start_min: 1320, minutes: 60, source: 'web' })
  const s = (min: number, d = 1) => stamp(at(addDays(today(TZ), d), min, TZ))
  const file = ics(
    `UID:1|DTSTART:${s(1080)}|DTEND:${s(1140)}|RRULE:FREQ=DAILY;COUNT=3`,
    `UID:2|DTSTART:${s(1110)}|DTEND:${s(1170)}`, // overlaps the first
    `UID:3|DTSTART:${s(1320)}|DTEND:${s(1380)}`, // our own booking is there
    `UID:4|DTSTART:${s(1200)}|DTEND:${s(1260)}|STATUS:CANCELLED`)
  assert.deepEqual(await K.connectCalendar(db, staff, venue, court.id, 'webcal://example.com/a.ics', async () => file), { closed: 3, clashes: 1 })
  const starts = async (d = 1) => (await B.availability(db, venue, addDays(today(TZ), d), 60))[0]!.slots.map((x) => x.start_min)
  const one = await starts(), two = await starts(2)
  assert.ok(!one.includes(1080) && !one.includes(1140) && one.includes(1170) && one.includes(1200) && !two.includes(1080) && two.includes(1140))
  // A calendar that stops answering must not reopen a taken court.
  await K.syncAll(db, async () => { throw new Error('down') })
  assert.deepEqual(await starts(), one)
  assert.ok((await V.courts(db, venue.id))[0]!.calendar_error)
  await K.syncAll(db, async () => ics())
  assert.ok((await starts()).includes(1080))
  assert.equal((await B.myBookings(db, u)).length, 1)
})

test('calendar links cannot reach inside our network', async () => {
  for (const url of ['http://example.com/a.ics', 'https://127.0.0.1/a', 'https://169.254.169.254/latest', 'https://[::1]/a', 'https://[::ffff:10.0.0.1]/', 'https://localhost/a', 'https://u:p@example.com/', 'https://example.com:8443/'])
    assert.equal(await code(K.fetchCalendar(url)), 'err_calendar_url', url)
})

test('the calendar we publish has the bookings and no phone numbers', async () => {
  const { venue, staff, court } = await liveVenue(db, 'feed')
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, name: 'Nadia', phone: '0791234567' })
  const token = (await K.feedLink(db, staff, venue))!, text = await K.feed(db, token)
  assert.ok(text.includes('Nadia') && !text.includes('791234567'))
  assert.equal(busyTimes(text, new Date(), new Date(Date.now() + 3 * 864e5), TZ).length, 1)
  await K.feedLink(db, staff, await V.getVenue(db, 'feed'), true)
  assert.equal(await code(K.feed(db, token)), 'err_not_found')
})

test('a venue that never joined can be named on a game, fixed, and taken down for good', async () => {
  const row = { id: 'far-club', name: 'Far Club', name_ar: 'نادي بعيد', area: 'Marj', sports: ['padel'], phones: ['+962790000000'] }
  await importVenues(db, [row])
  const u = await person(db), g = await M.createMatch(db, u, city, { sport: 'padel', date: tomorrow(), start_min: 1200, spots: 4, place: 'far club' })
  let m = (await M.getMatch(db, g)).match
  assert.deepEqual([m.place_slug, m.slug, m.host_booked], ['far-club', null, false])
  await M.changeMatch(db, u, g, { place: 'نادي بعيد', booked: true })
  assert.equal((await M.getMatch(db, g)).match.host_booked, true)
  assert.equal(await code(M.changeMatch(db, await person(db), g, {})), 'err_forbidden')
  const v = await V.getVenue(db, 'far-club')
  await V.reportVenue(db, v.id, 'Please remove us', '')
  const report = (await V.openReports(db))[0]!
  assert.equal(await code(V.closeReport(db, u, report.id, true)), 'err_forbidden')
  await V.closeReport(db, await person(db, 'Admin', { is_admin: true }), report.id, true)
  await importVenues(db, [row])
  assert.equal(await code(V.getVenue(db, 'far-club')), 'err_not_found')
  m = (await M.getMatch(db, g)).match
  assert.equal(m.place_slug, null)
})

test('a weekly open game fills a quiet hour, and gives the court back when it does not', async () => {
  const { venue, staff, court } = await liveVenue(db, 'open'), day = addDays(today(TZ), 3)
  const add = (o = {}) => G.addOpenHour(db, staff, venue, { court_id: court.id, weekday: weekday(day), start_min: 1200, minutes: 60, spots: 4, min_players: 2, ...o })
  assert.equal(await code(add({ min_players: 5 })), 'err_open_need')
  assert.equal(await code(G.addOpenHour(db, await person(db), venue, { court_id: court.id, weekday: 1, start_min: 1200, minutes: 60, spots: 4, min_players: 2 })), 'err_not_staff')
  await add()
  await Promise.all([G.runOpenHours(db), G.runOpenHours(db)])
  const games = await db.all(`select id, booking_id from matches where open_hour_id is not null`)
  assert.equal(games.length, 1)
  const g = games[0]!.id, a = await person(db), b = await person(db)
  const m = (await M.getMatch(db, g)).match
  assert.deepEqual([m.slug, m.by_venue, m.joined, M.free(m), m.share_minor], ['open', true, 0, 4, 7_500])
  const open = async () => (await B.availability(db, venue, day, 60))[0]!.slots.some((s) => s.start_min === 1200)
  assert.equal(await open(), false)
  await M.join(db, a, g, 3)
  // A day before, one person is not enough, so the court goes back on sale and the player is told.
  await db.all(`update matches set starts_at = now() + interval '20 hours' where id=$1`, [g])
  await G.runOpenHours(db)
  assert.equal(await open(), true)
  assert.deepEqual((await M.myMatches(db, a)).map((x) => x.status), ['cancelled'])
  await G.runOpenHours(db)
  assert.equal((await db.all(`select 1 from matches where open_hour_id is not null`)).length, 1)
  // With enough people it goes ahead, even if somebody drops out later.
  await db.all(`delete from matches where open_hour_id is not null`)
  await G.runOpenHours(db)
  const g2 = (await db.one(`select id from matches where open_hour_id is not null`))!.id
  await M.join(db, a, g2, 3); await M.join(db, b, g2, 3)
  await db.all(`update matches set starts_at = now() + interval '20 hours' where id=$1`, [g2])
  await G.runOpenHours(db); await M.leave(db, b, g2); await G.runOpenHours(db)
  assert.equal((await M.getMatch(db, g2)).match.status, 'open')
  const o = (await G.listOpenHours(db, venue.id))[0]!
  await G.endOpenHour(db, staff, venue, o.id)
  assert.equal((await M.getMatch(db, g2)).match.status, 'open')
  assert.equal((await G.listOpenHours(db, venue.id)).length, 0)
})

test('a front desk link of the old kind answers requests at its own venue only, until it is turned off', async () => {
  const { venue, staff, court } = await liveVenue(db, 'desk', false), other = await liveVenue(db, 'desk2', false)
  const u = await person(db), ask = (c: any) => B.book(db, u, { court_id: c.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  const mine = await ask(court), theirs = await ask(other.court)
  await db.all(`update venues set desk_token='old-kind-of-desk-link-2' where id=$1`, [venue.id])
  const token = (await V.getVenue(db, 'desk')).desk_token!
  assert.deepEqual((await B.deskRequests(db, token)).requests.map((r) => r.id), [mine.id])
  assert.equal(await code(B.deskAnswer(db, token, theirs.id, true)), 'err_status')
  await B.deskAnswer(db, token, mine.id, true)
  assert.equal((await B.getBooking(db, mine.id))!.status, 'confirmed')
  assert.equal(await code(B.deskAnswer(db, token, mine.id, false)), 'err_status')
  assert.equal(await code(stopDesk(db, u, venue)), 'err_not_staff')
  await stopDesk(db, staff, venue)
  assert.equal(await code(B.deskRequests(db, token)), 'err_not_found')
})

test('a weekly open game is made with open choices, and no day is chosen for the owner', async () => {
  const { venue, staff, court } = await liveVenue(db, 'weekly'), app = buildApp({ db, env: 'dev', signIn: 'demo', samples: false, baseUrl: 'http://localhost', adminPhones: [] }), cookie = `session=${await U.startSession(db, staff.id)}`
  const page = async () => (await (await app.request('http://localhost/manage/weekly/setup', { headers: { cookie } })).text()), form = (await page()).split('data-weekly')[1]!.split('</form>')[0]!
  assert.doesNotMatch(form, /<select/)
  assert.equal(form.match(/name="weekday"/g)!.length, 7)
  assert.doesNotMatch(form.match(/<input[^>]*name="weekday"[^>]*>/g)!.join(''), /checked/)
  const r = await app.request('http://localhost/manage/weekly/open', { method: 'POST', redirect: 'manual', headers: { cookie, origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ weekday: '2', time: '18:00', minutes: '90', court: String(court.id), spots: '4', need: '4', share: '', mode: 'casual' }) })
  assert.equal(r.status, 303)
  assert.match(await page(), /Tuesday 6:00/)
})

test('a combined court can bring its smaller courts, and be made of another combined one', async () => {
  const { staff, venue, court } = await liveVenue(db, 'combined'), all = async () => new Map((await V.courts(db, venue.id)).map((c) => [c.name, c]))
  const base = { sport: 'soccer', open: '15:00', close: '02:00', price: '60', peak_price: '80', peak_from: '17:00' }
  await V.saveCourt(db, staff, venue.id, { ...base, name: 'Full', parts: [], pieces: [{ name: 'Half A', price: '30', peak_price: '40' }, { name: ' ' }, { name: 'Half B', price: '35' }] })
  let c = await all(); const [full, a, b] = ['Full', 'Half A', 'Half B'].map((n) => c.get(n)!)
  assert.deepEqual(full!.parts, [a!.id, b!.id])
  assert.deepEqual([a!.sport, a!.open_min, a!.close_min, a!.price_minor, a!.peak_price_minor, a!.peak_from_min], ['soccer', 900, 1560, 30_000, 40_000, 1020])
  assert.equal(b!.peak_price_minor, null)
  // A combined court stands for its own smaller ones.
  await V.saveCourt(db, staff, venue.id, { ...base, name: 'Arena', parts: [full!.id], pieces: [{ name: 'Side', price: '20' }] })
  c = await all(); const arena = c.get('Arena')!, side = c.get('Side')!
  assert.deepEqual(arena.parts, [a!.id, b!.id, side.id]); assert.ok(c.get('Full')!.ties.includes(arena.id))
  const edit = (o: V.Court, more: object) => V.saveCourt(db, staff, venue.id, { ...base, id: String(o.id), name: o.name, ...more })
  // Not one court alone, not itself, and not the one it lies on.
  for (const parts of [[full!.id], [full!.id, a!.id]]) assert.equal(await code(V.saveCourt(db, staff, venue.id, { ...base, name: 'Twice', parts })), 'err_parts')
  assert.equal(await code(edit(full!, { parts: [arena.id, court.id] })), 'err_parts'); assert.equal(await code(edit(a!, { parts: [full!.id, court.id] })), 'err_parts')
  // Splitting a half further, or adding to it, reaches every court above it.
  await edit(a!, { parts: [], pieces: [{ name: 'Q1', price: '10' }, { name: 'Q2', price: '10' }] }); c = await all()
  const q = [c.get('Q1')!.id, c.get('Q2')!.id]
  assert.deepEqual(c.get('Full')!.parts, [b!.id, ...q].sort((m, n) => m - n)); assert.ok(q.every((n) => c.get('Arena')!.parts.includes(n))); assert.ok(!c.get('Arena')!.parts.includes(a!.id)); assert.ok(c.get('Half A')!.ties.includes(arena.id))
  assert.ok(!(await V.courts(db, venue.id)).some((o) => o.name === 'Twice'), 'a refused form leaves nothing behind')
  assert.equal(new Set(V.places(await V.courts(db, venue.id)).keys()).size, c.size)
})
