import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as B from '../src/core/bookings.ts'
import * as P from '../src/core/pools.ts'
import { saveCourt } from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { startSession } from '../src/core/users.ts'
import { tellLate } from '../src/core/messages.ts'
import { code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'http://localhost:3000', D = tomorrow()
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'dev', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], shares: 'practice' }) })
after(() => db.close())
const club = async (slug: string) => { const k = await liveVenue(db, slug); await db.all(`update venues set guest_auto=true, pay_to='CliQ: CLUB' where id=$1`, [k.venue.id]); return k }
const guest = (n: number) => ({ guest: true as const, name: 'Rami Guest', phone: `07911${String(n).padStart(5, '0')}`, lang: 'en' })
const hold = (court: number, n: number, more: object = {}) => B.book(db, guest(n), { court_id: court, date: D, start_min: 1080, minutes: 60, source: 'web', friends: 4, ...more })
const again = async (b: B.Booking) => (await B.getBooking(db, b.id))!
const cost = async (b: B.Booking, n = 1) => P.priceOf((await again(b)).pool!, await P.sharesIn(db, b.pool!.id), b.currency, n)
const give = async (b: B.Booking, name: string, way: P.Way, more: object = {}, now?: Date) => P.payShare(db, b.pool!.token, { name, way, seen: await cost(b), practice: true, ...more }, now)
const req = (path: string, form?: Record<string, string>, cookie = '') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const minutes = (b: B.Booking) => Math.round((+b.expires_at! - Date.now()) / 60_000)

test('the court is held, and confirmed by itself once everybody has paid', async () => {
  const { staff, venue, court } = await club('p1'), b = await hold(court.id, 1)
  assert.deepEqual([b.status, minutes(b), P.collecting(b), b.pool!.people], ['pending', 10, true, 4])
  assert.equal((await B.pendingRequests(db, staff, venue)).length, 0, 'nothing for the venue to do yet')
  assert.equal(await code(B.updateByVenue(db, staff, b.id, 'confirm')), 'err_pool_wait')
  assert.equal(await code(hold(court.id, 2)), 'err_taken')
  const key = await give(b, 'Rami', 'online')
  assert.equal(minutes(await again(b)), 60)
  assert.equal(await code(give(b, 'Rami', 'online', { key })), 'err_pool_paid')
  assert.equal(await code(give(b, 'Sami', 'online', { practice: false })), 'err_input', 'no pretended payment where practice is off')
  for (const n of ['Sami', 'Omar', 'Zaid']) { assert.equal((await again(b)).paid_minor, 0); await give(b, n, 'online') }
  const done = await again(b), parts = await B.payments(db, staff, done)
  assert.deepEqual([done.status, done.paid_minor, done.price_minor, done.expires_at, parts.map((p) => p.amount_minor), parts.some((p) => p.undo)], ['confirmed', 30000, 30000, null, [7500, 7500, 7500, 7500], false])
  assert.equal(await code(give(b, 'Late', 'online')), 'err_pool_over')
  // Called off in time: what was paid online goes back by itself.
  await B.cancelGuest(db, b.guest_token!)
  assert.deepEqual([(await again(b)).status, (await again(b)).paid_minor], ['cancelled', 0])
})

test('shares that do not divide still add up to the price', async () => {
  const { court } = await club('p2'), b = await hold(court.id, 3, { friends: 7 }), paid: number[] = []
  for (let n = 0; n < 7; n++) { paid.push(await cost(b)); await give(b, `F${n}`, 'online') }
  assert.equal(paid.reduce((n, p) => n + p), 30000); assert.ok(paid.every((p) => p % 50 === 0)); assert.equal((await again(b)).status, 'confirmed')
})

test('by CliQ the venue looks for each share, and one that did not arrive is open again', async () => {
  const { staff, venue, court } = await club('p3'), b = await hold(court.id, 4, { friends: 2 })
  await give(b, 'Rami', 'cliq'); await give(b, 'Sami', 'cliq')
  assert.equal((await again(b)).status, 'pending'); assert.ok(minutes(await again(b)) >= 60)
  assert.equal(await code(give(b, 'Third', 'cliq')), 'err_pool_full')
  assert.deepEqual((await B.pendingRequests(db, staff, venue)).map((k) => k.id), [b.id])
  const [one, two] = await P.sharesIn(db, b.pool!.id)
  assert.equal(await code(P.markShare(db, await person(db), b.id, one!.id, 'in')), 'err_not_staff')
  await P.markShare(db, staff, b.id, one!.id, 'in'); await P.markShare(db, staff, b.id, two!.id, 'gone')
  assert.deepEqual([(await again(b)).status, P.missing((await again(b)).pool!), minutes(await again(b))], ['pending', 1, 30])
  await give(b, 'Sami', 'cliq'); await P.markShare(db, staff, b.id, (await P.sharesIn(db, b.pool!.id)).at(-1)!.id, 'in')
  assert.deepEqual([(await again(b)).status, (await again(b)).paid_by, (await B.pendingRequests(db, staff, venue)).length], ['confirmed', 'cliq', 0])
})

