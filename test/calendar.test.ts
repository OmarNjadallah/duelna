import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as B from '../src/core/bookings.ts'
import * as S from '../src/core/stops.ts'
import { addDays, today } from '../src/core/base.ts'
import { history } from '../src/core/history.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, form?: Record<string, string>, cookie = '', headers: Record<string, string> = {}) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie, ...headers } })
const day = tomorrow()
const web = (user: Parameters<typeof B.book>[1], court_id: number, start_min: number) => B.book(db, user, { court_id, date: day, start_min, minutes: 60, source: 'web' })
const add = async (club: Awaited<ReturnType<typeof liveVenue>>, date: string, start_min: number, name: string) => { await B.addByVenue(db, club.staff, club.venue, { court_id: club.court.id, date, start_min, minutes: 60, name }); return (await db.one(`select id from bookings where customer_name=$1`, [name]))!.id as number }

test('a court that takes no new bookings keeps the old ones, and the venue can still add its own', async () => {
  const club = await liveVenue(db, 'full'), { staff, venue, court } = club, lina = await person(db, 'Lina'), old = await web(lina, court.id, 1080)
  await S.stopCourt(db, staff, venue, { court_id: court.id, day, mode: 'full' })
  assert.equal((await B.availability(db, venue, day))[0]!.slots.length, 0)
  assert.ok((await B.availability(db, venue, addDays(day, 1)))[0]!.slots.length > 0)
  assert.equal(await code(web(lina, court.id, 1200)), 'err_court_off')
  assert.equal((await B.getBooking(db, old.id))!.status, 'confirmed')
  await add(club, day, 1200, 'Walk in')
  await S.openCourt(db, staff, venue, { court_id: court.id, day })
  assert.ok((await B.availability(db, venue, day))[0]!.slots.length > 0)
  assert.deepEqual((await history(db, staff, [venue.id])).list.map((e) => e.action).filter((a) => a.startsWith('court_')).slice(0, 2), ['court_on', 'court_full'])
})

test('closing a court cancels only what was shown, tells the customers, and holds', async () => {
  const club = await liveVenue(db, 'shut', false), { staff, venue, court } = club, lina = await person(db, 'Lina'), asked = await web(lina, court.id, 1080), late = await add(club, day, 1440, 'After midnight')
  assert.equal(await code(S.stopCourt(db, lina, venue, { court_id: court.id, day, mode: 'closed', seen: [asked.id, late] })), 'err_not_staff')
  assert.equal(await code(S.stopCourt(db, staff, venue, { court_id: court.id, day, mode: 'closed', seen: [asked.id] })), 'err_stop_seen')
  assert.equal((await B.getBooking(db, asked.id))!.status, 'pending')
  assert.equal(await S.stopCourt(db, staff, venue, { court_id: court.id, day, mode: 'closed', seen: [asked.id, late] }), 2)
  assert.deepEqual([(await B.getBooking(db, asked.id))!.status, (await B.getBooking(db, late))!.status], ['declined', 'cancelled'])
  assert.ok(await db.one(`select 1 from alerts where user_id=$1 and kind='book_no'`, [lina.id]))
  assert.equal(await code(add(club, day, 1200, 'Too late')), 'err_court_off')
  const other = await add(club, addDays(day, 1), 1200, 'Next day')
  assert.equal(await code(B.moveBooking(db, staff, other, { court_id: court.id, date: day, start_min: 1200, minutes: 60 })), 'err_court_off')
  assert.equal(await code(S.stopCourt(db, staff, venue, { court_id: court.id, day: addDays(today(TZ), -5), mode: 'full' })), 'err_date')
  assert.equal(await code(S.stopCourt(db, staff, (await liveVenue(db, 'else')).venue, { court_id: court.id, day, mode: 'full' })), 'err_not_staff')
})

