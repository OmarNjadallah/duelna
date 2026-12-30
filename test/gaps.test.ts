import { worstOf } from '../src/web/empty.tsx'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, today, weekday } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as V from '../src/core/venues.ts'
import * as E from '../src/core/empty.ts'
import { history } from '../src/core/history.ts'
import * as R from '../src/core/regulars.ts'
import * as U from '../src/core/upkeep.ts'
import { forgetOld } from '../src/core/usage.ts'
import { startSession } from '../src/core/users.ts'
import * as W from '../src/core/waiting.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const D = tomorrow(), T = today(TZ)
const post = (path: string, f: Record<string, string>, cookie = '') => app.request(BASE + path, { method: 'POST', body: new URLSearchParams(f), headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded', cookie } })
const cookieOf = async (id: number) => `session=${await startSession(db, id)}`
/** A game in the past, which the normal way of booking does not allow. */
const past = (court: number, day: string, start: number, minutes: number, status: string, series?: string, kind = 'booking') => db.all(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,series_id) values ($1,tstzrange($2,$3),$4,$5,'venue','Old','+962790001111',20000,$6)`, [court, at(day, start, TZ), at(day, start + minutes, TZ), kind, status, series ?? null])

test('people wait for a taken hour and are offered it in order once it is free', async () => {
  const { staff, venue, court } = await liveVenue(db, 'waits'), other = await liveVenue(db, 'waits2'), hour = { court_id: court.id, date: D, start_min: 1200, minutes: 60 }
  assert.equal(await code(W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'ar' }, hour)), 'wl_free', 'a free hour is simply booked')
  assert.equal(await code(W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'ar' }, { ...hour, start_min: NaN })), 'err_not_bookable', 'a time that is none gets an answer, not a crash')
  const { ids: [id] } = await B.addByVenue(db, staff, venue, { ...hour, name: 'Taken', phone: '0791110009' })
  const token = await W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'ar' }, hour)
  assert.equal(await W.wait(db, venue, { name: 'Lina', phone: '+962 79 111 0001', lang: 'ar', proven: true }, hour), token, 'asking twice is asking once')
  assert.equal(await code(W.wait(db, venue, { name: 'Stranger', phone: '0791110001', lang: 'en' }, hour)), 'wl_already', 'a typed number does not open somebody else\'s page')
  await W.wait(db, venue, { name: 'Karim', phone: '0791110002', lang: 'en' }, hour)
  assert.equal(await code(W.wait(db, venue, { name: 'Lina', phone: '12', lang: 'en' }, hour)), 'err_phone')
  assert.equal(await code(W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'en' }, { ...hour, start_min: 300 })), 'err_closed')
  assert.deepEqual(await W.freed(db, staff, venue), [], 'nothing to offer while it is taken')
  assert.equal(await code(W.freed(db, other.staff, venue)), 'err_not_staff')
  await B.updateByVenue(db, staff, id!, 'cancel')
  const [f] = await W.freed(db, staff, venue)
  assert.deepEqual(f!.people.map((p) => p.name), ['Lina', 'Karim'])
  // The message opens in WhatsApp, in the language of who asked, and the venue sees that it was offered.
  const cookie = await cookieOf(staff.id), page = await (await app.request(BASE + '/manage/home', { headers: { cookie } })).text()
  assert.match(page, /free for the waiting list/)
  const r = await post(`/manage/waits/waiting/${f!.people[0]!.id}/offer`, {}, cookie), to = decodeURIComponent(r.headers.get('location')!)
  assert.match(to, /^https:\/\/wa\.me\/962791110001\?text=مرحباً Lina/)
  assert.match(to, new RegExp(`court=${court.id}&date=${D}&start=1200&minutes=60`))
  assert.ok((await W.freed(db, staff, venue))[0]!.people[0]!.told_at)
  assert.doesNotMatch((await post(`/manage/waits/waiting/${f!.people[1]!.id}/offer`, {}, await cookieOf(other.staff.id))).headers.get('location') ?? '', /wa\.me/)
  assert.equal((await W.freed(db, staff, venue))[0]!.people[1]!.told_at, null)
  // Names stay out of the history, because they are deleted once the hour is over.
  assert.ok(!JSON.stringify(await history(db, staff, [venue.id])).includes('Lina'))
  await B.addByVenue(db, staff, venue, { ...hour, name: 'Quicker' })
  assert.deepEqual(await W.freed(db, staff, venue), [])
  assert.equal(await code(W.offerHour(db, staff, venue, f!.people[1]!.id)), 'err_taken')
  // Off the list by the link, and forgotten a day after.
  assert.equal((await app.request(`${BASE}/w/${token}`)).status, 200)
  await post(`/w/${token}/leave`, {})
  assert.equal((await app.request(`${BASE}/w/${token}`)).status, 404)
  await db.all(`update waiting set starts = now() - interval '25 hours'`)
  await forgetOld(db)
  assert.equal((await db.one(`select count(*)::int n from waiting`))!.n, 0)
})

test('the waiting list has limits, and its form works without scripts', async () => {
  const { staff, venue, court } = await liveVenue(db, 'queue'), base = { court_id: court.id, date: D, minutes: 60 }
  await B.addByVenue(db, staff, venue, { ...base, start_min: 960, minutes: 480, name: 'All day' })
  for (let i = 0; i < 5; i++) await W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'en' }, { ...base, start_min: 960 + i * 60 })
  assert.equal(await code(W.wait(db, venue, { name: 'Lina', phone: '0791110001', lang: 'en' }, { ...base, start_min: 1290 })), 'wl_many')
  const link = `/b/queue/wait?court=${court.id}&date=${D}&minutes=60`, html = await (await app.request(BASE + link)).text()
  assert.match(html, /<option value="960"/)
  const form = { court: String(court.id), date: D, minutes: '60', start: '1200', name: 'Rami <b>', phone: '0791110003', as: 'guest' }
  assert.equal((await post('/b/queue/wait', { ...form, phone: '1' })).status, 400)
  const ok = await post('/b/queue/wait', form)
  assert.match(ok.headers.get('location')!, /^\/w\//)
  assert.equal((await post('/b/queue/wait', { ...form, start: '1440' })).status, 400, 'a free hour is not waited for')
  // Joining and leaving over and over runs into the limit too.
  const again = { name: 'Sami', phone: '0791110004', lang: 'en' }, hour = { ...base, start_min: 1260 }
  for (let i = 0; i < 10; i++) await W.leave(db, await W.wait(db, venue, again, hour))
  assert.equal(await code(W.wait(db, venue, again, hour)), 'err_guest_busy')
  assert.equal((await app.request(`${BASE}/b/queue/wait?court=999999&date=${D}`)).status, 400)
})

test('a group that misses twice in four weeks asks for a decision, and each answer settles it', async () => {
  for (const action of ['write', 'deposit', 'leave']) {
    const { staff, venue, court } = await liveVenue(db, `misses-${action}`)
    await B.addByVenue(db, staff, venue, { name: 'Office', phone: '0791112222', court_id: court.id, date: D, start_min: 1200, minutes: 60, weeks: 3 })
    const s = (await R.regulars(db, staff, venue))[0]!.series, one = async () => (await R.regulars(db, staff, venue))[0]!, next = (await one()).coming[0]!
    await past(court.id, addDays(D, -7), 1200, 60, 'no_show', s); await past(court.id, addDays(D, -14), 1200, 60, 'completed', s); await past(court.id, addDays(D, -42), 1200, 60, 'no_show', s)
    assert.equal((await one()).missed, undefined, 'once lately is not enough')
    await past(court.id, addDays(D, -21), 1200, 60, 'no_show', s)
    assert.deepEqual((await one()).missed, { days: [addDays(D, -21), addDays(D, -7)], of: 3 })
    const cookie = await cookieOf(staff.id)
    assert.match(await (await app.request(`${BASE}/manage/home?venue=${venue.slug}`, { headers: { cookie } })).text(), /Office: no-show for 2 of the last 3 bookings/)
    const to = decodeURIComponent((await post(`/manage/${venue.slug}/regulars`, { series: s, action, amount: '10' }, cookie)).headers.get('location')!)
    if (action === 'write') assert.match(to, /^https:\/\/wa\.me\/962791112222\?text=Hello Office, we missed you/)
    assert.equal((await B.getBooking(db, next.id))!.deposit_minor, action === 'deposit' ? 10000 : 0)
    assert.equal((await one()).missed, undefined, action)
    assert.equal(await code(R.answerMissed(db, staff, venue, s, 'leave')), 'err_status')
  }
})

test('empty hours are counted by weekday and hour, and can get their own price', async () => {
  const { staff, venue, court } = await liveVenue(db, 'empties'), day = weekday(D)
  assert.equal((await E.emptyHours(db, staff, venue)).days, 0)
  for (let w = 1; w < 6; w++) await past(court.id, addDays(D, -7 * w), 1200, 90, w === 2 ? 'cancelled' : 'completed')
  await past(court.id, addDays(D, -7), 960, 60, 'confirmed', undefined, 'block')
  await past(court.id, addDays(D, -7), 1440, 60, 'completed')
  const w = await E.emptyHours(db, staff, venue), cell = (h: number) => { const c = w.cells.find((k) => k.weekday === day && k.hour === h)!; return [c.full, c.open] }
  assert.deepEqual([cell(20), cell(21), cell(18), cell(16), cell(24)], [[4, 5], [4, 5], [0, 5], [0, 4], [1, 5]])
  // 16:00 to 18:00 costs 12 on that weekday, also inside a longer game, and nothing else changes.
  const price = async (date: string, start: number, minutes = 60) => { const s = (await B.availability(db, venue, date, minutes))[0]!.slots.find((k) => k.start_min === start)!; return [s.price_minor, s.usual_minor] }
  const set = (from: string, to: string, price_minor: number) => E.setHourPrice(db, staff, venue, { courts: [court.id], weekday: day, from, to, price_minor })
  await set('16:00', '18:00', 12000)
  assert.deepEqual([await price(D, 960), await price(D, 1020, 120), await price(D, 1140), await price(addDays(D, 1), 960)], [[12000, 20000], [42000, 50000], [30000, undefined], [20000, undefined]])
  const guest = await B.book(db, { guest: true, name: 'Rami', phone: '0791113333', lang: 'en' }, { court_id: court.id, date: D, start_min: 960, minutes: 60, source: 'web' })
  assert.equal(guest.price_minor, 12000)
  // A new price inside the old one leaves the rest as it was, and an hour after midnight belongs to its evening.
  await set('17:00', '18:00', 9000); await set('00:00', '01:00', 5000)
  assert.deepEqual((await E.hourPrices(db, [court.id])).map((h) => [h.from_min, h.to_min, h.price_minor]), [[960, 1020, 12000], [1020, 1080, 9000], [1440, 1500, 5000]])
  assert.deepEqual(await price(D, 1440), [5000, 30000])
  const other = await liveVenue(db, 'empties2'), ids = (await E.hourPrices(db, [court.id])).map((h) => h.id)
  assert.equal(await code(E.endHourPrice(db, other.staff, other.venue, ids)), 'err_not_found')
  // The price of a small court, set for two halves and the whole they make: the whole costs both.
  await db.all(`update courts set sport='soccer' where id=$1`, [court.id])
  const whole = await V.splitCourt(db, staff, venue.id, court.id), mine = await V.courts(db, venue.id), sums = async () => (await E.hourPrices(db, mine.map((c) => c.id), (day + 1) % 7)).map((h) => h.price_minor).sort((a, b) => a - b)
  assert.ok(whole)
  await E.setHourPrice(db, staff, venue, { courts: mine.map((c) => c.id), weekday: (day + 1) % 7, from: '16:00', to: '18:00', price_minor: 9000, sum: true })
  assert.deepEqual(await sums(), [9000, 9000, 18000])
  assert.equal(await code(E.setHourPrice(db, other.staff, other.venue, { courts: [court.id], weekday: day, from: '16:00', to: '17:00', price_minor: 1 })), 'wh_none')
  const cookie = await cookieOf(staff.id), html = await (await app.request(`${BASE}/manage/prices?at=empties.${day}.18`, { headers: { cookie } })).text()
  assert.match(html, /Your quietest time/); assert.match(html, /This time[\s\S]*?<b>0%<\/b>/); 
  // Which courts and hours the price is for stands in sight above the button, not behind a dropdown.
  const form = html.slice(html.indexOf('class="ehprice f"'), html.indexOf('</form>', html.indexOf('class="ehprice f"'))); assert.doesNotMatch(form, /<details/); assert.match(form, /name="court"[\s\S]*name="from"[\s\S]*name="to"[\s\S]*Save the price/)
  await E.endHourPrice(db, staff, venue, ids)
  assert.deepEqual(await price(D, 1020), [20000, undefined])
})

test('upkeep comes back after hours of play or days, and one press writes it down', async () => {
  const { staff, venue, court } = await liveVenue(db, 'upkeep'), other = await liveVenue(db, 'upkeep2')
  await U.addTask(db, staff, venue, { court_id: court.id, name: 'Brush the turf', every: 3, by: 'hours' }); await U.addTask(db, staff, venue, { court_id: court.id, name: 'Check the lights', every: 30, by: 'days' })
  assert.equal(await code(U.addTask(db, staff, venue, { court_id: court.id, name: '', every: 3, by: 'hours' })), 'err_input')
  assert.equal(await code(U.addTask(db, other.staff, other.venue, { court_id: court.id, name: 'X', every: 3, by: 'hours' })), 'err_not_found')
  await db.all(`update upkeep set since = now() - interval '10 days'`)
  await past(court.id, addDays(T, -3), 1200, 120, 'completed'); await past(court.id, addDays(T, -2), 1200, 120, 'completed'); await past(court.id, addDays(T, -4), 1200, 120, 'no_show')
  let [turf, lights] = await U.upkeep(db, staff, venue)
  assert.deepEqual([turf!.gone, turf!.due, lights!.gone, lights!.due], [4, true, 10, false])
  const cookie = await cookieOf(staff.id), seen = String(+turf!.since), press = () => post(`/manage/upkeep/upkeep/${turf!.id}/done`, { seen, back: 'upkeep' }, cookie)
  assert.match(await (await app.request(BASE + '/manage/home', { headers: { cookie } })).text(), /Brush the turf on Court 1, 4 hours played, due every 3/)
  await press(); await press()
  turf = (await U.upkeep(db, staff, venue)).find((u) => u.id === turf!.id)
  assert.deepEqual([turf!.due, turf!.done.length, turf!.done[0]!.who, turf!.done[0]!.played_min], [false, 1, 'Staff', 240], 'two presses count once')
  assert.equal(await code(U.doneTask(db, other.staff, other.venue, turf!.id)), 'err_not_found')
  await U.endTask(db, staff, venue, turf!.id)
  assert.equal((await U.upkeep(db, staff, venue)).length, 1)
})

test('a place that never closes is not told to fill its nights', () => {
  const week = (full: (h: number) => number) => ({ days: 42, first: 0, last: 23, cells: Array.from({ length: 24 }, (_, hour) => ({ weekday: 1, hour, open: 10, full: full(hour) })) })
  assert.deepEqual(worstOf(week(() => 0)).map((b) => [b.from, b.to]), [[6, 10], [10, 14], [14, 18], [18, 22], [22, 24]])
  assert.deepEqual(worstOf(week((h) => (h < 6 ? 0 : 9))).map((b) => [b.from, b.to]), [[0, 4], [4, 6]], 'only the nights are empty')
})

test('one day of every week has its own choice on Prices, also in a new place', async () => {
  const { staff, venue, court } = await liveVenue(db, 'gaps-new'), cookie = await cookieOf(staff.id), see = async (path: string) => (await app.request(`${BASE}${path}`, { headers: { cookie } })).text()
  const page = await see('/manage/prices?when=always'), to = '/manage/prices?when=week'
  assert.equal([...page.matchAll(/href="[^"]*when=week&amp;day=\d"/g)].length, 7)
  // Without a week of bookings there is no quiet time to name yet.
  assert.doesNotMatch(page, /Your quietest time/); assert.doesNotMatch(page, /name="amount"/)
  const open = await see(to)
  assert.match(open, /aria-current="true"[^>]*>(?:(?!<\/a>).)*One day every week/s); assert.match(open, /name="weekday" value="\d"/)
  await E.setHourPrice(db, staff, venue, { courts: [court.id], weekday: 2, from: '15:00', to: '18:00', price_minor: 9000, sum: true })
  assert.match(await see(`${to}&day=2`), /id="special-\d+"(?:(?!<\/ul>).)*Tuesday, 3/s)
  // That is the whole daytime of this court, so it is the price on its bar on Tuesdays, and on no other day.
  const on = async (day: number) => new RegExp(`name="p${court.id}"[^>]* value="([0-9]+)"`).exec(await see(`${to}&day=${day}`))?.[1]
  assert.equal(await on(2), '9'); assert.notEqual(await on(3), '9')
})

test('the prices of one weekday are changed on the bars, for the daytime and the evening, and go back to normal', async () => {
  const { staff, venue, court } = await liveVenue(db, 'gaps-bars'), cookie = await cookieOf(staff.id), page = '/manage/prices'
  await db.all(`update courts set open_min=960, close_min=1500, price_minor=35000, peak_price_minor=45000, peak_from_min=1080 where id=$1`, [court.id])
  const send = (form: Record<string, string>) => app.request(`${BASE}${page}`, { method: 'POST', headers: { cookie, origin: BASE, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ when: 'week', weekday: '2', ...form }) })
  const set = async () => (await E.hourPrices(db, [court.id])).map((h) => [h.weekday, h.from_min, h.to_min, h.price_minor]), bars = async (day: number) => (await E.onWeekday(await V.courts(db, venue.id), await E.hourPrices(db, [court.id]), day)).courts[0]!
  const first = await send({ [`e${court.id}`]: '40', [`e${court.id}_was`]: '45', [`p${court.id}`]: '35', [`p${court.id}_was`]: '35' })
  assert.equal(first.headers.get('location'), `${page}?when=week&day=2`); assert.deepEqual(await set(), [[2, 1080, 1500, 40000]])
  assert.deepEqual([(await bars(2)).price_minor, (await bars(2)).peak_price_minor, (await bars(3)).peak_price_minor], [35000, 40000, 45000])
  // An hour inside the evening keeps the rest of it, and then the bar says the normal price with the hour beside it.
  await E.setHourPrice(db, staff, venue, { courts: [court.id], weekday: 2, from: '20:00', to: '21:00', price_minor: 9000 })
  const mixed = E.onWeekday(await V.courts(db, venue.id), await E.hourPrices(db, [court.id]), 2); assert.equal(mixed.courts[0]!.peak_price_minor, 45000); assert.equal(mixed.rest.length, 3)
  await E.setWeekday(db, staff, venue, 2, [{ court_id: court.id, price_minor: 30000, peak_price_minor: 42000 }]); assert.deepEqual(await set(), [[2, 960, 1080, 30000], [2, 1080, 1500, 42000]])
  await E.setWeekday(db, staff, venue, 2, [{ court_id: court.id, price_minor: 35000, peak_price_minor: 45000 }]); assert.deepEqual(await set(), [])
  const other = await liveVenue(db, 'gaps-bars2')
  assert.equal(await code(E.setWeekday(db, other.staff, venue, 2, [{ court_id: court.id, price_minor: 1 }])), 'err_not_staff'); assert.equal(await code(E.setWeekday(db, other.staff, other.venue, 2, [{ court_id: court.id, price_minor: 1 }])), 'err_not_found')
  assert.equal(await code(E.setWeekday(db, staff, venue, 7, [])), 'err_input'); assert.equal(await code(E.setWeekday(db, staff, venue, 2, [{ court_id: court.id, price_minor: -1 }])), 'err_money')
})

test('hours with a price of their own are one sign beside the court, with the way back to the normal price', async () => {
  const { staff, venue, court } = await liveVenue(db, 'gaps-sign'), cookie = await cookieOf(staff.id), page = async () => (await app.request(`${BASE}/manage/prices`, { headers: { cookie } })).text(), send = (what: string, f: Record<string, string>) => post(`/manage/gaps-sign/${what}`, f, cookie)
  await V.saveCourt(db, staff, venue.id, { name: 'Other', sport: 'padel', open: '16:00', close: '01:00', price: '15' }); const other = (await V.courts(db, venue.id)).find((c) => c.name === 'Other')!
  assert.doesNotMatch(await page(), /class="dsign"/)
  const free = { weekday: '0', from: '16:00', to: '17:00', court: String(court.id), amount: '0' }
  // Nothing becomes free by a slip: an empty price, blanks and a 0 without a yes save nothing.
  for (const f of [free, { ...free, amount: ' ' }, { ...free, amount: '' }]) { await send('hour-price', f); assert.equal((await E.hourPrices(db, [court.id])).length, 0) }
  await send('hour-price', { ...free, free: '1' }); await E.setHourPrice(db, staff, venue, { courts: [other.id], weekday: 0, from: '16:00', to: '17:00', price_minor: 9000 })
  const html = await page(), row = html.slice(html.indexOf(`id="price-${court.id}"`), html.indexOf('</li>', html.indexOf(`id="price-${court.id}"`))), box = html.slice(html.indexOf(`id="special-${court.id}"`), html.indexOf(`id="special-${other.id}"`))
  assert.match(row, new RegExp(`popovertarget="special-${court.id}"`)); assert.doesNotMatch(row, /Sunday|Free/); assert.match(box, /Sunday, 4.PM – 5.PM[\s\S]*Free/); assert.match(box, /Back to JOD.20/); assert.match(box, /Both courts back to normal/)
  await send('hour-price/end', { ids: /name="ids" value="(\d+,\d+)"/.exec(box)![1]! }); assert.equal((await E.hourPrices(db, [court.id, other.id])).length, 0)
  const bars = (f: Record<string, string>) => post('/manage/prices', { when: 'always', [`p${court.id}`]: '0', [`p${court.id}_was`]: '20', ...f }, cookie), now = async () => (await V.courts(db, venue.id)).find((c) => c.id === court.id)!.price_minor
  await bars({}); assert.equal(await now(), 20_000); await bars({ free: '1' }); assert.equal(await now(), 0)
})
