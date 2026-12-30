import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, weekday } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import { history } from '../src/core/history.ts'
import { createMatch, getMatch, join } from '../src/core/matches.ts'
import * as P from '../src/core/prices.ts'
import * as R from '../src/core/rules.ts'
import { dayNames } from '../src/web/i18n.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { TZ, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const slots = async (v: V.Venue, day: string) => (await B.availability(db, v, day))[0]?.slots ?? []
const web = (court: number, date: string, start_min: number) => ({ court_id: court, date, start_min, minutes: 60, source: 'web' as const })

test('a weekday can have its own hours and prices, and a period beats it', async () => {
  const { staff, venue, court } = await liveVenue(db, 'weekly'), D = tomorrow(), next = addDays(D, 7), after = addDays(D, 1), day = weekday(D)
  assert.equal(await code(R.addRule(db, await person(db), venue, { weekdays: [day], closed: true })), 'err_not_staff')
  assert.equal(await code(R.addRule(db, staff, venue, { weekdays: [day] })), 'err_rule_empty')
  assert.equal(await code(R.addRule(db, staff, venue, { closed: true })), 'err_days')
  assert.equal(await code(R.addRule(db, staff, venue, { from: after, to: D, closed: true })), 'err_period')
  await R.addRule(db, staff, venue, { weekdays: [day], open: '10:00', close: '20:00', price: '12' })
  let s = await slots(venue, D)
  assert.deepEqual([s[0]!.start_min, s.at(-1)!.start_min + 60], [600, 1200])
  assert.ok(s.every((k) => k.price_minor === 12000))
  assert.equal((await slots(venue, after))[0]!.start_min, 960)
  const player = await person(db)
  assert.equal((await B.book(db, player, web(court.id, D, 600))).price_minor, 12000)
  assert.equal(await code(B.book(db, player, web(court.id, after, 600))), 'err_closed')
  // Closed for a while: nothing to book, and the booking already made is counted, not touched.
  assert.equal(await R.addRule(db, staff, venue, { from: D, to: after, name: 'Repairs', closed: true }), 1)
  assert.deepEqual([(await slots(venue, D)).length, (await slots(venue, after)).length], [0, 0])
  assert.equal((await slots(venue, next))[0]!.start_min, 600)
  assert.equal(await code(R.addRule(db, staff, venue, { from: after, to: addDays(after, 3), open: '20:00', close: '02:00' })), 'err_rule_overlap')
  assert.equal((await B.daySheet(db, staff, venue, D)).bookings.length, 1)
  const rules = await R.listRules(db, venue)
  assert.deepEqual(rules.map((r) => [r.weekday, r.name, r.closed, r.all]), [[day, '', false, true], [null, 'Repairs', true, true]])
  const other = await liveVenue(db, 'nextdoor')
  assert.equal(await code(R.removeRule(db, other.staff, other.venue, rules[1]!.key)), 'err_not_found')
  await R.removeRule(db, staff, venue, rules[1]!.key)
  // A price for one day still wins, and is compared with that weekday's own price.
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 9000, peak_price_minor: null }], next)
  assert.equal((await slots(venue, next))[0]!.price_minor, 9000)
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 12000, peak_price_minor: null }], next)
  assert.equal((await db.all(`select 1 from price_periods where court_id=$1`, [court.id])).length, 0)
  await R.removeRule(db, staff, venue, (await R.listRules(db, venue))[0]!.key)
  assert.equal((await slots(venue, next))[0]!.start_min, 960)
  assert.deepEqual((await history(db, staff, [venue.id], {})).list.map((e) => e.action).filter((a) => a.startsWith('hours')), ['hours_off', 'hours_off', 'hours', 'hours'])
})