test('everything in the calendar can be edited: a closed time, a booking of the venue, and one of a customer', async () => {
  const club = await liveVenue(db, 'edit', false), { staff, court } = club, boss = `session=${await startSession(db, staff.id)}`, form = (more: Record<string, string>) => ({ action: 'edit', court: String(court.id), date: day, time: '19:00', minutes: '60', ...more })
  const send = (id: number, more: Record<string, string>, cookie = boss) => req(`/manage/edit/bookings/${id}`, form(more), cookie)
  const id = await add(club, day, 1080, 'Sam'); await send(id, { name: 'Samer', phone: '0791231234', note: 'Two balls', minutes: '90', amount: '33' })
  const b = (await B.getBooking(db, id))!; assert.deepEqual([b.customer_name, b.customer_phone, b.note, b.price_minor], ['Samer', '+962791231234', 'Two balls', 33000])
  // The history says that it changed, never the old name.
  const kept = (await history(db, staff, [club.venue.id])).list.filter((e) => e.action === 'edited'); assert.equal(kept.length, 1); assert.doesNotMatch(JSON.stringify(kept), /"Sam"|Sam,/)
  await send(id, { name: '' }); assert.equal((await B.getBooking(db, id))!.customer_name, 'Samer')
  await db.all(`insert into bookings (court_id,during,kind,status,source,customer_name,price_minor) values ($1,tstzrange($2::timestamptz,$2::timestamptz + interval '1 hour'),'block','confirmed','venue','OK',0)`, [court.id, `${day}T18:00:00Z`])
  const shut = (await db.one(`select id from bookings where customer_name='OK' and court_id=$1`, [court.id]))!.id as number
  assert.match(await (await req(`/manage/edit/bookings/${shut}`, undefined, boss)).text(), /value="edit"[^]*name="name"[^]*value="OK"/)
  await send(shut, { name: 'Cleaning', time: '22:00' }); assert.equal((await B.getBooking(db, shut))!.customer_name, 'Cleaning')
  // Moved to another day, the calendar goes along.
  const gone = await send(shut, { date: addDays(day, 1), time: '22:00', back_date: day }); assert.match(gone.headers.get('location')!, new RegExp(`date=${addDays(day, 1)}`)); await send(shut, { time: '22:00' })
  // A customer's name and number are the customer's own; the note is the venue's.
  const lina = await person(db, 'Lina'), asked = await web(lina, court.id, 960); await B.updateByVenue(db, staff, asked.id, 'confirm')
  await send(asked.id, { name: 'Someone', phone: '0790000000', time: '16:00', note: 'VIP' }); const own = (await B.getBooking(db, asked.id))!; assert.deepEqual([own.customer_name, own.note], [asked.customer_name, 'VIP'])
  await send(id, { name: 'Taken over' }, `session=${await startSession(db, lina.id)}`); assert.equal((await B.getBooking(db, id))!.customer_name, 'Samer')
})

test('a football court says how many play on it, everywhere it is named, and only sports that are named that way can', async () => {
  const club = await liveVenue(db, 'sized', false), { staff, venue } = club, boss = `session=${await startSession(db, staff.id)}`, own = { open: '16:00', close: '01:00', price: '10' }, find = async (name: string) => (await V.courts(db, venue.id)).find((c) => c.name === name)!
  await req('/manage/sized/courts', { name: 'Big', sport: 'soccer', side_soccer: '7', side_rugby: '15', ...own }, boss); const c = await find('Big'); assert.equal(c.side, 7)
  assert.equal(await code(V.saveCourt(db, staff, venue.id, { name: 'Odd', sport: 'soccer', side: '4', ...own })), 'err_input')
  assert.match(await (await req('/manage/prices?venue=sized', undefined, boss)).text(), /7 vs 7/)
  // Whoever changes something else keeps it, another sport drops it.
  await V.saveCourt(db, staff, venue.id, { id: c.id, name: 'Big', sport: 'soccer', ...own, price: '12' }); assert.equal((await find('Big')).side, 7)
  await V.saveCourt(db, staff, venue.id, { id: c.id, name: 'Big', sport: 'padel', ...own }); assert.equal((await find('Big')).side, null)
})

