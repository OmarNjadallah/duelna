/** What a venue sells next to its courts: added while booking or later, paid with the court, handed over at the counter. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { month } from '../src/core/accounts.ts'
import { addDays, today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import * as P from '../src/core/passes.ts'
import * as S from '../src/core/shop.ts'
import * as U from '../src/core/users.ts'
import { saveCourt } from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example', club = '/manage/club', PIN = '4826', far = addDays(today(TZ), 3)
let db: Db, app: ReturnType<typeof buildApp>, at: Awaited<ReturnType<typeof liveVenue>>, hers: string, water: S.Item, balls: S.Item
const as = async (u: { id: number }) => `session=${await U.startSession(db, u.id)}`
const req = (path: string, cookie?: string, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { ...(cookie && { cookie }), ...(form && { origin: BASE }) } })
const text = async (path: string, cookie?: string) => { const r = await req(path, cookie); assert.equal(r.status, 200, path); return (await r.text()).replace(/\u00a0/g, ' ') }
const has = (page: string, want: RegExp, not = false) => assert.ok(want.test(page) !== not, `${not ? 'has' : 'lacks'} ${want}`)
const get = async (id: number) => (await B.getBooking(db, id))!, sums = async (id: number) => { const b = await get(id); return [b.price_minor, b.shop_minor, B.courtPrice(b)] }
/** An hour at 20 before six and at 30 after it, booked by a customer. */
const book = async (start_min: number, items?: S.Want[], by?: Awaited<ReturnType<typeof person>>, more: object = {}) => B.book(db, by ?? await person(db, 'Lina'), { court_id: at.court.id, date: far, start_min, minutes: 60, source: 'web', items, ...more })
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }); at = await liveVenue(db); hers = await as(at.staff) })
after(() => db.close())

test('a venue without items shows nothing, and fills its list in Settings', async () => {
  const lina = await as(await person(db, 'Lina')), last = `/book?${new URLSearchParams({ venue: 'club', court: String(at.court.id), date: tomorrow(), start: '1140', minutes: '60' })}`
  has(await text(last, lina), /shopopen/, true)
  await req(`${club}/shop`, lina, { what: 'save', kind: 'water', price: '0.5' }); assert.equal((await S.menu(db, at.venue.id)).length, 0)
  await req(`${club}/shop`, hers, { what: 'save', kind: 'water', price: '0.5' }); await req(`${club}/shop`, hers, { what: 'save', kind: 'balls', price: '4', name: 'Head Pro' })
  assert.equal(await code(S.saveItem(db, at.staff, at.venue, { kind: 'water', price_minor: 700 })), 'err_shop_twice')
  assert.equal(await code(S.saveItem(db, at.staff, at.venue, { kind: 'other', price_minor: 700 })), 'err_name');
  [water, balls] = (await S.menu(db, at.venue.id)) as [S.Item, S.Item]
  assert.deepEqual([water.price_minor, balls.name], [500, 'Head Pro'])
  has(await text(last, lina), /Add water and balls/); has(await text(`${club}/setup?open=shop`, hers), /Head Pro/)
})

test('items ordered while booking are paid with the court, at the price that was shown', async () => {
  const lina = await person(db, 'Lina'), cookie = await as(lina), form = { venue: 'club', court: String(at.court.id), date: far, start: '960', minutes: '60', [`item${water.id}`]: '4', [`item${balls.id}`]: '1', [`cost${balls.id}`]: '4000' }
  has(await (await req('/book', cookie, { ...form, [`cost${water.id}`]: '400' })).text(), new RegExp(`name="item${water.id}"[^>]*value="4"`)); assert.equal((await B.myBookings(db, lina)).length, 0)
  assert.equal((await req('/book', cookie, { ...form, [`cost${water.id}`]: '500' })).status, 303)
  const b = (await B.myBookings(db, lina))[0]!
  assert.deepEqual(await sums(b.id), [26_000, 6000, 20_000])
  // A new price is for the next bookings.
  await S.saveItem(db, at.staff, at.venue, { id: water.id, kind: 'water', price_minor: 1000 }); assert.equal((await get(b.id)).shop_minor, 6000)
  await S.saveItem(db, at.staff, at.venue, { id: water.id, kind: 'water', price_minor: 500 })
  // More of it later, and less again, until it was paid.
  await req(`/bookings/${b.id}/items`, cookie, { [`item${water.id}`]: '6' }); assert.deepEqual(await sums(b.id), [27_000, 7000, 20_000])
  await req(`/bookings/${b.id}/items`, await as(await person(db, 'Else')), { [`item${water.id}`]: '0' }); assert.equal((await get(b.id)).shop_minor, 7000)
  await B.addPayment(db, at.staff, b.id, 27_000, 'cash')
  assert.equal(await code(S.orderOwn(db, b.id, lina, [{ id: water.id, qty: 0 }])), 'err_shop_paid')
  assert.equal((await month(db, at.staff, at.venue, today(TZ).slice(0, 7))).shop, 7000)
})

