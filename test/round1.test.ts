/** What people who tried every path stumbled over: a home for everybody, links that change who is signed in, a venue that is off, and changes that can't be taken back. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as A from '../src/core/account.ts'
import { intIn, parseMoney, today } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as M from '../src/core/managers.ts'
import { addTester, madeUp, testerOf } from '../src/core/testers.ts'
import { startSession } from '../src/core/users.ts'
import { setHours } from '../src/core/rules.ts'
import * as V from '../src/core/venues.ts'
import { seedDemo } from '../src/seed.ts'
import { buildApp } from '../src/server.ts'
import { adminCookie, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://test.example'
let db: Db, site: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); await seedDemo(db); site = buildApp({ db, env: 'test', signIn: 'invite', samples: true, players: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const see = (path: string, cookie = '', form?: Record<string, string>) => site.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const to = async (path: string, cookie = '') => (await see(path, cookie)).headers.get('location')
const as = async (u: { id: number }) => `session=${await startSession(db, u.id)}`
/** The cookies an answer sets, as the browser would send them. */
const kept = (r: Response) => Object.fromEntries(r.headers.getSetCookie().map((s) => s.split(';')[0]!.split(/=(.*)/).slice(0, 2) as [string, string]))

test('somebody without a venue has a first page, the map, their bookings and a way out', async () => {
  const ann = await as(await person(db, 'Ann'))
  // The same front page as before signing in, with their bookings on it, and every address of the venue's side leads there.
  const first = await (await see('/', ann)).text(), out = await (await see('/')).text(), head = (html: string) => /<h1>.*?<\/h1>/s.exec(html)![0]
  assert.equal(head(first), head(out)); for (const html of [first, out]) assert.match(html, /class="fd-map"/); assert.doesNotMatch(first, /fd-note|>Sign in</); assert.match(out, /You need no account/)
  for (const p of ['/manage/home', '/manage', '/manage/money', '/manage/prices']) assert.equal(await to(p, ann), '/', p)
  // The form for a first venue still belongs to a customer, so the way back to the map is there. Once they run one, it is the venue's page.
  assert.match(await (await see('/manage/new', ann)).text(), /class="tomap" href="\/venues"/)
  // A message on the way there is not lost.
  const says = `${ann}; flash=${encodeURIComponent(JSON.stringify(['saved', {}, false]))}`; assert.ok(kept(await see('/manage/home', says)).flash)
  for (const link of ['/manage/new', '/venues', '/me']) assert.match(first, new RegExp(`href="${link}"`))
  const map = await see('/venues', ann); assert.equal(map.status, 200)
  const venues = JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(await map.text())![1]!).venues as { live: boolean }[]
  assert.ok(venues.length > 0 && venues.every((v) => v.live), 'only venues that take bookings here')
  const me = await (await see('/me', ann)).text(); assert.match(me, /My bookings/); assert.match(me, /href="\/logout"/); assert.match(me, /action="\/me\/device"/)
  assert.equal(await to('/games', ann), '/venues'); assert.equal(await to('/me'), '/login?next=%2Fme')
  // Somebody who runs a venue has the same account page, from every page.
  const { staff } = await liveVenue(db, 'round-one'), hers = await as(staff)
  assert.match(await (await see('/manage/round-one', hers)).text(), /class="rolesme" href="\/me"/); assert.equal((await see('/me', hers)).status, 200); assert.doesNotMatch(await (await see('/manage/new', hers)).text(), /class="tomap"/)
})

