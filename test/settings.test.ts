import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claimDatabase, readSettings } from '../src/settings.ts'
import { buildApp } from '../src/server.ts'
import { freshDb } from './helpers.ts'

const site = { BASE_URL: 'https://play.example', DATABASE_URL: 'postgres://db/x', CONTACT: 'privacy@play.example', HOSTED_IN: 'Jordan', ADMIN_APP_KEY: Buffer.alloc(32, 7).toString('base64') }

test('dev needs no settings and only answers this computer', () => {
  const s = readSettings({})
  assert.deepEqual([s.env, s.signIn, s.hostname, s.baseUrl, s.database.dir], ['dev', 'invite', '127.0.0.1', 'http://localhost:3000', 'data/live'])
  assert.equal(readSettings({ DEMO: '1' }).database.dir, 'data/demo')
  assert.throws(() => readSettings({ BASE_URL: 'https://play.example' }), /Set APP_ENV/)
  assert.throws(() => readSettings({ DEMO: '1', DATABASE_URL: 'postgres://db/x' }), /made-up people/)
  assert.equal(readSettings({ POSTHOG_KEY: 'k' }).outside, undefined)
})

test('messages to customers never go out by themselves, and only the demo practises them', () => {
  assert.equal(readSettings({ DEMO: '1' }).messages, 'practice')
  assert.equal(readSettings({}).messages, 'off')
  assert.throws(() => readSettings({ SEARCH_ENGINES: 'on' }), /only in production/)
  assert.equal(readSettings({ ...site, APP_ENV: 'test', SAMPLES: '1' }).messages, 'off')
  assert.equal(readSettings({ ...site, APP_ENV: 'production' }).messages, 'off')
})

test('the demo cannot run on test or production', () => {
  for (const APP_ENV of ['test', 'production']) {
    assert.throws(() => readSettings({ ...site, APP_ENV, DEMO: '1' }), /only works in the dev/)
    assert.throws(() => readSettings({ APP_ENV }), /DATABASE_URL is missing[\s\S]*https/)
    assert.throws(() => readSettings({ ...site, APP_ENV, BASE_URL: 'http://play.example' }), /https/)
    assert.throws(() => readSettings({ ...site, APP_ENV, CONTACT: '', HOSTED_IN: '' }), /CONTACT[\s\S]*HOSTED_IN/)
    assert.equal(readSettings({ ...site, APP_ENV }).signIn, 'invite')
  }
  assert.equal(readSettings({ ...site, APP_ENV: 'test', SAMPLES: '1' }).samples, true)
  assert.throws(() => readSettings({ ...site, APP_ENV: 'production', SAMPLES: '1' }), /made-up people/)
  assert.throws(() => readSettings({ ...site, APP_ENV: 'prod' }), /dev, test or production/)
})

test('production needs the key for the admins\' authenticator secret, and nobody starts with a bad one', () => {
  const { ADMIN_APP_KEY, ...none } = site
  assert.throws(() => readSettings({ ...none, APP_ENV: 'production' }), /ADMIN_APP_KEY/)
  assert.equal(readSettings({ ...none, APP_ENV: 'test' }).adminKey, undefined); assert.equal(readSettings({}).adminKey, undefined)
  assert.equal(readSettings({ ...site, APP_ENV: 'production' }).adminKey!.length, 32)
  for (const bad of ['short', Buffer.alloc(31, 7).toString('base64'), 'x'.repeat(44), ` ${ADMIN_APP_KEY}`]) for (const APP_ENV of ['test', 'production']) {
    assert.throws(() => readSettings({ ...site, APP_ENV, ADMIN_APP_KEY: bad }), (e: Error) => /ADMIN_APP_KEY/.test(e.message) && !e.message.includes(bad))
  }
})

test('a database stays with its environment, and the test site says what it is', async () => {
  const db = await freshDb()
  await claimDatabase(db, 'test')
  await claimDatabase(db, 'test')
  await assert.rejects(claimDatabase(db, 'production'), /belongs to the test environment/)
  const open = (env: 'dev' | 'test' | 'production') => buildApp({ db, env, signIn: 'invite', samples: env === 'test', baseUrl: site.BASE_URL, adminPhones: [] }).request(`${site.BASE_URL}/`)
  const trial = await open('test'), real = await open('production')
  assert.match(trial.headers.get('x-robots-tag')!, /noindex/)
  const page = await trial.text()
  assert.match(page, /Test site/)
  assert.match(page, /class="env">Test</)
  assert.match(await (await open('dev')).text(), /class="env">Dev</)
  assert.equal(real.headers.get('x-robots-tag'), null)
  assert.doesNotMatch(await real.text(), /Test site|Switch person|class="env"/)
  // Databases made while dev was called local still open.
  await db.all(`update settings set value='local' where key='environment'`)
  await claimDatabase(db, 'dev')
  await assert.rejects(claimDatabase(db, 'test'), /belongs to the dev environment/)
  await db.close()
})
