/** One person who plays, works at the counter and runs a venue: where they land, how they move, and what a switch must never open. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as D from '../src/core/desk.ts'
import { deleteAccount } from '../src/core/account.ts'
import { endSession, startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, players: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())

/** A browser that keeps its cookies, each where it belongs. */
function browser(...first: string[]) {
  const jar = new Map(first.map((c) => [c.split('=')[0]!, { v: c.slice(c.indexOf('=') + 1), path: '/' }]))
  const go = async (path: string, form?: Record<string, string>) => {
    const cookie = [...jar].filter(([, c]) => c.path === '/' || path.startsWith(c.path)).map(([k, c]) => `${k}=${c.v}`).join('; ')
    const r = await app.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { cookie, ...(form && { origin: BASE }) } })
    for (const c of r.headers.getSetCookie()) { const [pair, ...more] = c.split('; '), k = pair!.split('=')[0]!; if (/Max-Age=0/i.test(c)) jar.delete(k); else jar.set(k, { v: pair!.slice(k.length + 1), path: more.find((m) => /^path=/i.test(m))?.slice(5) ?? '/' }) }
    return { status: r.status, to: r.headers.get('location'), html: await r.text() }
  }
  return { jar, go, get: async (path: string) => (await go(path)).html, to: async (path: string, form?: Record<string, string>) => (await go(path, form)).to }
}
const session = async (id: number) => `session=${await startSession(db, id)}`
const invite = async (at: Awaited<ReturnType<typeof liveVenue>>, name: string) => { const id = await D.addCashier(db, at.staff, at.venue, { name }); return { id, link: (await D.cashiers(db, at.staff, at.venue)).find((c) => c.id === id)!.token! } }

test('the sign-in page has a line for each kind of person, and nothing about the admin', async () => {
  const b = browser(), html = await b.get('/login')
  for (const k of ['play', 'venue', 'desk']) assert.match(html, new RegExp(`id="as-${k}"`))
  assert.doesNotMatch(html, /admin/i)
  // The Sign in on a page for players is for players.
  for (const from of ['', '?next=%2F', '?next=%2Fvenues', '?next=%2Fme']) assert.match(await b.get(`/login${from}`), /<details name="way" id="as-play" open/, from)
  for (const [from, k] of [['/login?next=/manage/home', 'venue'], ['/login?as=venue', 'venue'], ['/login?next=/desk', 'desk']]) assert.match(await b.get(from!), new RegExp(`<details name="way" id="as-${k}" open`), from)
  assert.equal(await b.to('/admin'), '/admin/login?next=%2Fadmin')
})

test('an owner moves between playing, the counter and the venue, and comes back to where they were', async () => {
  const at = await liveVenue(db, 'three'), b = browser(await session(at.staff.id))
  assert.equal(await b.to('/'), '/manage/home')
  assert.match(await b.get('/manage/home'), /id="roles"/)
  assert.equal(await b.to('/venues?side=play'), '/venues')
  const map = await b.get('/venues'); assert.match(map, /class="tomap"/); assert.doesNotMatch(map, /aria-current="page"[^>]*>[^<]*<svg[^>]*>.*Prices/)
  assert.equal(await b.to('/'), '/venues')
  assert.match(await b.get('/me'), /class="tomap"/)
  assert.equal(await b.to('/desk'), '/desk/open'); assert.equal(await b.to('/desk/open', {}), '/desk')
  const desk = await b.get('/desk'); assert.match(desk, /href="\/manage\/home"/); assert.match(desk, /side=play/); assert.doesNotMatch(desk, /action="\/desk\/leave"/)
  assert.equal(await b.to('/'), '/desk')
  await b.get('/manage/home'); assert.equal(await b.to('/'), '/manage/home')
  // The same browser goes back to the same desk, and the managers' list of shared devices stays as it was.
  const n = async () => (await db.one(`select count(*)::int n from desk_devices where venue_id=$1`, [at.venue.id]))!.n
  assert.equal(await n(), 1); assert.equal(await b.to('/desk/open', { venue: 'three' }), '/desk'); assert.equal(await n(), 1)
  assert.equal((await D.deskState(db, at.staff, at.venue)).devices.length, 0)
})