test('a late night during a period belongs to the day it started', async () => {
  const { staff, venue, court } = await liveVenue(db, 'nights'), D = tomorrow(), N = addDays(D, 1)
  await R.addRule(db, staff, venue, { from: D, to: D, name: 'Ramadan', open: '20:00', close: '03:00' })
  const s = await slots(venue, D)
  assert.deepEqual([s[0]!.start_min, s.at(-1)!.start_min + 60], [1200, 1620])
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: D, start_min: 60, minutes: 60, name: 'Late' })
  const seen = async (d: string) => (await B.daySheet(db, staff, venue, d)).bookings.map((b) => +b.starts)
  assert.deepEqual([await seen(D), await seen(N)], [[+at(D, 1500, TZ)], []])
})

test('the pages show the hours, and Google is told each day as it is', async () => {
  const { staff, venue } = await liveVenue(db, 'pages'), cookie = `session=${await startSession(db, staff.id)}`, D = tomorrow()
  const post = (path: string, body: URLSearchParams) => app.request(BASE + path, { method: 'POST', body, headers: { origin: BASE, cookie } })
  const form = new URLSearchParams({ closed: '1' }); for (const d of [weekday(D), weekday(addDays(D, 1))]) form.append('days', String(d))
  assert.equal((await post('/manage/pages/hours', form)).status, 303)
  for (const lang of ['en', 'ar']) assert.equal((await app.request(`${BASE}/manage/prices?venue=pages`, { headers: { cookie: `${cookie}; lang=${lang}` } })).status, 200)
  const html = await (await app.request(`${BASE}/manage/prices?venue=pages`, { headers: { cookie } })).text()
  assert.equal(html.match(/name="key"/g)!.length, 2)
  const row = html.slice(html.indexOf('id="hours"'), html.indexOf('</summary>', html.indexOf('id="hours"')))
  assert.match(row, /4:00.PM – 1:00.AM/); for (const d of [D, addDays(D, 1)]) assert.match(row, new RegExp(dayNames('en')[weekday(d)]!))
  assert.equal((await app.request(`${BASE}/manage/pages?date=${D}`, { headers: { cookie } })).status, 200)
  assert.equal((await app.request(`${BASE}/manage/history`, { headers: { cookie } })).status, 200)
  const page = await (await app.request(`${BASE}/venues/pages`)).text()
  assert.equal(page.match(/"dayOfWeek"/g)!.length, 5)
})

test('the venue moves a booking, the price stays, and the customer hears of it', async () => {
  const { staff, venue, court } = await liveVenue(db, 'mover'), D = tomorrow(), player = await person(db)
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '50' })
  const two = (await V.courts(db, venue.id)).find((c) => c.name === 'Court 2')!
  const b = await B.book(db, player, web(court.id, D, 960)), wall = await B.book(db, await person(db), web(court.id, D, 1140))
  const to = (o: object) => ({ court_id: court.id, date: D, start_min: 960, minutes: 60, ...o })
  assert.equal(await code(B.moveBooking(db, player, b.id, to({ start_min: 1200 }))), 'err_not_staff')
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ start_min: 1110 }))), 'err_taken')
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ court_id: two.id, price_minor: 50001 }))), 'err_price_up')
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ start_min: 1020, price_minor: 20001 }))), 'err_price_up')
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ court_id: (await liveVenue(db, 'elsewhere')).court.id }))), 'err_not_found')
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ date: addDays(D, -3) }))), 'err_past')
  // Another court alone does not open the way to a late cancellation.
  await B.moveBooking(db, staff, b.id, to({ court_id: two.id }))
  assert.equal((await B.getBooking(db, b.id))!.moved, false)
  await B.moveBooking(db, staff, b.id, to({ court_id: two.id, start_min: 0 }))
  const now = (await B.getBooking(db, b.id))!
  assert.deepEqual([+now.starts, now.court_id, now.price_minor, now.moved], [+at(D, 1440, TZ), two.id, 20000, true])
  await B.moveBooking(db, staff, b.id, to({ court_id: two.id, start_min: 1200, price_minor: 15000 }))
  const cheap = (await B.getBooking(db, b.id))!
  assert.deepEqual([cheap.price_minor, cheap.first_price_minor], [15000, 20000])
  assert.ok((await db.all(`select kind from alerts where user_id=$1`, [player.id])).some((a) => a.kind === 'book_moved'))
  const log = (await history(db, staff, [venue.id], { booking: b.id })).list.filter((e) => e.action === 'moved')
  assert.equal(log.length, 3)
  const cookie = `session=${await startSession(db, staff.id)}`
  assert.match(await (await app.request(`${BASE}/manage/history`, { headers: { cookie } })).text(), /booking moved/)
  assert.match(await (await app.request(`${BASE}/bookings/${b.id}`, { headers: { cookie: `session=${await startSession(db, player.id)}` } })).text(), /moved this booking/)
  await B.updateByVenue(db, staff, wall.id, 'cancel')
  assert.equal(await code(B.moveBooking(db, staff, wall.id, to({ start_min: 1320 }))), 'err_status')
})

