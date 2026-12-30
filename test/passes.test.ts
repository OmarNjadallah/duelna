import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as A from '../src/core/accounts.ts'
import { addDays, today, type User } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/customers.ts'
import { deleteAccount } from '../src/core/account.ts'
import * as P from '../src/core/passes.ts'
import { venueStats } from '../src/core/bookings.ts'
import { courts, saveCourt } from '../src/core/venues.ts'
import { code, freshDb, liveVenue, person, tomorrow, TZ } from './helpers.ts'

const db = await freshDb(), { staff, venue, court } = await liveVenue(db), T = today(TZ), month = T.slice(0, 7)
const add = async (o: Partial<Parameters<typeof B.addByVenue>[3]> = {}) => (await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 16 * 60, minutes: 60, name: 'Rami', phone: '0791111111', ...o })).ids[0]!
const get = async (id: number) => (await B.getBooking(db, id))!, left = async (id: number) => (await P.holders(db, staff, venue)).live.find((p) => p.id === id)?.left
const income = async () => (await A.month(db, staff, venue, month)).income
const ten = await P.savePlan(db, staff, venue, { kind: 'package', name: 'Ten games', price_minor: 180_000, games: 10, minutes: 60, months: 3 })
const club = await P.savePlan(db, staff, venue, { kind: 'membership', name: 'Gold', price_minor: 30_000, off: 20, months: 1 })

