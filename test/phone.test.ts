import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gate, lan, phoneDoor } from '../src/phone.ts'
import { buildApp } from '../src/server.ts'
import { freshDb } from './helpers.ts'

const NET = { address: '192.168.1.125', cidr: '192.168.1.125/24' }, AT = `http://${NET.address}:3001`
const nic = (address: string, over = {}) => ({ address, cidr: `${address}/24`, family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '', ...over }) as never

test('only a private address on Wi-Fi or cable counts', () => {
  assert.deepEqual(lan({ lo0: [nic('127.0.0.1', { internal: true })], utun3: [nic('10.8.0.2')], bridge100: [nic('192.168.64.1')], en1: [nic('192.168.1.125')] }), NET)
  assert.equal(lan({ en0: [nic('8.8.4.4')], utun3: [nic('10.8.0.2')] }), undefined)
})

test('a phone gets in with the code only, from this network only', async () => {
  let from = '192.168.1.40'
  const g = gate({ fetch: () => new Response('inside') }, NET, 3001, () => from), headers = { host: '192.168.1.125:3001' }
  const get = (url: string, h = {}) => g.request(url, { headers: { ...headers, ...h } })
  for (const p of ['/', '/login', '/health', '/app.js', '/mcp', '/open/', '/open/guess']) assert.equal((await get(AT + p)).status, 403, p)
  assert.equal((await g.request(`${AT}/demo/as`, { method: 'POST', headers })).status, 403)
  const link = g.link()
  assert.ok(link.startsWith(`${AT}/open/`))
  from = '10.0.0.4'; assert.equal((await get(link)).status, 403)
  from = '192.168.1.40'; assert.equal((await get(link, { host: 'evil.example:3001' })).status, 403)
  assert.equal(g.phones(), 0)
  const r = await get(link), cookie = r.headers.get('set-cookie')!
  assert.equal(r.headers.get('location'), '/login?switch=1')
  assert.match(cookie, /HttpOnly/)
  assert.equal(g.phones(), 1)
  const mine = { cookie: cookie.split(';')[0]! }
  assert.equal(await (await get(`${AT}/manage`, mine)).text(), 'inside')
  assert.equal((await get(`${AT}/manage`, { cookie: 'phone=x' })).status, 403)
  from = '10.0.0.4'; assert.equal((await get(`${AT}/manage`, mine)).status, 403)
})

test('an old code stops working, and the one on screen always works', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const g = gate({ fetch: () => new Response('inside') }, NET, 3001, () => '192.168.1.40'), open = async (u: string) => (await g.request(u, { headers: { host: '192.168.1.125:3001' } })).status
  const first = g.link()
  t.mock.timers.tick(6 * 60_000)
  const second = g.link()
  assert.notEqual(first, second)
  assert.deepEqual([await open(first), await open(second)], [302, 302])
  t.mock.timers.tick(5 * 60_000)
  assert.deepEqual([await open(first), await open(second)], [403, 302])
})

test('it is shut until someone opens it, and the phone cannot open it again itself', async () => {
  const db = await freshDb(), base = 'http://localhost:3999', cfg = { db, env: 'dev' as const, signIn: 'demo' as const, samples: true, baseUrl: base, adminPhones: [] as string[] }
  let at = '127.0.0.1'
  const phone = phoneDoor(3998, (baseUrl) => buildApp({ ...cfg, baseUrl }), () => ({ address: at, cidr: '127.0.0.1/8' })), app = buildApp({ ...cfg, phone })
  const post = (what: string) => app.request(`${base}/phone`, { method: 'POST', headers: { origin: base }, body: new URLSearchParams({ do: what }) })
  await assert.rejects(fetch('http://127.0.0.1:3998/'))
  assert.equal((await buildApp(cfg).request(`${base}/phone`)).status, 404)
  assert.doesNotMatch(await (await app.request(`${base}/phone`)).text(), /open\/|<svg[^>]*viewBox="0 0 [34]\d/)
  assert.equal((await app.request(`${base}/phone`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: new URLSearchParams({ do: 'open' }) })).status, 403)
  assert.equal(phone.state().open, false)
  await post('open')
  const r = await fetch(phone.state().link!, { redirect: 'manual' }), cookie = r.headers.get('set-cookie')!.split(';')[0]!, on = (p: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:3998${p}`, { redirect: 'manual', ...init, headers: { cookie, ...init.headers } })
  assert.equal((await on('/login?switch=1')).status, 200)
  assert.equal((await on('/phone')).status, 404)
  // Forms on the phone work from the phone's own address and from no other.
  const body = () => new URLSearchParams({ who: 'player' })
  assert.equal((await on('/demo/as', { method: 'POST', body: body(), headers: { origin: 'https://evil.example' } })).status, 403)
  assert.notEqual((await on('/demo/as', { method: 'POST', body: body(), headers: { origin: 'http://127.0.0.1:3998' } })).status, 403)
  await post('close')
  await assert.rejects(on('/login'))
  // Moving to another network shuts it.
  await post('open'); at = '192.168.9.9'
  assert.equal(phone.state().open, false)
  await assert.rejects(on('/login'))
  await db.close()
})
