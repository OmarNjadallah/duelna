import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sha256, secret } from '../src/core/base.ts'
import { practiceTax } from '../src/core/einvoice.ts'
import { buildApp } from '../src/server.ts'
import { readSettings } from '../src/settings.ts'
import { freshDb, liveVenue } from './helpers.ts'

const BASE = 'https://play.example', ASSISTANT = ['/mcp', '/mcp/venue', '/oauth/authorize', '/oauth/register', '/oauth/token', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/mcp/venue', '/.well-known/oauth-authorization-server', '/manage/assistants', '/manage/assistants/1', '/manage/assistants/1/off', '/manage/assistants/asks/1', '/me/assistants/1/disconnect']

test('assistants are closed in production until somebody names them, and open everywhere else', () => {
  const site = { BASE_URL: BASE, DATABASE_URL: 'postgres://db/x', CONTACT: 'privacy@play.example', HOSTED_IN: 'Jordan', ADMIN_APP_KEY: Buffer.alloc(32, 7).toString('base64') }
  assert.deepEqual([readSettings({}), readSettings({ DEMO: '1' }), readSettings({ ...site, APP_ENV: 'test' }), readSettings({ ...site, APP_ENV: 'production' }), readSettings({ ...site, APP_ENV: 'production', ASSISTANTS: 'on' })].map((s) => s.assistants), [true, true, true, false, true])
  assert.throws(() => readSettings({ ...site, APP_ENV: 'production', ASSISTANTS: '1' }), /ASSISTANTS can only be "on"/)
})

test('what is not switched on says "Coming soon", and its addresses are closed too', async () => {
  const db = await freshDb(), { staff, venue } = await liveVenue(db, 'later'), other = await liveVenue(db, 'later2'), token = secret()
  await db.all(`insert into venue_staff values ($1,$2)`, [other.venue.id, staff.id])
  await db.all(`insert into sessions (token_hash, user_id, expires_at) values ($1,$2, now() + interval '1 day')`, [sha256(token), staff.id])
  const make = (open: boolean) => buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], players: false, assistants: open, ...(open && { tax: practiceTax, messages: { live: false, month: 0 } }) })
  const shut = make(false), full = make(true), cookie = `session=${token}`
  const get = async (app: typeof shut, path: string) => { const r = await app.request(BASE + path, { headers: { cookie } }); return { status: r.status, text: await r.text() } }
  const post = async (app: typeof shut, path: string, body = '') => (await app.request(BASE + path, { method: 'POST', body, headers: { cookie, origin: BASE, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' } })).status
  // The last part of a page says it for each thing, and nothing leads further.
  const one = await get(shut, `/manage/${venue.slug}/setup?open=assistant`), all = await get(shut, '/manage/settings?open=assistant')
  assert.deepEqual([one.status, one.text.match(/Coming soon/g)!.length, all.status, all.text.match(/Coming soon/g)!.length], [200, 3, 200, 2])
  for (const { text } of [one, all]) assert.doesNotMatch(text, /\/mcp|id="assistant"|id="news"|invoices\/connect|Only for venues in Jordan/)
  assert.match(one.text, /name="tax"/)
  const usual = await get(full, `/manage/${venue.slug}/setup`)
  assert.doesNotMatch(usual.text, /Coming soon/); for (const has of [/\/mcp\/venue/, /id="news"/, /id="assistant"/]) assert.match(usual.text, has)
  assert.match(await (await shut.request(`${BASE}/manage/settings`, { headers: { cookie: `${cookie}; lang=ar` } })).text(), /قريباً/)
  for (const path of ASSISTANT) assert.deepEqual([path, (await get(shut, path)).status, await post(shut, path)], [path, 404, 404])
  for (const path of [`/manage/${venue.slug}/news`, ...['connect', 'send', 'automatic', '1/again'].map((k) => `/manage/${venue.slug}/invoices/${k}`)]) assert.equal(await post(shut, path, 'on=1'), 404, path)
  assert.equal((await full.request(`${BASE}/mcp/venue`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 401)
  assert.doesNotMatch((await get(shut, '/privacy')).text, /AI assistant/); assert.match((await get(full, '/privacy')).text, /AI assistant/)
  assert.doesNotMatch((await get(shut, '/me/profile')).text, /AI assistant/)
})
