/** How whoever runs the site signs in: every way in, what is wrong alone, waits, links and what ends a session. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { randomBytes } from 'node:crypto'
import * as A from '../src/core/account.ts'
import * as L from '../src/core/admin-login.ts'
import { openApp, sealApp, sealOld, useAppKey } from '../src/core/app-secret.ts'
import { sha256, type User } from '../src/core/base.ts'
import * as U from '../src/core/users.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://play.example', PASSWORD = 'olive tram window ninety'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: true, players: false, baseUrl: BASE, adminPhones: [], visitorHeader: 'x-visitor-address' }) })
after(() => db.close())
let place = 0
const elsewhere = () => `10.0.${(++place) >> 8}.${place & 255}`
const req = (path: string, o: { cookie?: string; form?: Record<string, string>; from?: string; more?: Record<string, string> } = {}) =>
  app.request(BASE + path, { method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form), headers: { 'x-visitor-address': o.from ?? elsewhere(), ...(o.cookie && { cookie: o.cookie }), ...(o.form && { origin: BASE }), ...o.more } })
const jar = (r: Response) => Object.fromEntries(r.headers.getSetCookie().map((c) => c.split(';')[0]!.split('=') as [string, string]).filter(([, v]) => v))
const cookies = (r: Response) => Object.entries(jar(r)).filter(([k]) => k.startsWith('__Host-')).map(([k, v]) => `${k}=${v}`).join('; ')
const forget = (u: User) => db.all(`update admin_keys set last_step=0 where user_id=$1`, [u.id])
const now = (key: string) => L.appCode(key, L.stepNow())
/** An admin with a password and an app, set up through the link from the server. */
async function admin(name = 'Omar') {
  const u = await person(db, name, { is_admin: true }), token = await L.newLink(db, u.id), { app_secret } = await L.findLink(db, token)
  const r = await req(`/admin/set/${token}`, { form: { password: PASSWORD, again: PASSWORD, code: now(app_secret) } }), text = await r.text()
  assert.equal(r.status, 200, text.slice(0, 300))
  await forget(u)
  return { u, key: app_secret, token, known: cookies(r), recovery: [...text.matchAll(/<li>([a-z0-9-]{14})<\/li>/g)].map((m) => m[1]!) }
}
const login = (o: { phone: string; password?: string; code: string; cookie?: string; from?: string; next?: string }) => req('/admin/login', { cookie: o.cookie, from: o.from, form: { phone: o.phone, password: o.password ?? PASSWORD, code: o.code, next: o.next ?? '' } })

