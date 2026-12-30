import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as A from '../src/core/accounts.ts'
import { addDays, today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/coaches.ts'
import * as P from '../src/core/passes.ts'
import { saveCourt, courts } from '../src/core/venues.ts'
import { code, freshDb, liveVenue, person, tomorrow, TZ } from './helpers.ts'

const db = await freshDb(), { staff, venue, court } = await liveVenue(db), T = today(TZ)
await saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20' })
const two = (await courts(db, venue.id)).find((c) => c.id !== court.id)!
const half = await K.saveCoach(db, staff, venue, { name: 'Yousef', phone: '0791111111', price_minor: 40_000, pay: 'percent', percent: 50 })
const flat = await K.saveCoach(db, staff, venue, { name: 'Lana', price_minor: 36_000, pay: 'hour', hour_minor: 15_000 })
const add = async (o: Partial<Parameters<typeof B.addByVenue>[3]> = {}) => (await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 16 * 60, minutes: 60, name: 'Rami', phone: '0792222222', coach: half, ...o })).ids[0]!
const get = async (id: number) => (await B.getBooking(db, id))!, owed = async (id: number) => (await K.coachWeek(db, staff, venue, T)).find((c) => c.id === id)!.owed
const past = (id: number, hours: number, long = 1) => db.all(`update bookings set during=tstzrange(now() - make_interval(hours => $2), now() - make_interval(hours => $2) + make_interval(hours => $3)) where id=$1`, [id, hours, long])

