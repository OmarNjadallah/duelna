/** The demo link, and the first message to a venue. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addDays, today, type User } from '../src/core/base.ts'
import * as O from '../src/core/outreach.ts'
import { jobOffers } from '../src/core/desk.ts'
import { addOpenHour, runOpenHours } from '../src/core/open.ts'
import { closeTries, maySee, mayTry } from '../src/core/tryout.ts'
import { createInvite, people } from '../src/core/account.ts'
import { startSession } from '../src/core/users.ts'
import { getVenue, listVenues } from '../src/core/venues.ts'
import { addTester } from '../src/core/testers.ts'
import type { Db } from '../src/db.ts'
import { buildApp, site } from '../src/server.ts'
import { readSettings } from '../src/settings.ts'
import { sessionCookie } from '../src/web/app.tsx'
import { hello } from '../src/web/i18n-try.ts'
import { TZ, adminCookie, code, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>, boss: User, admin: string
before(async () => {
  db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: true, tryout: true, tryUrl: `${BASE}/try`, visitorHeader: 'x-visitor', baseUrl: BASE, contact: 'hi@play.example', players: false, adminPhones: [] })
  boss = await person(db, 'Boss', { is_admin: true }); admin = await adminCookie(db, boss)
})
after(() => db.close())
const req = (path: string, o: { cookie?: string; form?: Record<string, string>; from?: string } = {}) => app.request(BASE + path, { method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form), headers: { 'x-visitor': o.from ?? '10.0.0.1', ...(o.cookie && { cookie: o.cookie }), ...(o.form && { origin: BASE, accept: 'application/json' }) } })
const start = async (from?: string, lang = 'en') => { const r = await req('/try', { form: {}, from, cookie: `lang=${lang}` }); return `lang=${lang}; ${/session=[^;]+/.exec(r.headers.get('set-cookie') ?? '')?.[0]}` }
const venues = () => db.all<{ id: number; slug: string }>(`select id, slug from venues where demo_until is not null order by id`)

test('opening the link makes nothing, and pressing Start makes one venue of their own', async () => {
  for (const lang of ['en', 'ar']) { const t = await (await req('/try', { cookie: `lang=${lang}` })).text(); assert.match(t, /action="\/try"/); assert.doesNotMatch(t, />(tr|he)_\w+</) }
  assert.equal((await venues()).length, 0)
  const me = await start(), [v] = await venues()
  await req('/try', { form: {}, cookie: me })
  assert.equal((await venues()).length, 1, 'a second press goes on with the first venue')
  for (const p of ['/try', '/manage/home', '/manage/bookings', '/manage/prices', '/manage/money', '/manage/customers/1', `/manage/${v!.slug}`, `/b/${v!.slug}`, '/me']) { const r = await req(p, { cookie: me }), t = await r.text(); assert.ok(r.status < 400 || p.endsWith('/1'), `${p} ${r.status}`); assert.doesNotMatch(t, /undefined|NaN|\+?9627[789]0000|\[object|try:\d/, p) }
  const desk = await req('/desk/open', { cookie: me, form: { venue: v!.slug } })
  assert.equal(desk.headers.get('location')?.startsWith('/desk'), true, 'the front desk opens with one press')
  assert.match(await (await req('/manage/home', { cookie: me })).text(), /Nothing here is real/)
})

test('nobody else sees it or gets into it, and two people never share one', async () => {
  const a = await start('10.0.0.2'), b = await start('10.0.0.3', 'ar'), all = await venues(), [va, vb] = all.slice(-2)
  assert.notEqual(va!.id, vb!.id)
  assert.ok(![403, 404].includes((await req(`/manage/${va!.slug}`, { cookie: a })).status))
  assert.ok([403, 404].includes((await req(`/manage/${vb!.slug}`, { cookie: a })).status))
  assert.equal((await req(`/manage/${vb!.slug}/live`, { cookie: a, form: { on: '' } })).status >= 400, true)
  assert.ok(!(await listVenues(db)).some((v) => all.some((x) => x.id === v.id)))
  assert.ok(!(await (await req('/venues')).text()).includes('try-'))
  await addTester(db, { name: 'Ali', role: 'all' })
  assert.equal((await db.one(`select count(*)::int n from venue_staff s join venues v on v.id=s.venue_id where v.demo_until is not null`))!.n, all.length, 'a tester gets the shared sample venues only')
  assert.ok(b)
  // Not in another practice venue as a customer either, nor in one that everybody can book.
  const { court } = await liveVenue(db, 'open-to-all')
  assert.equal((await req('/b/open-to-all', { cookie: a })).headers.get('location'), '/try')
  assert.ok((await req('/b/open-to-all/wait', { cookie: a, form: {} })).status === 403)
  assert.equal((await req('/book', { cookie: a, form: { court: String(court.id), date: addDays(today(TZ), 1), start: '1140', minutes: '60', as: 'guest', name: 'Sami', phone: '0790000001' } })).status, 403)
  assert.equal((await db.one(`select count(*)::int n from bookings where court_id=$1`, [court.id]))!.n, 0)
  // The dashboard counts people, not practice accounts.
  assert.ok(!(await people(db, boss)).some((p) => p.phone.startsWith('try:')))
  assert.equal((await db.one(`select count(*)::int n from visits`))!.n, 0)
})

test('a stranger cannot reach other people, make accounts or put things online', async () => {
  const me = await start('10.0.0.4'), v = (await venues()).at(-1)!
  for (const p of ['/manage/new', `/manage/${v.slug}/people`, `/manage/${v.slug}/details`, `/manage/${v.slug}/calendar`, '/manage/settings/people', '/for-venues/ask', '/oauth/authorize', '/me/profile', '/teams', '/join/abc', `/manage/${v.slug}/cashiers`, '/manage/settings/cashiers', `/manage/${v.slug}/open`, `/manage/${v.slug}/desk`, `/manage/${v.slug}/news`, `/manage/${v.slug}/link-style`, '/manage/settings/tax', `/manage/${v.slug}/something-new`, '/me/job', '/feedback', '/login/code']) {
    assert.equal(mayTry(p), false, p)
    const r = await req(p, { cookie: me, form: { name: 'x' } }); assert.ok(r.status >= 400, `${p} ${r.status}`)
  }
  for (const p of [`/manage/${v.slug}/bookings/1`, `/manage/${v.slug}/add`, '/manage/prices', '/desk/add', '/book', '/logout']) assert.equal(mayTry(p), true, p)
  for (const p of ['/', '/venues', '/for-venues', '/feedback']) assert.equal((await req(p, { cookie: me })).headers.get('location'), '/try', p)
  // Even a cashier who is in the list already asks nobody.
  const real = await person(db); await db.all(`update users set phone_checked_at=now() where id=$1`, [real.id])
  await db.all(`insert into cashiers (venue_id, name, phone) values ($1,'X',$2)`, [v.id, real.phone]); assert.deepEqual(await jobOffers(db, real), [])
  const b = (await db.one(`select b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.status='pending'`, [v.id]))!
  const { queue } = await import('../src/core/messages.ts'); await queue(db, b.id, 'booked')
  assert.equal((await db.one(`select count(*)::int n from messages where venue_id=$1`, [v.id]))!.n, 0, 'nothing goes out on WhatsApp')
})

test('one visitor cannot make them without end, and they are gone after a week', async () => {
  const s = []; for (let i = 0; i < 6; i++) s.push((await req('/try', { form: {}, from: '10.0.0.9' })).status)
  assert.deepEqual(s, [303, 303, 303, 303, 303, 429])
  // The first of them opened its front desk and has a record of what was pressed. All of it goes.
  const [v] = await venues(), n = (await venues()).length, users = async () => (await db.one(`select count(*)::int n from users where phone like 'try:%'`))!.n
  const boss = (await db.one<{ id: number }>(`select user_id id from venue_staff where venue_id=$1`, [v!.id]))!
  await db.all(`insert into history (venue_id, user_id, via, action, booking_id) select $1, $2, 'site', 'accept', b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 limit 3`, [v!.id, boss.id])
  await assert.rejects(db.all(`delete from history where venue_id=$1`, [v!.id]), /cannot be changed/, 'not before its week is over')
  await db.all(`update venues set demo_until=now() where id=$1`, [v!.id])
  await closeTries(db)
  const real = await liveVenue(db, 'a-real-one')
  await db.all(`insert into history (venue_id, via, action) values ($1,'site','x')`, [real.venue.id]); await assert.rejects(db.all(`delete from history where venue_id=$1`, [real.venue.id]), /cannot be changed/)
  assert.deepEqual([(await venues()).length, await users(), (await db.one(`select count(*)::int n from courts where venue_id=$1`, [v!.id]))!.n], [n - 1, n - 1, 0])
})

test('games made there go with it, and one that cannot go stops neither the others nor the start', async () => {
  await start('10.0.0.11'); await start('10.0.0.12'); await start('10.0.0.13')
  const [stuck, game, plain] = (await venues()).slice(-3) as [{ id: number; slug: string }, { id: number; slug: string }, { id: number; slug: string }], city = (await db.one(`select id from cities where slug='amman'`))!.id
  const boss = (await db.one<User>(`select u.* from users u join venue_staff s on s.user_id=u.id where s.venue_id=$1`, [game.id]))!, v = await getVenue(db, game.slug), court = (await db.one(`select id from courts where venue_id=$1 and sport='soccer'`, [game.id]))!
  for (const weekday of [0, 1, 2, 3, 4, 5, 6]) await addOpenHour(db, boss, v, { court_id: court.id, weekday, start_min: 1350, minutes: 60, spots: 10, min_players: 4 }).catch(() => {})
  await runOpenHours(db)
  const games = async () => (await db.one(`select count(*)::int n from matches where booking_id is not null`))!.n
  assert.ok(await games() > 0, 'there is a game with a booking')
  await db.all(`insert into cups (name, sport, host_id, venue_id, city_id, size, starts_on, start_min, minutes, gap, courts) values ('Cup', 'soccer', $1, $2, $3, 4, current_date, 1140, 60, 10, 1)`, [(await person(db)).id, stuck.id, city]).catch((e) => assert.fail(String(e)))
  await db.all(`update venues set demo_until=now() where id = any($1::bigint[])`, [[stuck.id, game.id, plain.id]])
  const said: unknown[] = [], loud = console.error; console.error = (...a) => { said.push(a[0]) }
  try { await closeTries(db) } finally { console.error = loud }
  assert.deepEqual((await venues()).map((k) => k.id).filter((k) => [stuck.id, game.id, plain.id].includes(k)), [stuck.id]); assert.equal(await games(), 0)
  assert.match(String(said[0]), new RegExp(`Practice venue ${stuck.id} `)); assert.equal(said.length, 1)
  await db.all(`delete from cups where venue_id=$1`, [stuck.id]); await closeTries(db)
})

test('it is off unless it is switched on, and never in production', async () => {
  const off = buildApp({ db, env: 'test', signIn: 'invite', samples: true, baseUrl: BASE, adminPhones: [] })
  assert.equal((await off.request(`${BASE}/try`)).status, 404)
  assert.equal((await off.request(`${BASE}/try`, { method: 'POST', headers: { origin: BASE, accept: 'application/json' } })).status, 404)
  const prod = { APP_ENV: 'production', DATABASE_URL: 'x', BASE_URL: BASE, CONTACT: 'a@b.co', HOSTED_IN: 'Germany', ADMIN_APP_KEY: Buffer.alloc(32, 1).toString('base64') }
  assert.deepEqual([readSettings(prod), readSettings({ DEMO: '1' })].map(sessionCookie), ['__Host-session', 'session'], 'only production has the new name')
  // Signing in and out with that name, and the old one, which the demo's address could plant, opens nothing.
  const live = buildApp({ db, env: 'production', signIn: 'invite', samples: false, hostCookie: true, baseUrl: BASE, adminPhones: [], players: false }), who = await liveVenue(db, 'on-live'), key = await createInvite(db, 'device', { by: who.staff, userId: who.staff.id })
  const joined = await live.request(`${BASE}/join/${key}`, { method: 'POST', body: new URLSearchParams({ agree: '1' }), headers: { origin: BASE } }), set = joined.headers.get('set-cookie') ?? '', got = /__Host-session=([^;]+)/.exec(set)?.[1]
  assert.ok(got, set); assert.doesNotMatch(set, /domain=/i); assert.match(set, /__Host-session=[^;]+;[^,]*Path=\/;[^,]*Secure/)
  const home = (cookie: string) => live.request(`${BASE}/manage/home`, { headers: { cookie } })
  assert.equal((await home(`__Host-session=${got}`)).status, 200); assert.notEqual((await home(`session=${got}`)).status, 200)
  assert.match((await live.request(`${BASE}/logout`, { method: 'POST', headers: { origin: BASE, cookie: `__Host-session=${got}` } })).headers.get('set-cookie') ?? '', /__Host-session=;/); assert.notEqual((await home(`__Host-session=${got}`)).status, 200)
  assert.throws(() => readSettings({ ...prod, TRY: '1' }), /TRY can only/)
  assert.equal(readSettings({ ...prod, TRY_URL: 'https://demo.example/try' }).tryUrl, 'https://demo.example/try')
  assert.deepEqual([readSettings({ DEMO: '1' }).tryout, readSettings({}).tryout], [true, false])
})

test('at its own address there is the demo and no dashboard, beside a site that works as before', async () => {
  const D = 'https://demo.example', both = site({ db, env: 'test', signIn: 'invite', samples: true, tryout: true, tryUrl: `${D}/try`, visitorHeader: 'x-visitor', baseUrl: BASE, contact: 'hi@play.example', players: false, adminPhones: [] })
  const go = (at: string, path: string, o: { cookie?: string; form?: Record<string, string>; origin?: string } = {}) => Promise.resolve(both.fetch(new Request(at + path, { method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form), headers: { 'x-visitor': '10.0.0.77', ...(o.cookie && { cookie: o.cookie }), ...(o.form && { origin: o.origin ?? at, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }) } })))
  assert.equal((await go(D, '/')).headers.get('location'), '/try')
  const r = await go(D, '/try', { form: {} }), me = /session=[^;]+/.exec(r.headers.get('set-cookie') ?? '')?.[0]
  assert.equal(r.status, 303); assert.ok(me)
  const v = (await venues()).at(-1)!, setup = await (await go(D, `/manage/${v.slug}/setup`, { cookie: me })).text()
  assert.match(setup, new RegExp(`${D}/b/${v.slug}|demo\\.example/b/`), 'the booking link it shows works at this address'); assert.ok(!setup.includes(BASE))
  for (const p of ['/admin', '/admin/login', '/admin/outreach', '/login', '/venues', '/comments.json', '/join/x', '/test']) assert.equal((await go(D, p, { cookie: admin })).headers.get('location'), '/try', p)
  assert.equal((await go(D, '/mcp', { form: {} })).status, 404)
  for (const p of ['/%61dmin/login', '/%76enues', '/adm%69n', '/%']) { assert.equal((await go(D, p)).headers.get('location'), '/try', p); const r = await go(D, p, { form: { phone: '1' } }); assert.equal(r.status, 404, p); assert.equal(r.headers.get('set-cookie'), null) }
  const shut = new Set<string>()
  // Nothing on its pages leads to what is closed there, and the line at the top says what it is, to the owner and to a customer who came with the link.
  for (const [cookie, pages] of [[me, ['/try', '/manage/home', `/manage/${v.slug}`, `/manage/${v.slug}/setup`, `/manage/${v.slug}/customers`, '/manage/prices', '/manage/money', '/manage/history', '/me', '/desk', `/b/${v.slug}`, '/privacy']], [undefined, ['/try', '/privacy', `/b/${v.slug}`, '/mine']]] as const) for (const p of pages) {
    const page = await (await go(D, p, { cookie })).text(); assert.doesNotMatch(page, /Test site/, p); if (page) assert.match(page, /class="demo stay practice"/, p)
    for (const [, to] of page.matchAll(/<a [^>]*href="(\/[^"#?]*)/g)) if (!maySee(to!, v.slug) || to!.startsWith('/login')) shut.add(`${p} leads to ${to}`)
    for (const [, to] of page.matchAll(/<form [^>]*method="post"[^>]*action="(\/[^"#?]*)/g)) if (!mayTry(to!)) shut.add(`${p} has a form for ${to}`)
  }
  assert.deepEqual([...shut], [])
  // Another venue's page leads to the start, and nothing can be booked there from here. The picture beside a link is there for practice venues.
  const other = await liveVenue(db, 'next-door'), court = String(other.court.id)
  for (const p of ['/b/next-door', '/b/next-doo%72', '/b/next-door/wait', '/book?venue=next-door']) assert.equal((await go(D, p)).headers.get('location'), '/try', p)
  await go(D, '/book', { form: { venue: v.slug, court, date: addDays(today(TZ), 1), start: '1200', minutes: '60', name: 'Lina', phone: '0790000321' } }); assert.equal((await db.one(`select count(*)::int n from bookings where court_id=$1`, [court]))!.n, 0)
  assert.equal((await go(BASE, '/b/next-door')).status, 200); assert.equal((await go(BASE, '/venues/next-door/preview-ar.png')).headers.get('content-type'), 'image/png', 'also at the site itself')
  const pic = await go(D, `/venues/${v.slug}/preview-en.png`); assert.equal(pic.headers.get('content-type'), 'image/png'); assert.equal((await go(D, '/venues/next-door/preview-en.png')).status, 404)
  // After its week the link says so, and signing out says what is lost.
  for (const p of ['/b/try-gone', `/r/999999/${'a'.repeat(64)}`]) { const over = await go(D, p); assert.equal(over.status, 404); assert.match(await over.text(), /This practice club is gone[^]*href="\/try"/) }
  assert.match(await (await go(D, '/logout', { cookie: me })).text(), /cannot come back to this practice club/)
  // A club that confirms by itself: once it said yes, the customer can only cancel, and the page says no more than that.
  const asked = await go(D, '/book', { form: { venue: v.slug, court: String((await db.one(`select id from courts where venue_id=$1 and sport='soccer'`, [v.id]))!.id), date: addDays(today(TZ), 6), start: '1200', minutes: '60', name: 'Lina', phone: '0790000321' } }), at = asked.headers.get('location')!.split('?')[0]!, mine0 = asked.headers.getSetCookie().map((k) => k.split(';')[0]!).join('; '), says = async () => (await go(D, at, { cookie: mine0 })).text()
  assert.match(await says(), /You can change or cancel here/)
  await db.all(`update bookings set status='confirmed' where id=$1`, [at.split('/')[2]]); const yes = await says(); assert.match(yes, /You can cancel here until 6 hours before/); assert.doesNotMatch(yes, /change or cancel here|data-change/)
  assert.equal((await go(BASE, '/admin/outreach', { cookie: admin })).status, 200)
  // Another day, asked for by the script of the page: the owner and a customer with the link book tomorrow and move it to the day after.
  await liveVenue(db, 'elsewhere')
  const T = today(TZ), day = (n: number) => addDays(T, n), pitch = (await db.one<{ id: number }>(`select id from courts where venue_id=$1 and sport='soccer'`, [v.id]))!.id
  const times = async (n: number, cookie?: string, change = '') => { const r = await go(D, `/venues/${v.slug}/times?date=${day(n)}${change}`, { cookie }); assert.equal(r.status, 200, `times of day ${n}`); return JSON.stringify(((await r.json()) as { courts: { id: number }[] }).courts.find((k) => k.id === pitch)) }
  for (const [cookie, start] of [[me, '1260'], [undefined, '1320']] as const) {
    const before = await times(1, cookie)
    const made = await go(D, '/book', { cookie, form: { venue: v.slug, court: String(pitch), date: day(1), start, minutes: '60', name: 'Lina', phone: '0790000321' } }), to = made.headers.get('location')!.split('?')[0]!
    assert.equal(made.status, 303); assert.match(to, /^\/r\//); assert.notEqual(await times(1, cookie), before, 'the hour is taken')
    const known = [cookie, ...made.headers.getSetCookie().map((k) => k.split(';')[0]!)].filter(Boolean).join('; '), mine = (await (await go(D, `/venues/${v.slug}/mine`, { cookie: known })).json()) as { to?: string }
    assert.equal(mine.to, cookie ? undefined : to, 'the page says what a customer booked')
    assert.equal((await go(D, `/b/${v.slug}?change=${to.split('/')[2]}`, { cookie: known })).status, 200); await times(4, known, `&change=${to.split('/')[2]}`)
    const moved = await go(D, `${to}/change`, { cookie: known, form: { court: String(pitch), date: day(4), start, minutes: '60' } }); assert.equal(moved.status, 303)
    assert.equal((await db.one(`select (lower(during) at time zone $2)::date::text d from bookings where id=$1`, [to.split('/')[2], TZ]))!.d, day(4))
    assert.equal(await times(1, cookie), before, 'and the old hour is free')
  }
  // Everything else a script asks for there. A venue that is not a practice venue gives no times, however its address is written.
  for (const p of ['/mine/next', '/push/key', `/manage/${v.slug}/bookings/cost?x=1`]) assert.notEqual((await go(D, p, { cookie: me })).headers.get('location'), '/try', p)
  assert.equal((await go(D, '/still', { cookie: me, form: {} })).status, 204)
  for (const what of ['times', 'mine']) { assert.equal((await go(D, `/venues/elsewhere/${what}?date=${T}`)).status, 404); assert.equal((await go(D, `/%76enues/elsewher%65/${what}?date=${T}`)).status, 404); assert.equal((await go(D, `/venues/elsewhere/${what}?date=${T}`, { cookie: me })).headers.get('location') ?? '404', '404')
    assert.equal((await go(BASE, `/venues/elsewhere/${what}?date=${T}`)).status, 200); assert.equal((await go(D, `/venues/${v.slug}/${what}?date=${T}`, { form: {} })).status, 404) }
  for (const p of [`/venues/${v.slug}`, `/venues/${v.slug}/times/x`, '/venues/free']) assert.equal((await go(D, p)).headers.get('location'), '/try', p)
  for (const [p, no] of [[`/manage/${v.slug}/customers`, /\/offers/], ['/manage/customers', /\/offers/], [`/manage/${v.slug}/customers`, /class="env"/], ['/manage/home', /href="[^"]*\/offers/], ['/alerts', /data-push/]] as const) assert.doesNotMatch(await (await go(D, p, { cookie: me })).text(), no, p)
    assert.equal((await go(BASE, '/try')).headers.get('location'), `${D}/try`)
  // A cookie copied from one address opens nothing at the other, for an account and for a front desk.
  const staff = await liveVenue(db, 'beside'), real = `session=${await startSession(db, staff.staff.id)}`, desk = async (at: string, cookie: string, venue: string) => /mydesk=[^;]+/.exec((await go(at, '/desk/open', { cookie, form: { venue } })).headers.get('set-cookie') ?? '')?.[0]
  assert.equal((await go(BASE, '/manage/home', { cookie: real })).status, 200, 'and forms and sign-ins work at the first address as before')
  assert.equal((await go(D, '/manage/home', { cookie: me })).status, 200)
  for (const [at, cookie] of [[BASE, me], [D, real]] as const) assert.match((await go(at, '/manage/home', { cookie })).headers.get('location') ?? '', /^\/login/)
  const theirs = await desk(D, me!, v.slug), ours = await desk(BASE, real, 'beside'); assert.ok(theirs && ours)
  assert.equal((await go(D, '/desk', { cookie: `${me}; ${theirs}` })).status, 200); assert.equal((await go(BASE, '/desk', { cookie: `${real}; ${ours}` })).status, 200)
  for (const [at, cookie] of [[BASE, `${me}; ${theirs}`], [D, `${real}; ${ours}`]] as const) assert.notEqual((await go(at, '/desk', { cookie })).status, 200)
  assert.equal((await go(D, '/try', { form: {}, origin: BASE })).status, 403)
})

test('the first message: twice at most, not where the rules are unclear, and not after a no', async () => {
  const row = (id: string, more: object = {}) => ({ id, city: 'amman', tier: 'A', n: 1, name: `Made-up ${id}`, phones: ['+962790000001'], email: 'club@example.com', who: 'Rana', conf: 'High', ...more })
  await O.load(db, boss, [row('one'), row('two', { stage: 'talked' }), row('three', { city: 'dubai' }), row('four', { email: '' })])
  const of = async (q: string, city = 'amman') => (await O.contacts(db, boss, { city, q }, 9)).list[0]!
  const one = await of('one'), two = await of('two'), three = await of('three', 'dubai')
  for (const lang of ['en', 'ar']) { const page = await (await req(`/admin/outreach?city=amman&open=${one.id}&hello=${lang}`, { cookie: `${admin}; lang=${lang}` })).text(); assert.match(page, /<details open=""><summary>/, 'the city of the list is not the city of the site'); assert.match(page, /https:\/\/play\.example\/try/); assert.match(page, /wa\.me\/962790000001\?text=/); assert.doesNotMatch(page, />(he|or)_\w+</) }
  assert.equal((await req(`/admin/outreach/${one.id}/hello`, { form: { by: 'email', email: 'x@example.com' } })).status >= 400, true, 'only an admin')
  const send = (id: number, email = 'new@example.com') => req(`/admin/outreach/${id}/hello`, { cookie: admin, form: { by: 'email', email, body: 'Hello' } })
  assert.equal((await send(one.id)).status, 303)
  const now = await of('one')
  assert.deepEqual([now.stage, now.hellos, now.next_on, now.facts.email], ['no_answer', 1, addDays(today(TZ), O.HELLO_WAIT), 'new@example.com'])
  assert.equal((await send(one.id)).status, 303); assert.ok((await send(one.id)).status >= 400)
  assert.ok((await send(two.id)).status >= 400); assert.ok((await send(three.id)).status >= 400)
  assert.equal(await code(O.greeted(db, await person(db), one.id, { note: '' })), 'err_forbidden')
  const again = await O.dump(db, boss) as unknown as { key: string; hellos: number }[]
  assert.equal(again.find((r) => r.key === 'amman/one')!.hellos, 2, 'it moves along with the list')
  for (const lang of ['en', 'ar'] as const) for (const a of [false, true]) { const m = hello(lang, { venue: 'Club', who: '', from: 'Omar', link: 'https://x.example/try', again: a }); assert.ok([m.body, m.short].every((s) => s.includes('https://x.example/try') && !s.includes('undefined'))); assert.ok(encodeURIComponent(m.body).length < 6000)
    // The first words are about the venue's day: no artificial intelligence, no numbers nobody has measured, and what costs money is said.
    assert.doesNotMatch(`${m.subject} ${m.body} ${m.short}`, /\bAI\b|autonomous|self-improving|الذكي|ذكاء|\d+ ?%/i); assert.match(m.subject + m.body, a ? /practice club|النادي التجريبي/ : /fewer calls|بمكالمات أقل/) }
})
