/** The pages for packages, memberships and coaches: what each kind of person can press, and what nobody else sees. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addDays, today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/coaches.ts'
import * as D from '../src/core/desk.ts'
import * as P from '../src/core/passes.ts'
import * as V from '../src/core/venues.ts'
import * as U from '../src/core/users.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { TZ, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example', PIN = '4826', club = '/manage/club', /** The customers, with what is sold ahead folded open. */ sold = `${club}/customers?packs=1`
let db: Db, app: ReturnType<typeof buildApp>, at: Awaited<ReturnType<typeof liveVenue>>, hers: string
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }); at = await liveVenue(db); hers = await as(at.staff) })
after(() => db.close())
const as = async (u: { id: number }) => `session=${await U.startSession(db, u.id)}`
const req = (path: string, cookie?: string, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { ...(cookie && { cookie }), ...(form && { origin: BASE }) } })
const text = async (path: string, cookie?: string) => { const r = await req(path, cookie); assert.equal(r.status, 200, path); return flat(await r.text()) }
/** Prices keep their currency on the same line with a space that a search doesn't find. */
const flat = (s: string) => s.replace(/\u00a0/g, ' ')
/** Says what is missing without printing the whole page. */
const has = (page: string, want: RegExp, not = false) => assert.ok(want.test(page) !== not, `${not ? 'has' : 'lacks'} ${want}`)
const holders = () => P.holders(db, at.staff, at.venue), plans = () => P.plans(db, at.staff, at.venue), get = async (id: number) => (await B.getBooking(db, id))!

test('the owner makes a package, sells it and sees who has it; nobody else can', async () => {
  has(await text(`${club}/customers`, hers), /Packages and memberships/)
  await req(`${club}/packages`, hers, { what: 'plan', kind: 'package', games: '10', minutes: '60', months: '3', price: '200', sport: '', name: '' })
  await req(`${club}/packages`, hers, { what: 'plan', kind: 'membership', off: '20', months: '1', price: '25', sport: '', name: 'Gold' })
  const [ten] = (await plans()).filter((p) => p.kind === 'package')
  assert.equal(ten!.name, '10 games'); has(await text(sold, hers), /JOD 200/); has(await text(sold, hers), /<details class="packs" id="packages" open/); has(await text(`${club}/customers`, hers), /id="packages" open/, true)
  const stranger = await as(await person(db, 'Stranger')), sale = { what: 'sell', plan: String(ten!.id), name: 'Lina', phone: '0791112223', by: 'cash' }
  assert.equal((await req(sold, stranger)).status, 403); await req(`${club}/packages`, stranger, sale)
  assert.equal((await holders()).count, 0)
  await req(`${club}/packages`, hers, sale)
  assert.equal((await holders()).count, 1)
  const page = await text(sold, hers)
  has(page, /Lina/); has(page, /10 left/)
})

test('a new package starts with the usual price less a discount, and any other number can be typed', async () => {
  const page = await text(sold, hers), form = page.slice(page.indexOf('id="new-package"'))
  // Hardly anybody has played here, so the highest price of the day counts: ten games of JOD 30, less 10%.
  has(form, /name="price"[^>]*value="270"/)
  await req(`${club}/packages`, hers, { what: 'plan', kind: 'package', games: '10', games_own: '12', minutes: '60', months: '3', price: '210', sport: '', name: 'Twelve' })
  const twelve = (await plans()).find((p) => p.name === 'Twelve')!
  assert.deepEqual([twelve.games, twelve.price_minor], [12, 210_000])
  await req(`${club}/packages`, hers, { what: 'plan', id: String(twelve.id), kind: 'package', off_sale: '1' })
  assert.equal((await req(`${club}/packages`, hers)).headers.get('location'), `${sold}#packages`)
})

test('the usual price is what most customers paid, before any discount', async () => {
  const all = await V.courts(db, at.venue.id), price = async () => (await P.usualPrices(db, at.venue, all, [{ price_minor: 30_000 }]))
  for (let i = 0; i < 6; i++) await db.all(`insert into bookings (court_id, during, kind, status, source, customer_name, price_minor, first_price_minor) values ($1, tstzrange(now() - ($2 || ' days')::interval, now() - ($2 || ' days')::interval + interval '1 hour'), 'booking', 'completed', 'venue', 'Before', $3, $4)`, [at.court.id, 40 + i * 2, i ? 17_000 : 12_000, i === 1 ? 25_000 : null])
  const u = await price(), sport = at.court.sport
  assert.deepEqual([u[`c|${sport}|60`], u['m|'], u['l||90']], [17_000, 17_000, 45_000])
  await db.all(`delete from bookings where customer_name='Before'`)
})