test('the codes are the ones an authenticator app shows', () => {
  // The examples of RFC 6238, shortened to six digits. Their key is "12345678901234567890".
  for (const [seconds, says] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) assert.equal(L.appCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', L.stepNow(seconds * 1000)), says)
})

test('number, password and code open the dashboard, and nothing that is wrong says what was wrong', async () => {
  const { u, key, recovery } = await admin(), other = await person(db, 'Somebody')
  assert.equal(recovery.length, L.RECOVERY)
  const good = now(key), wrong = String((Number(good) + 1) % 1_000_000).padStart(6, '0')
  const tries = [{ phone: u.phone, password: 'not the password at all', code: good }, { phone: u.phone, code: wrong }, { phone: u.phone, code: '' }, { phone: '0790009999', code: good }, { phone: other.phone, code: good }, { phone: 'x', code: good }, { phone: u.phone, password: '', code: recovery[0]! }]
  const said = await Promise.all(tries.map(async (f) => { const r = await login(f); assert.deepEqual([r.status, jar(r)], [400, {}]); return /<p class="flash err"[^>]*>([^<]*)/.exec(await r.text())![1] }))
  assert.equal(new Set(said).size, 1); assert.match(said[0]!, /did not match/)
  const r = await login({ phone: u.phone, code: good, next: '/admin/people' })
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/admin/people'])
  for (const c of r.headers.getSetCookie().filter((k) => k.startsWith('__Host-'))) assert.match(c, /HttpOnly/i), assert.match(c, /Secure/i), assert.match(c, /SameSite=Strict/i)
  const page = await req('/admin/people', { cookie: `${cookies(r)}; flash=${jar(r).flash}` }), text = await page.text()
  assert.equal(page.status, 200); assert.match(text, /Wrong tries since your last sign-in: 4/)
  assert.equal((await login({ phone: u.phone, code: good, next: 'https://evil.example' })).status, 400, 'the same code never works twice')
  await forget(u); assert.equal((await login({ phone: u.phone, code: now(key), next: '//evil.example' })).headers.get('location'), '/admin')
})

test('one code opens one session, also when it comes twice at the same moment', async () => {
  const { u, key, recovery } = await admin()
  for (const c of [now(key), recovery[3]!]) assert.deepEqual((await Promise.all([1, 2, 3].map(() => login({ phone: u.phone, code: c })))).map((r) => r.status).sort(), [303, 400, 400])
  await forget(u)
  const step = L.stepNow()
  assert.equal((await login({ phone: u.phone, code: L.appCode(key, step - 3) })).status, 400); assert.equal((await login({ phone: u.phone, code: L.appCode(key, step + 3) })).status, 400)
})

test('a recovery code stands in for the app, never for the password', async () => {
  const { u, recovery } = await admin()
  assert.equal((await login({ phone: u.phone, password: recovery[0]!, code: recovery[1]! })).status, 400)
  assert.equal((await login({ phone: u.phone, code: recovery[1]!.toUpperCase().replaceAll('-', ' ') })).status, 303)
  assert.equal((await login({ phone: u.phone, code: recovery[1]! })).status, 400)
  const { u: second } = await admin('Second'); assert.equal((await login({ phone: second.phone, code: recovery[2]! })).status, 400)
  assert.doesNotMatch(JSON.stringify(await db.all('select * from admin_recovery')), new RegExp(recovery[2]!))
})

test('nothing that opens an ordinary account opens the dashboard', async () => {
  const { u } = await admin(), { venue } = await liveVenue(db, 'gate'), boss = await person(db, 'Other admin', { is_admin: true })
  await db.all('update users set phone_checked_at=now() where id=$1', [u.id])
  const ordinary = [await U.startSession(db, u.id), jar(await req(`/join/${await A.createInvite(db, 'device', { userId: u.id })}`, { form: {} })).session!, jar(await req(`/join/${await A.createInvite(db, 'device', { by: boss, userId: u.id })}`, { form: {} })).session!, (await (async () => { const { phone, code: c } = await U.requestCode(db, u.phone); return U.verifyCode(db, phone, c, 'en') })()).token]
  for (const s of ordinary) {
    assert.ok(s); const cookie = `session=${s}; admin=${s}; __Host-admin=${s}`
    for (const p of ['/admin', '/admin/people', '/admin/costs', '/admin/lists.json', '/admin/account', '/test', '/test/report', '/comments']) assert.match((await req(p, { cookie })).headers.get('location') ?? '', /^\/admin\/login/, p)
    for (const p of ['/test/report.json', '/comments.json']) assert.equal((await req(p, { cookie })).status, 404, p)
    for (const p of ['/admin/load', '/admin/outreach', '/admin/costs/paid', '/admin/venue', '/admin/account', `/admin/people/${u.id}/link`]) assert.equal((await req(p, { cookie, form: {}, more: { accept: 'application/json' } })).status, 401, p)
    assert.equal((await req(`/manage/${venue.slug}`, { cookie })).status, 403, "another venue's pages")
    assert.equal((await U.sessionUser(db, s))!.is_admin, false)
  }
  // Somebody with an ordinary session of the admin cannot make the account go away either.
  await req('/me/delete', { cookie: `session=${ordinary[0]}`, form: { sure: '1' } })
  assert.ok((await db.one('select is_admin from users where id=$1', [u.id]))!.is_admin)
})

test('the admin is not signed out, or somebody else, by opening links or their own venue', async () => {
  const { u, key } = await admin(), cookie = cookies(await login({ phone: u.phone, code: now(key) })), sam = await person(db, 'Sam')
  const link = await A.createInvite(db, 'device', { by: u, userId: sam.id })
  assert.match(await (await req(`/join/${link}`, { cookie })).text(), /This link is for Sam/)
  assert.deepEqual(jar(await req(`/join/${link}?go=1`, { cookie, form: {} })).session, undefined)
  assert.equal((await req(`/join/${link}`)).status, 200, 'it still works for Sam')
  assert.equal((await req('/', { cookie })).headers.get('location'), '/admin')
  assert.match((await req('/manage/home', { cookie })).headers.get('location')!, /^\/login/)
})

test('a stranger who keeps trying cannot shut the admin out', async () => {
  const { u, key, known } = await admin()
  const many = await Promise.all(Array.from({ length: 5 }, () => login({ phone: u.phone, password: 'wrong wrong wrong', code: '123456', from: '10.9.9.9' })))
  assert.ok(many.every((r) => r.status === 400))
  for (let i = 0; i < 5; i++) await login({ phone: u.phone, password: 'wrong wrong wrong', code: '123456', from: '10.9.9.9' })
  assert.equal((await login({ phone: u.phone, code: now(key), from: '10.9.9.9' })).status, 429, 'one address gets ten')
  for (let i = 0; i < 11; i++) await login({ phone: u.phone, password: 'wrong wrong wrong', code: '123456' })
  assert.equal((await login({ phone: u.phone, code: now(key) })).status, 429, 'and one number gets twenty from everywhere')
  // A number nobody has waits the same way, so the wait says nothing.
  for (let i = 0; i < 20; i++) await login({ phone: '0790008888', code: '123456' })
  assert.equal((await login({ phone: '0790008888', code: '123456' })).status, 429)
  assert.equal((await login({ phone: u.phone, code: now(key), cookie: known, from: '10.9.9.9' })).status, 303, 'the browser of the admin has a count of its own')
  // And no wait is longer than a quarter of an hour.
  await db.all(`update visitor_tries set at = at - interval '15 minutes 1 second'`); await forget(u)
  assert.equal((await login({ phone: u.phone, code: now(key), from: '10.9.9.9' })).status, 303)
  // A browser known for one admin is not known for another.
  const two = await admin('Two'); for (let i = 0; i < 20; i++) await login({ phone: two.u.phone, password: 'wrong wrong wrong', code: '1' })
  assert.equal((await login({ phone: two.u.phone, code: now(two.key), cookie: known })).status, 429)
})

test('passwords that are tried first are refused, and four plain words are fine', () => {
  const who = { name: 'Omar Haddad', phone: '+962791234567' }
  for (const p of ['P@ssw0rd1234!', 'P@ssword2026!', 'abcdefghijkl', 'abc123abc123', 'lkjihgfedcba', '1234567890123', 'aaaaaaaaaaaab', 'Omar.Haddad.2026', 'my0791234567ok', 'Admin!!!!2026', 'qwertyuiop12']) assert.equal(L.weak(p, who), 'err_pw_common', p)
  for (const p of [PASSWORD, 'correct horse battery staple', 'زيتون قطار نافذة تسعون', 'vT9#kq2Lw!xRz7', '7Xr!mb93Qe_44']) assert.equal(L.weak(p, who), undefined, p)
})

test('only a few passwords are checked at once', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, () => code(L.hashPassword(PASSWORD))))
  assert.deepEqual([all.filter((r) => r === 'ok').length, all.filter((r) => r === 'err_admin_busy').length], [8, 4])
  assert.equal(await code(L.hashPassword(PASSWORD)), 'ok', 'and it goes on afterwards')
})