test('a dearer court may cost the difference, and then the customer hears it and can cancel until it starts', async () => {
  const { staff, venue, court } = await liveVenue(db, 'dearer'), D = tomorrow(), player = await person(db)
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '50' })
  const two = (await V.courts(db, venue.id)).find((c) => c.name === 'Court 2')!, b = await B.book(db, player, web(court.id, D, 960)), get = async () => (await B.getBooking(db, b.id))!
  const to = (o: object) => ({ court_id: court.id, date: D, start_min: 960, minutes: 60, ...o }), late = (k: B.Booking) => new Date(+k.starts - 60_000)
  // What the venue took off stays off: 15 instead of 20, so 45 instead of 50 at most.
  await B.lowerPrice(db, staff, b.id, 15000)
  const p = await B.movedPrice(db, await get(), to({ court_id: two.id })); assert.deepEqual([p.price, p.usual, p.most], [15000, 50000, 45000])
  assert.equal(await code(B.moveBooking(db, staff, b.id, to({ court_id: two.id, price_minor: 45001 }))), 'err_price_up')
  assert.equal(B.canCancel(await get(), late(await get())), false)
  await B.moveBooking(db, staff, b.id, to({ court_id: two.id, price_minor: 45000 }))
  const now = await get(); assert.deepEqual([now.price_minor, now.moved, B.canCancel(now, late(now))], [45000, true, true])
  assert.deepEqual(await db.all(`select vars->>'from' a, vars->>'to' b from alerts where user_id=$1 and kind='book_moved'`, [player.id]), [{ a: '15000', b: '45000' }])
  // What it cost before stands beside the new price, on their page and in the message.
  assert.equal(await B.dearerThan(db, now), 15000)
  assert.match(await (await app.request(`${BASE}/bookings/${b.id}`, { headers: { cookie: `session=${await startSession(db, player.id)}` } })).text(), /now costs JOD.?45 instead of JOD.?15/)
  // The way back gives the difference back, and there and back again never adds up.
  for (let i = 0; i < 2; i++) {
    const back = await B.movedPrice(db, await get(), to({})); assert.deepEqual([back.price, back.most], [15000, 15000])
    assert.equal(await code(B.moveBooking(db, staff, b.id, to({ price_minor: 45000 }))), 'err_price_up')
    await B.moveBooking(db, staff, b.id, to({})); assert.equal((await get()).price_minor, 15000)
    assert.equal((await B.movedPrice(db, await get(), to({ court_id: two.id }))).most, 45000)
    assert.equal(await code(B.moveBooking(db, staff, b.id, to({ court_id: two.id, price_minor: 45001 }))), 'err_price_up')
    await B.moveBooking(db, staff, b.id, to({ court_id: two.id, price_minor: 45000 }))
  }
  // Another hour on the same court keeps the price. A lower price is a new agreement, and nothing is added to it here.
  await B.moveBooking(db, staff, b.id, to({ court_id: two.id, start_min: 1020 })); assert.equal((await get()).price_minor, 45000)
  assert.equal((await B.movedPrice(db, await get(), to({}))).price, 15000)
  await B.lowerPrice(db, staff, b.id, 10000); assert.deepEqual([(await B.movedPrice(db, await get(), to({}))).most, (await B.movedPrice(db, await get(), to({ court_id: two.id }))).most], [10000, 10000])
  // What the customer changes themselves is a new agreement too.
  await B.changeOwn(db, await get(), player, { court_id: two.id, date: D, start_min: 960, minutes: 60 }); const mine = (await get()).price_minor
  assert.equal((await B.movedPrice(db, await get(), to({}))).price, mine)
})

