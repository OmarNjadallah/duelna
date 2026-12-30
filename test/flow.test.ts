/** The map of the site: where people went, and what a change to a page touches. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { comments } from '../src/core/comments.ts'
import { readPages } from '../src/core/parts.ts'
import { startSession } from '../src/core/users.ts'
import { cameFrom, matcher, moves, track } from '../src/core/usage.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { hasKey } from '../src/web/i18n.ts'
import { adminCookie, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>, admin: string, staff: string
before(async () => {
  db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: true, players: false, baseUrl: BASE, adminPhones: [] })
  admin = await adminCookie(db, await person(db, 'Boss', { is_admin: true })); staff = `session=${await startSession(db, (await liveVenue(db)).staff.id)}`
})
after(() => db.close())
const get = (path: string, cookie = '', referer = '') => app.request(BASE + path, { headers: { cookie, ...(referer && { referer }) } })
const post = (form: Record<string, string>, cookie: string) => app.request(`${BASE}/admin/map`, { method: 'POST', body: new URLSearchParams(form), headers: { cookie, origin: BASE } })

test('an address is known by its page, and nothing else of it is kept', async () => {
  assert.equal(cameFrom(`${BASE}/manage/prices?venue=club`, BASE), 'prices')
  assert.equal(cameFrom(`${BASE}/manage/club/customers/7`, BASE), 'customer')
  assert.equal(cameFrom(`${BASE}/r/12/${'a'.repeat(64)}`, BASE), 'guest_booking')
  for (const r of [undefined, 'nonsense', 'https://elsewhere.example/manage/prices', `${BASE}/no/such/page`]) assert.equal(cameFrom(r, BASE), '')
  assert.equal(matcher(['/a/:id{[0-9]+}'], true)('/a/x'), '/a/:id{[0-9]+}')
  await get('/manage/club/customers', staff, `${BASE}/manage/prices?venue=club&secret=1`)
  await get('/b/club', '', 'https://www.instagram.com/club')
  const seen = await db.all(`select name, props from events order by id`)
  assert.deepEqual(seen.map((e) => [e.name, e.props.from]), [['customers', 'prices'], ['booking_page', '']])
  assert.doesNotMatch(JSON.stringify(seen), /secret|instagram/)
})

test('moves are counted, and visits that do not say where from are left out', async () => {
  await db.all('delete from events')
  const p = await person(db, 'Real'), fake = await person(db, 'Lina (sample)')
  await track(db, p, 'page', 'venues'); await track(db, p, 'page', 'venues', { from: '' }); await track(db, p, 'page', 'booking_page', { from: 'venues' })
  await track(db, undefined, 'page', 'book', { from: 'booking_page' }); await track(db, undefined, 'page', 'book', { from: 'book' }); await track(db, fake, 'page', 'me', { from: 'venues' })
  const r = await moves(db, 7)
  assert.deepEqual(r.moves.map((m) => [m.from, m.to, m.n]), [['booking_page', 'book', 1], ['venues', 'booking_page', 1]])
  assert.deepEqual([r.seen.get('venues'), r.seen.get('book')], [1, 2])
  assert.equal((await moves(db, 7, true)).moves.length, 3)
})

test('a page whose address could also be the name of a venue is counted as itself', async () => {
  await db.all('delete from events')
  for (const p of ['home', 'history', 'money', 'club']) await get(`/manage/${p}`, staff)
  assert.deepEqual((await db.all(`select name from events order by id`)).map((e) => e.name), ['manage_home', 'history', 'money', 'desk'])
})

test('the code says what the pages share', async () => {
  const pages = await readPages(hasKey), of = (p: string) => pages.get(p)!
  for (const p of ['/manage', '/manage/:slug', '/manage/prices', '/manage/money']) assert.ok(of(p).parts.has('venuebar:VenueBar'), p)
  assert.ok(!of('/privacy').parts.has('venuebar:VenueBar'))
  assert.ok(of('/feedback').words.has('fb_title'))
  assert.ok(of('/for-venues').links.has('/for-venues/claim/x'))
})

test('every page of the map opens in both languages, for admins only', async () => {
  const first = await (await get('/admin/map', admin)).text(), ids = [...first.matchAll(/data-node="(\w+)"/g)].map((m) => m[1]!)
  assert.ok(ids.length > 40); assert.ok(!ids.includes('ranks'), 'the paused pages stay out')
  for (const id of ids) for (const lang of ['en', 'ar']) {
    const r = await get(`/admin/map?page=${id}`, `${admin}; lang=${lang}`), text = await r.text()
    assert.equal(r.status, 200, id); assert.doesNotMatch(text, /undefined|NaN|\[object|>(fm|mn|pt)_\w+</, `${id} ${lang}`)
  }
  assert.match((await get('/admin/map', staff)).headers.get('location') ?? '', /^\/admin\/login/)
  const found = await (await get('/admin/map?q=%3Cscript%3Ealert', admin)).text()
  assert.ok(!found.includes('<script>alert')); assert.match(await (await get('/admin/map?q=booking%20link', admin)).text(), /fmhits/)
  assert.equal((await get('/admin/map?page=nope&part=x&word=y&days=5', admin)).status, 200)
})

test('a change is written with what it reaches', async () => {
  const count = async () => (await comments(db)).length
  assert.notEqual((await post({ page: 'prices', note: 'No' }, staff)).headers.get('location')?.includes('page=prices'), true); assert.equal(await count(), 0)
  await post({ page: 'nope', note: 'No' }, admin); await post({ page: 'prices', note: ' ' }, admin); assert.equal(await count(), 0)
  assert.match((await post({ page: 'prices', part: 'venuebar:VenueBar', where: 'every', note: 'Bigger logos', days: '7' }, admin)).headers.get('location')!, /days=7&page=prices/)
  const [c] = await comments(db)
  assert.equal(c!.page, '/manage/prices'); assert.match(c!.note, /^Bigger logos\n\n\[Map: Venue tabs at the top, venuebar:VenueBar\. Everywhere, also on: .*Finance/)
  await post({ page: 'prices', part: 'venuebar:VenueBar', where: 'here', note: 'Hide it' }, admin)
  assert.match((await comments(db))[1]!.note, /Only on this page\./)
  assert.match(await (await get('/admin/map?page=prices', admin)).text(), /Bigger logos/)
})
