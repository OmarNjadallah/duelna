import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, localTime } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as V from '../src/core/venues.ts'
import { history } from '../src/core/history.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { tools } from '../src/mcp.ts'
import { code, freshDb, liveVenue, person, TZ, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, form?: Record<string, string>, cookie = '') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const guest = (phone: string): B.Guest => ({ guest: true, name: 'Rami Guest', phone, lang: 'en' })
const D = tomorrow(), slot = (court: number, start_min: number, minutes = 60) => ({ court_id: court, date: D, start_min, minutes, source: 'web' as const })
const second = async (slug: string, staff: Awaited<ReturnType<typeof person>>, id: number, name = 'Court 2') => { await V.saveCourt(db, staff, id, { name, sport: 'padel', open: '16:00', close: '01:00', price: '20' }); return (await V.courts(db, id)).find((c) => c.name === name)! }
/** Guests book at once here too. */
const open = async (slug: string) => { const v = await liveVenue(db, slug); await db.all(`update venues set guest_auto=true where id=$1`, [v.venue.id]); return v }

test('whoever booked gives the game another time, length and court', async () => {
  const { staff, venue, court } = await liveVenue(db, 'change'), two = await second('change', staff, venue.id), rami = await person(db, 'Rami'), other = await person(db, 'Other')
  const b = await B.book(db, rami, slot(court.id, 960)), now = () => B.getBooking(db, b.id).then((k) => k!)
  await B.book(db, other, slot(court.id, 1080))
  // Its own hour is free for it, so it can move by half an hour, and the price follows the court's.
  await B.changeOwn(db, b, rami, { court_id: court.id, date: D, start_min: 990, minutes: 90 })
  assert.deepEqual([localTime((await now()).starts, TZ), (await now()).price_minor, (await now()).status], ['16:30', 30000, 'confirmed'])
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: court.id, date: D, start_min: 1050, minutes: 60 })), 'err_taken')
  assert.equal(localTime((await now()).starts, TZ), '16:30', 'the old time stays when the new one is taken')
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: two.id, date: D, start_min: 1080, minutes: 60, seen_minor: 5 })), 'err_price_moved')
  await B.changeOwn(db, b, rami, { court_id: two.id, date: addDays(D, 1), start_min: 1080, minutes: 60 })
  assert.deepEqual([(await now()).court, (await now()).price_minor, (await now()).moved], ['Court 2', 20000, false])
  // The venue hears about it, and its history says from where to where.
  assert.equal((await history(db, staff, [venue.id], { booking: b.id })).list.filter((h) => h.action === 'moved').length, 2)
  assert.equal((await db.all(`select 1 from alerts where user_id=$1 and kind='book_changed'`, [staff.id])).length, 2)
  assert.match(await (await req('/alerts', undefined, `session=${await startSession(db, staff.id)}`)).text(), /Rami<\/b> <span>changed a booking/)
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: court.id, also: [{ court_id: two.id, start_min: 1200 }], date: D, start_min: 1200, minutes: 60 })), 'err_change_courts')
  const away = await liveVenue(db, 'away')
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: away.court.id, date: D, start_min: 1200, minutes: 60 })), 'err_not_found')
  // Too late to cancel is too late to change.
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: two.id, date: addDays(D, 1), start_min: 1140, minutes: 60 }, at(addDays(D, 1), 800, TZ))), 'err_cannot_change')
})

test('what the venue took off stays off, and nobody pays less than they have paid', async () => {
  const { staff, court } = await liveVenue(db, 'less'), rami = await person(db, 'Rami'), b = await B.book(db, rami, slot(court.id, 960)), price = async () => { const k = (await B.getBooking(db, b.id))!; return [k.price_minor, k.first_price_minor] }
  await B.lowerPrice(db, staff, b.id, 15000)
  await B.changeOwn(db, b, rami, { court_id: court.id, date: D, start_min: 960, minutes: 90 })
  assert.deepEqual(await price(), [25000, 30000])
  await B.addPayment(db, staff, b.id, 20000, 'cash')
  assert.equal(await code(B.changeOwn(db, b, rami, { court_id: court.id, date: D, start_min: 960, minutes: 60 })), 'err_change_paid')
  assert.deepEqual(await price(), [25000, 30000])
})