test('a lesson costs what the coach costs, and one coach is in one place at a time', async () => {
  const a = await add({ minutes: 90 }), b = await get(a)
  assert.equal(b.price_minor, 60_000); assert.equal(b.coach, 'Yousef')
  assert.equal(await code(add({ court_id: two.id })), 'err_coach_busy')
  const other = await add({ court_id: two.id, coach: flat })
  assert.equal(await code(K.changeCoach(db, staff, other, half)), 'err_coach_busy')
  // To a dearer hour it keeps its price, and a shorter one costs less.
  await B.moveBooking(db, staff, a, { court_id: court.id, date: tomorrow(), start_min: 19 * 60, minutes: 90 })
  assert.equal((await get(a)).price_minor, 60_000)
  await B.moveBooking(db, staff, a, { court_id: court.id, date: tomorrow(), start_min: 19 * 60, minutes: 60 })
  assert.equal((await get(a)).price_minor, 40_000)
  assert.equal(await code(add({ also: [two.id], start_min: 21 * 60 })), 'err_coach_one')
  for (const k of [a, other]) await B.updateByVenue(db, staff, k, 'cancel')
})
test('a day off takes no lessons', async () => {
  const day = addDays(T, 5)
  await K.setOff(db, staff, venue, half, day, true)
  assert.equal(await code(add({ date: day })), 'err_coach_off')
  const a = await add()
  assert.equal(await code(B.moveBooking(db, staff, a, { court_id: court.id, date: day, start_min: 16 * 60, minutes: 60 })), 'err_coach_off')
  const { coach } = await K.coachBy(db, (await K.coaches(db, staff, venue)).find((c) => c.id === half)!.token)
  assert.equal(await code(K.setOff(db, coach, venue, flat, day, true)), 'err_not_staff')
  await K.setOff(db, coach, venue, half, day, false)
  await B.updateByVenue(db, staff, a, 'cancel')
  const r = await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 16 * 60, minutes: 60, name: 'Weekly', weeks: 4, coach: half })
  assert.equal(r.booked.length, 4)
  await B.updateByVenue(db, staff, r.ids[0]!, 'cancel_series')
})
test('what a coach is owed: only lessons that were given, and less what they got', async () => {
  const a = await add(), b = await add({ coach: flat, court_id: two.id }), gone = await add({ start_min: 18 * 60 })
  assert.equal(await owed(half), 0)
  await past(a, 5); await past(b, 5, 2); await past(gone, 3)
  assert.equal(await owed(half), 40_000); assert.equal(await owed(flat), 30_000)
  await B.updateByVenue(db, staff, gone, 'no_show')
  assert.equal(await owed(half), 20_000)
  // Other terms from now on change nothing about lessons that were booked before.
  await K.saveCoach(db, staff, venue, { id: half, name: 'Yousef', price_minor: 50_000, pay: 'percent', percent: 10 })
  assert.equal(await owed(half), 20_000)
  assert.equal(await code(K.payCoach(db, staff, venue, half, 20_000, 19_000)), 'err_sum_moved')
  assert.equal(await code(K.payCoach(db, staff, venue, half, 20_001, 20_000)), 'err_over')
  await K.payCoach(db, staff, venue, half, 15_000, 20_000)
  assert.equal(await owed(half), 5_000)
  const r = await A.month(db, staff, venue, T.slice(0, 7)), e = r.expenses.find((x) => x.note === 'Yousef')!
  assert.equal(e.category, 'salaries'); assert.equal(e.amount_minor, 15_000)
  const line = await A.removeExpense(db, staff, venue, e.id)
  assert.equal(await owed(half), 20_000)
  await A.restoreExpense(db, staff, venue, line!)
  assert.equal(await owed(half), 5_000)
})
test('a package for lessons pays for lessons only, and the coach still gets their part', async () => {
  const plan = await P.savePlan(db, staff, venue, { kind: 'package', name: 'Five lessons', price_minor: 150_000, games: 5, lessons: true }), id = await P.sell(db, staff, venue, { plan, name: 'Rami', phone: '0792222222', method: 'cash' })
  const game = await add({ coach: undefined, start_min: 20 * 60 }), lesson = await add({ coach: flat, start_min: 21 * 60 })
  assert.equal(await code(P.usePass(db, staff, game, id)), 'err_pass_not')
  await P.usePass(db, staff, lesson, id)
  assert.equal(await code(K.changeCoach(db, staff, lesson, null)), 'err_pass_not')
  const before = await owed(flat); await past(lesson, 9)
  assert.equal(await owed(flat), before + 15_000)
})
test('the coach’s own page: their lessons, no phone numbers, and it ends with them', async () => {
  const token = (await K.coaches(db, staff, venue)).find((c) => c.id === flat)!.token, { coach } = await K.coachBy(db, token), page = await K.coachPage(db, coach, venue, T)
  assert.equal(page.owed, await owed(flat))
  assert.ok(!JSON.stringify(page).includes('792222222'))
  assert.ok(!JSON.stringify(page).includes('Yousef'))
  await K.newLink(db, staff, venue, flat)
  assert.equal(await code(K.coachBy(db, token)), 'err_not_found')
  await K.closeCoach(db, staff, venue, flat)
  // Still in the list, because money is owed.
  assert.ok(await owed(flat) > 0)
  assert.equal(await code(add({ coach: flat })), 'err_not_found')
  const o = await liveVenue(db, 'other')
  assert.equal(await code(K.coachWeek(db, o.staff, venue, T)), 'err_not_staff')
  assert.equal(await code(K.payCoach(db, o.staff, o.venue, half, 1, 1)), 'err_not_found')
})
test('the coach’s page hides a number that a customer typed in a note, and its days off can’t flood History', async () => {
  const id = await K.saveCoach(db, staff, venue, { name: 'Quiet', price_minor: 30_000, pay: 'percent', percent: 50 }), c = (await K.coaches(db, staff, venue)).find((k) => k.id === id)!, date = addDays(T, 9), b = await add({ coach: id, date })
  await db.all(`update bookings set customer_note=$2 where id=$1`, [b, 'Bring 2 rackets at 18:30, call +962 79-222 2222 or ٠٧٩٢٢٢٢٢٢٢'])
  const page = await K.coachPage(db, c, venue, date), note = page.lessons.find((l) => l.id === b)!.note
  assert.equal(note, 'Bring 2 rackets at 18:30, call … or …')
  const day = addDays(T, 20); let last = 0
  await (async () => { for (; last < 200; last++) await K.setOff(db, c, venue, id, day, last % 2 === 0) })().catch((e) => assert.equal(e.key, 'err_off_often'))
  assert.ok(last >= 40 && last <= 60, `${last} presses went through`)
  // The venue can still set it.
  await K.setOff(db, staff, venue, id, addDays(day, 1), true)
})
test('customers see only times when a coach and a court are both free, and book the lesson at the price they saw', async () => {
  const { staff, venue, court } = await liveVenue(db, 'lessons'), day = addDays(T, 3), rami = await person(db, 'Student')
  const ask = async (o: Partial<Parameters<typeof K.lessonTimes>[2]> = {}) => (await K.lessonTimes(db, venue, { sport: court.sport, minutes: 60, dates: [day], ...o })).get(day) ?? [], at18 = async (coach?: number) => (await ask({ coach })).find((s) => s.min === 18 * 60)
  assert.equal((await ask()).length, 0, 'nobody teaches here')
  const terms = { pay: 'percent' as const, percent: 50 }, cheap = await K.saveCoach(db, staff, venue, { name: 'Cheap', price_minor: 30_000, ...terms }), dear = await K.saveCoach(db, staff, venue, { name: 'Dear', price_minor: 50_000, ...terms })
  assert.equal((await at18())!.coach.id, cheap); assert.equal((await at18(dear))!.price, 50_000)
  assert.deepEqual(Object.keys((await at18())!.coach).sort(), ['id', 'name', 'price_minor', 'sports'], 'no number and no private link')
  const want = (o: object = {}) => B.book(db, rami, { court_id: court.id, coach: cheap, date: day, start_min: 18 * 60, minutes: 60, source: 'web', seen_minor: 30_000, ...o })
  assert.equal(await code(want({ seen_minor: 20_000 })), 'err_price_moved')
  const b = (await B.getBooking(db, (await want()).id))!
  assert.equal(b.coach, 'Cheap'); assert.equal(b.price_minor, 30_000); assert.equal(B.canCancel(b), true); assert.equal(B.canChange(b), false)
  assert.equal(await at18(dear), undefined, 'the only court is taken')
  await saveCourt(db, staff, venue.id, { name: 'Second', sport: court.sport, open: '16:00', close: '01:00', price: '20' })
  const second = (await courts(db, venue.id)).find((c) => c.id !== court.id)!
  assert.equal((await at18())!.coach.id, dear); assert.equal((await at18())!.court.id, second.id); assert.equal(await at18(cheap), undefined)
  assert.equal(await code(want({ court_id: second.id })), 'err_coach_busy')
  await K.setOff(db, staff, venue, dear, day, true); assert.equal(await at18(), undefined); await K.setOff(db, staff, venue, dear, day, false)
  // Not online, or another sport: neither shown nor bookable by sending their number in the form.
  await K.saveCoach(db, staff, venue, { id: dear, name: 'Dear', price_minor: 50_000, ...terms, online: false })
  assert.equal(await at18(), undefined); assert.equal(await code(want({ court_id: second.id, coach: dear, seen_minor: 50_000 })), 'err_not_bookable')
  await saveCourt(db, staff, venue.id, { name: 'Tennis', sport: 'tennis', open: '16:00', close: '01:00', price: '20' })
  await K.saveCoach(db, staff, venue, { id: dear, name: 'Dear', price_minor: 50_000, ...terms, sports: ['tennis'] })
  assert.equal(await at18(), undefined); assert.equal((await ask({ sport: 'tennis', coach: dear })).length > 0, true)
  assert.equal(await code(want({ court_id: second.id, coach: dear, seen_minor: 50_000 })), 'err_not_bookable')
})
