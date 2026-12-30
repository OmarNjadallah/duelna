import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as A from '../src/core/accounts.ts'
import { today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/customers.ts'
import { history } from '../src/core/history.ts'
import { glance } from '../src/core/owner.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, cookie: string, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
let hour = 0
const played = async (court: number, price: number, name = 'Rami') => { hour += 3; return (await db.one(`insert into bookings (court_id,during,status,source,customer_name,customer_phone,price_minor) values ($1,tstzrange(now() - make_interval(hours => $4), now() - make_interval(hours => $4 - 1)),'completed','venue',$2,'+962791112233',$3) returning id`, [court, name, price, hour + 2]))!.id as number }
const get = async (id: number) => (await B.getBooking(db, id))!

test('shares are coins that exist, and together they are exactly the price', () => {
  for (const [price, n] of [[45_000, 4], [20_000, 3], [45_000, 7], [1_000, 20], [35_250, 11]] as const) {
    let paid = 0, shares_in = 0
    while (paid < price) { const one = B.shareOf({ price_minor: price, paid_minor: paid, currency: 'JOD' }, B.sharesLeft({ split_n: n, shares_in })); assert.ok(one > 0); paid += one; shares_in++; if (paid < price) assert.equal(one % 50, 0) }
    assert.equal(paid, price); assert.ok(shares_in <= n)
  }
  assert.equal(B.shareOf({ price_minor: 45_000, paid_minor: 0, currency: 'JOD' }, 4), 11_250)
})

test('45 between four people: each part on its own, never too much, and every sum agrees', async () => {
  const { staff, venue, court } = await liveVenue(db, 'four'), id = await played(court.id, 45_000), take = async (by: string) => { const b = await get(id); await B.addPayment(db, staff, id, B.shareOf(b, B.sharesLeft(b)), by, { share: true, seen: b.paid_minor }) }
  assert.equal(await code(B.splitBooking(db, await person(db), id, 4)), 'err_not_staff'); assert.equal(await code(B.splitBooking(db, staff, id, 21)), 'err_input')
  await B.splitBooking(db, staff, id, 4); await take('cash'); await take('card')
  let b = await get(id)
  assert.deepEqual([b.paid_minor, b.shares_in, b.split_n, b.paid_by], [22_500, 2, 4, 'card,cash'])
  assert.deepEqual((await B.toClose(db, staff, venue)).map((k) => k.id), [id], 'still to collect')
  assert.equal(await code(B.addPayment(db, staff, id, 22_501, 'cash')), 'err_over'); assert.equal(await code(B.addPayment(db, staff, id, 11_250, 'cash', { seen: 11_250 })), 'err_sum_moved')
  assert.deepEqual((await K.groups(db, staff, venue)).owed, 22_500); assert.equal((await glance(db, staff, venue)).unpaid.minor, 22_500)
  const m = await A.month(db, staff, venue, today(TZ).slice(0, 7)); assert.deepEqual([m.income, m.byMethod], [22_500, { cash: 11_250, card: 11_250 }]); assert.equal((await K.cash(db, staff, venue)).taken, 11_250)

  // Not the last one but the first is taken back: its person has to pay again, and only once.
  const [first] = await B.payments(db, staff, b); await B.undoSettle(db, staff, id, first!.id)
  b = await get(id); assert.deepEqual([b.paid_minor, b.shares_in, b.paid_by], [11_250, 1, 'card']); assert.equal((await K.cash(db, staff, venue)).taken, 0)
  assert.equal(await code(B.undoSettle(db, staff, id, first!.id)), 'err_status'); assert.equal((await B.payments(db, staff, b)).length, 1)
  await take('cliq'); await take('cash'); await take('cash')
  b = await get(id); assert.deepEqual([b.paid_minor, b.shares_in], [45_000, 4])
  assert.deepEqual([(await B.toClose(db, staff, venue)).length, (await B.justSettled(db, staff, venue)).length, (await K.groups(db, staff, venue)).owed], [0, 1, 0])
  // Undo without a part is the last one, and can go on to the one before.
  await B.undoSettle(db, staff, id); await B.undoSettle(db, staff, id); assert.equal((await get(id)).paid_minor, 22_500)
  const log = (await history(db, staff, [venue.id], { booking: id, group: 'money' })).list
  assert.deepEqual([log.filter((e) => e.action === 'paid').length, log.filter((e) => e.action === 'payment_undone').length, log.at(-1)!.data.left], [5, 3, 33_750])
})

test('money that came in is a fact: a new split only shares what is left', async () => {
  const { staff, court } = await liveVenue(db, 'facts'), id = await played(court.id, 45_000), one = async () => { const b = await get(id); return B.shareOf(b, B.sharesLeft(b)) }
  const take = async (by: string) => { const b = await get(id); await B.addPayment(db, staff, id, await one(), by, { share: true, seen: b.paid_minor }) }, came = async () => (await B.payments(db, staff, await get(id))).map((p) => p.amount_minor)
  await B.splitBooking(db, staff, id, 4); await take('cash')
  // One of four paid 11.25. Then only two more people pay: they share the 33.75 that is left, and the 11.25 stays what it was.
  await B.splitBooking(db, staff, id, 2)
  assert.deepEqual(await came(), [11_250]); assert.equal(await one(), 16_900, 'half of what is left, in coins that exist')
  await take('card'); assert.deepEqual(await came(), [11_250, 16_900]); assert.equal(await one(), 16_850)
  await take('cliq'); assert.deepEqual(await came(), [11_250, 16_900, 16_850]); assert.equal((await get(id)).paid_minor, 45_000)
})

test('20 in cash and 25 by card, and the card only counts once somebody says it went through', async () => {
  const { staff, venue, court } = await liveVenue(db, 'mixed'), id = await played(court.id, 45_000), boss = `session=${await startSession(db, staff.id)}`, D = today(TZ), at = `/manage/mixed/bookings/${id}`
  await req(at, boss, { action: 'paid', amount: '20', by: 'cash', date: D, seen: '0' })
  const step = (await req(at, boss, { action: 'paid', amount: '25', by: 'card', date: D, seen: '20000' })).headers.get('location')!
  assert.match(step, /^\/manage\/mixed\/card\?/); assert.equal((await get(id)).paid_minor, 20_000, 'nothing is saved yet')
  const page = await (await req(step, boss)).text(); assert.match(page, /Did the card terminal approve it/); assert.match(page, /JOD.25</)
  assert.equal((await req(step, `session=${await startSession(db, (await person(db)).id)}`)).status, 403)
  await req(at, boss, { action: 'paid', amount: '25', by: 'card', typed: '1', date: D, seen: '20000' }); await req(at, boss, { action: 'paid', amount: '25', by: 'card', typed: '1', date: D, seen: '20000' })
  const b = await get(id); assert.deepEqual([b.paid_minor, b.paid_by], [45_000, 'card,cash'])
  assert.match(await (await req('/manage/mixed?view=unpaid', boss)).text(), /Paid, Card, Cash/)
  await req(at, boss, { action: 'paid', amount: '1', by: 'card', date: D }); assert.equal((await get(id)).paid_minor, 45_000)
  await liveVenue(db, 'mixed-other'); assert.equal((await req(step.replace('/mixed/', '/mixed-other/'), boss)).status, 403)
})

test('the unpaid list has a search only when it is long, over names, numbers and courts', async () => {
  const { staff, court } = await liveVenue(db, 'long'), boss = `session=${await startSession(db, staff.id)}`
  for (let n = 0; n < 7; n++) await played(court.id, 10_000, `Player ${n}`)
  assert.doesNotMatch(await (await req('/manage/long?view=unpaid', boss)).text(), /type="search"/)
  for (let n = 7; n < 14; n++) await played(court.id, 10_000, 'أحمد')
  const page = await (await req('/manage/long?view=unpaid', boss)).text()
  assert.match(page, /type="search"/); assert.match(page, /Payments to post[^]*?14 bookings, JOD.140</); assert.match(page, /data-q="احمد court 1" data-tel="962791112233" data-left="10000"/); assert.match(page, /Show all 14/)
})

test('whatever happens to a booking afterwards, what came in stays and the rest adds up', async () => {
  const { staff, court } = await liveVenue(db, 'after'), id = await played(court.id, 45_000), came = async () => (await B.payments(db, staff, await get(id))).map((p) => [p.amount_minor, p.people])
  const take = async (n: number, by = 'cash') => { const b = await get(id); await B.addPayment(db, staff, id, B.sharesOf(b, B.sharesLeft(b), n), by, { share: true, people: n, seen: b.paid_minor }) }
  // One of four pays for two. Two are left, and each of them still pays a quarter.
  await B.splitBooking(db, staff, id, 4); await take(2)
  assert.deepEqual(await came(), [[22_500, 2]]); let b = await get(id); assert.deepEqual([B.sharesLeft(b), B.shareOf(b, 2)], [2, 11_250])
  // Two people press at the same moment: one part is saved, the other is told to look again. The same for a new split.
  const both = await Promise.all([1, 2].map(() => code(B.addPayment(db, staff, id, 11_250, 'card', { share: true, seen: 22_500 })))); assert.deepEqual(both.sort(), ['err_sum_moved', 'ok'])
  assert.equal(await code(B.splitBooking(db, staff, id, 3, 22_500)), 'err_sum_moved')
  // A new split and then the first part back: its two people have to pay again, the card stays.
  await B.splitBooking(db, staff, id, 3, 33_750); const [first] = await B.payments(db, staff, await get(id)); await B.undoSettle(db, staff, id, first!.id)
  b = await get(id); assert.deepEqual([await came(), B.sharesLeft(b), B.leftOf(b)], [[[11_250, 1]], 5, 33_750])
  // Another price, higher or lower, only changes what is left.
  for (const [price, left] of [[60_000, 48_750], [11_250, 0], [45_000, 33_750]] as const) { await db.all(`update bookings set price_minor=$2 where id=$1`, [id, price]); b = await get(id); assert.deepEqual([await came(), B.leftOf(b)], [[[11_250, 1]], left]); let sum = 0; const n = B.sharesLeft(b); if (left) { for (let i = 1; i <= n; i++) sum = B.sharesOf(b, n, i); assert.equal(sum, left) } }
  // Not splitting it any more, and a no-show, leave the money where it is.
  await B.splitBooking(db, staff, id, 1); assert.deepEqual([(await get(id)).split_n, await came()], [null, [[11_250, 1]]])
  await db.all(`update bookings set status='no_show' where id=$1`, [id]); assert.deepEqual(await came(), [[11_250, 1]]); assert.equal(await code(B.splitBooking(db, staff, id, 2)), 'err_status')
  // Money given back is its own line, and the part it came from is not rewritten.
  await db.all(`update bookings set status='completed' where id=$1`, [id]); await B.addPayment(db, staff, id, -5_000, 'cash'); assert.deepEqual((await came()).map(([n]) => n), [11_250, -5_000]); assert.equal(B.leftOf(await get(id)), 38_750)
})

test('the till: four players, one cash, one pays for two by CliQ, one by card, and it stays open', async () => {
  const { staff, court } = await liveVenue(db, 'till'), id = await played(court.id, 45_000), boss = `session=${await startSession(db, staff.id)}`, at = `/manage/till/bookings/${id}`, look = async (lang = 'en') => (await (await req(at, `${boss}; lang=${lang}`)).text()).replace(/\u00a0/g, ' ')
  const press = async (f: Record<string, string>) => req(at, boss, { date: today(TZ), stay: '1', seen: String((await get(id)).paid_minor), ...f })
  assert.match(await look(), /JOD 45<\/b> due/)
  // Arabic says what is left only once a part was paid.
  const sum = async () => (await look('ar')).match(/<div class="tl-sum num"[^]*?<\/p>/)![0]
  assert.match(await sum(), /للتحصيل/); assert.doesNotMatch(await sum(), /المتبقي/)
  assert.equal((await press({ action: 'split', people: '4' })).headers.get('location')!.split(/[?#]/)[0], at); assert.match(await look(), /value="1:11.25" checked/)
  await press({ action: 'paid', pick: '1:11.25', by: 'cash' }); await press({ action: 'paid', pick: '2:22.5', by: 'cliq' })
  assert.match(await sum(), /المتبقي/); assert.doesNotMatch(await sum(), /للتحصيل/)
  let page = await look(); assert.match(page, /JOD 11.25<\/b> due/); assert.match(page, /JOD 33.75 of JOD 45 paid/); assert.match(page, /JOD 22.50<\/b> CliQ, for 2 people/)
  // Three people share the rest: the lines above are the same as before.
  await press({ action: 'split', people: '3' }); page = await look(); for (const line of [/JOD 22.50<\/b> CliQ, for 2 people/, /JOD 11.25<\/b> Cash/]) assert.match(page, line)
  await press({ action: 'split', people: '1' })
  const step = (await press({ action: 'paid', pick: '1:11.25', by: 'card' })).headers.get('location')!; assert.match(step, /^\/manage\/till\/card\?/); assert.equal((await get(id)).paid_minor, 33_750)
  await press({ action: 'paid', amount: '11.25', by: 'card', typed: '1' }); assert.equal((await get(id)).paid_minor, 45_000)
  assert.match(await look('ar'), /مدفوع بالكامل/)
  // An old page can't take the money twice, and a wrong choice is refused.
  await req(at, boss, { action: 'paid', pick: '1:11.25', by: 'cash', stay: '1', seen: '0' }); await press({ action: 'paid', pick: 'x', by: 'cash' }); assert.equal((await get(id)).paid_minor, 45_000)
})

test('a booking that became cheaper and was then cancelled has one amount to give back, all that was paid', async () => {
  const { staff, court } = await liveVenue(db, 'called'), id = await played(court.id, 20_000), look = async () => (await (await req(`/manage/called/bookings/${id}`, `session=${await startSession(db, staff.id)}`)).text()).replace(/\u00a0/g, ' ')
  await B.addPayment(db, staff, id, 20_000, 'cash'); await db.all(`update bookings set price_minor=12000 where id=$1`, [id])
  let page = await look(); assert.match(page, /Refund JOD 8</); assert.match(page, /JOD 8<\/b> to give back/)
  await db.all(`update bookings set status='cancelled' where id=$1`, [id]); page = await look()
  assert.match(page, /Refund JOD 20</); assert.match(page, /JOD 20<\/b> to give back/); assert.doesNotMatch(page, /JOD 8<|the price is/)
})
