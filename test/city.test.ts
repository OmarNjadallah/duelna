import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addCity } from '../src/add-city.ts'
import { cities } from '../src/core/venues.ts'
import { freshDb, liveVenue } from './helpers.ts'

let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())
const BERLIN = ['berlin', 'Berlin', 'de', 'Europe/Berlin', 'eur', '+49']

test('a new city becomes the one people land in, and mistakes are said before anything is saved', async () => {
  assert.equal((await cities(db))[0]!.slug, 'amman')
  for (const [i, bad] of [[0, 'New York'], [2, 'Germany'], [3, 'Berlin'], [3, 'Europe/Berlni'], [4, 'XXZ'], [5, 'abc']] as const) assert.ok(await addCity(db, BERLIN.map((v, k) => (k === i ? bad : v))), bad)
  assert.ok(await addCity(db, ['berlin'])); assert.equal((await cities(db)).length, 1)
  assert.equal(await addCity(db, BERLIN), undefined)
  const [home, other] = await cities(db); assert.deepEqual([home!.slug, home!.country, home!.currency, home!.dial, other!.slug], ['berlin', 'DE', 'EUR', '49', 'amman'])
  assert.equal(await addCity(db, ['amman']), undefined); assert.equal((await cities(db))[0]!.slug, 'amman')
})
test('a city with venues keeps its time zone and currency', async () => {
  await liveVenue(db, 'here')
  assert.match((await addCity(db, ['amman', 'Amman', 'JO', 'Asia/Amman', 'USD', '962'])) ?? '', /stay Asia\/Amman and JOD/)
  assert.equal(await addCity(db, ['amman', 'Amman City', 'JO', 'Asia/Amman', 'JOD', '962']), undefined)
})
