/** Several courts booked in one go, by the venue and at the counter: all of them or none, and one payment for all. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addDays, today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import { history } from '../src/core/history.ts'
import { regulars } from '../src/core/regulars.ts'
import { startSession } from '../src/core/users.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, tomorrow } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())

/** A venue with three courts of two sports, and a connected counter. */
async function club(slug: string) {
  const at = await liveVenue(db, slug), more = async (name: string, sport: string, price: number) => (await db.one<{ id: number }>(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor) select venue_id,$2,$3,open_min,close_min,$4 from courts where id=$1 returning id`, [at.court.id, name, sport, price]))!.id
  const two = await more('Court 2', at.court.sport, 10000), three = await more('Pitch', 'soccer', 40000), token = await D.makeDeskLink(db, at.staff, at.venue), secret = await D.connectDesk(db, token, '', 'Counter')
  return { ...at, ids: [at.court.id, two, three], cookie: `desk=${secret}`, desk: (await D.findDesk(db, secret))!, sheet: async (date = tomorrow()) => (await B.daySheet(db, at.staff, at.venue, date)).bookings }
}
const post = (path: string, cookie: string, form: [string, string][]) => app.request(BASE + path, { method: 'POST', redirect: 'manual', body: new URLSearchParams(form), headers: { cookie, origin: BASE } })
const hour = { start_min: 1200, minutes: 60, name: 'Big group' }

test('courts of any sport are booked together, or none of them', async () => {
  const c = await club('several'), date = tomorrow(), [one, two, three] = c.ids as [number, number, number]
  const { ids } = await B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: one, also: [two, three, two], date }), list = await c.sheet()
  assert.equal(ids.length, 3)
  assert.equal(new Set(list.map((b) => b.party)).size, 1)
  assert.deepEqual(list.find((b) => b.court_id === one)!.beside?.toSorted(), ['Court 2', 'Pitch'])
  assert.equal((await history(db, c.staff, [c.venue.id])).list.filter((h) => h.action === 'added').length, 3)
  // One of them is taken an hour later, so the others stay free too.
  await B.addByVenue(db, c.staff, c.venue, { ...hour, start_min: 1320, court_id: three, date })
  assert.equal(await code(B.addByVenue(db, c.staff, c.venue, { ...hour, start_min: 1320, court_id: one, also: [two, three], date })), 'err_taken_one')
  assert.equal((await c.sheet()).length, 4)
})

test('a court of another venue, or two courts on the same ground, are refused', async () => {
  const c = await club('ground'), other = await club('elsewhere'), [one, two] = c.ids as [number, number], date = tomorrow()
  assert.equal(await code(B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: one, also: [other.ids[0]!], date })), 'err_not_found')
  assert.equal(await code(D.deskAdd(db, c.desk, { ...hour, court_id: one, also: [other.ids[1]!], date })), 'err_not_found')
  const big = (await db.one<{ id: number }>(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor) select venue_id,'Big',sport,open_min,close_min,30000 from courts where id=$1 returning id`, [one]))!.id
  for (const p of [one, two]) await db.all(`insert into court_parts (whole_id, part_id) values ($1,$2)`, [big, p])
  assert.equal(await code(B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: big, also: [one], date })), 'err_same_ground')
  assert.equal((await c.sheet()).length, 0)
})

test('a price for all of them is shared the way their usual prices are, to the last coin', async () => {
  const c = await club('price'), [one, two, three] = c.ids as [number, number, number]
  await B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: one, also: [two, three], date: tomorrow(), price_minor: 50001 })
  const list = await c.sheet(), of = (id: number) => list.find((b) => b.court_id === id)!.price_minor
  assert.equal(list.reduce((n, b) => n + b.price_minor, 0), 50001)
  assert.ok(of(three) > of(one) && of(one) > of(two))
})

test('every week: a week where one court is taken is left out for all of them, and each court is a group of its own', async () => {
  const c = await club('weeks'), [one, two] = c.ids as [number, number], date = tomorrow()
  await B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: two, date: addDays(date, 7) })
  const r = await B.addByVenue(db, c.staff, c.venue, { ...hour, court_id: one, also: [two], date, weeks: 4 })
  assert.deepEqual([r.booked.length, r.clashes, r.ids.length], [3, [addDays(date, 7)], 6])
  assert.equal((await regulars(db, c.staff, c.venue)).length, 2)
})

