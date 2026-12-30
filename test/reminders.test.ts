import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at } from '../src/core/base.ts'
import * as N from '../src/core/alerts.ts'
import * as B from '../src/core/bookings.ts'
import { history } from '../src/core/history.ts'
import { practiceSender, remindedAlone, runReminders, type Sender } from '../src/core/reminders.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { tools } from '../src/mcp.ts'
import { buildApp } from '../src/server.ts'
import { alertWords } from '../src/web/alerts.tsx'
import { remindText } from '../src/web/link.tsx'
import { TZ, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example', day = tomorrow(), T = (min: number) => at(day, min, TZ), words = remindText(BASE)
let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())
type Club = Awaited<ReturnType<typeof liveVenue>>
/** A venue with the switch on, two hours before unless said otherwise. */
const club = async (slug: string, hours = 2) => { const c = await liveVenue(db, slug); await V.setReminders(db, c.staff, c.venue, { on: true, hours }); return { ...c, venue: await V.getVenue(db, slug) } }
const add = async (c: Club, start_min: number, name: string, phone?: string) => { await B.addByVenue(db, c.staff, c.venue, { court_id: c.court.id, date: day, start_min, minutes: 60, name, phone }); return (await db.one(`select max(id) id from bookings`))!.id as number }
const kinds = async (u: { id: number }) => (await N.listAlerts(db, u as any)).map((a) => a.kind)
const waiting = async (c: Club, now: Date) => (await B.toRemind(db, c.staff, c.venue, now)).map((b) => b.customer_name)
const device = (u: { id: number }) => db.all(`insert into push_devices (endpoint,user_id,p256dh,auth) values ($1,$2,'a','b')`, [`https://push.example/${u.id}`, u.id])
const mail = (ok = true) => { const sent: string[][] = [], s: Sender = { live: true, send: async (to, text) => { sent.push([to, text]); return { ok } } }; return { s, sent } }

test('the switch starts off, is only for staff, and is written down', async () => {
  const c = await liveVenue(db, 'switch'), { staff, venue } = c
  assert.deepEqual([venue.remind_auto, venue.remind_hours], [false, 2])
  await add(c, 1200, 'Sami', '0791110001')
  await runReminders(db, practiceSender, words, T(1100))
  assert.deepEqual(await remindedAlone(db, staff, venue, T(1100)), [])
  assert.equal(await code(V.setReminders(db, await person(db), venue, { on: true })), 'err_not_staff')
  assert.equal(await code(V.setReminders(db, staff, venue, { hours: 5 })), 'err_input')
  await V.setReminders(db, staff, venue, { on: true }); await V.setReminders(db, staff, venue, { on: true }); await V.setReminders(db, staff, venue, { hours: 1 })
  assert.deepEqual((await history(db, staff, [venue.id])).list.filter((e) => e.action === 'settings').slice(0, 2).map((e) => e.data.changed), [[['remind_hours', 2, 1]], [['remind_auto', false, true]]])
})

test('without a sender the venue gets one alert and sends each message itself', async () => {
  const c = await club('due'), one = await add(c, 1200, 'One', '0791110001'); await add(c, 1260, 'Two', '0791110002'); await add(c, 1320, 'No number')
  await runReminders(db, undefined, words, T(1079))
  assert.deepEqual([await waiting(c, T(1079)), await kinds(c.staff)], [[], []], 'a minute too early')
  // Two copies of the app at the same moment, and once more after that.
  await Promise.all([runReminders(db, undefined, words, T(1080)), runReminders(db, undefined, words, T(1080))]); await runReminders(db, undefined, words, T(1081))
  assert.deepEqual([await waiting(c, T(1081)), await kinds(c.staff)], [['One'], ['remind']])
  // The next one takes the place of an alert nobody has read, and counts everybody who waits.
  await runReminders(db, undefined, words, T(1140))
  const [a, ...rest] = await N.listAlerts(db, c.staff)
  assert.deepEqual([rest.length, a!.vars.n, N.linkOf(a!)], [0, 2, '/manage/home?venue=due#remind'])
  assert.match(alertWords(a!, 'en').title, /Time to remind customers: 2/); assert.match(alertWords(a!, 'ar').title, /2/)
  await B.toMessage(db, c.staff, one, 'remind')
  assert.deepEqual(await waiting(c, T(1141)), ['Two'])
  await runReminders(db, undefined, words, T(1150))
  assert.equal((await N.listAlerts(db, c.staff)).length, 1)
  assert.deepEqual(await waiting(c, T(1261)), [], 'nobody is reminded once the game has started')
})

