import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { doneOf, missingOf, nextStep, saveStep } from '../src/core/found.ts'
import { saveLink } from '../src/core/links.ts'
import * as V from '../src/core/venues.ts'
import { startSession } from '../src/core/users.ts'
import type { User } from '../src/core/base.ts'
import type { Db } from '../src/db.ts'
import { webApp } from '../src/web/app.tsx'
import { code, freshDb, liveVenue, person } from './helpers.ts'

let db: Db
const issueSession = async (d: Db, u: User) => `session=${await startSession(d, u.id)}`
before(async () => { db = await freshDb() })
after(() => db.close())
const open = async (cookie: string, slug: string, env: 'dev' | 'production', lang = 'en') => (await webApp({ db, baseUrl: env === 'production' ? 'https://site.test' : 'http://localhost:3000', env, signIn: 'invite' } as Parameters<typeof webApp>[0]).request(`/manage/${slug}/setup?open=found`, { headers: { cookie: `${cookie}; lang=${lang}` } })).text()

test('steps are ticked by the venue only, for everybody who runs it, and the first ticks itself', async () => {
  const { venue, staff } = await liveVenue(db, 'finder'), again = () => V.getVenue(db, 'finder')
  assert.equal(await code(saveStep(db, await person(db), venue, 'claim', true)), 'err_not_staff')
  for (const bad of ['page', 'nothing', undefined]) assert.equal(await code(saveStep(db, staff, venue, bad, true)), 'err_input')
  await saveStep(db, staff, venue, 'claim', true); await saveStep(db, staff, venue, 'claim', true)
  assert.deepEqual((await again()).found_done, ['claim'])
  assert.equal(nextStep(await again(), 'claim'), 'profile'); assert.equal(nextStep(await again(), 'reviews'), 'profile')
  assert.deepEqual(missingOf(venue, 1), ['spot', 'phone', 'about', 'logo'])
  assert.deepEqual(doneOf({ ...venue, lat: 1, phones: ['1'], about: 'x', logo: 1 }, 1, 2), ['page', 'button'])
  await saveStep(db, staff, venue, 'claim', false)
  assert.deepEqual((await again()).found_done, [])
})

test('links for other sites can be copied on the real site only', async () => {
  const { venue, staff } = await liveVenue(db, 'copier'), cookie = await issueSession(db, staff)
  await saveLink(db, staff, venue, 'instagram', '@copier.club'); await saveLink(db, staff, venue, 'google', 'https://maps.app.goo.gl/AbC')
  const trial = await open(cookie, 'copier', 'dev'), real = await open(cookie, 'copier', 'production'), copy = /<input readonly[^>]*value="[^"]*\/b\/copier\?from=(google|instagram)"/
  assert.match(trial, /This is the test site/); assert.doesNotMatch(trial, copy)
  assert.doesNotMatch(real, /This is the test site/); assert.match(real, copy)
  // Their pages, ready for Google, and a message that leads to their place on the map.
  assert.match(real, /value="https:\/\/www\.instagram\.com\/copier\.club\/"/); assert.match(real, /leave a review on Google here: https:\/\/maps\.app\.goo\.gl\/AbC/)
  for (const html of [real, await open(cookie, 'copier', 'production', 'ar')]) assert.doesNotMatch(html, />(gf|gg|ln|bl)_\w+</)
})
