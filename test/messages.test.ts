import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as B from '../src/core/bookings.ts'
import { history } from '../src/core/history.ts'
import * as P from '../src/core/prices.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example', D = tomorrow()
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, cookie: string, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const text = (r: Response) => decodeURIComponent(r.headers.get('location')!.replace(/\+/g, ' '))
/** Puts a booking in the past, as if it had been played. */
const played = (id: number) => db.all(`update bookings set during = tstzrange(lower(during) - interval '3 days', upper(during) - interval '3 days') where id=$1`, [id])

test('each moment has its own messages: the booking before, the money after, the receipt once it arrived', async () => {
  const { staff, venue, court } = await liveVenue(db, 'say'), boss = `session=${await startSession(db, staff.id)}`, get = async () => (await B.getBooking(db, id))!
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: D, start_min: 1200, minutes: 60, name: 'Nada', phone: '0791110005' })
  const id = (await B.daySheet(db, staff, venue, D)).bookings[0]!.id, say = (what: string, who = boss) => req(`/manage/say/bookings/${id}/message`, who, { what })
  assert.deepEqual(B.sayable(await get()), ['details', 'remind'])
  assert.match(text(await say('details')), /^https:\/\/wa\.me\/962791110005\?text=Hello Nada, your booking at .*If you cannot come/)
  assert.notEqual((await say('receipt')).headers.get('location')?.startsWith('https://wa.me'), true)

  await played(id)
  assert.deepEqual(B.sayable(await get()), ['pay'])
  const page = await (await req(`/manage/say/bookings/${id}`, boss)).text()
  assert.match(page, /value="pay"[^>]*>.*?Request payment/s); assert.match(page, /href="tel:\+962791110005"/)
  assert.match(text(await say('pay')), /Due: JOD.30\./)
  assert.ok((await get()).pay_asked_at)
  assert.notEqual((await say('pay', `session=${await startSession(db, (await person(db)).id)}`)).headers.get('location')?.startsWith('https://wa.me'), true)

  await B.updateByVenue(db, staff, id, 'paid', { minor: 30000, by: 'cash' })
  assert.deepEqual((await B.justSettled(db, staff, venue)).map((b) => b.id), [id])
  assert.match(text(await say('receipt')), /your payment has arrived.*Paid: JOD.30\./)
  assert.deepEqual((await history(db, staff, [venue.id], { booking: id, group: 'money' })).list.map((e) => e.action), ['receipt_sent', 'paid', 'pay_asked'])

  // A wrong press is taken back, once, and both steps stay in the history.
  await req(`/manage/say/bookings/${id}`, boss, { action: 'undo', date: D })
  assert.deepEqual([(await get()).paid_minor, (await get()).receipt_at, (await B.toClose(db, staff, venue)).length], [0, null, 1])
  assert.equal(await code(B.undoSettle(db, staff, id)), 'err_status')
  assert.equal(await code(B.undoSettle(db, await person(db), id)), 'err_not_staff')
  assert.equal((await history(db, staff, [venue.id], { booking: id, group: 'money' })).list[0]!.action, 'payment_undone')
  await B.updateByVenue(db, staff, id, 'no_show')
  assert.equal((await B.toClose(db, staff, venue)).length, 0)
  assert.match(await (await req('/manage/say?view=unpaid', boss)).text(), /class="brow done"/)
  await B.undoSettle(db, staff, id)
  assert.deepEqual([(await B.toClose(db, staff, venue)).length, (await B.justSettled(db, staff, venue)).length], [1, 0])
})

test('a booking without a number still has a message, and a number can be added to the whole weekly group', async () => {
  const { staff, venue, court } = await liveVenue(db, 'nonum'), boss = `session=${await startSession(db, staff.id)}`
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: D, start_min: 1200, minutes: 60, name: 'Samer', weeks: 3 })
  const b = (await B.daySheet(db, staff, venue, D)).bookings[0]!
  assert.match(text(await req(`/manage/nonum/bookings/${b.id}/message`, boss, { what: 'details' })), /^https:\/\/wa\.me\/\?text=Hello Samer/)
  assert.equal(await code(B.addPhone(db, await person(db), b.id, '0791110006')), 'err_not_staff')
  await req(`/manage/nonum/bookings/${b.id}`, boss, { action: 'phone', phone: '0791110006', date: D })
  assert.deepEqual((await db.all<{ customer_phone: string }>(`select customer_phone from bookings where series_id=$1`, [b.series_id])).map((r) => r.customer_phone), Array(3).fill('+962791110006'))
  assert.equal(await code(B.addPhone(db, staff, b.id, '0791110007')), 'err_status', 'it never replaces a number')
})

test('price changes and their undo are in the history, and the prices page leads there', async () => {
  const { staff, venue, court } = await liveVenue(db, 'plog'), boss = `session=${await startSession(db, staff.id)}`
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 25000, peak_price_minor: null }])
  const page = await (await req('/manage/prices', boss)).text(), log = await (await req('/manage/history?venue=plog&show=prices', boss)).text()
  assert.match(page, /href="\/manage\/history\?show=prices"/); assert.doesNotMatch(page, /undo-prices|new price/)
  assert.match(log, /new price/); assert.equal(log.match(/undo-prices/g)!.length, 1)
  const batch = /name="batch" value="([^"]+)"/.exec(log)![1]!
  assert.match((await req('/manage/plog/undo-prices', boss, { batch, back: '/manage/history?show=prices' })).headers.get('location')!, /^\/manage\/history/)
  assert.doesNotMatch(await (await req('/manage/history', boss)).text(), /undo-prices/)
})
