import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { freshDb, liveVenue } from './helpers.ts'

const BASE = 'https://c.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const kit = async (slug: string) => {
  const club = await liveVenue(db, slug, false), cookie = `session=${await startSession(db, club.staff.id)}`
  return { ...club, get: (path: string) => app.request(BASE + path, { headers: { cookie } }), post: (path: string, f: Record<string, string>) => app.request(BASE + path, { method: 'POST', headers: { cookie, origin: BASE }, body: new URLSearchParams(f) }), court: async () => (await V.courts(db, club.venue.id, true))[0]! }
}

test('saving a court on its own form leaves its hours and prices as they are', async () => {
  const { venue, post, court } = await kit('cs-keep'), c = await court(), save = (f: Record<string, string>) => post(`/manage/${venue.slug}/courts`, { id: String(c.id), name: 'Centre', sport: c.sport, ...f }), money = (k: V.Court) => [k.price_minor, k.peak_price_minor, k.open_min, k.close_min, k.peak_from_min]
  const r = await save({ flat: '0' }), now = await court()
  assert.equal(r.headers.get('location'), `/manage/prices?venue=cs-keep&open=court-${c.id}#court-${c.id}`)
  assert.equal(now.name, 'Centre'); assert.deepEqual(money(now), money(c))
  // One price all day takes the evening price away, and a form that says nothing about it brings nothing back.
  await save({ flat: '1' }); assert.deepEqual([(await court()).price_minor, (await court()).peak_price_minor], [c.price_minor, null])
  await save({}); assert.equal((await court()).peak_price_minor, null)
  // Two prices start equal, and the bars change them.
  await save({ flat: '0' }); assert.equal((await court()).peak_price_minor, c.price_minor)
})

test('the page is about every day until somebody chooses other days, in one control', async () => {
  const { get } = await kit('cs-days'), html = await (await get('/manage/prices')).text()
  assert.match(html, /<h1>Court settings<\/h1>/); assert.equal(html.split('id="when-menu"').length, 2); assert.equal(html.split('popovertarget="when-menu"').length, 2)
  const button = (h: string) => /<button[^>]*id="pfor"[\s\S]*?<\/button>|<button[^>]*popovertarget="when-menu"[\s\S]*?<\/button>/.exec(h)![0]
  assert.match(button(html), /Every day/); assert.doesNotMatch(button(await (await get('/manage/prices?when=today')).text()), /Every day/)
})

test('old links to courts in Settings lead to where the courts are now', async () => {
  const { get, court } = await kit('cs-old'), id = (await court()).id
  for (const key of [`court-${id}`, 'new-court', 'map', 'hours']) {
    const r = await get(`/manage/cs-old/setup?open=${key}`), to = r.headers.get('location')!
    assert.equal(to, `/manage/prices?venue=cs-old&open=${key}#${key}`)
    assert.match(await (await get(to.split('#')[0]!)).text(), new RegExp(`<details[^>]*id="${key}"[^>]* open|<details[^>]* open[^>]*id="${key}"`), key)
  }
  assert.equal((await get('/manage/cs-old/setup?open=rules')).status, 200)
})

test('other days are asked for in windows over the page, and the page has the same parts whatever was chosen', async () => {
  const { get } = await kit('cs-window'), parts = (h: string) => [...h.slice(h.indexOf('class="panel pset"'), h.indexOf('id="when-menu"')).matchAll(/<(?:div|form|nav|section|details) [^>]*?class="([\w ]+)"/g)].map((m) => m[1]), usual = await (await get('/manage/prices')).text()
  for (const q of ['when=today', 'when=week&day=2', 'from=2027-01-10&to=2027-01-20']) {
    const html = await (await get(`/manage/prices?${q}`)).text(), book = html.slice(html.indexOf('data-prices'), html.indexOf('</form>', html.indexOf('data-prices')))
    assert.deepEqual(parts(html), parts(usual), q)
    // The windows hold forms, so they stand outside the form of the prices, and the quietest time stands below the whole box.
    assert.doesNotMatch(book, /<form|type="date"/)
    for (const id of ['when-day', 'when-span', 'when-week']) { assert.equal(html.split(`id="${id}"`).length, 2, id); assert.equal(html.split(`popovertarget="${id}"`).length, 2, id) }
  }
  const span = await (await get('/manage/prices?from=2027-01-10&to=2027-01-20')).text(); assert.match(span, /name="from" value="2027-01-10"/); assert.match(span, /name="to" value="2027-01-20"/)
})

test('a court gets a first price of 0 only with a clear yes', async () => {
  const { venue, staff, post } = await kit('cs-zero'), at = `/manage/${venue.slug}`, day = { open: '16:00', close: '23:00' }
  await V.saveCourt(db, staff, venue.id, { ...day, name: 'Two', sport: 'padel', price: '20' })
  const all = async () => V.courts(db, venue.id), [one, two] = (await all()).map((c) => String(c.id)), tries: [string, Record<string, string>][] = [
    [`${at}/courts`, { ...day, name: 'New', sport: 'padel', price: '0' }], [`${at}/courts`, { ...day, name: 'Late', sport: 'padel', price: '20', peak_price: '٠', peak_from: '18:00' }],
    [`${at}/courts`, { ...day, name: 'Parts', sport: 'soccer', price: '40', cut: '2', part_price: '0' }], [`${at}/first-courts`, { ...day, n_padel: '1', p_padel: '0' }]]
  for (const [path, f] of tries) { await post(path, f); assert.equal((await all()).length, 2, f.name ?? path) }
  // Several courts under one name, so the form is written by hand.
  const join = (more: string) => app.request(`${BASE}${at}/courts/join`, { method: 'POST', headers: { cookie: joined, origin: BASE, 'content-type': 'application/x-www-form-urlencoded' }, body: `parts=${one}&parts=${two}&name=Both&price=0${more}` }), joined = `session=${await startSession(db, staff.id)}`
  await join(''); assert.equal((await all()).length, 2); await join('&free=1'); assert.equal((await all()).length, 3)
  await post(tries[0]![0], { ...tries[0]![1], free: '1' }); assert.equal((await all()).find((c) => c.name === 'New')?.price_minor, 0)
  // A sport that isn't added says nothing, whatever stands in its price.
  await post(tries[0]![0], { ...tries[0]![1], name: 'Usual', price: '20', part_price: '0' }); assert.ok((await all()).some((c) => c.name === 'Usual'))
})