test('the front desk uses a package in one press, and sells one with the first game', async () => {
  const link = await D.makeDeskLink(db, at.staff, at.venue, PIN), cookie = `desk=${await D.connectDesk(db, link, PIN, 'Counter')}`, date = tomorrow()
  await req('/desk/add', cookie, { court: String(at.court.id), date, time: '16:00', minutes: '60', name: 'Lina', phone: '0791112223' })
  const mine = (await db.one(`select id from bookings where customer_name='Lina'`))!.id, page = await text(`/desk/bookings/${mine}`, cookie)
  has(page, /Use the package/); has(page, /9 left after this/)
  await req(`/desk/bookings/${mine}`, cookie, { action: 'use_pass', pass: /name="pass" value="(\d+)"/.exec(page)![1]!, date, stay: '1' })
  assert.deepEqual([(await get(mine)).paid_minor, (await get(mine)).pass_minor], [20_000, 20_000])
  // Somebody without one is offered it on the same booking.
  await req('/desk/add', cookie, { court: String(at.court.id), date, time: '17:00', minutes: '60', name: 'Sami', phone: '0791112224' })
  const his = (await db.one(`select id from bookings where customer_name='Sami'`))!.id, offer = await text(`/desk/bookings/${his}`, cookie)
  has(offer, /Sell a package/)
  const ten = (await plans()).find((p) => p.kind === 'package')!
  await req(`/desk/bookings/${his}`, cookie, { action: 'sell', plan: String(ten.id), name: 'Sami', phone: '0791112224', by: 'card', date, stay: '1' })
  assert.equal((await get(his)).pass_minor, 20_000)
  assert.equal((await holders()).live.find((p) => p.customer_name === 'Sami')!.left, 9)
})

test('a customer pays with their own package, and a number that was only typed shows nothing', async () => {
  const lina = await person(db, 'Lina K'), cookie = await as(lina), ten = (await plans()).find((p) => p.kind === 'package')!, form = { court: String(at.court.id), date: tomorrow(), minutes: '60' }
  const id = await P.sell(db, at.staff, at.venue, { plan: ten.id, name: 'Lina K', phone: lina.phone, method: 'cash' }), last = (start: number) => `/book?${new URLSearchParams({ venue: 'club', ...form, start: String(start) })}`
  has(await text(last(1140), cookie), /Pay with your package/, true)
  has(await text('/me', cookie), /Your packages/, true)
  // Without the proof, the package can't be used by sending its number either.
  const sent = await req('/book', cookie, { venue: 'club', ...form, start: '1140', pass: String(id) })
  assert.ok(sent.status >= 400); assert.equal((await db.one(`select count(*)::int n from pass_uses where pass_id=$1`, [id]))!.n, 0)
  await db.all(`update users set phone_checked_at=now() where id=$1`, [lina.id])
  has(await text(last(1140), cookie), /Pay with your package/); has(await text('/me', cookie), /Your packages/)
  await req('/book', cookie, { venue: 'club', ...form, start: '1140', pass: String(id) })
  const b = (await B.myBookings(db, lina))[0]!
  assert.equal(b.pass_minor, 30_000)
  // A member sees the lower price and pays it.
  const gold = (await plans()).find((p) => p.kind === 'membership')!; await P.sell(db, at.staff, at.venue, { plan: gold.id, name: 'Lina K', phone: lina.phone, method: 'cash' })
  has(await text(last(1200), cookie), /Your member price/)
  await req('/book', cookie, { venue: 'club', ...form, start: '1200', had: '1' })
  assert.deepEqual((await B.myBookings(db, lina)).map((k) => [k.price_minor, k.pass_minor]).sort(), [[24_000, 0], [30_000, 30_000]])
})

test('coaches: added in Settings, a lesson from the calendar, their own page behind a private link', async () => {
  has(await text(club, hers), /view=coaches/, true)
  await req(`${club}/coaches`, hers, { name: 'Rami', phone: '', price: '40', pay: 'percent', percent: '50' })
  const [rami] = await K.coaches(db, at.staff, at.venue), day = addDays(today(TZ), 2)
  has(await text(`${club}/setup?open=coaches`, hers), /JOD 40 an hour/)
  await req(`${club}/add`, hers, { court: String(at.court.id), date: day, time: '16:00', minutes: '60', name: 'Dana', phone: '0791112225', coach: String(rami!.id) })
  has(await text(`${club}?view=coaches`, hers), /Dana/)
  const own = await req(`/coach/${rami!.token}?day=${day}`), page = flat(await own.text())
  assert.match(own.headers.get('x-robots-tag')!, /noindex/); has(page, /Dana/); has(page, /JOD 20/); has(page, /0791112225|\+962791112225/, true)
  has(await text(`/coach/${rami!.token}/lessons.ics`), /BEGIN:VEVENT/)
  // They take a day off themselves, and not one with a lesson of theirs.
  const free = addDays(day, 1); await req(`/coach/${rami!.token}`, undefined, { day: `${free}:1` })
  assert.deepEqual((await K.coachWeek(db, at.staff, at.venue, today(TZ)))[0]!.off, [free])
  assert.equal((await req(`/coach/${'x'.repeat(32)}`)).status, 404)
  await req(`${club}/coaches/${rami!.id}`, hers, { what: 'link' })
  assert.equal((await req(`/coach/${rami!.token}`)).status, 404)
})

