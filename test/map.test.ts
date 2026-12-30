import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { openAt } from '../src/core/hours.ts'
import { seedDemo } from '../src/seed.ts'
import { buildApp } from '../src/server.ts'
import { freshDb } from './helpers.ts'

let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); await seedDemo(db); app = buildApp({ db, signIn: 'demo', samples: true, baseUrl: 'http://localhost:3000', adminPhones: [] }) })
after(() => db.close())
const get = (path: string) => app.request('http://localhost:3000' + path)
const SUN = 0, THU = 4, SAT = 6

test('opening hours are read only when they are plainly written', () => {
  assert.equal(openAt('10:00-22:00', SUN, 600), true)
  assert.equal(openAt('10:00-22:00', SUN, 1320), false)
  assert.equal(openAt('08:00-02:00 daily', SUN, 60), true, 'still open after midnight')
  assert.equal(openAt('08:00-02:00 daily', SUN, 180), false)
  assert.equal(openAt('08:00-00:00', SUN, 1439), true)
  const split = 'Sat-Wed 09:00-00:00, Thu-Fri 09:00-01:00'
  assert.equal(openAt(split, THU, 30), false, 'Wednesday closed at midnight')
  assert.equal(openAt(split, SAT, 30), true, 'Friday runs to one')
  assert.equal(openAt('24 hours', SUN, 200), true)
  for (const vague of [null, '', 'Closes 02:00', 'Opens 06:00', '11:00-22:00 (weekday seen)', '08:00-22:00 most days; Thu-Fri to 20:00']) assert.equal(openAt(vague, SUN, 720), null, String(vague))
})

test('map squares are served for a city we have, and nothing else', async () => {
  const r = await get('/map/amman/12/2456/1665')
  assert.equal(r.status, 200)
  assert.ok(gunzipSync(Buffer.from(await r.arrayBuffer())).length > 100)
  for (const p of ['/map/nowhere/12/2456/1665', '/map/amman/15/1/1', '/map/amman/2/9/0', '/map/..%2Fpackage/1/0/0']) assert.equal((await get(p)).status, 404, p)
})

test('the venue page lists every venue without scripts, and gives the map the same ones', async () => {
  for (const lang of ['en', 'ar']) {
    const html = await (await get(`/venues?lang=${lang}`)).text()
    const page = html || await (await app.request('http://localhost:3000/venues', { headers: { cookie: `lang=${lang}` } })).text()
    const data = JSON.parse(/id="venues-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)![1]!) as { venues: { id: string; lat?: number }[] }
    const listed = [...page.matchAll(/<li data-id="([^"]+)"/g)].map((m) => m[1])
    assert.deepEqual(listed, data.venues.map((v) => v.id))
    assert.ok(listed.includes('sample-racket-club'))
    assert.match(page, /OpenStreetMap/)
  }
})