test('when the time runs out the court is free, Finance is empty, and the venue gives CliQ money back', async () => {
  const { staff, venue, court } = await club('p4'), b = await hold(court.id, 5)
  await give(b, 'Rami', 'cliq'); await give(b, 'Sami', 'online'); const [cliq, online] = await P.sharesIn(db, b.pool!.id)
  await P.markShare(db, staff, b.id, cliq!.id, 'in')
  await db.all(`update bookings set expires_at=now() - interval '1 minute' where id=$1`, [b.id])
  await tellLate(db)
  assert.deepEqual([(await again(b)).status, (await again(b)).paid_minor], ['expired', 0])
  assert.equal((await db.one(`select count(*)::int n from alerts where booking_id=$1 and kind='pool_back'`, [b.id]))!.n, 1)
  assert.equal((await db.one(`select count(*)::int n from messages where booking_id=$1`, [b.id]))!.n, 0, 'no WhatsApp message says that the venue did not answer')
  assert.equal(await code(give(b, 'Late', 'online')), 'err_pool_over')
  assert.deepEqual((await B.pendingRequests(db, staff, venue)).map((k) => k.id), [b.id])
  assert.equal(await code(P.markShare(db, staff, b.id, online!.id, 'back')), 'err_not_found')
  await P.markShare(db, staff, b.id, cliq!.id, 'back')
  assert.equal((await B.pendingRequests(db, staff, venue)).length, 0)
  assert.equal((await hold(court.id, 6)).status, 'pending', 'somebody else can have the court')
})

test('two courts are paid as one, and called off as one', async () => {
  const { staff, venue, court } = await club('p5')
  await saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20', peak_price: '30', peak_from: '18:00' })
  const other = (await db.one(`select id from courts where venue_id=$1 and name='Court 2'`, [venue.id]))!.id as number, both = { friends: 8, also: [{ court_id: other, start_min: 1080 }] }
  const a = await hold(court.id, 7, both); await give(a, 'Rami', 'online')
  await B.cancelGuest(db, a.guest_token!)
  assert.deepEqual((await B.partyOf(db, a)).map((k) => k.status), ['cancelled', 'cancelled'])
  const b = await hold(court.id, 8, both); await give(b, 'Rami', 'online')
  await P.payShare(db, b.pool!.token, { name: 'Rami', way: 'online', all: true, seen: await cost(b, 7), practice: true })
  assert.deepEqual((await B.partyOf(db, b)).map((k) => [k.status, k.paid_minor]), [['confirmed', 30000], ['confirmed', 30000]])
})

test('a venue that answers every request itself, and a place without practice, have no split', async () => {
  const { court } = await liveVenue(db, 'p6', false)
  assert.equal(await code(hold(court.id, 9)), 'err_pool_not')
  const k = await club('p7'), q = `/book?${new URLSearchParams({ venue: 'p7', court: String(k.court.id), date: D, start: '1080', minutes: '60', from: 'link' })}`
  assert.match(await (await req(q)).text(), /Split with friends/)
  const off = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
  assert.doesNotMatch(await (await off.request(BASE + q)).text(), /Split with friends/)
  assert.equal((await off.request(`${BASE}/pay/x`)).status, 404)
})

test('friends pay from the link and see how many paid, never who, the number or the whole price', async () => {
  const { staff, court } = await club('p8')
  const r = await req('/book', { venue: 'p8', court: String(court.id), [`seen${court.id}`]: '30000', date: D, start: '1080', minutes: '60', from: 'link', name: 'Rami Guest', phone: '0791177777', pay: 'friends', friends: '4' })
  const mine = r.headers.getSetCookie().find((c) => c.startsWith('mine='))!.split(';')[0]!, page = (await req(r.headers.get('location')!, undefined, mine)).headers.get('location')!
  assert.match(page, /^\/pay\//)
  const own = await (await req(page, undefined, mine)).text(); assert.match(own, /Pay your share first/); assert.match(own, /Send no money/); assert.match(own, /value="CLUB"/); assert.doesNotMatch(own, /data-friends/)
  await req(page, { way: 'online', seen: '7500' }, mine)
  const sent = await (await req(page, undefined, mine)).text(); assert.match(sent, /data-friends/); assert.match(sent, /Pay the rest yourself, JOD.22.50/)
  const friend = await (await req(page)).text(); assert.match(friend, /1 of 4 paid/); assert.match(friend, /JOD.7.50/); assert.doesNotMatch(friend, /Rami|079|JOD.30|\/cancel|data-friends/)
  assert.equal((await req(page, { way: 'online', seen: '7500' }, mine)).status, 303); assert.match(await (await req(page)).text(), /1 of 4 paid/, 'a second press pays nothing twice')
  // Only whoever booked pays for the others, or calls it off.
  await req(page, { way: 'online', seen: '22500', all: '1', name: 'Eve' }); await req(`${page}/cancel`, {}); assert.deepEqual([(await db.one(`select count(*)::int n from pool_shares s join pools p on p.id=s.pool_id where p.token=$1`, [page.slice(5)]))!.n, (await db.one(`select b.status from bookings b join pools p on p.id=b.pool_id where p.token=$1`, [page.slice(5)]))!.status], [1, 'pending'])
  const paid = await req(page, { way: 'cliq', seen: '7500', name: 'Sami' }), share = paid.headers.getSetCookie().find((c) => c.startsWith('share='))!; assert.match(share, new RegExp(`Path=${page}`, 'i'))
  assert.match(await (await req(page, undefined, share.split(';')[0])).text(), /Your share is sent/)
  const b = (await db.one(`select b.id from bookings b join pools p on p.id=b.pool_id where p.token=$1`, [page.slice(5)]))!, boss = `session=${await startSession(db, staff.id)}`, box = await (await req(`/manage/p8/bookings/${b.id}`, undefined, boss)).text()
  assert.match(box, /Friends pay together/); assert.match(box, /Sami/); assert.match(box, /Arrived/); assert.doesNotMatch(box, />Accept</)
  assert.match(await (await req('/manage/home', undefined, boss)).text(), /Check payments/)
})
