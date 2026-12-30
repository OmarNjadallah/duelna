import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { placeOf, subjectUrl } from '../src/web/ui.tsx'
import { freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())
const app = () => buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
const nav = (html: string) => { const n = /<nav class="nav"[\s\S]*?<\/nav>/.exec(html)![0]; return { to: [...n.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), lit: [.../<header[\s\S]*?<\/header>/.exec(html)![0].matchAll(/href="([^"]*)" aria-current="page"/g)].map((m) => m[1]) } }

test('one place for everything: the right subject is lit on every page, and the venue stays the same', async () => {
  const { staff, venue } = await liveVenue(db, 'north'), other = await liveVenue(db, 'south')
  await db.all(`insert into venue_staff values ($1,$2)`, [other.venue.id, staff.id])
  const cookie = `session=${await startSession(db, staff.id)}`, get = async (p: string) => { const r = await app().request(BASE + p, { headers: { cookie } }); assert.equal(r.status, 200, p); return r.text() }
  const pages: [string, number][] = [['', 1], ['/cash', 1], ['/customers', 2], ['/offers', 2], ['/setup', 5]], at = '/manage/south'
  const all = ['/manage/home?venue=south', at, `${at}/customers`, '/manage/prices?venue=south', '/manage/money?venue=south', `${at}/setup`]
  for (const [p, i] of pages) {
    const html = await get(at + p), n = nav(html)
    assert.deepEqual(n.to, all, p); assert.deepEqual(n.lit, [all[i]], p)
    assert.equal(html.match(/action="\/manage\/\w+\/live"/g)?.length ?? 0, p === '/setup' ? 1 : 0, p); assert.doesNotMatch(html, /class="parts"/)
    // Every subject has all venues and the way to add one.
    assert.match(html, new RegExp(`class="vtab all" href="${['', '/manage', '/manage/customers', '', '', '/manage/settings'][i]}"`), p); assert.match(html, /href="\/manage\/new\?venue=south"/); assert.doesNotMatch(html, /Pick a venue/)
  }
  assert.deepEqual(nav(await get('/manage/history?venue=south')).to, all)
  for (const old of ['hours', 'map']) assert.equal((await app().request(`${BASE}${at}/${old}`, { headers: { cookie } })).headers.get('location'), `/manage/prices?venue=south&open=${old}#${old}`)
  for (const [old, now] of [['link', 'link'], ['invoices', 'tax']]) assert.equal((await app().request(`${BASE}${at}/${old}`, { headers: { cookie } })).headers.get('location'), `${at}/setup?open=${now}`)
  const every = await get('/manage/settings'); for (const s of ['north', 'south']) assert.match(every, new RegExp(`class="srow" href="/manage/${s}/setup"`)); assert.equal(every.split('id="assistant"').length, 2)
  const home = nav(await get('/manage')); assert.equal(home.lit[0], '/manage'); assert.deepEqual([home.to[0], home.to[2], home.to[5]], ['/manage/home', '/manage/customers', '/manage/settings'])
  { const html = await get('/manage/new?venue=south'); assert.deepEqual(nav(html).lit, [`${at}/setup`]); assert.match(html, /class="vtab more1" href="\/manage\/new" aria-current="true"/) }
  { const html = await get('/manage/home?venue=south'); assert.deepEqual(nav(html), { to: all, lit: ['/manage/home?venue=south'] }); assert.match(html, /class="vtab all" href="\/manage\/home"/); assert.deepEqual(nav(await get('/manage/home')).lit, ['/manage/home']) }
  // The way somebody looks at a page goes along to the other venue, and what belongs to one venue doesn't.
  const tabs = (html: string) => [...html.matchAll(/class="(?:vtab all|who)" href="([^"]*)"/g)].map((m) => m[1]!.replaceAll('&amp;', '&'))
  assert.deepEqual(tabs(await get(`${at}?view=list&date=2026-12-30&courts=3`)).sort(), ['/manage', '/manage/north', at].map((p) => `${p}?view=list&date=2026-12-30`).sort())
  assert.deepEqual(tabs(await get('/manage?view=month')).sort(), ['/manage', '/manage/north', at].map((p) => `${p}?view=month`).sort())
  assert.ok(tabs(await get('/manage/customers?show=owe')).every((t) => t.endsWith('/customers?show=owe')))
  // The switch comes back to where it was pressed, and never leaves the site.
  const back = async (to: string) => (await app().request(`${BASE}/manage/south/live`, { method: 'POST', body: new URLSearchParams({ on: '1', back: to }), headers: { origin: BASE, cookie } })).headers.get('location')
  for (const to of ['/manage', '/manage/prices?venue=south&when=always', '/manage/south/customers/12']) assert.equal(await back(to), to)
  for (const to of ['//evil.example', '/manager', 'https://evil.example/manage', '/manage/\\evil']) assert.equal(await back(to), '/manage/south/setup')
  assert.equal(venue.slug, 'north')
})

test('with one venue there are no "All venues", and a new venue says what is left to do', async () => {
  const { staff } = await liveVenue(db, 'only'), cookie = `session=${await startSession(db, staff.id)}`, get = (p: string) => app().request(BASE + p, { headers: { cookie } })
  assert.equal((await get('/manage?view=week')).headers.get('location'), '/manage/only?view=week')
  const page = await (await get('/manage/only')).text(); assert.doesNotMatch(page, /All venues|Pick a venue/); assert.match(await (await get('/manage/home')).text(), /Your week will show here/); assert.equal(nav(page).to[3], '/manage/prices')
  await db.all(`delete from courts where venue_id=(select id from venues where slug='only')`)
  for (const p of ['/manage/only', '/manage/home']) assert.match(await (await get(p)).text(), /action="\/manage\/only\/first-courts"/)
  assert.equal((await app().request(`${BASE}/manage/only`, { headers: { cookie: `session=${await startSession(db, (await person(db)).id)}` } })).status, 403)
})

test('the venue is read from the address, and only a real name of one', () => {
  const two = [{ slug: 'a' }, { slug: 'b' }] as never, of = (path: string, mine = two) => placeOf({ path, mine })
  assert.deepEqual([of('/manage/b/customers/3'), of('/manage/prices?venue=b'), of('/manage/prices'), of('/manage'), of('/manage/home?venue=b'), of('/manage/home'), of('/alerts?venue=b'), of('/manage/prices?venue=%22x'), of('/alerts', [{ slug: 'a' }] as never)], ['b', 'b', undefined, undefined, 'b', undefined, undefined, undefined, 'a'])
  assert.deepEqual([subjectUrl({ mine: [] }, 'customers'), subjectUrl({ mine: two }, 'setup'), subjectUrl({ mine: two }, 'history', 'b')], ['/manage', '/manage/settings', '/manage/history?venue=b'])
})

test('in the demo somebody who only books finds the map with the venues Huda runs, and nothing else of the players\' side', async () => {
  const { DEMO_PHONES, seedDemo } = await import('../src/seed.ts'), own = await freshDb(); await seedDemo(own); await seedDemo(own)
  await liveVenue(own, 'stranger')
  const site = buildApp({ db: own, env: 'dev', signIn: 'demo', samples: true, players: false, baseUrl: BASE, adminPhones: [], checkPhones: true })
  const as = async (who: string) => (await site.request(`${BASE}/demo/as`, { method: 'POST', headers: { origin: BASE }, body: new URLSearchParams({ who, next: '/venues' }) })).headers.get('set-cookie')!.match(/session=[^;]+/)![0]
  const omar = await as('booker'), huda = await as('venue'), see = (path: string, cookie: string) => site.request(BASE + path, { headers: { cookie } }), to = async (path: string, cookie: string) => (await see(path, cookie)).headers.get('location')
  const read = async () => { const html = await (await see('/venues', omar)).text(); return { html, data: JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(html)![1]!) } }
  const { html, data } = await read()
  assert.match(html, /You are Omar \(sample\)/); assert.deepEqual(data.venues.map((v: { id: string }) => v.id).sort(), ['sample-football-park', 'sample-racket-club'])
  assert.doesNotMatch(html, /\/games|data-v="live"/)
  for (const v of data.venues) for (const s of v.next) { assert.ok(s.times.length <= 3); for (const f of s.times) assert.equal((await see(f.href, omar)).status, 200) }
  // The map is professional for everybody who books, whatever they ask for. The gamey one is only for an admin to look at.
  assert.match(html, /class="atlas booking pro"/); /* The map keeps the light or dark of every other page, whatever the time. */ assert.match(html, /<html[^>]*data-look="light"/); assert.doesNotMatch(html, /data-sky/); assert.match(html, /"style":"pro"/); assert.doesNotMatch(html, /lk-style/)
  assert.match(await (await see('/venues?style=night', omar)).text(), /class="atlas booking pro"/)
  // Each venue brings its own court map, and a court that is cheaper for now is a sale.
  const club = data.venues.find((v: { id: string }) => v.id === 'sample-racket-club'); assert.equal(club.courts2.length, 4)
  const dear = club.courts2.filter((k: { slots: { was?: string }[] }) => k.slots.some((s) => s.was)).map((k: { own: string }) => k.own); assert.deepEqual([dear, club.sale && club.sale.percent >= 31 && club.sale.percent <= 33], club.courts2.some((k: { own: string; slots: unknown[] }) => k.own === 'Pickleball' && k.slots.length) ? [['Pickleball'], true] : [[], undefined]) // The cut is a third, and what is left of the day decides how it is rounded.
  for (const k of club.courts2) { assert.ok(k.w > 0 && k.h > 0); if (k.slots[0]) assert.equal((await see(k.slots[0].href, omar)).status, 200) }
  // Every length up to 4 hours is ready for the day line, and other days are one call away.
  for (const k of club.courts2) { assert.deepEqual(Object.keys(k.times), ['60', '90', '120', '150', '180', '210', '240']); assert.deepEqual(k.times[60].map((s: number[]) => s[0]), k.slots.map((s: { min: number }) => s.min)) }
  const day = await see(`/venues/sample-racket-club/times?date=${tomorrow()}`, omar), { courts } = await day.json() as { courts: { id: number; times: Record<string, number[][]> }[] }
  assert.ok(courts.length === 4 && courts.some((k) => k.times[240]!.length)); assert.ok(courts.every((k) => k.times[60]!.every((s) => s.length >= 2)))
  assert.deepEqual([(await see('/venues/sample-racket-club/times?date=x', omar)).status, (await see(`/venues/sample-racket-club/times?date=${tomorrow()}`, '')).status], [404, 200])
  for (const file of ['day.js', 'day.css']) assert.equal((await see(`/${file}`, omar)).status, 200)
  // The map opens a venue as an island.
  assert.match(html, /href="\/island\.css"/); assert.equal((await see('/island.js', omar)).status, 200)
  for (const path of ['/games', '/venues/nowhere']) assert.equal(await to(path, omar), '/venues')
  assert.equal(await to('/', omar), null); assert.match(await (await see('/', omar)).text(), /class="fd-map"/)
  assert.equal((await see('/me', omar)).status, 200)
  assert.equal(await to('/venues/sample-racket-club', omar), '/b/sample-racket-club'); assert.equal((await see('/venues', huda)).status, 200); assert.equal((await see('/venues', '')).status, 200)
  // A venue that takes no bookings stays on the map and says so.
  await own.all(`update venues set status='listed' where slug='sample-racket-club'`); await new Promise((r) => setTimeout(r, 5100))
  const off = (await read()).data.venues.find((v: { id: string }) => v.id === 'sample-racket-club'); assert.deepEqual([off.live, off.next], [false, []])
  assert.match(await (await see('/b/sample-racket-club', omar)).text(), /is not taking bookings here right now/); assert.equal(await to('/venues/sample-racket-club', omar), '/b/sample-racket-club')
  assert.equal((await own.one(`select count(*)::int n from users where phone=$1`, [DEMO_PHONES.booker]))!.n, 1)
  await own.close()
})

test('several venues at once: the same pages about only those, and a press comes back to them', async () => {
  const { staff, venue } = await liveVenue(db, 'va'), more = [await liveVenue(db, 'vb'), await liveVenue(db, 'vc')], far = await liveVenue(db, 'vd')
  for (const m of more) await db.all(`insert into venue_staff values ($1,$2)`, [m.venue.id, staff.id])
  const cookie = `session=${await startSession(db, staff.id)}`, get = (p: string) => app().request(BASE + p, { headers: { cookie } }), text = async (p: string) => { const r = await get(p); assert.equal(r.status, 200, p); return (await r.text()).replaceAll('&amp;', '&') }
  /** Which venues of the strip look open. */
  const ticks = (html: string) => [...html.matchAll(/class="vtab (here)?"/g)].map((m) => !!m[1])
  assert.deepEqual(ticks(await text('/manage')), [false, false, false])
  assert.deepEqual(ticks(await text('/manage/va?view=week')), [true, false, false])
  const two = await text('/manage/va,vc')
  assert.deepEqual(ticks(two), [true, false, true])
  assert.match(two, /id="va"/); assert.match(two, /id="vc"/); assert.doesNotMatch(two, /<div id="vb"/); assert.match(two, /name="back" value="va,vc"/)
  // The other subjects are about the same venues.
  assert.deepEqual(nav(two).to, ['/manage/home?venue=va,vc', '/manage/va,vc', '/manage/va,vc/customers', '/manage/prices?venue=va,vc', '/manage/money?venue=va,vc', '/manage/va,vc/setup'])
  for (const p of ['/manage/home?venue=va,vc', '/manage/prices?venue=va,vc', '/manage/money?venue=va,vc', '/manage/history?venue=va,vc', '/manage/va,vc/customers', '/manage/va,vc/setup']) assert.deepEqual(ticks(await text(p)), [true, false, true], p)
  assert.equal((await get('/manage/va,vb,vc?view=list')).headers.get('location'), '/manage?view=list'); assert.equal((await get('/manage/vb,vd')).headers.get('location'), '/manage/vb')
  assert.equal((await get('/manage/vd,vx')).status, 404); assert.equal(far.venue.slug, 'vd')
  // A long list sends its ticks together, and only pages of the venue's side can be the answer.
  const pick = async (q: string) => (await get(`/manage/pick?all=/manage&one=/manage/~&some=${encodeURIComponent('/manage/~')}&${q}`)).headers.get('location')
  assert.deepEqual([await pick('v=vc&v=va'), await pick('v=vb'), await pick('v=va&v=vb&v=vc'), await pick('')], ['/manage/va,vc', '/manage/vb', '/manage', '/manage'])
  assert.equal((await get('/manage/pick?some=//evil.example/~&v=va&v=vb')).headers.get('location'), '/manage')
  // What is set for some venues stays away from the others, and a press comes back to them.
  const post = async (p: string, f: Record<string, string>) => (await app().request(BASE + p, { method: 'POST', body: new URLSearchParams(f), headers: { origin: BASE, cookie } })).headers.get('location')
  assert.match((await post('/manage/settings/deposit?venue=va,vc', { deposit: '25', pay_to: 'huda' }))!, /^\/manage\/va,vc\/setup/)
  assert.deepEqual((await db.all(`select slug, deposit_percent from venues where slug in ('va','vb','vc') order by slug`)).map((r) => r.deposit_percent), [25, 0, 25])
  assert.match((await post('/manage/va/live', { on: '1', back: '/manage/va,vc?view=week' }))!, /^\/manage\/va,vc\?view=week/)
  const court = (await db.one(`select id from courts where venue_id=$1`, [venue.id]))!.id, day = tomorrow()
  assert.match((await post('/manage/add', { back: 'va,vc', court: String(court), date: day, time: '18:00', minutes: '60', name: 'Lina' }))!, new RegExp(`^/manage/va,vc\\?date=${day}`))
})

test('pressing a court shows it alone in the calendar and in the payments, and one venue offers its map', async () => {
  const { staff, venue } = await liveVenue(db, 'press'); await db.all(`insert into courts (venue_id,name,sport,price_minor) values ($1,'Second','padel',1000)`, [venue.id])
  const cookie = `session=${await startSession(db, staff.id)}`, ids = (await db.all(`select id from courts where venue_id=$1 order by id`, [venue.id])).map((r) => r.id as number)
  for (const id of ids) await db.all(`insert into bookings (court_id,during,status,source,customer_name,price_minor) values ($1,tstzrange(now()-interval '3 hours',now()-interval '2 hours'),'confirmed','venue',$2,1000)`, [id, `Guest ${id}`])
  const get = async (p: string) => (await (await app().request(BASE + p, { headers: { cookie } })).text()).replaceAll('&amp;', '&'), bills = (h: string) => h.slice(h.indexOf('class="panel stack bills"'))
  const all = await get('/manage/press'), press = new RegExp(`data-c="${ids[0]}" class="vcourt[^"]*" href="(\\?date=[\\d-]+&courts=${ids[0]}#calendar)"`).exec(all)
  assert.ok(press); assert.match(all, /href="\/manage\/prices\?venue=press&open=map#map"/); assert.doesNotMatch(all, /class="plusrow" href="\/manage\/new"/)
  const due = await get('/manage/press?view=unpaid'); for (const id of ids) assert.match(bills(due), new RegExp(`Guest ${id}`))
  const one = await get(`/manage/press${press[1]!.split('#')[0]}`), owed = await get(`/manage/press?view=unpaid&courts=${ids[0]}`); assert.match(bills(owed), new RegExp(`Guest ${ids[0]}`)); assert.doesNotMatch(bills(owed), new RegExp(`Guest ${ids[1]}`))
  assert.match(one, new RegExp(`popovertarget="court-${ids[0]}"`))
})

test('on a phone: the bar under the thumb, the list of venues, and More with everything else', async () => {
  const { staff } = await liveVenue(db, 'thumb'), other = await liveVenue(db, 'thumb2')
  await db.all(`insert into venue_staff values ($1,$2)`, [other.venue.id, staff.id])
  const cookie = `session=${await startSession(db, staff.id)}`, get = async (p: string) => (await app().request(BASE + p, { headers: { cookie } })).text()
  const bar = (html: string) => /<nav class="nav tabs"[\s\S]*?<\/nav>/.exec(html)![0], more = (html: string) => /id="more"[\s\S]*?<\/header>/.exec(html)![0]
  const html = await get('/manage/money?venue=thumb')
  assert.deepEqual([...bar(html).matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ['/manage/home?venue=thumb', '/manage/thumb', '/manage/thumb?add=1#add', '/manage/money?venue=thumb'])
  for (const to of ['/manage/thumb/customers', '/manage/prices?venue=thumb', '/manage/thumb/setup', '/manage/history?venue=thumb']) assert.ok(more(html).includes(`href="${to}"`), to)
  // The + opens the form in place only where the form is.
  assert.doesNotMatch(bar(html), /data-add/); assert.match(bar(await get('/manage/thumb')), /data-add/)
  // The button at the top names the venue and opens a list that is on the page.
  assert.match(html, /class="vsw" popovertarget="where"/); const list = /id="where"[\s\S]*?<\/section>/.exec(html)![0]
  for (const to of ['/manage/money', '/manage/money?venue=thumb2', '/manage/new']) assert.ok(list.includes(`href="${to}"`), to)
  // Somebody who only books has none of it, and the app opens where it was put on the Home Screen from.
  const front = await (await app().request(`${BASE}/venues`)).text(); assert.doesNotMatch(front, /nav tabs|class="vsw"/)
  assert.match(html, /app\.webmanifest\?at=venue/)
  for (const [q, to] of [['', '/'], ['?at=desk', '/desk'], ['?at=venue', '/manage/home'], ['?at=//evil', '/']]) assert.equal((await (await app().request(`${BASE}/app.webmanifest${q}`)).json() as { start_url: string }).start_url, to)
})