test('a link never changes who is signed in without asking', async () => {
  const ann = await person(db, 'Bea'), bob = await person(db, 'Bob'), cookie = await as(ann), device = await A.createInvite(db, 'device', { by: bob, userId: bob.id })
  const page = await (await see(`/join/${device}`, cookie)).text(); assert.match(page, /You are signed in as Bea/); assert.doesNotMatch(page, /method="post" action="\/join/)
  assert.equal((await see(`/join/${device}`, cookie, {})).headers.get('location'), `/join/${device}`, 'a press without the question goes back to it')
  const boss = await person(db, 'Boss'); await db.all(`update users set is_admin=true where id=$1`, [boss.id]); const admin = await adminCookie(db, boss, BASE)
  assert.match(await (await see(`/join/${device}`, admin)).text(), /This link is for Bob/); assert.ok(!kept(await see(`/join/${device}?go=1`, admin, {})).session)
  const went = kept(await see(`/join/${device}?go=1`, cookie, {})); assert.match(await (await see('/me', `session=${went.session}`)).text(), /<h1>Bob</)
  const mine = await A.createInvite(db, 'device', { by: ann, userId: ann.id }); assert.match(await (await see(`/join/${mine}`, await as(ann))).text(), /action="\/join\//)
})

test('a tester gets their own account back at the end, and a number of their own', async () => {
  const cookie = await as(await person(db, 'Cara')), key = await addTester(db, { name: 'Cara tries', role: 'customer' }), start = await see(`/test/join/${key}`, cookie, {}), got = kept(start)
  assert.equal(got.session ?? '', ''); assert.equal(`session=${got.before}`, cookie)
  const jar = `tester=${key}; before=${got.before}`, tasks = await (await see('/test/tasks', jar)).text(); assert.match(tasks, new RegExp(madeUp((await testerOf(db, key))!)))
  // Another tester turned the sample venue off: they are told, and can turn it on again.
  await db.all(`update venues set status='listed' where slug='sample-racket-club'`)
  assert.match(await (await see('/b/sample-racket-club', jar)).text(), /action="\/test\/reopen"/); assert.doesNotMatch(await (await see('/b/sample-racket-club')).text(), /reopen/)
  assert.equal((await see('/test/reopen', '', {})).status, 303); assert.equal((await db.one(`select status from venues where slug='sample-racket-club'`))!.status, 'listed')
  await see('/test/reopen', jar, {}); assert.equal((await db.one(`select status from venues where slug='sample-racket-club'`))!.status, 'live')
  const end = await see('/test/end', jar, { ease: '4' }); assert.equal(`session=${kept(end).session}`, cookie); assert.match(await (await see('/me', cookie)).text(), /<h1>Cara</)
})

test('the link of a venue that is off says so', async () => {
  const { venue } = await liveVenue(db, 'round-off'); await db.all(`update venues set status='listed' where id=$1`, [venue.id])
  const page = await see('/b/round-off'); assert.equal(page.status, 200); assert.match(page.headers.get('x-robots-tag')!, /noindex/); assert.match(await page.text(), /is not taking bookings here right now/)
  assert.equal(await to('/venues/round-off'), '/b/round-off')
  // A place that never joined has no such page.
  const other = (await db.one(`select slug from venues v where status='listed' and not is_sample and not exists (select 1 from venue_staff where venue_id=v.id) limit 1`))
  if (other) assert.notEqual((await see(`/b/${other.slug}`)).status, 200)
})

test('somebody asked to help run a venue opens an account from that link, for that number only', async () => {
  const { venue, staff } = await liveVenue(db, 'round-help'); await M.invite(db, staff, venue, '0791112223'); const { token } = (await M.invites(db, staff, venue.id))[0]!
  assert.match(await (await see(`/run/${token}`)).text(), new RegExp(`action="/run/${token}/new"`))
  assert.equal((await see(`/run/${token}/new`, '', { name: 'Dana', phone: '0791112224', agree: '1' })).status, 400)
  const r = await see(`/run/${token}/new`, '', { name: 'Dana', phone: '0791112223', agree: '1' }); assert.equal(r.headers.get('location'), '/manage/round-help')
  assert.equal((await see('/manage/round-help', `session=${kept(r).session}`)).status, 200)
  assert.equal((await see(`/run/${token}/new`, '', { name: 'Eve', phone: '0791112223', agree: '1' })).headers.get('location'), '/', 'the link works once')
})

test('a booking outside the opening hours is on the calendar, and adding one begins on a free hour', async () => {
  const { venue, staff, court } = await liveVenue(db, 'round-late'), hers = await as(staff), d = tomorrow()
  await db.all(`update courts set open_min=1080, close_min=1320 where id=$1`, [court.id])
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: d, start_min: 600, minutes: 60, name: 'Early Lama' } as never)
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: d, start_min: 1080, minutes: 60, name: 'Six Sami' } as never)
  const page = await (await see(`/manage/round-late?date=${d}`, hers)).text()
  assert.match(page, /class="bk confirmed[^"]*"[^>]*title="Early Lama/); assert.match(page, /name="time"[^>]*value="19:00"|value="19:00"[^>]*name="time"/)
})