/** Two padel courts, 20 and 28 an hour, and a booking on one of them. */
async function pair(slug: string) {
  const { staff, venue, court } = await liveVenue(db, slug), D = tomorrow(), player = await person(db), padel = { sport: 'padel', open: '16:00', close: '01:00' }
  await V.saveCourt(db, staff, venue.id, { ...padel, id: court.id, name: 'Court 1', price: '20' }); await V.saveCourt(db, staff, venue.id, { ...padel, name: 'Court 2', price: '28' })
  const one = court.id, two = (await V.courts(db, venue.id)).find((c) => c.name === 'Court 2')!.id
  return { staff, player, D, one, two, start: async (at: number, price?: number) => {
    const { id } = await B.book(db, player, web(at, D, 960)); if (price) await B.lowerPrice(db, staff, id, price)
    const get = async () => (await B.getBooking(db, id))!, to = (c: number, o: object = {}) => ({ court_id: c, date: D, start_min: 960, minutes: 60, ...o })
    return { get, to, lower: (n: number) => B.lowerPrice(db, staff, id, n), move: (c: number, o: object = {}) => B.moveBooking(db, staff, id, to(c, o)), go: async (c: number, o: object = {}) => { await B.moveBooking(db, staff, id, to(c, o)); return (await get()).price_minor }, most: async (c: number, o: object = {}) => (await B.movedPrice(db, await get(), to(c, o))).most }
  } }
}

test('a price lowered on the cheaper court gets no difference added on the way back to the dearer one', async () => {
  const p = await pair('low-one'), b = await p.start(p.two, 15000)
  await b.go(p.one); await b.lower(14000); assert.equal(await b.most(p.two), 14000)
})

test('a price lowered on the dearer court stays that there, also after going back and forth', async () => {
  const p = await pair('low-two'), b = await p.start(p.one, 15000)
  assert.equal(await b.go(p.two, { price_minor: 23000 }), 23000); await b.lower(18000)
  assert.equal(await b.go(p.one), 15000); assert.equal(await b.most(p.two), 18000)
})

test('what the venue took off is still off when the customer changes a booking that was moved and moved back', async () => {
  const p = await pair('off'), b = await p.start(p.one, 15000)
  await b.go(p.two, { price_minor: 23000 }); await b.go(p.one)
  await B.changeOwn(db, await b.get(), p.player, { court_id: p.one, date: p.D, start_min: 1260, minutes: 60 }); assert.equal((await b.get()).price_minor, 15000)
})

test('a price typed for another length is gone again with that length', async () => {
  const p = await pair('typed'), b = await p.start(p.one)
  await b.go(p.one, { minutes: 90, price_minor: 30000 })
  assert.equal(await code(b.move(p.one, { minutes: 60, price_minor: 25000 })), 'err_price_up')
})

test('after another length the usual price is the limit on every court', async () => {
  const p = await pair('length'), b = await p.start(p.one)
  assert.equal(await b.go(p.two, { minutes: 90 }), 42000); assert.equal(await b.go(p.one, { minutes: 90 }), 30000)
})