test('courts booked in one go change together, also onto the times they leave', async () => {
  const { staff, venue, court } = await liveVenue(db, 'pair'), two = await second('pair', staff, venue.id), three = await second('pair', staff, venue.id, 'Court 3'), rami = await person(db, 'Rami')
  const b = await B.book(db, rami, { ...slot(court.id, 960), also: [{ court_id: two.id, start_min: 960 }] })
  await B.changeOwn(db, b, rami, { court_id: two.id, date: D, start_min: 990, minutes: 60, also: [{ court_id: three.id, start_min: 990 }] })
  const all = await B.partyOf(db, b)
  assert.deepEqual(all.map((k) => [k.court, localTime(k.starts, TZ), k.status]), [['Court 2', '16:30', 'confirmed'], ['Court 3', '16:30', 'confirmed']])
  assert.equal(all.length, 2)
})

test('a venue that confirms every booking itself is asked, and a waiting request can still change', async () => {
  const { staff, court } = await liveVenue(db, 'asks', false), rami = await person(db, 'Rami'), b = await B.book(db, rami, slot(court.id, 960)), to = (start_min: number) => B.changeOwn(db, b, rami, { court_id: court.id, date: D, start_min, minutes: 60 })
  const answer = async () => +(await B.getBooking(db, b.id))!.expires_at!, first = await answer()
  await to(1200)
  // Changing it never gives a request longer to hold a court, and after five changes the venue does it.
  assert.ok(await answer() <= first); await db.all(`update bookings set expires_at=now() + interval '3 minutes' where id=$1`, [b.id]); const soon = await answer()
  for (const m of [1230, 1200, 1230, 1200]) await to(m)
  assert.equal(await answer(), soon); assert.equal(await code(to(1230)), 'err_change_often')
  assert.equal((await B.getBooking(db, b.id))!.status, 'pending')
  await B.updateByVenue(db, staff, b.id, 'confirm')
  assert.equal(await code(to(1260)), 'err_change_ask')
})