test('a court is indoor or outdoor, and customers find it that way', async () => {
  const club = await liveVenue(db, 'roofed'), { staff, venue } = club, boss = `session=${await startSession(db, staff.id)}`, own = { sport: 'padel', open: '16:00', close: '01:00', price: '10' }, find = async (name: string) => (await V.courts(db, venue.id)).find((c) => c.name === name)!
  await req('/manage/roofed/courts', { name: 'Hall', cover: 'indoor', ...own }, boss); await req('/manage/roofed/courts', { name: 'Garden', cover: 'outdoor', ...own }, boss)
  const hall = await find('Hall'); assert.deepEqual([hall.cover, (await find('Garden')).cover, (await find('Court 1')).cover], ['indoor', 'outdoor', null])
  assert.equal(await code(V.saveCourt(db, staff, venue.id, { name: 'Odd', cover: 'cave', ...own })), 'err_input')
  // Whoever changes something else keeps it, also for the smaller courts made of it. The venue can take it back.
  await V.saveCourt(db, staff, venue.id, { id: hall.id, name: 'Hall', ...own, price: '12' }); assert.equal((await find('Hall')).cover, 'indoor')
  await V.saveCourt(db, staff, venue.id, { id: hall.id, name: 'Hall', ...own, parts: [], pieces: [{ name: 'Hall left', price: '6' }, { name: 'Hall right', price: '6' }] }); assert.equal((await find('Hall left')).cover, 'indoor')
  await req('/manage/roofed/courts', { id: String(hall.id), name: 'Hall', cover: '', ...own }, boss); assert.equal((await find('Hall')).cover, null)
  assert.match(await (await req('/manage/history?venue=roofed', undefined, boss)).text(), /Indoor or outdoor/)
  // On the booking page and on the page of the booking.
  const page = await (await req('/b/roofed')).text(); assert.match(page, /"cover":"outdoor","roof":"Outdoor"/); assert.match(page, /"covers":\[[^\]]*"indoor"/)
  const lina = await person(db, 'Lina'), b = await web(lina, (await find('Garden')).id, 1080); assert.match(await (await req(`/bookings/${b.id}`, undefined, `session=${await startSession(db, lina.id)}`)).text(), /Garden[^<]*Outdoor/)
})