test('a link sets password and app once, and only finishing it ends what was there', async () => {
  const { u, key, recovery } = await admin(), cookie = cookies(await login({ phone: u.phone, code: now(key) })), old = await L.newLink(db, u.id), link = await L.newLink(db, u.id)
  assert.equal((await req(`/admin/set/${old}`)).status, 404, 'a newer link replaces it')
  const page = await req(`/admin/set/${link}`), text = await page.text(), secret = (await L.findLink(db, link)).app_secret
  assert.equal(page.status, 200); assert.deepEqual(jar(page), {}); assert.equal(page.headers.get('cache-control'), 'no-store'); assert.match(text, /<svg/); assert.equal((await req(`/admin/set/${link}`)).status, 200)
  assert.equal((await req('/admin', { cookie })).status, 200, 'opening it changes nothing')
  const set = (f: Record<string, string>) => req(`/admin/set/${link}`, { form: { password: 'quiet lamp river forty', again: 'quiet lamp river forty', code: now(secret), ...f } })
  for (const f of [{ password: 'short', again: 'short' } as Record<string, string>, { password: 'Password123456', again: 'Password123456' }, { password: '987654321098', again: '987654321098' }, { again: 'quiet lamp river fifty' }, { code: '000000' }, { code: now(key) }]) assert.equal((await set(f)).status, 400, JSON.stringify(f))
  assert.equal((await req('/admin', { cookie })).status, 200)
  const done = await Promise.all([set({}), set({})]); assert.deepEqual(done.map((r) => r.status).sort(), [200, 303])
  assert.ok(!cookies(done.find((r) => r.status === 200)!).includes('__Host-admin='), 'it signs nobody in')
  assert.match((await req('/admin', { cookie })).headers.get('location')!, /login/)
  await forget(u)
  for (const f of [{ password: PASSWORD, code: now(secret) }, { password: 'quiet lamp river forty', code: now(key) }, { password: 'quiet lamp river forty', code: recovery[0]! }]) assert.equal((await login({ phone: u.phone, ...f })).status, 400)
  const back = await login({ phone: u.phone, password: 'quiet lamp river forty', code: now(secret) }); assert.equal(back.status, 303)
  assert.match(await (await req('/admin', { cookie: cookies(back) })).text(), /Your password and app were set on/)
  const late = await L.newLink(db, u.id); await db.all(`update admin_links set expires_at=now()`); assert.equal((await req(`/admin/set/${late}`)).status, 404)
  assert.equal((await req(`/admin/set/${late}`, { form: { password: PASSWORD, again: PASSWORD, code: '1' } })).status, 303)
  assert.ok(!(await db.one('select 1 from admin_links where user_id=$1 and expires_at > now()', [(await person(db, 'Nobody')).id])))
})