test('a customer with alerts on their phone gets one, and a game that already told them is enough', async () => {
  const c = await club('app'), lina = await person(db, 'Lina'), host = await person(db, 'Host'), silent = await person(db, 'Silent')
  await device(lina); await device(host)
  const web = (u: any, start_min: number) => B.book(db, u, { court_id: c.court.id, date: day, start_min, minutes: 60, source: 'web' })
  const b = await web(lina, 1200), h = await web(host, 1140); await web(silent, 1080)
  const m = (await db.one(`insert into matches (kind,sport,host_id,booking_id,starts_at,minutes,spots,city_id) values ('players','padel',$1,$2,$3,60,4,$4) returning id`, [host.id, h.id, h.starts, c.venue.city_id]))!.id
  await N.tellMatch(db, m, [host.id], 'soon')
  await runReminders(db, undefined, words, T(1081)); await runReminders(db, undefined, words, T(1082))
  assert.deepEqual([await kinds(lina), await kinds(host), await kinds(silent)], [['book_soon'], ['soon'], []])
  // Nothing of ours reaches this one, so the venue is asked. Its game had already started, so by now it is too late.
  assert.deepEqual(await waiting(c, T(1081)), [])
  assert.deepEqual((await remindedAlone(db, c.staff, c.venue, T(1082))).map((r) => [r.name, r.how]), [['Host', 'app'], ['Lina', 'app']])
  const a = (await N.listAlerts(db, lina))[0]!
  assert.equal(N.linkOf(a), `/bookings/${b.id}`); assert.match(alertWords(a, 'en').title, /Club app is soon/)
  const c2 = await club('app2'); await B.book(db, silent, { court_id: c2.court.id, date: day, start_min: 1200, minutes: 60, source: 'web' })
  await runReminders(db, undefined, words, T(1090))
  assert.deepEqual([await waiting(c2, T(1090)), await kinds(silent)], [['Silent'], []])
})

test('practice marks the booking and says that nothing was sent', async () => {
  const c = await club('practice'), id = await add(c, 1200, 'Tareq', '0791110003')
  await runReminders(db, practiceSender, words, T(1080)); await runReminders(db, practiceSender, words, T(1081))
  const b = (await B.getBooking(db, id))!
  assert.deepEqual([!!b.reminded_at, b.reminded_how, await kinds(c.staff)], [true, 'practice', []])
  assert.deepEqual((await history(db, c.staff, [c.venue.id], { booking: id })).list.map((e) => [e.action, e.via])[0], ['remind_practice', 'system'])
  const app = buildApp({ db, env: 'dev', signIn: 'invite', samples: true, baseUrl: BASE, adminPhones: [], sender: practiceSender }), cookie = `session=${await startSession(db, c.staff.id)}`
  const page = await (await app.request(`${BASE}/manage/home`, { headers: { cookie } })).text()
  assert.match(page, /this demo only practises/); assert.match(page, /Practice, nothing was sent[\s\S]*Tareq/)
})

test('one that is moved is reminded for the new time only, and one that is cancelled never', async () => {
  const c = await club('changes'), { s, sent } = mail(), gone = await add(c, 1200, 'Gone', '0791110004'), moved = await add(c, 1260, 'Moved', '0791110005'), who = () => sent.map(([to]) => to)
  await B.updateByVenue(db, c.staff, gone, 'cancel')
  await runReminders(db, s, words, T(1140))
  assert.deepEqual(who(), ['+962791110005']); assert.match(sent[0]![1]!, /^Hello Moved, a reminder/)
  // Cheaper is not another time.
  await B.moveBooking(db, c.staff, moved, { court_id: c.court.id, date: day, start_min: 1260, minutes: 60, price_minor: 5000 }, T(1141))
  await runReminders(db, s, words, T(1142)); assert.equal(sent.length, 1)
  await B.moveBooking(db, c.staff, moved, { court_id: c.court.id, date: day, start_min: 1380, minutes: 60 }, T(1143))
  await runReminders(db, s, words, T(1200)); assert.equal(sent.length, 1)
  await runReminders(db, s, words, T(1262)); assert.equal(sent.length, 2)
  // Moved to a time that is close: they have just heard it.
  await B.moveBooking(db, c.staff, moved, { court_id: c.court.id, date: day, start_min: 1320, minutes: 60 }, T(1263))
  await runReminders(db, s, words, T(1264)); assert.equal(sent.length, 2)
})