test('sold out, taken off the list or of another venue: it cannot be ordered', async () => {
  const other = await liveVenue(db, 'other'); await S.saveItem(db, other.staff, other.venue, { kind: 'water', price_minor: 1 }); const theirs = (await S.menu(db, other.venue.id))[0]!
  assert.equal(await code(book(1020, [{ id: theirs.id, qty: 1 }])), 'err_shop_gone')
  assert.equal(await code(S.setItem(db, at.staff, at.venue, theirs.id, 'out')), 'err_not_found'); assert.equal(await code(S.setItem(db, other.staff, at.venue, water.id, 'out')), 'err_not_staff')
  await S.setItem(db, at.staff, at.venue, balls.id, 'out'); assert.equal(await code(book(1020, [{ id: balls.id, qty: 1 }])), 'err_shop_gone'); await S.setItem(db, at.staff, at.venue, balls.id, 'in')
  await S.setItem(db, at.staff, at.venue, balls.id, 'close'); assert.equal((await S.menu(db, at.venue.id)).length, 1); await S.setItem(db, at.staff, at.venue, balls.id, 'open'); assert.equal((await S.menu(db, at.venue.id)).length, 2)
})

test('moving a booking and changing its price are about the court, the items stay', async () => {
  const b = await book(1080, [{ id: balls.id, qty: 2 }])
  assert.deepEqual(await sums(b.id), [38_000, 8000, 30_000])
  await B.moveBooking(db, at.staff, b.id, { court_id: at.court.id, date: far, start_min: 1020, minutes: 60, price_minor: 20_000 }); assert.deepEqual(await sums(b.id), [28_000, 8000, 20_000])
  await B.lowerPrice(db, at.staff, b.id, 10_000); assert.deepEqual(await sums(b.id), [18_000, 8000, 10_000]); assert.equal((await get(b.id)).first_price_minor, 38_000)
})

test('a package pays for the court and never for the items', async () => {
  const plan = await P.savePlan(db, at.staff, at.venue, { kind: 'package', name: 'Ten', price_minor: 180_000, games: 10, minutes: 60, months: 3 }), rami = await person(db, 'Rami'), pass = await P.sell(db, at.staff, at.venue, { plan, name: 'Rami', phone: rami.phone!, method: 'cash' })
  const b = await book(1140, [{ id: balls.id, qty: 1 }], rami)
  await P.usePass(db, at.staff, b.id, pass)
  let k = await get(b.id); assert.deepEqual([k.pass_minor, B.leftOf(k)], [30_000, 4000])
  // Adding to it does not take more from the package.
  await S.orderFor(db, at.staff, b.id, [{ id: water.id, qty: 2 }]); k = await get(b.id); assert.deepEqual([k.pass_minor, B.leftOf(k)], [30_000, 5000])
})

test('the front desk adds, hands over and takes that back; what is added later is to hand over again', async () => {
  const link = await D.makeDeskLink(db, at.staff, at.venue, PIN), cookie = `desk=${await D.connectDesk(db, link, PIN, 'Counter')}`, b = await book(1200), to = `/desk/bookings/${b.id}`
  has(await text(to, cookie), /Add items/)
  await req(to, cookie, { action: 'items', date: far, [`item${water.id}`]: '3' }); assert.equal((await get(b.id)).shop_minor, 1500)
  has(await text(to, cookie), /3 × Water/)
  await req(to, cookie, { action: 'given', date: far }); assert.ok((await get(b.id)).items_given_at)
  assert.equal(await code(S.orderOwn(db, b.id, at.staff, [{ id: water.id, qty: 4 }])), 'err_shop_late')
  await req(to, cookie, { action: 'not_given', date: far }); assert.equal((await get(b.id)).items_given_at, null)
  await req(to, cookie, { action: 'given', date: far }); await S.orderFor(db, at.staff, b.id, [{ id: balls.id, qty: 1 }]); assert.equal((await get(b.id)).items_given_at, null)
  assert.equal(await code(S.orderFor(db, await person(db, 'Else'), b.id, [{ id: water.id, qty: 0 }])), 'err_not_staff')
  assert.match(await text('/manage/history?venue=club', hers), /Items handed over/)
})

test('of two courts one is called off: the items go to the one that stands', async () => {
  await saveCourt(db, at.staff, at.venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20', peak_price: '30', peak_from: '18:00' })
  const two = (await db.one<{ id: number }>(`select id from courts where venue_id=$1 and name='Court 2'`, [at.venue.id]))!.id, lina = await person(db, 'Lina')
  const b = await book(1260, [{ id: water.id, qty: 2 }], lina, { also: [{ court_id: two, start_min: 1260 }] }), [a, c] = await B.partyOf(db, b)
  const [holds, rest] = a!.shop_minor ? [a!, c!] : [c!, a!]
  assert.deepEqual([holds.shop_minor, rest.shop_minor], [1000, 0])
  await B.updateByVenue(db, at.staff, holds.id, 'cancel')
  assert.deepEqual([await sums(holds.id), await sums(rest.id)], [[30_000, 0, 30_000], [31_000, 1000, 30_000]])
})
