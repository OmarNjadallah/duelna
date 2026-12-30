import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import { history } from '../src/core/history.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, form?: Record<string, string>, cookie = '') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const D = tomorrow(), RULES = { live: true, auto_confirm: true, hold_minutes: 60, cancel_hours: 6 }
const text = (r: Response) => decodeURIComponent(r.headers.get('location')!.replace(/\+/g, ' '))

test('a deposit is a share of the price in whole units, and never more than the price', () => {
  assert.deepEqual([B.depositFor(20000, 25, 'JOD'), B.depositFor(67500, 20, 'JOD'), B.depositFor(500, 50, 'JOD'), B.depositFor(20000, 0, 'JOD')], [5000, 14000, 500, 0])
  assert.equal(B.depositLeft({ deposit_minor: 10000, price_minor: 4000, paid_minor: 1000 }), 3000)
})

test('the customer sees the deposit before booking, and the venue records it', async () => {
  const { staff, venue, court } = await liveVenue(db, 'dep'), boss = `session=${await startSession(db, staff.id)}`
  assert.equal(await code(V.saveSettings(db, staff, venue.id, { ...RULES, deposit_percent: 25 })), 'err_pay_to')
  assert.equal(await code(V.saveSettings(db, staff, venue.id, { ...RULES, deposit_percent: 120, pay_to: 'CliQ: CLUB' })), 'err_deposit')
  await V.saveSettings(db, staff, venue.id, { ...RULES, deposit_percent: 25, pay_to: 'CliQ: CLUB' })
  // Saving the other rules leaves it alone.
  await V.saveSettings(db, staff, venue.id, RULES)
  assert.equal((await V.getVenue(db, 'dep')).deposit_percent, 25)
  const q = { venue: 'dep', court: String(court.id), date: D, start: '960', minutes: '60', from: 'whatsapp' }, seen = { [`seen${court.id}`]: '20000', [`dep${court.id}`]: '5000' }, who = { name: 'Rami Guest', phone: '0791112233' }
  assert.match(await (await req(`/book?${new URLSearchParams(q)}`)).text(), /A deposit of JOD.5 keeps your booking/)
  // Somebody who was shown less, or nothing, has to look again.
  assert.equal((await req('/book', { ...q, ...seen, [`dep${court.id}`]: '0', ...who })).status, 400)
  const mine = (await req('/book', { ...q, ...seen, ...who })).headers.get('location')!, b = (await B.getBooking(db, Number(mine.split('/')[2])))!
  assert.deepEqual([b.status, b.deposit_minor], ['pending', 5000])
  assert.doesNotMatch(await (await req(mine, undefined, `mine=${b.guest_token}`)).text(), /CliQ: CLUB/)
  await B.updateByVenue(db, staff, b.id, 'confirm')
  assert.match(await (await req(mine, undefined, `mine=${b.guest_token}`)).text(), /CliQ: CLUB/)
  assert.match(text(await req(`/manage/dep/bookings/${b.id}/tell`, {}, boss)), /confirmed.*deposit of JOD.5 to CliQ: CLUB/)
  assert.match(text(await req(`/manage/dep/bookings/${b.id}/message`, { what: 'deposit' }, boss)), /deposit of JOD.5 to CliQ: CLUB/)
  assert.match(await (await req(`/manage/dep/bookings/${b.id}`, undefined, boss)).text(), /value="0:5" checked=""\/><span><small>Deposit<\/small><b>JOD.5</)
  assert.equal(await code(B.askDeposit(db, staff, b.id, 6000)), 'err_deposit_up')
  await req(`/manage/dep/bookings/${b.id}`, { action: 'paid', amount: '5', by: 'cliq', date: D }, boss)
  assert.equal(B.depositLeft((await B.getBooking(db, b.id))!), 0)
  assert.match(await (await req(mine, undefined, `mine=${b.guest_token}`)).text(), /Deposit received/)
  assert.notEqual((await req(`/manage/dep/bookings/${b.id}/message`, { what: 'deposit' }, boss)).headers.get('location')?.startsWith('https://wa.me'), true)
})

test('a booking the venue typed in can be asked for a deposit too', async () => {
  const { staff, venue, court } = await liveVenue(db, 'typed')
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: D, start_min: 1080, minutes: 60, name: 'Sami', phone: '0791231231' })
  const b = (await B.daySheet(db, staff, venue, D)).bookings[0]!
  assert.equal(b.deposit_minor, 0)
  assert.equal(await code(B.askDeposit(db, staff, b.id, 31000)), 'err_deposit_high')
  assert.equal(await code(B.askDeposit(db, await person(db), b.id, 5000)), 'err_not_staff')
  await B.askDeposit(db, staff, b.id, 10000)
  assert.deepEqual((await history(db, staff, [venue.id], { booking: b.id })).list[0]!.data.to, 10000)
})

test('reminders list who plays today or tomorrow, once, and send nothing', async () => {
  const { staff, venue, court } = await liveVenue(db, 'remind'), boss = `session=${await startSession(db, staff.id)}`, add = (date: string, name: string, phone?: string) => B.addByVenue(db, staff, venue, { court_id: court.id, date, start_min: 1200, minutes: 60, name, phone })
  await add(D, 'Tomorrow', '0791110001'); await add(addDays(D, 1), 'Later', '0791110002')
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: D, start_min: 1320, minutes: 60, name: 'No number' })
  const list = async () => (await B.toRemind(db, staff, venue)).map((b) => b.customer_name)
  assert.deepEqual(await list(), [], 'booked a moment ago')
  await db.all(`update bookings set created_at = now() - interval '1 day'`)
  assert.deepEqual(await list(), ['Tomorrow'])
  assert.equal(await code(B.toRemind(db, await person(db), venue)), 'err_not_staff')
  assert.match(await (await req('/manage/home', undefined, boss)).text(), /1 coming up\. Next: /)
  const b = (await B.toRemind(db, staff, venue))[0]!, other = `session=${await startSession(db, (await person(db)).id)}`
  assert.notEqual((await req(`/manage/remind/bookings/${b.id}/message`, { what: 'remind' }, other)).headers.get('location')?.startsWith('https://wa.me'), true)
  const sent = text(await req(`/manage/remind/bookings/${b.id}/message`, { what: 'remind' }, boss))
  assert.match(sent, /^https:\/\/wa\.me\/962791110001\?text=Hello Tomorrow, a reminder.*Due: JOD.30\. An empty court costs us JOD.30\. If you cannot come/)
  assert.deepEqual(await list(), [])
  // A new time needs a new reminder.
  await B.moveBooking(db, staff, b.id, { court_id: court.id, date: D, start_min: 1080, minutes: 60 })
  assert.deepEqual(await list(), ['Tomorrow'])
  assert.equal((await history(db, staff, [venue.id], {})).list.filter((e) => e.action === 'reminded').length, 1)
})