test('booked late, after midnight, after a pause, and when sending fails', async () => {
  const c = await club('edges', 1), { s, sent } = mail()
  const night = await add(c, 1440, 'Night', '0791110006'), late = await add(c, 1200, 'Late', '0791110007')
  await db.all(`update bookings set created_at=$2 where id=$1`, [late, T(1150)])
  // The site slept for hours. Whoever plays in a moment is left alone, and the rest are caught up with.
  await runReminders(db, s, words, T(1190)); assert.equal(sent.length, 0, 'booked after the reminder was due')
  await runReminders(db, s, words, T(1379)); assert.equal(sent.length, 0)
  await Promise.all([runReminders(db, s, words, T(1410)), runReminders(db, s, words, T(1410))])
  assert.deepEqual(sent.map(([to]) => to), ['+962791110006'])
  assert.equal((await B.getBooking(db, night))!.reminded_how, 'message')
  const f = await club('fails'), no = mail(false); await add(f, 1200, 'Lost', '0791110008'); await add(f, 1090, 'Soon', '0791110009')
  await runReminders(db, no.s, words, T(1080)); await runReminders(db, no.s, words, T(1081))
  assert.equal(no.sent.length, 1)
  assert.deepEqual([await waiting(f, T(1081)), await kinds(f.staff)], [['Lost'], ['remind']])
})

test('a guest who has not heard the answer yet is told that first', async () => {
  const c = await club('guest'), b = await B.book(db, { guest: true, name: 'Rami', phone: '0791110010', lang: 'ar' }, { court_id: c.court.id, date: day, start_min: 1200, minutes: 60, source: 'web' })
  await B.updateByVenue(db, c.staff, b.id, 'confirm')
  await runReminders(db, undefined, words, T(1080)); assert.deepEqual(await kinds(c.staff), ['request'])
  await B.tellGuest(db, c.staff, b.id)
  await runReminders(db, undefined, words, T(1080)); assert.deepEqual(await waiting(c, T(1080)), ['Rami'])
  assert.match(words((await B.getBooking(db, b.id))!, 'ar'), /^مرحباً Rami/)
})

test('the page and the assistant show the switch, and strangers cannot press it', async () => {
  const c = await liveVenue(db, 'web'), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }), as = async (u: { id: number }) => `session=${await startSession(db, u.id)}`
  const req = (path: string, cookie: string, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
  const boss = await as(c.staff), other = await as(await person(db)), on = async () => (await V.getVenue(db, 'web')).remind_auto
  assert.match(await (await req('/manage/home', boss)).text(), /role="switch"[^>]*aria-checked="false" aria-labelledby="rm-l\d+"/)
  await req('/manage/web/remind', other, { on: '1' }); assert.equal(await on(), false)
  assert.equal((await req('/manage/web/remind', boss, { on: '1', date: addDays(day, 1) })).headers.get('location'), `/manage/web?date=${addDays(day, 1)}`); assert.equal(await on(), true)
  await req('/manage/web/remind', boss, { hours: '1' })
  assert.deepEqual([await on(), (await V.getVenue(db, 'web')).remind_hours], [true, 1])
  assert.match(await (await req('/manage/home', `${boss}; lang=ar`)).text(), /تذكير العملاء<\/h3><p class="num">[^<]*قبل ساعة/)
  const out = await tools(db, BASE).find((t) => t.name === 'venue_reminders')!.run({ venue: 'web' }, c.staff, await amman(db)) as any
  assert.deepEqual([out.automatic, out.hours_before], [true, 1])
})

test('a court is named with its sport when the name does not say it', async () => {
  const c = await liveVenue(db, 'sport'), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }), cookie = `session=${await startSession(db, c.staff.id)}`
  await V.saveCourt(db, c.staff, c.venue.id, { name: 'Padel 2', sport: 'padel', open: '16:00', close: '01:00', price: '20' })
  const page = await (await app.request(`${BASE}/manage/sport`, { headers: { cookie } })).text(), setup = await (await app.request(`${BASE}/manage/prices?venue=sport`, { headers: { cookie } })).text()
  assert.match(page, /<b>Court 1 <i>Padel<\/i><\/b>/); assert.match(page, /<b>Padel 2<\/b>/)
  assert.match(setup, /class="mark"[\s\S]*Court 1/); const bars = async (name: string) => { const { id } = (await V.courts(db, c.venue.id)).find((k) => k.name === name)!; return [...setup.matchAll(new RegExp(`name="([pe])${id}"[^>]* value="([^"]+)"`, 'g'))].map((m) => m[1]! + m[2]) }
  assert.deepEqual(await bars('Court 1'), ['p20', 'e30'])
  // One price all day is one price.
  assert.deepEqual(await bars('Padel 2'), ['p20'])
})