test('prices can be typed with Arabic digits, and a deleted account tells the venue', async () => {
  assert.equal(parseMoney('٢٠٫٥', 'JOD'), parseMoney('20.5', 'JOD'))
  const { venue, staff, court } = await liveVenue(db, 'round-bye'), fay = await person(db, 'Fay')
  await B.book(db, fay, { court_id: court.id, date: tomorrow(), start_min: 1080, minutes: 60, source: 'web' }); await db.all(`delete from alerts where user_id=$1`, [staff.id])
  await A.deleteAccount(db, fay)
  assert.equal((await db.one(`select count(*)::int n from alerts where user_id=$1`, [staff.id]))!.n, 1)
  assert.ok((await V.staffVenues(db, staff)).some((v) => v.id === venue.id)); assert.ok(today('Asia/Amman'))
})

test('a booking without an account stays with the browser it was made in, and moves into the account that is opened there', async () => {
  const { venue, court } = await liveVenue(db, 'own-list'), day = tomorrow()
  const booked = await see('/book', '', { venue: 'own-list', court: String(court.id), date: day, start: '1080', minutes: '60', name: 'Rana', phone: '0785554477' })
  const link = booked.headers.get('location')!, { mine } = kept(booked), cookie = `mine=${mine}`, line = async (c: string) => (await see(`/venues/${venue.slug}/mine`, c)).json()
  assert.match(link, /^\/r\//)
  // The page of another venue and the map of all venues know it too, and only for this browser.
  const elsewhere = async () => { await liveVenue(db, 'own-list-2'); const there = await (await see('/venues/own-list-2/mine', cookie)).json(), map = await (await see('/mine/next', cookie)).json(); assert.equal(there.to, link); assert.match(there.says, /^Club own-list: .*6:00\sPM/); assert.deepEqual([map.list.map((o: { id: string }) => o.id), map.says], [['own-list'], there.says]); // The map opens the booking on its courts, so it hears which ones they are.
    for (const own of [there.list, map.list]) assert.deepEqual(own.map((o: { id: string; to: string; courts: number[] }) => [o.id, o.to, o.courts]), [['own-list', link, [court.id]]]); assert.equal(there.i, 0); assert.deepEqual(await (await see('/mine/next')).json(), { list: [] }) }
  assert.equal((await line(cookie)).to, link); assert.deepEqual(await line(''), {}); await elsewhere(); assert.match(await (await see('/mine', cookie)).text(), new RegExp(link))
  // The same number sees it in the account, another one does not.
  const rana = await person(db, 'Rana'), other = await person(db, 'Other'); await db.all(`update users set phone='+962785554477' where id=$1`, [rana.id])
  assert.match(await (await see('/me', `${await as(rana)}; ${cookie}`)).text(), new RegExp(link)); assert.doesNotMatch(await (await see('/me', `${await as(other)}; ${cookie}`)).text(), new RegExp(link))
  // Whoever takes over the browser through a link does not find it.
  const device = await A.createInvite(db, 'device', { by: other, userId: other.id }); assert.equal(kept(await see(`/join/${device}?go=1`, `${await as(rana)}; ${cookie}`, {})).mine, '')
  assert.equal(kept(await see('/mine/forget', cookie, {})).mine, '')
  await see(`${link}/cancel`, cookie, {}); assert.deepEqual(await line(cookie), {})
})

test('two courts booked without an account stay together, move into the account, and a court that is gone is never swapped', async () => {
  const { venue, staff, court } = await liveVenue(db, 'pairs'), v = await V.getVenue(db, 'pairs'), day = tomorrow()
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20' }); const two = (await V.courts(db, venue.id)).find((c) => c.id !== court.id)!
  const f = { venue: 'pairs', court: String(court.id), also: `${two.id}-1080`, date: day, start: '1080', minutes: '60', name: 'Ziad', phone: '0797778889' }
  const r = await see('/book', '', f), link = r.headers.get('location')!, cookie = `mine=${kept(r).mine}`
  await see(`${link}/cancel`, cookie, {})
  assert.match(await (await see('/mine', cookie)).text(), /Court 2/, 'the other court is still there')
  // Joining with the same number makes it theirs, on every device.
  const boss = await person(db, 'Inviter', { is_admin: true }), key = await A.createInvite(db, 'new', { by: boss })
  const joined = kept(await see(`/join/${key}`, cookie, { name: 'Ziad', phone: '0797778889', agree: '1' })), theirs = `session=${joined.session}`
  assert.match(await (await see('/me', theirs)).text(), /Court 2/)
  const { user_id } = (await db.one(`select user_id from bookings where court_id=$1`, [two.id]))!; assert.ok(user_id)
  await see('/me/delete', theirs, { sure: '1' })
  assert.deepEqual(await db.one(`select status, customer_phone, guest_token from bookings where court_id=$1`, [two.id]), { status: 'cancelled', customer_phone: null, guest_token: null })
  // The venue takes a court out while somebody has it chosen.
  await db.all(`update courts set active=false where id=$1`, [court.id])
  const page = await (await see(`/b/pairs?court=${court.id}&date=${day}&start=1080&minutes=60&form=1`)).text(); assert.match(page, /has taken that court out/); assert.doesNotMatch(page, /action="\/book"/)
  assert.doesNotMatch((await see('/book', '', { ...f, also: '', page: '1', sport: 'padel', pick: '1' })).headers.get('location') ?? '', /^\/r\//); assert.ok(v)
})

test('a tester who finishes on another device gets their own account back on the first one', async () => {
  const own = await person(db, 'Nadia'), key = await addTester(db, { name: 'Nadia', role: 'venue' }), first = kept(await see(`/test/join/${key}`, await as(own), {})), second = kept(await see(`/test/join/${key}`, '', {}))
  await see('/test/end', `tester=${second.tester}; session=${second.session}`, { ease: '4' })
  const away = await see('//evil.example/x', `tester=${first.tester}; session=${first.session}; before=${first.before}`); assert.equal(away.headers.get('location'), '/')
  const back = kept(await see('/me', `tester=${first.tester}; session=${first.session}; before=${first.before}`)); assert.match(await (await see('/me', `session=${back.session}`)).text(), /<h1>Nadia</)
})

test('a page left open does nothing in the name of who signed in later', async () => {
  const a = await person(db, 'Khalid'), b = await person(db, 'Mona')
  const old = await see('/me/profile', await as(b), { name: 'Khalid', page_of: String(a.id) }); assert.match(decodeURIComponent(kept(old).flash ?? ''), /err_other_user/)
  assert.equal((await db.one('select name from users where id=$1', [b.id]))!.name, 'Mona')
  const own = await see('/me/profile', await as(b), { name: 'Mona B', page_of: String(b.id) }); assert.doesNotMatch(decodeURIComponent(kept(own).flash ?? ''), /err_other_user/)
})

test('a booking made here moves into the account also when an old sign-in was ended', async () => {
  const { court } = await liveVenue(db, 'deadkey'), r = await see('/book', '', { venue: 'deadkey', court: String(court.id), date: tomorrow(), start: '1080', minutes: '60', name: 'Rana', phone: '0796661234' })
  const key = await A.createInvite(db, 'new', { by: await person(db, 'Boss', { is_admin: true }) })
  await see(`/join/${key}`, `mine=${kept(r).mine}; session=ended`, { name: 'Rana', phone: '0796661234', agree: '1' })
  assert.ok((await db.one('select user_id from bookings where court_id=$1', [court.id]))!.user_id)
})

test('one of two courts is only cancelled after a question', async () => {
  const p = await person(db, 'Two'), courts = await V.courts(db, (await V.getVenue(db, 'sample-racket-club')).id), day = B.MAX_DAYS && tomorrow()
  let made: B.Booking | undefined
  for (let m = 600; m < 1320 && !made; m += 30) made = await B.book(db, p, { court_id: courts[0]!.id, date: day, start_min: m, minutes: 60, source: 'web', also: [{ court_id: courts[1]!.id, start_min: m }] }).catch(() => undefined)
  const page = await (await see(`/bookings/${made!.id}`, await as(p))).text()
  assert.equal(page.match(/<details class="sure">/g)?.length, 2); assert.match(page, /The other courts stay booked/)
})

test('numbers in Arabic digits, and the count of bookings outside new hours', async () => {
  assert.equal(intIn('٥٠', 0, 100), 50)
  const { venue, staff, court } = await liveVenue(db, 'new-hours'), v = await V.getVenue(db, venue.slug)
  for (const m of [1080, 1200, 1260]) await B.addByVenue(db, staff, v, { court_id: court.id, date: tomorrow(), start_min: m, minutes: 60, name: 'Late' } as any)
  assert.equal(await setHours(db, staff, v, [{ id: court.id, open: '09:00', close: '20:00' }]), 2)
})