test('Finance shows what a coach is owed, and paying it there makes an expense', async () => {
  const id = (await db.one(`select id from bookings where customer_name='Dana'`))!.id
  await db.all(`update bookings set during=tstzrange(now() - interval '3 hours', now() - interval '2 hours') where id=$1`, [id])
  has(await text('/manage/money', hers), /You owe coaches JOD 20/)
  const [rami] = await K.coaches(db, at.staff, at.venue)
  const paid = await req(`${club}/coaches/${rami!.id}`, hers, { what: 'pay', amount: '20', seen: '20000', back: 'money' })
  assert.equal(paid.headers.get('location'), '/manage/money')
  has(await text('/manage/money', hers), /You owe coaches/, true)
  const log = await text('/manage/history', hers); has(log, /Coach paid/); has(log, /Package sold/); has(log, /The coach/)
})

test('a customer books a lesson on the booking page, with or without an account', async () => {
  await liveVenue(db, 'none'); has(await text('/b/none'), /class="le-what"/, true); assert.equal((await req('/b/none/lesson')).headers.get('location'), '/b/none')
  for (const c of await K.coaches(db, at.staff, at.venue)) await K.saveCoach(db, at.staff, at.venue, { id: c.id, name: c.name, phone: c.phone ?? '', price_minor: c.price_minor, pay: 'percent', percent: 50, online: false })
  has(await text('/b/club'), /class="le-what"/, true)
  const coach = await K.saveCoach(db, at.staff, at.venue, { name: 'Dina', phone: '0793334445', price_minor: 40_000, pay: 'percent', percent: 50 }), date = addDays(today(TZ), 6), q = { coach: String(coach), minutes: '60', date }
  has(await text('/b/club'), /class="le-what"/)
  const page = await text(`/b/club/lesson?date=${date}`), { token } = (await K.coaches(db, at.staff, at.venue)).find((c) => c.id === coach)!
  has(page, /Dina/); has(page, /JOD 40/); has(page, new RegExp(`793334445|${token}`), true)
  const start = page.match(/start=(\d+)/)![1]!, last = await text(`/b/club/lesson?${new URLSearchParams({ ...q, start })}`), hidden = (n: string) => last.match(new RegExp(`name="${n}" value="([^"]*)"`))![1]!
  has(last, /Lesson with Dina/)
  const form = { ...q, sport: hidden('sport'), start, seen: hidden('seen'), dep: hidden('dep') }, stale = await req('/b/club/lesson', undefined, { ...form, seen: '1', name: 'Guest', phone: '0791112229' })
  assert.equal(stale.status, 400)
  const sent = await req('/b/club/lesson', undefined, { ...form, name: 'Guest', phone: '0791112229' }), link = sent.headers.get('location')!
  assert.match(link, /^\/r\//); has(await text(link), /Dina/)
  // The same time again: said on the page, with the free ones to choose from.
  const lina = await person(db, 'Lina L'), cookie = await as(lina); await db.all(`update users set phone_checked_at=now() where id=$1`, [lina.id])
  const late = await req('/b/club/lesson', cookie, form); assert.equal(late.status, 400); has(await late.text(), /le-times/)
  assert.equal((await B.myBookings(db, lina)).length, 0)
  const plan = await P.savePlan(db, at.staff, at.venue, { kind: 'package', name: 'Five lessons', games: 5, minutes: 60, months: 3, price_minor: 150_000, lessons: true } as never), pass = await P.sell(db, at.staff, at.venue, { plan, name: 'Lina L', phone: lina.phone, method: 'cash' })
  const next = String((await K.lessonTimes(db, at.venue, { sport: form.sport, minutes: 60, dates: [date] })).get(date)![0]!.min); has(await text(`/b/club/lesson?${new URLSearchParams({ ...q, start: next })}`, cookie), /Pay with your package/)
  const paid = await req('/b/club/lesson', cookie, { ...form, start: next, pass: String(pass), had: '1' }); assert.match(paid.headers.get('location')!, /^\/bookings\//)
  const mine = (await B.myBookings(db, lina))[0]!; assert.equal(mine.coach, 'Dina'); assert.equal(mine.pass_minor, 40_000)
})