test('a desk opened from an account shuts with the sign-in, and is no use to anybody else', async () => {
  const at = await liveVenue(db, 'shuts'), key = await session(at.staff.id), b = browser(key), other = await person(db, 'Else')
  await b.to('/desk/open', {}); assert.equal((await b.go('/desk')).status, 200)
  const desk = `mydesk=${b.jar.get('mydesk')!.v}`
  for (const thief of [browser(desk), browser(desk, await session(other.id))]) { assert.equal((await thief.go('/desk')).status, 303); assert.equal((await thief.go('/desk/alive')).status, 401); await thief.go('/desk/count', { counted: '5', float: '0' }) }
  assert.equal((await db.one(`select count(*)::int n from cash_counts where venue_id=$1`, [at.venue.id]))!.n, 0)
  await endSession(db, key.slice(8)); assert.equal((await b.go('/desk')).status, 303)
  // Taken off the venue while still signed in.
  const two = await person(db, 'Second'); await db.all(`insert into venue_staff values ($1,$2)`, [at.venue.id, two.id])
  const c = browser(await session(two.id)); await c.to('/desk/open', {}); assert.equal((await c.go('/desk')).status, 200)
  await V.removePerson(db, at.staff, at.venue.id, two.id)
  assert.equal(await c.to('/desk'), '/desk/connect'); await c.go('/desk/open', { venue: 'shuts' }); assert.equal((await c.go('/desk')).status, 303)
})

test('nobody opens the front desk of a venue that is not theirs', async () => {
  await liveVenue(db, 'theirs'); const mine = await liveVenue(db, 'ours'), stranger = await person(db, 'Stranger')
  for (const id of [mine.staff.id, stranger.id]) { const b = browser(await session(id)); await b.go('/desk/open', { venue: 'theirs' }); assert.ok(!b.jar.has('mydesk')) }
  await assert.rejects(D.openDesk(db, stranger, mine.venue), /err_not_staff/)
  const b = browser(); assert.match((await b.to('/desk/open', {}))!, /^\/login/); assert.ok(!b.jar.has('mydesk'))
})

test('one screen shows one name: the counter is the cashiers\', and whoever signs in there is at the desk as themselves', async () => {
  const at = await liveVenue(db, 'shared'), b = browser(await session(at.staff.id)), token = await D.makeDeskLink(db, at.staff, at.venue), last = async () => (await db.one(`select data->>'device' who from history where venue_id=$1 and via='desk' and action='cash_count' order by id desc limit 1`, [at.venue.id]))!.who
  // Connecting the counter signs the manager out there, and says so before. They can open the desk for themselves instead.
  const ask = (await b.go('/desk/connect', { link: token })).html; assert.match(ask, /signs them out on this device/); assert.match(ask, /name="venue" value="shared"/)
  await b.go('/desk/connect', { link: token, ready: '1', name: 'Counter' })
  assert.ok(!b.jar.has('session')); assert.equal(await b.to('/manage/home'), '/login?next=%2Fmanage%2Fhome')
  const yazan = await D.addCashier(db, at.staff, at.venue, { name: 'Yazan' }); await b.go('/desk/person', { cashier: String(yazan), pin: (await D.cashiers(db, at.staff, at.venue))[0]!.pin! })
  const theirs = await b.get('/desk'); assert.match(theirs, /Yazan/); assert.doesNotMatch(theirs, /class="roles"|\/manage\/home|side=play|signed in on this device/); assert.ok(!theirs.includes(at.staff.name))
  // Signed out, the other pages lead back to the counter.
  assert.match(await b.get('/venues'), /class="tool" href="\/desk"/); assert.match(await b.get('/login'), /class="btn full" href="\/desk"/)
  // The manager signs in at the counter: the screen is theirs, and so is what is done there.
  b.jar.set('session', { v: (await session(at.staff.id)).slice(8), path: '/' }); assert.equal(await b.to('/desk'), '/desk')
  const hers = await b.get('/desk'); assert.ok(hers.includes(`<h2>${at.staff.name}</h2>`)); assert.doesNotMatch(hers, /Yazan/); assert.match(hers, /href="\/manage\/home"/); assert.match(hers, /Hand over to the front desk staff/)
  await b.go('/desk/count', { counted: '5', float: '0' }); assert.equal(await last(), at.staff.name)
  // Handing over leaves the counter as it was, with nobody's pages behind it.
  assert.equal(await b.to('/logout', { back: 'desk' }), '/desk'); const after = await b.get('/desk'); assert.match(after, /Yazan/); assert.match(after, /name="pin"/); assert.doesNotMatch(after, /data-desk/); assert.ok(!after.includes(at.staff.name)); assert.equal(await b.to('/manage/home'), '/login?next=%2Fmanage%2Fhome')
  // Somebody who has nothing to do with the venue changes nothing on the screen but a way to sign out, behind the name.
  const guest = await person(db, 'Visitor'); b.jar.set('session', { v: (await session(guest.id)).slice(8), path: '/' })
  const still = await b.get('/desk'); assert.match(still, /name="pin"/); assert.match(still, /Visitor[^<]* is also signed in on this device/); assert.doesNotMatch(still, /class="roles"/)
  // Only a venue makes somebody its cashier. The counter in this browser gives a customer no front desk of their own.
  assert.doesNotMatch(await b.get('/venues'), /class="roles"|href="\/desk"|value="desk"/)
})

