import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as A from '../src/core/accounts.ts'
import * as B from '../src/core/bookings.ts'
import * as O from '../src/core/owner.ts'
import { addDays, at, today, type User } from '../src/core/base.ts'
import type { Db } from '../src/db.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person } from './helpers.ts'

let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())
const T = today(TZ), BASE = 'https://p.example'
/** A game of 20 JOD, and what was paid for it when. */
const game = async (court: number, starts: Date, paid: [number, Date, string?][] = [], o: { name?: string; phone?: string; status?: string; price?: number } = {}) => {
  const sum = paid.reduce((n, [k]) => n + k, 0), id = (await db.one(`insert into bookings (court_id,during,status,source,customer_name,customer_phone,price_minor,paid_minor) values ($1,tstzrange($2,$3),$4,'venue',$5,$6,$7,$8) returning id`, [court, starts, new Date(+starts + 36e5), o.status ?? 'completed', o.name ?? 'x', o.phone ?? null, o.price ?? 20_000, sum]))!.id as number
  for (const [n, when, how] of paid) await db.all(`insert into payments (booking_id,amount_minor,method,created_at) values ($1,$2,$3,$4)`, [id, n, how ?? 'cash', when])
  return id
}
const web = async (user: User) => { const app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }), cookie = `session=${await startSession(db, user.id)}`
  return { get: (p: string, lang = 'en') => app.request(BASE + p, { headers: { cookie: `${cookie}; lang=${lang}` } }), post: (p: string, f: Record<string, string>) => app.request(BASE + p, { method: 'POST', headers: { cookie, origin: BASE }, body: new URLSearchParams(f) }) } }