test('a guest changes a booking on the page it was booked from, and nobody else can', async () => {
  const { court } = await open('page'), b = await B.book(db, guest('0791234500'), slot(court.id, 1080)), mine = `mine=${b.guest_token}`, page = B.pageOf(b)
  assert.ok((await (await req(page, undefined, mine)).text()).includes(`href="/b/page?change=${b.id}"`))
  assert.doesNotMatch(await (await req(page)).text(), /change=/)
  const isle = await (await req(`/b/page?change=${b.id}`, undefined, mine)).text(), data = JSON.parse(/id="venues-data">([^]*?)<\/script>/.exec(isle)![1]!)
  assert.deepEqual([data.change.court, data.change.date, data.change.start, data.change.minutes, data.change.to], [court.id, D, 1080, 60, page])
  const free = async (cookie: string) => (await (await req(`/venues/page/times?date=${D}&change=${b.id}`, undefined, cookie)).json()).courts[0].times[60].some((s: number[]) => s[0] === 1080)
  assert.deepEqual([await free(mine), await free('')], [true, false], 'only whoever booked sees their own time as free')
  assert.equal((await req(`/b/page?change=${b.id}`)).headers.get('location'), '/b/page')
  const form = await (await req(`/b/page?change=${b.id}&court=${court.id}&date=${D}&start=1140&minutes=90&form=1`, undefined, mine)).text()
  assert.match(form, /data-change="true" method="post"[^]*Save the change/)
  // 90 minutes cost more, so what it costs now stands beside what they have.
  assert.match(form, /Booked now: [^<]*JOD/)
  const send = { court: String(court.id), sport: 'padel', date: D, start: '1140', minutes: '90', also: '', [`seen${court.id}`]: '45000', [`dep${court.id}`]: '0' }
  await req(`${page}/change`, send)
  assert.equal(localTime((await B.getBooking(db, b.id))!.starts, TZ), '18:00')
  const wrong = await req(`${page}/change`, { ...send, [`seen${court.id}`]: '1' }, mine)
  assert.equal(wrong.status, 400); assert.match(await wrong.text(), /price has just changed[^]*Save the change/)
  assert.equal((await req(`${page}/change`, send, mine)).headers.get('location'), page)
  const k = (await B.getBooking(db, b.id))!
  assert.deepEqual([localTime(k.starts, TZ), k.price_minor, k.guest_token], ['19:00', 45000, b.guest_token])
  // Close to the game: right after booking it can still change, and the page says until when.
  await db.all(`update bookings set during=tstzrange(now() + interval '2 hours', now() + interval '3 hours') where id=$1`, [b.id])
  const soon = await (await req(page, undefined, mine)).text(); assert.match(soon, /data-change/); assert.match(soon, /change or cancel here until [^<]*, 30 minutes after booking/)
  assert.match(await (await req(page, undefined, `${mine}; lang=ar`)).text(), /أي خلال 30 دقيقة من الحجز/)
  // Closer than half an hour, it ends with the start.
  await db.all(`update bookings set during=tstzrange(now() + interval '20 minutes', now() + interval '80 minutes') where id=$1`, [b.id])
  assert.match(await (await req(page, undefined, mine)).text(), /change or cancel here until it starts/)
  await db.all(`update bookings set during=tstzrange(now() + interval '2 hours', now() + interval '3 hours') where id=$1`, [b.id])
  // Too late: the page of the booking says so and offers no button.
  await db.all(`update bookings set created_at=now() - interval '31 minutes' where id=$1`, [b.id])
  assert.match(await (await req(page, undefined, mine)).text(), /too late to change or cancel here/)
  assert.equal((await req(`/b/page?change=${b.id}`, undefined, mine)).headers.get('location'), page)
})

test('an assistant changes a booking only at the price its person agreed to', async () => {
  const { staff, court } = await liveVenue(db, 'botchange'), rami = await person(db, 'Rami'), other = await person(db, 'Other'), b = await B.book(db, rami, slot(court.id, 960)), city = (await V.cities(db))[0]!
  const change = async (a: object, who = rami) => tools(db, BASE).find((t) => t.name === 'change_booking')!.run({ booking_id: b.id, date: D, start: '16:30', ...a } as never, who, city) as any
  const q = await change({ minutes: 90 })
  assert.deepEqual([q.nothing_changed_yet, q.would_be.price, q.price_now], [true, 30, 20])
  assert.equal(localTime((await B.getBooking(db, b.id))!.starts, TZ), '16:00')
  assert.equal(await code(change({ minutes: 90, price: 20 })), 'err_price_moved')
  assert.equal(await code(change({ price: 20 }, other)), 'err_not_found')
  const done = await change({ minutes: 90, price: 30 })
  assert.deepEqual([done.starts, done.price], [`${D} 16:30`, 30])
  // What the venue took off stays off, in the price that is told and in the one that counts.
  await B.lowerPrice(db, staff, b.id, 25_000)
  const less = await change({ start: '16:00', minutes: 60 })
  assert.equal(less.would_be.price, 15)
  assert.equal((await change({ start: '16:00', minutes: 60, price: 15 })).price, 15)
  const by = await liveVenue(db, 'byhand', false), one = await B.book(db, rami, slot(by.court.id, 960))
  await B.updateByVenue(db, by.staff, one.id, 'confirm')
  assert.equal(await code(change({ booking_id: one.id })), 'err_change_ask')
  // A time that is closed or taken gets no price, so nobody is asked about one they can't have.
  assert.equal(await code(change({ start: '12:00', minutes: 60 })), 'err_closed')
  await B.book(db, other, slot(court.id, 1200))
  assert.equal(await code(change({ start: '20:00', minutes: 60 })), 'err_taken')
  assert.equal((await change({ start: '16:00', minutes: 90 })).would_be.price, 25, 'its own old time is not in the way')
})