test('an open session changes nothing about the sign-in without the password and a new code', async () => {
  const { u, key } = await admin(), used = now(key), r = await login({ phone: u.phone, code: used }), cookie = cookies(r)
  assert.match(await (await req('/admin/account', { cookie })).text(), /10 of 10 left[\s\S]*Wrong tries in 30 days[\s\S]*Signed in/)
  assert.equal((await req('/admin/account', { cookie, form: { password: PASSWORD, code: used } })).headers.get('location'), '/', 'a used code')
  await forget(u); assert.doesNotMatch((await req('/admin/account', { cookie, form: { password: 'something else here', code: now(key) } })).headers.get('location')!, /set/)
  assert.match((await req('/admin/account', { cookie, form: { password: PASSWORD, code: now(key) } })).headers.get('location')!, /^\/admin\/set\/[\w-]+$/)
})

test('a session ends after twelve quiet hours, after seven days, and when the admin says so', async () => {
  const { u, key } = await admin(), open = async () => { await forget(u); return cookies(await login({ phone: u.phone, code: now(key) })) }, status = async (cookie: string) => (await req('/admin', { cookie })).status
  const set = (cookie: string, what: string) => db.all(`update admin_sessions set ${what} where token_hash=$1`, [sha256(/__Host-admin=([^;]+)/.exec(cookie)![1]!)])
  const a = await open(); await set(a, `seen_at=now() - interval '11 hours'`); assert.equal(await status(a), 200); assert.equal(await status(a), 200)
  await set(a, `seen_at=now() - interval '12 hours 1 minute'`); assert.equal(await status(a), 303)
  const b = await open(); await set(b, `created_at=now() - interval '7 days 1 minute'`); assert.equal(await status(b), 303)
  // A page that only looks whether an admin is here doesn't keep the session alive.
  const c = await open(); await set(c, `seen_at=now() - interval '5 hours'`); await req('/privacy', { cookie: c })
  assert.ok((await db.one(`select seen_at < now() - interval '4 hours' old from admin_sessions where token_hash=$1`, [sha256(/__Host-admin=([^;]+)/.exec(c)![1]!)]))!.old)
  const d = await open(); await req('/admin/logout', { cookie: d, form: { others: '1' } }); assert.deepEqual([await status(c), await status(d)], [303, 200])
  await req('/admin/logout', { cookie: d, form: {} }); assert.equal(await status(d), 303)
  const e = await open(); await A.signOutPerson(db, u, u.id); assert.equal(await status(e), 303)
})