test('a guest is told on WhatsApp, and may cancel a moved booking until it starts', async () => {
  const { staff, venue, court } = await liveVenue(db, 'gmove'), D = tomorrow()
  const b = await B.book(db, { guest: true, name: 'Rami Guest', phone: '0791119988', lang: 'ar' }, { ...web(court.id, D, 960), channel: 'instagram' })
  await B.updateByVenue(db, staff, b.id, 'confirm')
  await B.moveBooking(db, staff, b.id, { court_id: court.id, date: D, start_min: 1200, minutes: 90 })
  const g = (await B.guestsToTell(db, staff, venue)).find((k) => k.id === b.id)!
  assert.equal(g.tell, 'moved')
  // Two hours before, inside the venue's six-hour rule.
  assert.equal(B.canCancel((await B.getBooking(db, b.id))!, new Date(+at(D, 1200, TZ) - 7_200_000)), true)
})

test('players in a game are told when the venue moves its booking', async () => {
  const { staff, court } = await liveVenue(db, 'gamemove'), D = tomorrow(), host = await person(db, 'Host'), mate = await person(db, 'Mate')
  const b = await B.book(db, host, web(court.id, D, 960))
  const m = await createMatch(db, host, await amman(db), { booking_id: b.id, sport: 'padel', kind: 'casual', mode: 'casual', spots: 4 })
  const mid = typeof m === 'number' ? m : (m as any).id
  await join(db, mate, mid, 3)
  await B.moveBooking(db, staff, b.id, { court_id: court.id, date: D, start_min: 1200, minutes: 60 })
  assert.equal(+(await getMatch(db, mid)).match.starts_at, +at(D, 1200, TZ))
  assert.ok((await db.all(`select kind from alerts where user_id=$1`, [mate.id])).some((a) => a.kind === 'shifted'))
})

test('a period can be told to customers: a notice before and during it, and only when the venue says so', async () => {
  const { staff, venue } = await liveVenue(db, 'tells'), D = tomorrow(), cookie = `session=${await startSession(db, staff.id)}`
  const post = (path: string, body: Record<string, string>, who = cookie) => app.request(BASE + path, { method: 'POST', body: new URLSearchParams(body), headers: { origin: BASE, cookie: who } })
  const seen = async (lang = 'en') => (await (await app.request(`${BASE}/b/tells`, { headers: { cookie: `lang=${lang}` } })).text()).match(/class="pnote"[\s\S]*?<\/ul>/)?.[0]
  const r = await post('/manage/tells/hours', { from: D, to: addDays(D, 5), name: '<i>Ramadan', open: '20:00', close: '02:00', tell: '1' })
  assert.equal(r.headers.get('location'), '/manage/tells/setup?open=period#period')
  assert.match((await seen())!, /&lt;i&gt;Ramadan: open 8:00/); assert.match((await seen('ar'))!, /Ramadan/)
  const [rule] = await R.listRules(db, venue), outsider = await person(db); assert.equal(rule!.tell, true)
  await post('/manage/tells/hours/tell', { key: rule!.key, on: '0' }, `session=${await startSession(db, outsider.id)}`); assert.ok(await seen(), 'only the venue can turn it off')
  await post('/manage/tells/hours/tell', { key: rule!.key, on: '0' }); assert.equal(await seen(), undefined)
  await post('/manage/tells/hours/tell', { key: rule!.key, on: '1' }); assert.ok(await seen())
  assert.deepEqual((await history(db, staff, [venue.id], {})).list.slice(0, 2).map((e) => e.action), ['hours_told', 'hours_untold'])
  assert.deepEqual((await R.notices(db, venue, addDays(D, -1))).length, 0, 'not yet, when nobody can book that day')
  await R.removeRule(db, staff, venue, rule!.key); assert.equal(await seen(), undefined)
})