test('the forms on both pages take several courts', async () => {
  const c = await club('forms'), boss = `session=${await startSession(db, c.staff.id)}`, [one, two, three] = c.ids.map(String) as [string, string, string], date = tomorrow(), when: [string, string][] = [['date', date], ['minutes', '60'], ['name', 'Company day']]
  await post('/manage/forms/add', boss, [...when, ['time', '18:00'], ['court', one], ['also', two], ['also', three]])
  assert.equal((await c.sheet()).length, 3)
  await post('/manage/add', boss, [...when, ['time', '20:00'], ['court', one], ['also', two]])
  assert.equal((await c.sheet()).length, 5)
  await post('/desk/add', c.cookie, [...when, ['time', '21:00'], ['court', one], ['also', two], ['also', three]])
  assert.equal((await c.sheet()).length, 8)
})

test('at the counter: one payment for all the courts, only for the sum that was shown, and all deleted in one press', async () => {
  const c = await club('till'), [one, two, three] = c.ids as [number, number, number], date = tomorrow(), id = await D.deskAdd(db, c.desk, { ...hour, court_id: one, also: [two, three], date }), sum = (await c.sheet()).reduce((n, b) => n + b.price_minor, 0)
  const page = await (await app.request(`${BASE}/desk/bookings/${id}`, { headers: { cookie: c.cookie } })).text()
  assert.match(page, /value="paid_all"/); assert.match(page, new RegExp(`name="seen" value="${sum}"`)); assert.match(page, /value="undo_all"/)
  assert.equal(await code(D.deskPayAll(db, c.desk, id, 'cash', sum - 1)), 'err_sum_moved')
  assert.equal(await code(D.deskPayAll(db, c.desk, id, 'bank', sum)), 'err_money')
  await D.deskPayAll(db, c.desk, id, 'cash', sum)
  assert.ok((await c.sheet()).every((b) => b.paid_minor === b.price_minor))
  assert.equal(await code(D.deskDropAll(db, c.desk, id)), 'err_status', 'money came in')
  const wrong = await D.deskAdd(db, c.desk, { ...hour, start_min: 1080, court_id: one, also: [two], date })
  await D.deskDropAll(db, c.desk, wrong)
  assert.equal((await c.sheet()).length, 3)
  const other = await club('till2')
  for (const go of [() => D.deskPayAll(db, other.desk, id, 'cash', sum), () => D.deskDropAll(db, other.desk, id)]) assert.equal(await code(go()), 'err_not_found')
})

test('the calendar at the counter: day, week, month and list, only the courts asked for, and never beyond its days', async () => {
  const c = await club('views'), [one, two] = c.ids as [number, number], T = today(TZ), last = addDays(T, D.DESK_DAYS.ahead), far = addDays(last, 2), get = async (q: string) => (await app.request(`${BASE}/desk?${q}`, { headers: { cookie: c.cookie } })).text()
  await B.addByVenue(db, c.staff, c.venue, { ...hour, name: 'Seen', court_id: one, date: last }); await B.addByVenue(db, c.staff, c.venue, { ...hour, name: 'Too far away', court_id: two, date: far })
  const day = await get(`date=${last}`), week = await get(`date=${addDays(last, -1)}&view=week`), month = await get(`date=${last}&view=month`)
  assert.match(day, /calbox away/); assert.doesNotMatch(await get(''), /calbox away/)
  assert.match(week, /Seen/); assert.doesNotMatch(week, /Too far away/); assert.equal(week.match(/class="agenda"/g)!.length, 1)
  assert.doesNotMatch(month, new RegExp(`href="\\?date=${far}`))
  assert.match(await get(`date=${last}&view=list`), /Seen/)
  assert.doesNotMatch(await get(`date=${last}&courts=${two}`), /class="bk confirmed"[^>]*title="Seen/)
  for (const p of [day, week, month]) { assert.doesNotMatch(p.split('id="calendar"')[1]!, /\/manage\//); assert.doesNotMatch(p, /view=weekly/) }
  assert.match(day, /data-move/, 'the counter moves bookings too')
})