test('this month is held against the month before until the same day and hour', async () => {
  const { staff, venue, court } = await liveVenue(db, 'pace'), now = at('2026-03-10', 1200, TZ), pay = (d: string, min: number, n: number, how = 'cash') => game(court.id, at(d, min, TZ), [[n, at(d, min, TZ), how]])
  await pay('2026-01-20', 1000, 1_000); await pay('2026-02-01', 30, 5_000) // Half past midnight already belongs to the new month.
  await pay('2026-02-10', 1100, 7_000); await pay('2026-02-10', 1201, 9_000); await pay('2026-02-28', 1100, 11_000)
  await pay('2026-03-01', 1000, 20_000); await pay('2026-03-10', 1000, 10_000, 'card')
  const [b] = await O.books(db, staff, [venue], '2026-03', now)
  assert.deepEqual([b!.income, b!.then, b!.was, b!.whole, b!.running, b!.known, b!.last], [30_000, 12_000, 32_000, false, true, true, '2026-02'])
  assert.deepEqual([b!.days[0]!.now, b!.days[9]!.now, b!.days[10]!.now, b!.days[9]!.was, b!.days[30]!.was, b!.days[30]!.last], [20_000, 30_000, undefined, 21_000, 32_000, undefined])
  assert.deepEqual([b!.days.length, b!.byMethod], [31, { cash: 20_000, card: 10_000 }])
  // A month that is over is held against all of the one before.
  const [f] = await O.books(db, staff, [venue], '2026-02', now)
  assert.deepEqual([f!.income, f!.then, f!.whole, f!.running, f!.last], [32_000, 1_000, true, false, '2026-01'])
})
test('the first day of a month, the 31st, and a venue without money have an answer too', async () => {
  const { staff, venue, court } = await liveVenue(db, 'edges')
  const [none] = await O.books(db, staff, [venue], '2026-05', at('2026-05-01', 600, TZ))
  assert.deepEqual([none!.income, none!.then, none!.known, none!.first, none!.days[0]!.now, none!.days[1]!.now], [0, 0, false, null, 0, undefined])
  await game(court.id, at('2026-04-01', 500, TZ), [[4_000, at('2026-04-01', 500, TZ)]]); await game(court.id, at('2026-04-01', 700, TZ), [[8_000, at('2026-04-01', 700, TZ)]])
  const [first] = await O.books(db, staff, [venue], '2026-05', at('2026-05-01', 600, TZ)); assert.deepEqual([first!.income, first!.then, first!.whole], [0, 4_000, false])
  const [last] = await O.books(db, staff, [venue], '2026-05', at('2026-05-31', 600, TZ)); assert.deepEqual([last!.then, last!.whole], [12_000, true], 'April has no 31st')
  const [april] = await O.books(db, staff, [venue], '2026-04', at('2026-04-20', 600, TZ)); assert.equal(april!.known, false, 'nothing to compare the first month with')
  const jan = await A.before(db, staff, venue, '2027-01', at('2027-01-05', 600, TZ)); assert.equal(jan.month, '2026-12')
})
test('split payments and refunds add up to what the database holds, and two currencies stay apart', async () => {
  const a = await liveVenue(db, 'sums'), city = (await db.one(`insert into cities (slug,name_en,tz,currency,country,dial) values ('berlin','Berlin','Europe/Berlin','EUR','de','49') returning id`))!.id
  const eur = await db.one(`insert into venues (slug,name_en,city_id) values ('eur','Euro club',$1) returning id`, [city]); await db.all(`insert into venue_staff values ($1,$2)`, [eur!.id, a.staff.id])
  const ec = (await db.one(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor) values ($1,'E1','padel',540,1380,2000) returning id`, [eur!.id]))!.id as number
  const { getVenue } = await import('../src/core/venues.ts'), euro = await getVenue(db, 'eur'), month = T.slice(0, 7)
  const id = await game(a.court.id, new Date(Date.now() - 9e6))
  await B.splitBooking(db, a.staff, id, 4)
  await B.addPayment(db, a.staff, id, 5_000, 'cash', { share: true }); await B.addPayment(db, a.staff, id, 5_000, 'card', { share: true }); await B.addPayment(db, a.staff, id, 10_000, 'cliq')
  await B.addPayment(db, a.staff, id, -2_000, 'cash') // Given back for real.
  const slip = await game(a.court.id, new Date(Date.now() - 18e6)); await B.addPayment(db, a.staff, slip, 20_000, 'cash'); await B.undoSettle(db, a.staff, slip)
  await game(ec, new Date(Date.now() - 9e6), [[2_000, new Date()]], { price: 2_000 })
  const all = await O.books(db, a.staff, [a.venue, euro], month), jod = all.find((b) => b.currency === 'JOD')!, e = all.find((b) => b.currency === 'EUR')!
  assert.equal(all.length, 2); assert.deepEqual([jod.income, jod.refunded, jod.byMethod, e.income], [18_000, 2_000, { cash: 3_000, card: 5_000, cliq: 10_000 }, 2_000])
  assert.equal(jod.income, (await db.one(`select sum(p.amount_minor)::int n from payments p join bookings b on b.id=p.booking_id where b.court_id=$1`, [a.court.id]))!.n)
  assert.equal(jod.days.findLast((d) => d.now !== undefined)!.now, jod.income); assert.deepEqual(jod.list[0]!.r.courts.map((c) => c.n), [18_000])
  const w = await web(a.staff), page = await (await w.get('/manage/money')).text()
  assert.match(page, /JOD\s18 collected/); assert.match(page, /€20 collected/)
  const csv = await (await w.get(`/manage/money.csv?month=${month}`)).text(); assert.match(csv, /^Venue,Date/); assert.match(csv, /Euro club,.*,20,EUR/)
})
test('who owes: one line for each person, from any month, asked, paid at once or one by one, and undone', async () => {
  const { staff, venue, court } = await liveVenue(db, 'owing'), old = (n: number) => new Date(+new Date() - n * 864e5), w = await web(staff)
  const g1 = await game(court.id, old(70), [], { name: 'Rana', phone: '+962790001111' }), g2 = await game(court.id, old(3), [[5_000, old(3)]], { name: 'Rana K', phone: '+962790001111' }), g3 = await game(court.id, old(5), [], { name: 'Zed' })
  await game(court.id, old(6), [], { name: 'Open game' }); await game(court.id, old(7), [], { name: 'Open game' }); await game(court.id, old(8), [], { name: 'Gone', status: 'no_show' }); await game(court.id, old(-1), [], { name: 'Later', status: 'confirmed' })
  const list = await A.debts(db, staff, venue)
  assert.deepEqual(list.map((d) => [d.name, d.owed, d.games.length, d.known]), [['Rana K', 35_000, 2, true], ['Open game', 20_000, 1, false], ['Open game', 20_000, 1, false], ['Zed', 20_000, 1, true]])
  const page = await (await w.get('/manage/money?venue=owing')).text(); assert.match(page, /JOD\s95 outstanding/); assert.match(page, /4 customers have unpaid/)
  assert.equal(await code(A.settle(db, staff, venue, [g1, g2], 'cash', 34_000)), 'err_sum_moved'); assert.equal(await code(A.settle(db, await person(db), venue, [g1], 'cash', 20_000)), 'err_not_staff')
  const card = await w.post('/manage/owing/owed', { ids: `${g1},${g2}`, seen: '35000', by: 'card' }), step = await (await w.get(card.headers.get('location')!)).text(); assert.match(step, /JOD\s35/); assert.equal((await A.debts(db, staff, venue)).length, 4, 'nothing saved before the card went through')
  const r = await w.post('/manage/owing/owed', { ids: `${g1},${g2}`, seen: '35000', by: 'cash', venue: 'owing' }), to = r.headers.get('location')!; assert.match(to, /^\/manage\/money\?venue=owing&paid=\d+%2C\d+$/)
  assert.deepEqual((await db.all(`select paid_minor n from bookings where id = any($1) order by id`, [[g1, g2]])).map((b) => b.n), [20_000, 20_000])
  const done = await (await w.get(to)).text(); assert.match(done, /paid JOD\s35/); assert.doesNotMatch(done, new RegExp(`owes-${g2}"`))
  assert.equal((await w.post('/manage/owing/owed/undo', { ids: new URL(BASE + to).searchParams.get('paid')! })).status, 303)
  assert.deepEqual((await A.debts(db, staff, venue)).map((d) => d.owed), [35_000, 20_000, 20_000, 20_000]); assert.equal((await db.one(`select paid_minor n from bookings where id=$1`, [g2]))!.n, 5_000, 'the part that was paid before stays')
  // Bookings of another venue are never touched, whatever is sent.
  const other = await liveVenue(db, 'elsewhere'); assert.equal(await code(A.settle(db, other.staff, other.venue, [g3], 'cash', 20_000)), 'err_sum_moved')
  assert.match((await w.post(`/manage/owing/customers/${g2}/message`, { what: 'owe' })).headers.get('location')!, /^https:\/\/wa\.me\/962790001111/); assert.ok((await A.debts(db, staff, venue))[0]!.asked)
})
test('an expense that was removed can be put back, once', async () => {
  const { staff, venue } = await liveVenue(db, 'spend'), w = await web(staff)
  assert.equal((await w.post('/manage/expenses', { venue: 'spend', category: 'water', amount: '7.5', date: T, note: 'Tank' })).headers.get('location'), '/manage/money')
  const one = async () => (await A.month(db, staff, venue, T.slice(0, 7))).expenses, gone = (await w.post(`/manage/spend/expenses/${(await one())[0]!.id}/remove`, { venue: 'spend' })).headers.get('location')!
  assert.equal((await one()).length, 0); assert.match(await (await w.get(gone)).text(), /Restore/)
  const entry = new URL(BASE + gone).searchParams.get('gone')!; assert.equal((await w.post('/manage/spend/expenses/back', { entry })).status, 303)
  assert.deepEqual((await one()).map((e) => [e.category, e.amount_minor, e.note]), [['water', 7_500, 'Tank']]); assert.equal(await code(A.restoreExpense(db, staff, venue, +entry)), 'err_status')
})
test('one page for the money: the old address leads to it, and a new venue is told what will be here', async () => {
  const { staff } = await liveVenue(db, 'fresh'), w = await web(staff)
  assert.equal((await w.get('/manage/fresh/accounts?month=2026-01')).headers.get('location'), '/manage/money?month=2026-01&venue=fresh')
  const en = await (await w.get('/manage/money?venue=fresh')).text(); assert.match(en, /Your collections will show here/); assert.doesNotMatch(en, /Collected by court|class="growth"|\d outstanding/); assert.match(en, /Add an expense/)
  assert.match(await (await w.get('/manage/money', 'ar')).text(), /ستظهر الإيرادات هنا/)
  assert.equal((await (await web(await person(db, 'Stranger'))).get('/manage/money?venue=fresh')).status, 403)
  // A month that is still to come is this month.
  assert.match(await (await w.get('/manage/money?month=2999-01')).text(), new RegExp(`value="${T.slice(0, 7)}"`))
})
test('the next time a monthly expense is due: a shorter month takes its last day, and the 31st comes back', () => {
  assert.deepEqual([A.nextDue(1, '2026-12-29'), A.nextDue(29, '2026-12-29'), A.nextDue(30, '2026-12-29'), A.nextDue(31, '2027-01-31'), A.nextDue(31, '2027-02-28'), A.nextDue(31, '2028-01-31')], ['2027-01-01', '2027-01-29', '2026-12-30', '2027-02-28', '2027-03-31', '2028-02-29'])
})
test('a monthly expense is written down by itself on its day, once, until it is stopped', async () => {
  const { staff, venue } = await liveVenue(db, 'rent'), w = await web(staff), month = T.slice(0, 7)
  assert.equal((await w.post('/manage/expenses', { venue: 'rent', category: 'rent', amount: '800', date: T, note: 'Hall', monthly: '1' })).status, 303)
  assert.equal((await w.post('/manage/expenses', { venue: 'rent', category: 'water', amount: '9', date: T })).status, 303)
  const [r, ...more] = await A.recurring(db, staff, venue), all = async () => (await db.all(`select spent_on::text d, category c, amount_minor n, note from expenses where venue_id=$1 order by spent_on, id`, [venue.id]))
  assert.equal(more.length, 0); assert.deepEqual([r!.category, r!.amount_minor, r!.note, r!.next_on], ['rent', 800_000, 'Hall', A.nextDue(+T.slice(8), T)])
  await A.addDue(db); assert.equal((await all()).length, 2, 'nothing before its day')
  // Asleep for two months: both are written, each on its own day, and a second round adds nothing.
  const second = A.nextDue(r!.day, r!.next_on), late = at(second, 12 * 60, TZ)
  await Promise.all([A.addDue(db, late), A.addDue(db, late)]); await A.addDue(db, late)
  assert.deepEqual((await all()).slice(2), [r!.next_on, second].map((d) => ({ d, c: 'rent', n: 800_000, note: 'Hall' })))
  assert.equal((await db.one(`select count(*)::int n from history where venue_id=$1 and action='expense' and via='system'`, [venue.id]))!.n, 2)
  const page = await (await w.get('/manage/money?venue=rent')).text(); assert.match(page, /Recurring expenses: JOD\s800 a month/)
  assert.match(await (await w.get('/manage/money?venue=rent', 'ar')).text(), /المصروفات المتكررة/)
  // Stopped, and taken back.
  const to = (await w.post(`/manage/rent/recurring/${r!.id}/stop`, { venue: 'rent' })).headers.get('location')!
  assert.deepEqual(await A.recurring(db, staff, venue), []); assert.match(await (await w.get(to)).text(), /No longer repeats: Rent/)
  await A.addDue(db, at(addDays(second, 70), 0, TZ)); assert.equal((await all()).length, 4)
  await w.post(`/manage/rent/recurring/${r!.id}/back`, { venue: 'rent' }); assert.equal((await A.recurring(db, staff, venue)).length, 1)
  assert.match(await (await w.get('/manage/history')).text(), /Recurring expense stopped/)
  // Nobody else can touch it.
  const other = await liveVenue(db, 'notrent'); await A.stopRecurring(db, other.staff, other.venue, r!.id); assert.equal((await A.recurring(db, staff, venue)).length, 1)
  assert.equal(await code(A.stopRecurring(db, other.staff, venue, r!.id)), 'err_not_staff'); assert.equal(await code(A.recurring(db, other.staff, venue)), 'err_not_staff')
})
test('an expense that is already there can be made monthly, and one typed by mistake takes its repeating with it', async () => {
  const { staff, venue } = await liveVenue(db, 'later'), w = await web(staff), rules = () => A.recurring(db, staff, venue)
  await A.addExpense(db, staff, venue, { date: T, category: 'salaries', minor: 5_000 })
  const { id } = (await A.month(db, staff, venue, T.slice(0, 7))).expenses[0]!
  await w.post(`/manage/later/expenses/${id}/repeat`, {}); await w.post(`/manage/later/expenses/${id}/repeat`, {}); assert.equal((await rules()).length, 1, 'pressed twice is one')
  const gone = (await w.post(`/manage/later/expenses/${id}/remove`, {})).headers.get('location')!; assert.deepEqual(await rules(), []); assert.match(await (await w.get(gone)).text(), /Deleted and no longer repeats/)
  await w.post('/manage/later/expenses/back', { entry: new URL(BASE + gone).searchParams.get('gone')! }); assert.equal((await rules()).length, 1)
  // With an older one still there, only that month goes.
  await A.addDue(db, at((await rules())[0]!.next_on, 12 * 60, TZ)); const two = await db.all(`select id from expenses where venue_id=$1 order by id desc`, [venue.id]); assert.equal(two.length, 2)
  await A.removeExpense(db, staff, venue, two[0]!.id); assert.equal((await rules()).length, 1)
})