test('normal hours are set for all courts at once, and other hours for a day keep its price', async () => {
  const { staff, venue, court } = await liveVenue(db, 'normal'), D = tomorrow(), day = weekday(D)
  assert.equal(await code(R.setHours(db, await person(db), venue, [{ id: court.id, open: '10:00', close: '22:00' }])), 'err_not_staff')
  const other = await liveVenue(db, 'notmine'); assert.notEqual(await code(R.setHours(db, staff, venue, [{ id: other.court.id, open: '10:00', close: '11:00' }])), 'nothing')
  assert.notEqual((await V.courts(db, other.venue.id))[0]!.open_min, 600)
  await R.setHours(db, staff, venue, [{ id: court.id, open: '10:00', close: '22:00' }])
  const s = await slots(venue, D); assert.deepEqual([s[0]!.start_min, s.at(-1)!.start_min + 60], [600, 1320])
  await R.addRule(db, staff, venue, { weekdays: [day], price: '12' })
  await R.addRule(db, staff, venue, { weekdays: [day], open: '12:00', close: '20:00', keep_price: true })
  const k = await slots(venue, D); assert.deepEqual([k[0]!.start_min, k[0]!.price_minor], [720, 12000])
})

test('a court that never closes sells every hour, also over midnight, but not into a day that is closed', async () => {
  const { staff, venue, court } = await liveVenue(db, 'nonstop'), boss = `session=${await startSession(db, staff.id)}`, D = tomorrow(), next = addDays(D, 1)
  const post = (path: string, form: Record<string, string>) => app.request(BASE + path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: BASE, cookie: boss } })
  await post('/manage/nonstop/hours/normal', { [`around${court.id}`]: '1', [`open${court.id}`]: '16:00', [`close${court.id}`]: '01:00' })
  const now = (await V.courts(db, venue.id))[0]!
  assert.ok(V.nonstop(now)); assert.match(await (await app.request(`${BASE}/manage/nonstop/setup`, { headers: { cookie: boss } })).text(), /Open 24 hours/)
  const s = await slots(venue, D); assert.deepEqual([s[0]!.start_min, s.at(-1)!.start_min], [0, 1410])
  const player = await person(db)
  await B.book(db, player, web(court.id, D, 1410))
  assert.equal(await code(B.book(db, player, web(court.id, next, 0))), 'err_taken')
  // Both days show it, and it is counted once.
  const sheets = [await B.daySheet(db, staff, venue, D), await B.daySheet(db, staff, venue, next)]
  assert.deepEqual(sheets.map((d) => [d.bookings.length, d.early.length, d.totals.count]), [[1, 0, 1], [0, 1, 0]])
  const seen = await (await app.request(`${BASE}/manage/nonstop?date=${next}&whole=1`, { headers: { cookie: boss } })).text(), grid = seen.slice(seen.indexOf('class="board'))
  assert.match(grid, /class="bk confirmed[^"]*"[^>]*grid-area:2\/2\/3/); assert.doesNotMatch(grid, /data-move/)
  const shut = addDays(D, 5); await R.addRule(db, staff, venue, { from: shut, to: shut, name: 'Repairs', closed: true })
  assert.equal((await slots(venue, addDays(shut, -1))).at(-1)!.start_min, 1380)
  assert.equal(await code(B.book(db, player, web(court.id, addDays(shut, -1), 1410))), 'err_closed')
})