test('a sign-in at a shared counter ends after half an hour without a press, and nowhere else', async () => {
  const at = await liveVenue(db, 'quiet'), b = browser(), link = await D.makeDeskLink(db, at.staff, at.venue), sign = async (to: typeof b) => { const s = await session(at.staff.id); to.jar.set('session', { v: s.slice(8), path: '/' }); return s.slice(8) }
  await b.go('/desk/connect', { link, ready: '1', name: 'Counter' }); await b.go('/desk')
  const key = await sign(b), wait = (m: number) => db.all(`update sessions set used_at=used_at - make_interval(mins => $1)`, [m]), inside = async () => (await b.go('/manage/home')).status === 200, other = browser(); await sign(other)
  assert.ok(await inside()); assert.match(await b.get('/manage/home'), /data-quiet="\[1800,/)
  // A page that loads again, or brings itself up to date, is not somebody being there.
  await wait(20); await b.go('/desk'); await b.go('/desk'); await b.go('/desk/alive'); assert.ok(await inside()); assert.match(await b.get('/manage/home'), /data-quiet="\[(59\d|600),/)
  const live = await app.request(`${BASE}/still`, { method: 'POST', headers: { cookie: `session=${key}; counter=2`, origin: BASE, 'x-live': '1' } }); assert.equal(live.status, 204)
  // A press starts the half hour again.
  assert.match(await b.get('/manage/home'), /data-quiet="\[(59\d|600),/); await b.go('/still', {}); assert.match(await b.get('/manage/home'), /data-quiet="\[1800,/)
  await wait(31); b.jar.set('known', { v: 'x', path: '/' }); await b.go('/still', {}); assert.ok(!(await inside())); assert.ok(!b.jar.has('session') && !b.jar.has('known'))
  // The sign-in is over on the server, also for somebody who kept its cookie, and the counter is the cashiers' again.
  assert.ok(await browser(`session=${key}`).to('/manage/home')); const html = await b.get('/desk'); assert.match(html, /data-desk/); assert.ok(!html.includes(at.staff.name))
  // On their own device nothing ends, and a cashier's own phone is not a shared counter.
  await wait(600); assert.equal((await other.go('/manage/home')).status, 200); assert.doesNotMatch(await other.get('/manage/home'), /data-quiet/)
  const sara = await person(db, 'Sara Quiet'), phone = browser(await session(sara.id)); await phone.go('/desk/connect', { link: (await invite(at, 'Sara')).link, ready: '1', account: String(sara.id) }); await phone.go('/desk'); assert.doesNotMatch(await phone.get('/venues'), /data-quiet/)
})

test('a shift at a shared counter does not come back after somebody signed in there', async () => {
  const at = await liveVenue(db, 'handover'), b = browser(), link = await D.makeDeskLink(db, at.staff, at.venue), yazan = await D.addCashier(db, at.staff, at.venue, { name: 'Yazan' }), pin = (await D.cashiers(db, at.staff, at.venue))[0]!.pin!
  const huda = async () => b.jar.set('session', { v: (await session(at.staff.id)).slice(8), path: '/' }), on = async () => /data-desk/.test(await b.get('/desk')), take = () => b.go('/desk/person', { cashier: String(yazan), pin })
  await b.go('/desk/connect', { link, ready: '1', name: 'Counter' }); await b.go('/desk')
  // Handed over from the desk.
  await take(); assert.ok(await on()); await huda(); await b.go('/desk'); await b.go('/desk'); await b.go('/logout', { back: 'desk' }); assert.ok(!(await on()))
  // Signed out without having been at the desk, and the first thing after it is a press.
  await take(); assert.ok(await on()); await huda(); await b.go('/manage/home'); await b.go('/logout', {}); await b.go('/desk/count', { counted: '5', float: '0', seen: '0' }); assert.equal(await db.one(`select 1 from history where venue_id=$1 and action='cash_count'`, [at.venue.id]), undefined); assert.ok(!(await on()))
  // After half an hour without a press.
  await take(); await huda(); await b.go('/manage/home'); await db.all(`update sessions set used_at=used_at - interval '31 minutes'`); await b.go('/desk'); assert.ok(!(await on()))
  // With the PIN it is a shift like any other, and it stays.
  await take(); assert.ok(await on()); await b.go('/venues'); assert.ok(await on())
})

test('a counter that waits for a PIN can be left: with an account, or by disconnecting it', async () => {
  const at = await liveVenue(db, 'wayout'), b = browser(); await D.addCashier(db, at.staff, at.venue, { name: 'Sara' })
  await b.go('/desk/connect', { link: await D.makeDeskLink(db, at.staff, at.venue), ready: '1', name: 'Laptop' })
  const html = await b.get('/desk'); assert.match(html, /name="pin"/); assert.match(html, /href="\/login\?next=%2Fdesk"/); assert.match(html, /action="\/desk\/leave"/)
  // The admin's sign-in opens again once this is no counter any more.
  assert.equal((await b.go('/admin/login')).status, 403); assert.equal(await b.to('/desk/leave', {}), '/desk/connect'); assert.equal((await b.go('/admin/login')).status, 200)
})

test('the cash count at the front desk asks for one thing only', async () => {
  const at = await liveVenue(db, 'drawer'), b = browser(await session(at.staff.id)); await b.to('/desk/open', {}); const box = (await b.get('/desk')).split('id="drawer"')[1]!.split('class="dk"')[0]!
  assert.deepEqual([...box.matchAll(/<input(?! type="hidden")[^>]*name="(\w+)"/g)].map((m) => m[1]), ['counted'])
})

test('a manager of two venues finds the requests of both at the front desk, and answers them there', async () => {
  const one = await liveVenue(db, 'near'), two = await liveVenue(db, 'far'); await db.all(`insert into venue_staff values ($1,$2)`, [two.venue.id, one.staff.id])
  const court = (await db.one(`select id from courts where venue_id=$1 limit 1`, [two.venue.id]))!.id
  const ask = async (h: number) => (await db.one(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,expires_at) values ($1,tstzrange(now() + make_interval(hours => $2), now() + make_interval(hours => $2 + 1)),'booking','pending','web','Asker','+962790001234',20000, now() + interval '2 hours') returning id`, [court, h]))!.id as number
  const yes = await ask(30), no = await ask(40), b = browser(await session(one.staff.id)), state = async (id: number) => (await db.one(`select status from bookings where id=$1`, [id]))!.status
  // Without choosing, it opens where people wait for an answer.
  await b.to('/desk/open', {}); const html = await b.get('/desk'); assert.match(html, /value="far" aria-pressed="true"/); assert.match(html, new RegExp(`/desk/bookings/${yes}"`))
  await b.go('/desk/open', { venue: 'near' }); const near = await b.get('/desk'); assert.match(near, /value="near" aria-pressed="true"/); assert.match(near, /value="far" aria-pressed="false"><span>[^<]*<\/span><b[^>]*>2<\/b>/)
  await b.go(`/desk/bookings/${yes}`, { action: 'accept' }); assert.equal(await state(yes), 'pending') // It belongs to the other desk.
  await b.go('/desk/open', { venue: 'far' }); await b.go(`/desk/bookings/${yes}`, { action: 'accept' }); await b.go(`/desk/bookings/${no}`, { action: 'decline' })
  assert.deepEqual([await state(yes), await state(no)], ['confirmed', 'declined'])
  // A cashier at the counter answers too.
  const third = await ask(50), counter = browser(); await counter.go('/desk/connect', { link: await D.makeDeskLink(db, two.staff, two.venue), ready: '1', name: 'Counter' })
  assert.match(await counter.get('/desk'), /value="accept"/); await counter.go(`/desk/bookings/${third}`, { action: 'accept' }); assert.equal(await state(third), 'confirmed')
})

test('a cashier who plays too: the link joins their account, and removing or renewing takes it out', async () => {
  const at = await liveVenue(db, 'joins'), sara = await person(db, 'Sara Player'), phone = browser(await session(sara.id)), { id, link } = await invite(at, 'Sara')
  assert.match((await phone.go('/desk/connect', { link })).html, new RegExp(`name="account" value="${sara.id}"/?>`))
  await phone.go('/desk/connect', { link, ready: '1', account: String(sara.id) })
  assert.match(await phone.get('/desk'), /class="roles"/); assert.doesNotMatch(await phone.get('/desk'), /\/manage\/home/)
  // On another device the account alone is enough, under the cashier's name.
  const tablet = browser(await session(sara.id)); assert.equal(await tablet.to('/'), '/desk'); assert.equal(await tablet.to('/desk'), '/desk/open'); await tablet.to('/desk/open', {})
  assert.match(await tablet.get('/desk'), /<h2>Sara<\/h2>/); assert.notEqual((await tablet.go('/manage/joins')).status, 200)
  // A new link takes the front desk out of every device they had, and out of the account.
  await D.renewCashier(db, at.staff, at.venue, id)
  for (const b of [phone, tablet]) { assert.equal(await b.to('/desk'), '/desk/connect'); await b.go('/desk/open', { venue: 'joins' }); assert.equal((await b.go('/desk')).status, 303) }
  await phone.go('/desk/connect', { link: (await D.cashiers(db, at.staff, at.venue))[0]!.token!, ready: '1', account: String(sara.id) }); await tablet.to('/desk/open', {}); assert.equal((await tablet.go('/desk')).status, 200)
  await D.removeCashier(db, at.staff, at.venue, id)
  for (const b of [phone, tablet]) assert.equal(await b.to('/desk'), '/desk/connect')
})

test('a link joins an account only when its owner asked, and never makes a manager a cashier', async () => {
  const at = await liveVenue(db, 'asks'), ann = await person(db, 'Ann'), one = await invite(at, 'One'), two = await invite(at, 'Two'), three = await invite(at, 'Three'), of = async (id: number) => (await db.one(`select user_id from cashiers where id=$1`, [id]))!.user_id
  const hers = browser(await session(ann.id))
  await hers.go('/desk/connect', { link: one.link, ready: '1' }); assert.equal(await of(one.id), null)
  // The page was made for somebody else who was signed in here before.
  await hers.go('/desk/connect', { link: two.link, ready: '1', account: String(at.staff.id) }); assert.equal(await of(two.id), null)
  await browser(await session(at.staff.id)).go('/desk/connect', { link: three.link, ready: '1', account: String(at.staff.id) }); assert.equal(await of(three.id), null)
})

test('deleting an account takes its front desks with it', async () => {
  const at = await liveVenue(db, 'gone'), bob = await person(db, 'Bob'), { id, link } = await invite(at, 'Bob')
  await D.connectCashier(db, link, bob); const key = await D.openDesk(db, bob, at.venue); assert.ok(await D.findDesk(db, key, bob.id))
  await deleteAccount(db, bob)
  assert.equal(await D.findDesk(db, key, bob.id), undefined); assert.equal((await db.one(`select user_id from cashiers where id=$1`, [id]))!.user_id, null)
})

test('a remembered role belongs to one account and opens nothing', async () => {
  const at = await liveVenue(db, 'role'), ann = await person(db, 'Ann'), b = browser(await session(ann.id), `side=venue.${at.staff.id}`)
  assert.match(await b.get('/'), /class="fd-map"/) // The front page, for somebody without a venue.
  const c = browser(await session(ann.id), `side=venue.${ann.id}`); assert.notEqual((await c.go('/manage/role')).status, 200)
  const d = browser(await session(at.staff.id), `side=play.${ann.id}`); assert.equal(await d.to('/'), '/manage/home')
})

test('opening the front desk again and again writes one line a day in the history', async () => {
  const at = await liveVenue(db, 'often')
  for (let n = 0; n < 3; n++) await browser(await session(at.staff.id)).go('/desk/open', { venue: 'often' })
  assert.deepEqual(await db.one(`select (select count(*)::int from desk_devices where venue_id=$1) opened, (select count(*)::int from history where venue_id=$1 and action='desk_in') lines`, [at.venue.id]), { opened: 3, lines: 1 })
})