test('a package is paid once and its games cost nothing more', async () => {
  const before = await income(), id = await P.sell(db, staff, venue, { plan: ten, name: 'Rami', phone: '079 111 1111', method: 'cash' })
  assert.equal(await income(), before + 180_000)
  const b = await add(), offer = await P.offers(db, await get(b))
  assert.equal(offer.pack!.id, id)
  await P.usePass(db, staff, b, id)
  const paid = await get(b)
  assert.equal(paid.paid_minor, paid.price_minor); assert.equal(paid.paid_by, 'pass')
  assert.equal(await left(id), 9)
  assert.equal(await income(), before + 180_000)
  assert.equal(await code(P.usePass(db, staff, b, id)), 'err_status')
  // No money can be given back for it.
  assert.equal(await code(B.addPayment(db, staff, b, -100, 'cash')), 'err_refund')
  await B.updateByVenue(db, staff, b, 'cancel')
  assert.equal(await left(id), 10); assert.equal((await get(b)).paid_minor, 0)
})
test('a longer or dearer game follows, and what no longer fits is open again', async () => {
  const id = (await P.holders(db, staff, venue)).live[0]!.id, b = await add()
  await P.usePass(db, staff, b, id)
  await B.moveBooking(db, staff, b, { court_id: court.id, date: tomorrow(), start_min: 18 * 60, minutes: 120 })
  assert.equal(await left(id), 8)
  const now = await get(b); assert.equal(now.price_minor, 60_000); assert.equal(now.paid_minor, 60_000)
  await B.lowerPrice(db, staff, b, 0)
  assert.equal(await left(id), 10); assert.equal((await get(b)).paid_minor, 0)
  await B.updateByVenue(db, staff, b, 'cancel')
  const c = await add({ minutes: 60 })
  await db.all(`update passes set games=1 where id=$1`, [id])
  await P.usePass(db, staff, c, id)
  await B.moveBooking(db, staff, c, { court_id: court.id, date: tomorrow(), start_min: 16 * 60, minutes: 120 })
  const open = await get(c); assert.equal(open.paid_minor, 0); assert.equal(await left(id), 1)
  await db.all(`update passes set games=10 where id=$1`, [id])
  await P.usePass(db, staff, c, id)
  await B.undoSettle(db, staff, c)
  assert.equal(await left(id), 10); assert.equal((await get(c)).paid_minor, 0)
  await B.updateByVenue(db, staff, c, 'cancel')
})
test('the last game goes to one booking only, and never to somebody else', async () => {
  const id = (await P.holders(db, staff, venue)).live[0]!.id
  await db.all(`update passes set games=1 where id=$1`, [id])
  const a = await add(), b = await add({ start_min: 17 * 60 }), other = await add({ start_min: 19 * 60, phone: '0792222222' })
  assert.deepEqual((await Promise.all([a, b].map((k) => code(P.usePass(db, staff, k, id))))).sort(), ['err_pass_empty', 'ok'])
  assert.equal(await code(P.usePass(db, staff, other, id)), 'err_pass_other')
  assert.deepEqual(await P.offers(db, await get(other)), { pack: undefined, member: undefined })
  await db.all(`update passes set games=10 where id=$1`, [id])
  for (const k of [a, b, other]) await B.updateByVenue(db, staff, k, 'cancel')
})
test('a package ends on its day', async () => {
  const id = (await P.holders(db, staff, venue)).live[0]!.id, b = await add()
  await db.all(`update passes set starts_on=$2::date-5, ends_on=$2 where id=$1`, [id, T])
  assert.equal((await P.offers(db, await get(b))).pack, undefined)
  assert.equal(await code(P.usePass(db, staff, b, id)), 'err_pass_not')
  await db.all(`update passes set starts_on=$2, ends_on=$3 where id=$1`, [id, T, P.endOf(T, 3)])
  await B.updateByVenue(db, staff, b, 'cancel')
  assert.equal(P.endOf('2026-12-29', 3), '2027-03-28'); assert.equal(P.endOf('2027-01-31', 1), '2027-02-28'); assert.equal(P.endOf('2027-01-01', 12), '2027-12-31')
})
test('a member pays less, once, and the next month follows this one', async () => {
  const id = await P.sell(db, staff, venue, { plan: club, name: 'Dina', phone: '0793333333', method: 'card' })
  const b = await get(await add({ name: 'Dina', phone: '0793333333' }))
  assert.equal(b.price_minor, 16_000); assert.equal(b.first_price_minor, 20_000)
  assert.equal((await P.offers(db, b)).member, undefined)
  const typed = await add({ name: 'Dina', phone: '0793333333', start_min: 17 * 60, price_minor: 20_000 })
  await P.toMemberPrice(db, staff, typed)
  assert.equal((await get(typed)).price_minor, 16_000)
  assert.equal(await code(P.toMemberPrice(db, staff, typed)), 'err_pass_not')
  assert.equal(await code(P.sell(db, staff, venue, { plan: club, name: 'Dina', phone: '0793333333', method: 'card' })), 'err_pass_twice')
  await db.all(`update passes set created_at=now() - interval '1 hour' where id=$1`, [id])
  const next = await P.sell(db, staff, venue, { plan: club, name: 'Dina', phone: '0793333333', method: 'card' }), all = (await db.all(`select id, starts_on::text s, ends_on::text e from passes where phone='+962793333333' order by id`))
  assert.equal(all[1]!.id, next); assert.equal(all[1]!.s, addDays(all[0]!.e, 1))
  for (const k of [b.id, typed]) await B.updateByVenue(db, staff, k, 'cancel')
})
test('the cash count and the income hold a sale once, and undoing it takes it out', async () => {
  const before = await income(), cash = (await K.cash(db, staff, venue)).taken, id = await P.sell(db, staff, venue, { plan: ten, name: 'Omar K', phone: '0794444444', method: 'cash' })
  const k = await K.cash(db, staff, venue); assert.equal(k.taken, cash + 180_000)
  const count = await K.countCash(db, staff, venue, { counted: k.taken, seen: k.taken })
  assert.equal((await K.cash(db, staff, venue)).taken, 0)
  await K.undoCount(db, staff, venue, count.id)
  assert.equal((await K.cash(db, staff, venue)).taken, cash + 180_000)
  await P.unsell(db, staff, venue, id)
  assert.equal(await income(), before); assert.equal((await K.cash(db, staff, venue)).taken, cash)
  assert.equal(await code(P.unsell(db, staff, venue, id)), 'err_not_found')
})
test('ending one early gives back the unused part, never more than was paid', async () => {
  const id = await P.sell(db, staff, venue, { plan: ten, name: 'Lama', phone: '0795555555', method: 'cliq' }), b = await add({ name: 'Lama', phone: '0795555555' })
  await P.usePass(db, staff, b, id)
  assert.equal(await code(P.unsell(db, staff, venue, id)), 'err_status')
  const p = (await P.holders(db, staff, venue)).live.find((k) => k.id === id)!
  assert.equal(P.fairRefund(p, 'JOD', T), 162_000)
  assert.equal(await code(P.endPass(db, staff, venue, id, { minor: 180_001, method: 'cash' })), 'err_refund')
  const before = await income()
  await P.endPass(db, staff, venue, id, { minor: 162_000, method: 'cash' })
  assert.equal(await income(), before - 162_000)
  // The game that was booked with it stays paid.
  assert.equal((await get(b)).paid_minor, 20_000)
  await B.updateByVenue(db, staff, b, 'cancel')
})
test('customers and courts count money, not games from a package', async () => {
  const id = await P.sell(db, staff, venue, { plan: ten, name: 'Sami', phone: '0796666666', method: 'cash' }), b = await add({ name: 'Sami', phone: '0796666666' })
  await P.usePass(db, staff, b, id)
  await db.all(`update bookings set during=tstzrange(now() - interval '3 hours', now() - interval '2 hours') where id=$1`, [b])
  assert.equal((await K.customer(db, staff, venue, b)).person.spent, 180_000)
  assert.equal((await venueStats(db, staff, venue)).find((r) => r.id === court.id)!.paid, 0)
  await B.updateByVenue(db, staff, b, 'no_show')
  assert.equal(await left(id), 9)
})
test('booking online: a proven number gets its price and its games, a typed one hears nothing', async () => {
  const p = await person(db, 'Nour'), phone = p.phone, day = addDays(T, 3), at = (start_min: number, o = {}) => ({ court_id: court.id, date: day, start_min, minutes: 60, source: 'web' as const, seen_minor: 20_000, ...o })
  await P.sell(db, staff, venue, { plan: club, name: 'Nour', phone, method: 'cash' })
  const pack = await P.sell(db, staff, venue, { plan: ten, name: 'Nour', phone, method: 'cash' })
  assert.equal((await B.book(db, p, at(16 * 60))).price_minor, 20_000)
  assert.equal(await code(B.book(db, p, at(17 * 60, { pass: pack }))), 'err_not_found')
  assert.deepEqual(await P.myPasses(db, p), [])
  await db.all(`update users set phone_checked_at=now() where id=$1`, [p.id])
  assert.equal((await P.myPasses(db, p)).length, 2)
  const b = await B.book(db, p, at(17 * 60, { pass: pack }))
  assert.equal(b.price_minor, 16_000); assert.equal(b.paid_minor, 16_000); assert.equal(await left(pack), 9)
  await B.changeOwn(db, b, p, { court_id: court.id, date: day, start_min: 20 * 60, minutes: 60, seen_minor: 30_000 })
  const now = await get(b.id); assert.equal(now.paid_minor, now.price_minor)
  await B.cancelMine(db, p, b.id)
  assert.equal(await left(pack), 10)
  assert.equal(await code(B.book(db, { guest: true, name: 'Nour', phone, lang: 'en' }, at(18 * 60, { pass: pack, seen_minor: 30_000 }))), 'err_input')
  await deleteAccount(db, p)
  assert.equal(await left(pack), undefined)
})
test('another venue sees and uses nothing of it', async () => {
  const two = await liveVenue(db, 'other'), id = (await P.holders(db, staff, venue)).live.find((p) => p.kind === 'package')!.id
  assert.equal(await code(P.endPass(db, two.staff, two.venue, id, { minor: 0 })), 'err_not_found')
  assert.equal(await code(P.sell(db, two.staff, two.venue, { plan: ten, name: 'Xx', phone: '0791111111', method: 'cash' })), 'err_not_found')
  assert.equal(await code(P.holders(db, two.staff, venue)), 'err_not_staff')
  const desk = { ...(staff as User), desk: { device: 1, venue: venue.id } } as User
  assert.equal(await code(P.savePlan(db, desk, venue, { kind: 'package', name: 'Cheap', price_minor: 1, games: 1 })), 'err_not_staff')
  const b = (await B.addByVenue(db, two.staff, two.venue, { court_id: two.court.id, date: tomorrow(), start_min: 16 * 60, minutes: 60, name: 'Rami', phone: '0791111111' })).ids[0]!
  assert.equal(await code(P.usePass(db, two.staff, b, id)), 'err_not_found')
})
test('a customer can move what a package paid for only to where the package counts; the venue decides for itself', async () => {
  const p = await person(db, 'Mover'), day = addDays(T, 2); await db.all(`update users set phone_checked_at=now() where id=$1`, [p.id])
  await saveCourt(db, staff, venue.id, { name: 'Pitch', sport: 'soccer', open: '16:00', close: '01:00', price: '100' })
  const pitch = (await courts(db, venue.id)).find((c) => c.name === 'Pitch')!, plan = await P.savePlan(db, staff, venue, { kind: 'package', name: 'Padel only', price_minor: 90_000, games: 5, sport: court.sport, months: 1 }), id = await P.sell(db, staff, venue, { plan, name: 'Mover', phone: p.phone!, method: 'cash' })
  const b = (await B.getBooking(db, (await B.book(db, p, { court_id: court.id, date: day, start_min: 16 * 60, minutes: 60, source: 'web', pass: id })).id))!, to = (o: object = {}) => B.changeOwn(db, b, p, { court_id: court.id, date: day, start_min: 17 * 60, minutes: 60, ...o })
  assert.equal(b.pass_minor, b.price_minor)
  assert.equal(await code(to({ court_id: pitch.id })), 'err_pass_move')
  await db.all(`update passes set ends_on=$2 where id=$1`, [id, day])
  assert.equal(await code(to({ date: addDays(day, 1) })), 'err_pass_move')
  const same = await get(b.id); assert.deepEqual([same.court, +same.starts, same.pass_minor], [b.court, +b.starts, b.pass_minor], 'nothing moved')
  await to(); assert.equal((await get(b.id)).pass_minor, (await get(b.id)).price_minor)
  await B.moveBooking(db, staff, b.id, { court_id: pitch.id, date: day, start_min: 17 * 60, minutes: 60 })
  assert.equal((await get(b.id)).court, 'Pitch')
  await B.updateByVenue(db, staff, b.id, 'cancel')
})