test('settings for all venues are saved at each of them, only where this person works, and a venue that refuses is named', async () => {
  const a = await liveVenue(db, 'all-a'), b = await liveVenue(db, 'all-b'), c = await liveVenue(db, 'all-c'), boss = `session=${await startSession(db, a.staff.id)}`
  await db.all(`insert into venue_staff (venue_id, user_id) values ($1,$2)`, [b.venue.id, a.staff.id])
  const post = (what: string, form: Record<string, string>) => app.request(`${BASE}/manage/settings/${what}`, { method: 'POST', body: new URLSearchParams(form), headers: { origin: BASE, cookie: boss } })
  const each = async <T,>(f: (v: V.Venue) => T) => Promise.all(['all-a', 'all-b', 'all-c'].map(async (s) => f(await V.getVenue(db, s))))
  await post('rules', { confirm: 'me', hold: '90', cancel_hours: '12' })
  assert.deepEqual(await each((v) => [v.auto_confirm, v.hold_minutes, v.cancel_hours]), [[false, 90, 12], [false, 90, 12], [true, 60, 6]])
  await post('remind', { on: '1', hours: '1' }); assert.deepEqual(await each((v) => v.remind_auto), [true, true, false])
  await post('period', { from: addDays(tomorrow(), 9), to: addDays(tomorrow(), 12), name: 'Holiday', closed: '1' })
  assert.deepEqual(await Promise.all([a, b, c].map(async (x) => (await slots(x.venue, addDays(tomorrow(), 10))).length > 0)), [false, false, true])
  // The second venue already says where to send money, the first doesn't.
  await db.all(`update venues set pay_to='CliQ: club' where id=$1`, [b.venue.id])
  const r = await post('deposit', { deposit: '20' }); assert.match(decodeURIComponent(r.headers.get('set-cookie')!), /s_not_at.*Club all-a/)
  assert.deepEqual(await each((v) => v.deposit_percent), [0, 20, 0])
  // Only the ticked venues change, an empty place to pay leaves each venue its own, and nobody reaches a venue that is not theirs.
  await post('tax', { pick: '1', venue: 'all-b', tax: '16' }); assert.deepEqual(await each((v) => v.tax_percent), [0, 16, 0])
  await post('deposit', { pick: '1', venue: 'all-b', deposit: '30', pay_to: '' }); assert.deepEqual(await each((v) => [v.deposit_percent, v.pay_to]), [[0, ''], [30, 'CliQ: club'], [0, '']])
  for (const f of [{ pick: '1', tax: '5' }, { pick: '1', venue: 'all-c', tax: '5' }]) assert.match(decodeURIComponent((await post('tax', f as Record<string, string>)).headers.get('set-cookie')!), /gd_no_venue/)
  assert.deepEqual(await each((v) => v.tax_percent), [0, 16, 0])
  // What differs is left as it is until somebody chooses.
  const page = await (await app.request(`${BASE}/manage/settings?open=rules`, { headers: { cookie: boss } })).text()
  assert.match(page, /data-guide="rules"/); assert.match(page, /name="venue" value="all-b" checked/); assert.doesNotMatch(page, /value="all-c"/)
})

test('a venue that takes no bookings says so where its free hours are, with the button that opens it', async () => {
  const { staff, venue } = await liveVenue(db, 'paused'), boss = `session=${await startSession(db, staff.id)}`, see = async () => { const html = await (await app.request(`${BASE}/manage/home?venue=paused`, { headers: { cookie: boss } })).text(); return html.slice(html.indexOf('todaybox'), html.indexOf('</section>', html.indexOf('todaybox'))) }
  assert.doesNotMatch(await see(), /can’t book now/)
  await db.all(`update venues set status='listed' where id=$1`, [venue.id])
  const off = await see(); assert.match(off, /Customers can’t book now/); assert.match(off, /action="\/manage\/paused\/live"/); assert.doesNotMatch(off, /offers\?about|when=today/)
})

test('an opening time of one minute past counts as the full hour, so courts are free together', async () => {
  const { hours } = await import('../src/core/venues.ts')
  assert.deepEqual([hours('00:01', '00:00'), hours('00:00', '23:59'), hours('08:15', '23:45'), hours('16:00', '02:00'), hours('23:59', '06:00')], [[0, 1440], [0, 1440], [495, 1425], [960, 1560], [0, 360]])
})