test('the way in goes with the rights, and never comes back with them', async () => {
  const { u, key } = await admin(), cookie = cookies(await login({ phone: u.phone, code: now(key) })), link = await L.newLink(db, u.id)
  // The number was never proven. Its real owner signs in with a code, and gets an ordinary account.
  const { phone, code: c } = await U.requestCode(db, u.phone); await U.verifyCode(db, phone, c, 'en')
  await db.all(`update users set is_admin=true where id=$1`, [u.id]); await forget(u)
  assert.match((await req('/admin', { cookie })).headers.get('location')!, /login/); assert.equal((await req(`/admin/set/${link}`)).status, 404); assert.equal((await login({ phone: u.phone, code: now(key) })).status, 400)
  for (const table of ['admin_keys', 'admin_recovery', 'admin_sessions', 'admin_links', 'admin_browsers']) assert.equal(await db.one(`select 1 from ${table} where user_id=$1`, [u.id]), undefined, table)
  const plain = await person(db, 'Plain'); await L.newLink(db, plain.id); assert.equal(await db.one('select 1 from admin_links where user_id=$1', [plain.id]), undefined)
})

test('the first admin comes from the link of the server, and chooses a password before anything opens', async () => {
  const link = await A.createInvite(db, 'admin', {}), r = await req(`/join/${link}`, { form: { name: 'First', phone: '0797775511', agree: '1' } })
  assert.match(r.headers.get('location')!, /^\/admin\/set\//); assert.match((await req('/admin', { cookie: `session=${jar(r).session}` })).headers.get('location')!, /login/)
  assert.equal((await req(r.headers.get('location')!)).status, 200)
})

test('the list of what happened cannot be changed', async () => {
  const { u } = await admin()
  await assert.rejects(db.all(`update admin_log set what='in' where user_id=$1`, [u.id])); await assert.rejects(db.all(`delete from admin_log where user_id=$1`, [u.id]))
  await L.forgetAdmin(db); assert.ok(await db.one('select 1 from admin_log where user_id=$1', [u.id]))
})

test('the demo has its button, and a phone let in there has no dashboard', async () => {
  const boss = await person(db, 'Demo admin', { is_admin: true }), session = `session=${await U.startSession(db, boss.id)}`, cfg = { db, env: 'dev' as const, signIn: 'demo' as const, samples: true, baseUrl: 'http://localhost:3000', adminPhones: ['+962790000003'] }
  const get = async (noAdmin: boolean, path: string, form?: Record<string, string>) => buildApp({ ...cfg, noAdmin }).request(cfg.baseUrl + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie: session, ...(form && { origin: cfg.baseUrl }) } })
  assert.equal((await get(false, '/admin')).status, 200); assert.equal((await get(false, '/admin/login')).status, 404)
  for (const p of ['/admin', '/admin/people', '/admin/lists.json', '/admin/login', '/comments', '/test/report', '/test/report.json', '/test/report.txt']) assert.equal((await get(true, p)).status, 404, p)
  assert.doesNotMatch(await (await get(true, '/login?switch=1')).text(), /value="admin"/); assert.equal(jar(await get(true, '/demo/as', { who: 'admin' })).session, undefined)
})

test('a link in a message leads to the dashboard, although the browser keeps the sign-in back at first', async () => {
  const r = await req('/admin/costs', { more: { 'sec-fetch-site': 'cross-site' } }); assert.equal(r.status, 200); assert.match(await r.text(), /url=\/admin\/costs/)
  // Also the sign-in page itself, or somebody who is in would be asked for everything again.
  assert.match(await (await req('/admin/login', { more: { 'sec-fetch-site': 'cross-site' } })).text(), /url=\/admin\/login/); assert.match(await (await req('/admin/login', { more: { 'sec-fetch-site': 'same-origin' } })).text(), /name="password"/)
})

