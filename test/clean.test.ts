import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clean, dropCopy, putBack } from '../src/clean.ts'
import { addComment } from '../src/core/comments.ts'
import { addTester } from '../src/core/testers.ts'
import { loadPlaces } from '../src/import.ts'
import { seedDemo } from '../src/seed.ts'
import { claimDatabase } from '../src/settings.ts'
import type { Db } from '../src/db.ts'
import { freshDb, liveVenue, person } from './helpers.ts'

const n = async (db: Db, from: string) => (await db.one<{ n: number }>(`select count(*)::int n from ${from}`))!.n
/** Every row of every table, apart from the two that a way back leaves alone. */
const all = async (db: Db) => { const out: Record<string, unknown> = {}; for (const { t } of await db.all<{ t: string }>(`select tablename t from pg_tables where schemaname='public' and tablename not in ('migrations','admin_log') order by 1`)) out[t] = await db.one(`select count(*)::int n, sum(hashtext(x::text)::bigint)::text h from ${t} x`); return out }

test('Cleaning the test site: a rehearsal changes nothing, a cleaning leaves the admin and fresh samples, and it can be put back', async () => {
  const db = await freshDb()
  await claimDatabase(db, 'test'); await loadPlaces(db, true); await seedDemo(db)
  const boss = await person(db, 'Boss', { is_admin: true })
  await db.all(`insert into admin_keys (user_id, password_hash, app_secret) values ($1,'p','s')`, [boss.id])
  await db.all(`insert into admin_log (user_id, what) values ($1,'in')`, [boss.id])
  // Prices, hours and courts of a sample venue that somebody played with.
  const club = `venues where slug='sample-racket-club'`, looks = () => db.all(`select c.name, to_jsonb(c) - 'id' - 'venue_id' - 'created_at' x from courts c where venue_id=(select id from ${club}) order by 1`), sample = await looks()
  await db.all(`update courts set price_minor=999, name=name||'!' where venue_id=(select id from ${club})`)
  await liveVenue(db, 'left-over'); await liveVenue(db, 'stays')
  await addTester(db, { name: 'Ali', role: 'venue' }); await addTester(db, { name: 'Nader', role: 'customer' })
  await addComment(db, boss, { note: 'Too small', page: '/venues' }, 'Phone', 'en')
  // Somebody took over a researched venue while trying things.
  const real = (await db.one(`select id, slug from venues where status='listed' and not is_sample order by id limit 1`))!
  await db.all(`insert into venue_staff (venue_id, user_id) values ($1,$2)`, [real.id, (await person(db, 'Guest')).id])
  await db.all(`update venues set status='live', name_en='Changed' where id=$1`, [real.id])
  const before = await all(db), places = await n(db, `venues where not is_sample and slug not in ('left-over','stays')`)

  const list = await clean(db, ['stays'], true)
  assert.deepEqual(await all(db), before)
  assert.equal(await n(db, `pg_namespace where nspname like 'before_cleaning%'`), 0)
  assert.deepEqual(list.venues, { stay: ['stays'], go: ['left-over', real.slug, 'sample-football-park', 'sample-racket-club'].sort() })
  assert.deepEqual(list.testers, ['Ali (venue)', 'Nader (customer)'])
  await assert.rejects(clean(db, ['no-such-venue'], false), /No venue called no-such-venue/)

  const went = await clean(db, ['stays'], false)
  assert.deepEqual(went, list)
  await loadPlaces(db, true); await seedDemo(db)
  assert.deepEqual((await db.all(`select name from users where phone not like '+96279%' order by id`)).map((u) => u.name), ['Boss', 'Staff'])
  assert.equal(await n(db, 'testers') + await n(db, 'feedback'), 0)
  for (const t of ['admin_keys', 'admin_log', 'outreach', 'seasons']) assert.equal(went.counts.find((c) => c.table === t)!.before, await n(db, t), t)
  assert.equal(await n(db, `venues where is_sample and status='live'`), 2)
  assert.deepEqual(await looks(), sample)
  assert.ok(await n(db, `bookings where lower(during) > now()`) > 5)
  assert.equal(await n(db, `venues where not is_sample and slug <> 'stays'`), places)
  assert.equal((await db.one(`select status from venues where slug=$1`, [real.slug]))!.status, 'listed')
  // The word may still be there at the next start.
  await assert.rejects(clean(db, ['stays'], false), /cleaned before/)

  await putBack(db)
  assert.deepEqual(await all(db), before)
  await assert.rejects(putBack(db), /no copy/)
  // And a second time round, with the first copy still there.
  await clean(db, ['stays'], false); await loadPlaces(db, true); await seedDemo(db); await putBack(db)
  assert.deepEqual(await all(db), before)
  assert.ok((await person(db, 'New')).id > boss.id)
  await dropCopy(db)
  assert.equal(await n(db, `pg_namespace where nspname like 'before_cleaning%'`), 0)
  await db.close()
})

test('Only the test site can be cleaned', async () => {
  const db = await freshDb()
  await claimDatabase(db, 'production'); await person(db, 'Boss', { is_admin: true })
  for (const f of [() => clean(db, [], true), () => clean(db, [], false), () => putBack(db), () => dropCopy(db)]) await assert.rejects(f(), /Only the test site/)
  assert.equal(await n(db, 'users'), 1)
  await db.close()
})