test('hours pulled on the prices page hold for their days only, and go back in one press', async () => {
  const { staff, venue, court } = await liveVenue(db, 'pulled'), D = tomorrow(), next = addDays(D, 1), boss = `session=${await startSession(db, staff.id)}`
  await db.all(`update courts set open_min=900, close_min=1560, price_minor=20000, peak_price_minor=30000, peak_from_min=1020 where id=$1`, [court.id])
  const ends = async (day: string) => { const s = await slots(venue, day); return [s[0]?.start_min, s.at(-1)!.start_min + 60] }, cost = async (day: string, m: number) => (await slots(venue, day)).find((s) => s.start_min === m)?.price_minor
  assert.deepEqual([await ends(D), await cost(D, 1020)], [[900, 1560], 30000])
  const kept = await B.book(db, await person(db, 'Late'), web(court.id, D, 1500))
  // The form sends what was pulled and what was there before, for one day.
  const post = (f: Record<string, string>) => app.request(`${BASE}/manage/prices`, { method: 'POST', body: new URLSearchParams({ venue: 'pulled', ...f }), headers: { origin: BASE, cookie: boss } })
  const k = court.id, r = await post({ from: D, to: D, [`o${k}`]: '780', [`o${k}_was`]: '900', [`c${k}`]: '1440', [`c${k}_was`]: '1560', [`v${k}`]: '1080', [`v${k}_was`]: '1020' })
  assert.equal(r.status, 303)
  assert.deepEqual([await ends(D), await cost(D, 1020), await cost(D, 1080)], [[780, 1440], 20000, 30000])
  assert.deepEqual([await ends(next), await cost(next, 1020)], [[900, 1560], 30000])
  assert.equal((await db.one(`select status from bookings where id=$1`, [kept.id]))!.status, kept.status)
  const page = await (await app.request(`${BASE}/manage/prices?venue=pulled&when=${D}`, { headers: { cookie: boss } })).text()
  assert.match(page, /open <b>.*1\sPM.*12\sAM.*instead of/)
  // Only what is touched changes, and the one saved last counts.
  assert.deepEqual(await R.setDayHours(db, staff, venue, [{ id: k, close: 1620 }], D, next), { changed: 1, outside: 0 })
  assert.deepEqual([await ends(D), await ends(next)], [[780, 1620], [900, 1620]])
  for (const bad of [{ open: 1620 }, { close: 1900 }, { evening: 60 }, { open: 787 }]) assert.equal(await code(R.setDayHours(db, staff, venue, [{ id: k, ...bad }], D, D)), 'err_hours')
  assert.equal(await code(R.setDayHours(db, await person(db), venue, [{ id: k, open: 600 }], D, D)), 'err_not_staff')
  const end = (from: string, to: string) => app.request(`${BASE}/manage/end-prices`, { method: 'POST', body: new URLSearchParams({ venue: 'pulled', from, to }), headers: { origin: BASE, cookie: boss } })
  assert.equal((await end(D, D)).status, 303); assert.equal((await end(D, next)).status, 303)
  assert.deepEqual([await ends(D), await cost(D, 1020), await R.ownHours(db, venue)], [[900, 1500], 30000, []]) // The last hour is the one that was booked.
  // From now on: the court itself changes, and a day the venue is closed stays closed.
  await post({ when: 'always', [`c${k}`]: '1500', [`c${k}_was`]: '1560', [`v${k}`]: '1110', [`v${k}_was`]: '1020' })
  const c = (await V.courts(db, venue.id))[0]!
  assert.deepEqual([c.open_min, c.close_min, c.peak_from_min], [900, 1500, 1110])
  await R.setDayHours(db, staff, venue, [{ id: k, open: 600 }], next, next); await R.addRule(db, staff, venue, { from: next, to: next, closed: true })
  assert.deepEqual(await slots(venue, next), [])
  assert.ok((await history(db, staff, [venue.id], {})).list.some((e) => e.data.changed?.some((l: string[]) => l[0] === 'peak_from' && l[2] === '18:30')))
})