test('with a key the app\'s secret is sealed, for its own admin only, and what was there before still works', async () => {
  const stored = async (u: User) => (await db.one<{ app_secret: string }>('select app_secret from admin_keys where user_id=$1', [u.id]))!.app_secret
  const put = (u: User, value: string) => db.all('update admin_keys set app_secret=$2, last_step=0 where user_id=$1', [u.id, value])
  const enter = async (a: { u: User; key: string }) => { await forget(a.u); return (await login({ phone: a.u.phone, code: now(a.key) })).status }
  const said: string[] = [], error = console.error; console.error = (...a) => { said.push(a.join(' ')) }
  try {
    const old = await admin('Before'), waiting = await L.newLink(db, old.u.id)
    assert.equal(await stored(old.u), old.key)
    useAppKey(randomBytes(32))
    // Not sealed yet: shut, although the code is right. The start of the app seals it, once.
    assert.equal(await enter(old), 400)
    assert.ok(await sealOld(db) >= 2); assert.equal(await sealOld(db), 0)
    assert.match(await stored(old.u), /^v1\.[\w+/]{16}\.[\w+/=]+$/); assert.equal(await enter(old), 303); assert.equal((await req(`/admin/set/${waiting}`)).status, 200)
    // A new admin, from the link to the sign-in. Nothing in the database holds the secret.
    const one = await admin('Sealed'), two = await admin('Another'), link = await L.newLink(db, one.u.id), { app_secret } = await L.findLink(db, link)
    for (const table of ['admin_keys', 'admin_links']) { const all = JSON.stringify(await db.all(`select * from ${table}`)); for (const s of [old.key, one.key, two.key, app_secret]) assert.ok(!all.includes(s), table) }
    assert.equal(await enter(one), 303); assert.notEqual(sealApp(one.u.id, one.key), sealApp(one.u.id, one.key))
    // Moved to another row, changed by a letter, cut short, or put there unsealed: a wrong code like any other.
    const good = await stored(one.u), [v, iv, rest] = good.split('.') as [string, string, string]
    await put(two.u, good); assert.equal(await enter({ u: two.u, key: one.key }), 400)
    for (const bad of [`${v}.${iv}.${rest[0] === 'A' ? 'B' : 'A'}${rest.slice(1)}`, `${v}.${iv}.${rest.slice(0, 8)}`, `${v}.${iv}`, 'v1..', one.key, `v2.${iv}.${rest}`]) { await put(one.u, bad); assert.equal(await enter(one), 400, bad.slice(0, 4)) }
    // The stand-in that keeps the answer as slow opens nothing. A recovery code still does.
    await forget(one.u); assert.equal((await login({ phone: one.u.phone, code: now('A'.repeat(32)) })).status, 400)
    assert.equal((await login({ phone: one.u.phone, code: one.recovery[0]! })).status, 303)
    await put(one.u, good); assert.equal(await enter(one), 303)
    // Another key, or none any more.
    for (const k of [randomBytes(32), undefined]) { useAppKey(k); assert.equal(await enter(one), 400); assert.equal((await req(`/admin/set/${link}`)).status, 404); assert.equal(openApp(one.u.id, good), undefined) }
    const log = said.join('\n'); assert.match(log, /can't be opened/); for (const s of [old.key, one.key, two.key, good, rest]) assert.ok(!log.includes(s))
    // The way back with a new key: a new link, a new password and a new app.
    useAppKey(randomBytes(32)); const again = await L.newLink(db, one.u.id), fresh = (await L.findLink(db, again)).app_secret
    assert.equal((await req(`/admin/set/${again}`, { form: { password: PASSWORD, again: PASSWORD, code: now(fresh) } })).status, 200); assert.equal(await enter({ u: one.u, key: fresh }), 303)
  } finally { useAppKey(); console.error = error }
})

test('an admin does not sign in on a counter that others share', async () => {
  const { u, key } = await admin('Counter admin'), at = (cookie?: string) => login({ phone: u.phone, code: now(key), cookie })
  assert.match(await (await req('/admin/login', { cookie: 'counter=2' })).text(), /a front desk that others use/)
  const no = await at('counter=2'); assert.equal(no.status, 403); assert.match(await no.text(), /a front desk that others use/); assert.equal(cookies(no), '')
  // A cashier's own phone is no shared counter.
  const yes = await at('counter=1'); assert.equal(yes.status, 303); assert.notEqual(cookies(yes), '')
})