test('what a customer keeps in WhatsApp has the price, the court and the way', async () => {
  const club = await liveVenue(db, 'keep', false), asked = await web(await person(db, 'Lina'), club.court.id, 1080), token = 'k'.repeat(32)
  await db.all(`update bookings set user_id=null, guest_token=$2 where id=$1`, [asked.id, token]); await db.all(`update venues set lat=31.95, lng=35.9 where id=$1`, [club.venue.id])
  const page = (await (await req(B.pageOf({ id: asked.id, guest_token: token }), undefined, `mine=${token}`)).text()).replaceAll('&amp;', '&'), [friends, text] = [...page.matchAll(/wa\.me\/\?text=([^"]+)/g)].map((m) => decodeURIComponent(m[1]!)) as [string, string]
  assert.match(friends, /^🎾 \*We want to play: [^\n]+\*\nThe venue still has to confirm it\./); assert.ok(!friends.includes(token) && !/💰|Lina/.test(friends))
  assert.match(text, /^🎾 \*Booking request: [^\n]+\*\n\n📅 [^\n]+\n⏰ [^\n]+\n🏟️ Court 1, Padel\n💰 [^\n]*30/); assert.ok(!text.includes(token)); assert.ok(text.indexOf(`${B.pageOf({ id: asked.id, guest_token: token })}?lang=en`) > 0 && text.indexOf('?lang=en') < text.indexOf('google.com/maps')); assert.match(page, /class="btn quiet" href="https:\/\/[^"]*maps/)
})

test('a pitch that shares its ground goes off too', async () => {
  const club = await liveVenue(db, 'halves'), { staff, venue, court } = club, half = { sport: 'padel', open: '16:00', close: '01:00', price: '10' }
  await V.saveCourt(db, staff, venue.id, { name: 'Half', ...half }); await V.saveCourt(db, staff, venue.id, { name: 'Other half', ...half })
  const list = await V.courts(db, venue.id), a = list.find((c) => c.name === 'Half')!, b = list.find((c) => c.name === 'Other half')!
  await db.all(`insert into court_parts values ($1,$2),($1,$3)`, [court.id, a.id, b.id])
  await S.stopCourt(db, staff, venue, { court_id: a.id, day, mode: 'full' })
  const free = new Map((await B.availability(db, venue, day)).map((r) => [r.court.name, r.slots.length > 0]))
  assert.deepEqual([free.get('Half'), free.get('Other half'), free.get('Court 1')], [false, true, false])
})

test('the page: brief, views, one booking by itself, and a press that stays where it is', async () => {
  const club = await liveVenue(db, 'page', false), { staff, court } = club, boss = `session=${await startSession(db, staff.id)}`, lina = await person(db, 'Lina <i>'), asked = await web(lina, court.id, 1080)
  const owed = (await db.one(`insert into bookings (court_id,during,status,source,customer_name,price_minor) values ($1,tstzrange(now() - interval '3 hours', now() - interval '2 hours'),'confirmed','venue','Owes money',20000) returning id`, [court.id]))!.id
  const page = await (await req('/manage/page', undefined, boss)).text()
  const first = await (await req('/manage/home', undefined, boss)).text()
  assert.match(first, /To confirm: 1/); assert.match(first, /Payments to post[^]*?1 booking, JOD.20[^]*?href="\/manage\/page\?view=unpaid#close"/); assert.match(first, new RegExp(`data-day="${day}"`)); assert.match(first, new RegExp(`href="/manage/page\\?date=${day}"`)); for (const html of [first, page]) assert.doesNotMatch(html, /Lina <i>/)
  assert.doesNotMatch(page, /To confirm|sevendays|todaybox/); assert.doesNotMatch(page, /id="close"/); assert.match(await (await req('/manage/page?view=unpaid', undefined, boss)).text(), /id="close"/)
  // An answer given on Home comes back to Home, and nowhere outside of it.
  const answer = async (back: string) => (await req('/manage/page/remind', { hours: '2', back, date: day }, boss)).headers.get('location')
  for (const to of ['/manage/home', '/manage/home?venue=page', '/manage/home?venue=page,near']) assert.equal(await answer(to), to)
  for (const to of ['/manage/home?venue=//evil.example', '/manage/homes', 'https://evil.example/manage/home', '/manage/home#x']) assert.equal(await answer(to), `/manage/page?date=${day}`)
  assert.doesNotMatch(page, /class="figures/)
  for (const view of ['week', 'list', 'month']) for (const lang of ['en', 'ar']) assert.equal((await req(`/manage/page?view=${view}&date=${day}&courts=${court.id},999`, undefined, `${boss}; lang=${lang}`)).status, 200)
  assert.match(await (await req(`/manage/page?view=month&date=${day}`, undefined, boss)).text(), /1 booked/)
  assert.match(await (await req(`/manage/page/bookings/${asked.id}`, undefined, boss)).text(), /class="bline"/)
  assert.equal((await req(`/manage/page/bookings/${asked.id}`, undefined, `session=${await startSession(db, lina.id)}`)).status, 403)
  await liveVenue(db, 'near')
  assert.equal((await req(`/manage/near/bookings/${asked.id}`, undefined, boss)).status, 404)
  // Sent by the page itself, the answer is the next address and the message is still waiting there.
  const soft = await req(`/manage/page/bookings/${owed}`, { action: 'no_show' }, boss, { 'x-soft': '1' })
  assert.equal(soft.status, 200)
  assert.match((await soft.json()).to, /^\/manage\/page(\?|$)/)
  assert.match(soft.headers.get('set-cookie')!, /flash=/)
  const plain = await req(`/manage/page/courts/${court.id}/stop`, { mode: 'closed', date: day, seen: String(asked.id) }, boss)
  assert.equal(plain.status, 303)
  assert.equal((await B.getBooking(db, asked.id))!.status, 'declined')
  assert.doesNotMatch(await (await req('/manage/home', undefined, boss)).text(), /To confirm: 1/)
})

test('one venue and all venues are the same page, on Home and on Bookings, and nothing is on both', async () => {
  const a = await liveVenue(db, 'same-a', false), b = await liveVenue(db, 'same-b'), { staff } = a, boss = `session=${await startSession(db, staff.id)}`
  await db.all(`insert into venue_staff (venue_id, user_id) values ($1,$2)`, [b.venue.id, staff.id])
  await web(await person(db, 'Asks'), a.court.id, 1080)
  for (const court of [a.court.id, b.court.id]) await db.one(`insert into bookings (court_id,during,status,source,customer_name,price_minor) values ($1,tstzrange(now() - interval '3 hours', now() - interval '2 hours'),'completed','venue','Played',20000) returning id`, [court])
  const see = async (path: string) => (await (await req(path, undefined, boss)).text()).replace(/\u00a0/g, ' '), parts = (html: string) => [...html.slice(html.indexOf('<main')).matchAll(/data-live="(\w+)"/g)].map((m) => m[1])
  const all = await see('/manage'), one = await see('/manage/same-a')
  assert.deepEqual(parts(one), parts(all)); assert.deepEqual(parts(all), ['days7', 'cal', 'courts'])
  const homes = [await see('/manage/home'), await see('/manage/home?venue=same-a')]; for (const h of homes) assert.deepEqual(parts(h), ['brief', 'sum'])
  // Late in the evening no hour of today is left to offer, so the button is about tomorrow.
  for (const page of homes) { assert.equal(page.match(/To confirm: 1/g)!.length, 1); assert.equal(page.match(/<details[^>]*name="needs"[^>]* open/g)!.length, 1); assert.match(page, /Happy hour|Offer tomorrow/) }
  // The numbers of one venue are its own.
  assert.match(homes[1]!, /1 booking, JOD 20/); assert.match(await see('/manage/same-a?view=unpaid'), /1 booking, JOD 20</); assert.match(await see('/manage?view=unpaid'), /2 bookings, JOD 40</)
  // Repeating bookings are a view of both, and a stranger sees neither.
  for (const path of ['/manage?view=weekly', '/manage/same-a?view=weekly']) assert.match(await see(path), /No recurring bookings yet/)
  assert.equal((await req('/manage/same-a?view=weekly', undefined, `session=${await startSession(db, (await person(db)).id)}`)).status, 403)
})

test('the map reads all venues at once, and shows the same free times as each venue alone', async () => {
  const one = await liveVenue(db, 'speed-one'), two = await liveVenue(db, 'speed-two'), lina = await person(db, 'Lina')
  await db.all(`update courts set open_min=0, close_min=1440 where id=$1`, [two.court.id])
  await web(lina, one.court.id, 1080); await S.stopCourt(db, two.staff, two.venue, { court_id: two.court.id, day: addDays(day, 1), mode: 'full' })
  const every = (await V.listVenues(db, {})).filter((v) => v.status === 'live'), of = new Map([...await V.courtsOf(db, every.map((v) => v.id))].map(([id, list]) => [id, V.together(list.filter((c) => c.active))]))
  assert.ok(every.length > 3)
  for (const d of [day, addDays(day, 1)]) {
    let asked = 0
    const counted = { ...db, all: ((sql: string, p?: unknown[]) => { asked++; return db.all(sql, p) }) as Db['all'] }, now = new Date(), open = await B.openEverywhere(counted, of, d, TZ, now)
    for (const v of every) for (const minutes of B.LENGTHS) assert.deepEqual(open(v.id, minutes), await B.availability(db, v, d, minutes, undefined, now), `${v.slug} ${minutes}`)
    // However many venues there are, the database is asked the same few questions.
    assert.ok(asked < 20, String(asked))
  }
  // A taken hour is refused by the database itself, also when a page still showed it as free.
  assert.equal(await code(web(await person(db, 'Omar'), one.court.id, 1080)), 'err_taken')
})

test('courts that were closed in one go open again in one go, and only those', async () => {
  const { staff, venue, court } = await liveVenue(db, 'reopen'), else1 = await liveVenue(db, 'reopen2'), day = tomorrow()
  for (const name of ['Court 2', 'Court 3']) await V.saveCourt(db, staff, venue.id, { name, sport: 'padel', open: '16:00', close: '01:00', price: '20' })
  const all = await V.courts(db, venue.id), [two, three] = all.filter((c) => c.id !== court.id), stops = async () => (await db.one(`select count(*)::int n from court_stops where day=$1 and court_id = any($2)`, [day, [...all.map((c) => c.id), else1.court.id]]))!.n
  for (const c of [court, two!]) await S.stopCourt(db, staff, venue, { court_id: c.id, day, mode: 'full' })
  await S.stopCourt(db, staff, venue, { court_id: three!.id, day, mode: 'closed', seen: [] }); await S.stopCourt(db, else1.staff, else1.venue, { court_id: else1.court.id, day, mode: 'full' })
  // Another venue's court opens nothing, and one that is closed for another reason stays closed.
  await S.openCourt(db, staff, venue, { court_id: else1.court.id, day, all: true }); assert.equal(await stops(), 4)
  await S.openCourt(db, staff, venue, { court_id: court.id, day, all: true }); assert.equal(await stops(), 2)
})
