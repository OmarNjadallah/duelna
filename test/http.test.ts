import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { createInvite, deleteAccount } from '../src/core/account.ts'
import { startSession, userById } from '../src/core/users.ts'
import { seedDemo } from '../src/seed.ts'
import { safeNext } from '../src/web/app.tsx'
import { adminCookie, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'http://localhost:3000'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, signIn: 'demo', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())

const req = (path: string, o: { cookie?: string; form?: Record<string, string>; origin?: string; headers?: Record<string, string> } = {}) =>
  app.request(BASE + path, {
    method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form),
    headers: { ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.form ? { origin: o.origin ?? BASE } : {}), ...o.headers },
  })
const signedIn = async (u: { id: number }) => `session=${await startSession(db, u.id)}`

test('sign in with a phone, then finish the profile', async () => {
  const html = await (await req('/login', { form: { phone: '0797770001', next: '/players' } })).text()
  const code = /code is (\d{6})/.exec(html)![1]!
  const r = await req('/login/code', { form: { phone: '0797770001', code, next: '/players' } })
  assert.equal(r.status, 303)
  assert.match(r.headers.get('location')!, /^\/me\/profile\?next=%2Fplayers/)
  assert.match(r.headers.get('set-cookie')!, /session=.*HttpOnly.*SameSite=Lax/)
})

test('book on the web, open it as a game, and someone else joins', async () => {
  const { court } = await liveVenue(db, 'web')
  const a = await person(db, 'Ann'), b = await person(db, 'Bob'), ca = await signedIn(a), cb = await signedIn(b)
  const page = await (await req(`/venues/web?date=${tomorrow()}`)).text()
  assert.match(page, /start=1200/)
  const r = await req('/book', { cookie: ca, form: { court: String(court.id), date: tomorrow(), start: '1200', minutes: '90' } })
  const booking = r.headers.get('location')!
  assert.match(booking, /^\/bookings\/\d+$/)
  assert.equal((await req(booking, { cookie: cb })).status, 404)
  const g = await req('/games', { cookie: ca, form: { kind: 'players', booking_id: booking.split('/')[2]!, spots: '4', guests: '0', level_min: '1', level_max: '5', who: 'anyone', share: '11.25' } })
  const game = g.headers.get('location')!
  assert.match(game, /^\/games\/\d+$/)
  await req(`${game}/join`, { cookie: cb, form: { level: '3' } })
  assert.match(await (await req(game, { cookie: cb })).text(), /You are playing/)
  const open = await (await req(game)).text()
  assert.ok(open.includes('Bob') && !open.includes(b.phone) && !open.includes(a.phone))
})

test('forms from other sites are refused, and text is escaped', async () => {
  const u = await person(db, '<script>x</script>'), cookie = await signedIn(u)
  assert.equal((await req('/teams', { cookie, origin: 'https://evil.example', form: { name: 'Bad', sport: 'padel', level: '3' } })).status, 403)
  await req('/teams', { cookie, form: { name: '<img src=x>', sport: 'padel', level: '3' } })
  const html = await (await req('/teams')).text()
  assert.ok(html.includes('&lt;img') && !html.includes('<img src=x>') && !html.includes('<script>x'))
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/a\\b']) assert.equal(safeNext(bad), '/')
})

test('every page loads in both languages', async () => {
  const { staff } = await liveVenue(db, 'pages')
  await db.all(`update users set is_admin=true where id=$1`, [staff.id])
  const cookie = `${await signedIn(staff)}; ${await adminCookie(db, staff, BASE)}`
  for (const lang of ['en', 'ar']) for (const p of ['/', '/venues', '/venues/pages', '/players', '/teams', '/me', '/me/profile', '/games/new', '/manage/pages', '/manage/pages/setup', '/manage/money?venue=pages', '/ranks', `/u/${staff.id}`, '/privacy', '/admin']) {
    const r = await req(p, { cookie: `${cookie}; lang=${lang}` })
    assert.equal(r.status, 200, p)
    const html = await r.text()
    assert.ok(html.includes(`dir="${lang === 'ar' ? 'rtl' : 'ltr'}"`))
    assert.doesNotMatch(html, /undefined|NaN|\[object|>(err|nav|s|t)_\w+</, p)
  }
  assert.equal((await req('/manage/pages', { cookie: await signedIn(await person(db)) })).status, 403)
  assert.equal((await req('/nothing')).status, 404)
})

// ---- Assistants ----
const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url'), callback = 'https://claude.ai/api/mcp/auth_callback'
const token = (form: Record<string, string>) => app.request(`${BASE}/oauth/token`, { method: 'POST', body: new URLSearchParams(form) })
async function connect(cookie: string) {
  const { client_id } = await (await app.request(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [callback, 'http://localhost/callback'] }) })).json() as any
  const q = { client_id, redirect_uri: callback, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc' }
  const page = await (await req(`/oauth/authorize?${new URLSearchParams(q)}`, { cookie })).text()
  assert.ok(page.includes('claude.ai'))
  const back = new URL((await req('/oauth/authorize', { cookie, form: { ...q, ok: '1', level: 'run' } })).headers.get('location')!)
  assert.equal(back.origin + back.pathname, callback)
  assert.equal(back.searchParams.get('state'), 'abc')
  return { client_id, code: back.searchParams.get('code')! }
}
const mcp = async (access?: string) => {
  const c = new Client({ name: 'test', version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    fetch: (async (u: any, i: any) => app.request(u, i)) as any, requestInit: access ? { headers: { authorization: `Bearer ${access}` } } : {},
  }))
  const call = async (name: string, args: Record<string, unknown> = {}) => { const r: any = await c.callTool({ name, arguments: args }); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text) }
  return { c, call }
}

test('an assistant browses freely and has to sign in to act', async () => {
  const { c, call } = await mcp()
  assert.ok((await c.listTools()).tools.length >= 18)
  assert.ok(Array.isArray((await call('search_venues')).venues))
  const r = await app.request(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'my_schedule', arguments: {} } }) })
  assert.equal(r.status, 401)
  assert.match(r.headers.get('www-authenticate')!, /resource_metadata="http:\/\/localhost:3000\/.well-known\/oauth-protected-resource\/mcp"/)
  assert.equal(((await (await req('/.well-known/oauth-protected-resource/mcp')).json()) as any).resource, `${BASE}/mcp`)
})

test('an assistant books, opens a game, and the web shows it; the venue runs its day', async () => {
  const { staff } = await liveVenue(db, 'bot', false)
  const u = await person(db, 'Asker'), cookie = await signedIn(u)
  const enter = async (ck: string) => { const { client_id, code } = await connect(ck); return ((await (await token({ grant_type: 'authorization_code', client_id, code, redirect_uri: callback, code_verifier: verifier })).json()) as any).access_token }
  const { call } = await mcp(await enter(cookie))
  const free = await call('find_free_courts', { date: tomorrow(), venue: 'bot', after: '20:00' })
  const slot = free.courts[0].free[0]
  assert.deepEqual(slot, { start: '20:00', price: 30 })
  const b = await call('book_court', { court_id: free.courts[0].court_id, date: tomorrow(), start: slot.start, minutes: 60 })
  assert.equal(b.status, 'pending')
  assert.match((await call('book_court', { court_id: free.courts[0].court_id, date: tomorrow(), start: '20:30', minutes: 60 })).error, /taken/)
  const g = await call('create_game', { booking_id: b.booking_id, places: 4 })
  assert.equal(g.free_places, 3)
  assert.equal((await req(new URL(g.link).pathname)).status, 200)
  // Somebody without a venue isn't even offered the venue's tools.
  await assert.rejects(call('venue_day', { venue: 'bot' }), /not found/)
  const desk = await mcp(await enter(await signedIn(staff)))
  assert.equal((await desk.call('venue_day', { venue: 'bot', date: tomorrow() })).waiting_for_answer[0].booking_id, b.booking_id)
  assert.equal((await desk.call('venue_update_booking', { booking_id: b.booking_id, action: 'confirm' })).status, 'confirmed')
  assert.equal((await call('my_schedule')).bookings[0].status, 'confirmed')
})

test('sign-in for assistants: PKCE, one-time codes, rotation and disconnect', async () => {
  const u = await person(db, 'Safe'), cookie = await signedIn(u)
  const a = await connect(cookie)
  const swap = { grant_type: 'authorization_code', client_id: a.client_id, code: a.code, redirect_uri: callback }
  assert.equal(((await (await token({ ...swap, code_verifier: 'wrong' })).json()) as any).error, 'invalid_grant')
  const t1 = await (await token({ ...swap, code_verifier: verifier })).json() as any
  const t2 = await (await token({ grant_type: 'refresh_token', client_id: a.client_id, refresh_token: t1.refresh_token })).json() as any
  assert.ok(t2.access_token)
  // Replaying a spent refresh token ends the connection.
  assert.equal(((await (await token({ grant_type: 'refresh_token', client_id: a.client_id, refresh_token: t1.refresh_token })).json()) as any).error, 'invalid_grant')
  await assert.rejects(mcp(t2.access_token))
  const q = { client_id: a.client_id, redirect_uri: 'https://evil.example/cb', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }
  assert.equal((await req(`/oauth/authorize?${new URLSearchParams(q)}`, { cookie })).status, 404)
  assert.equal((await req(`/oauth/authorize?${new URLSearchParams({ ...q, redirect_uri: 'http://localhost:4242/callback' })}`, { cookie })).status, 200)
})

test('invite links open one account each, never an existing one, and a leaver is forgotten', async () => {
  const admin = await person(db, 'Boss', { is_admin: true }), token = await createInvite(db, 'new', { by: admin, label: 'Zed' })
  const taken = await req(`/join/${token}`, { form: { phone: admin.phone, name: 'Imposter', agree: '1' } })
  assert.equal(taken.headers.get('set-cookie')?.includes('session=') ?? false, false)
  assert.equal((await req(`/join/${token}`, { form: { phone: '0797770099', name: 'Zed Zedson' } })).status, 400, 'nobody joins without agreeing')
  // The admin opens the link they made for Zed: they stay who they are, and the link stays Zed's.
  const boss = await adminCookie(db, admin, BASE), own = await (await req(`/join/${token}`, { cookie: boss })).text()
  assert.ok(own.includes('This link is for Zed') && !own.includes('name="phone"'))
  const kept = await req(`/join/${token}`, { cookie: boss, form: { phone: '0797770098', name: 'Zed Zedson', agree: '1' } })
  assert.ok(!(kept.headers.get('set-cookie') ?? '').includes('session='))
  const r = await req(`/join/${token}`, { form: { phone: '0797770099', name: 'Zed Zedson', agree: '1' } })
  assert.equal((await db.one(`select count(*)::int n from consents k join users u on u.id=k.user_id where u.name='Zed Zedson'`))!.n, 1)
  const cookie = /session=[^;]+/.exec(r.headers.get('set-cookie')!)![0]
  assert.equal((await req('/me', { cookie })).status, 200)
  assert.equal((await req(`/join/${token}`)).status, 404)
  const zed = (await db.one(`select id from users where phone='+962797770099'`))!
  const g = await req('/games', { cookie, form: { kind: 'players', sport: 'padel', date: tomorrow(), time: '20:00', minutes: '90', spots: '4', guests: '0', level: '3', level_min: '1', level_max: '5', who: 'anyone', share: '0' } })
  assert.match(g.headers.get('location')!, /games\/\d+/)
  assert.equal(await code(createInvite(db, 'new', { by: (await userById(db, zed.id))! })), 'err_forbidden')
  await deleteAccount(db, (await userById(db, zed.id))!)
  assert.equal((await req('/me', { cookie })).status, 303)
  const left = JSON.stringify([await db.all(`select * from users where id=$1`, [zed.id]), await db.all(`select * from bookings`)])
  assert.ok(!left.includes('Zedson') && !left.includes('797770099'))
  assert.equal((await db.one(`select status from matches where host_id=$1`, [zed.id]))!.status, 'cancelled')
})

test('the real site never prints codes, and shows no sample sign-in', async () => {
  const live = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
  const r = await live.request(`${BASE}/login`, { method: 'POST', headers: { origin: BASE }, body: new URLSearchParams({ phone: '0797770002' }) })
  assert.doesNotMatch(await r.text(), /\b\d{6}\b/)
  assert.doesNotMatch(await (await live.request(`${BASE}/login`)).text(), /0790000001/)
})

test('the sample people and games seed once, and give the ladder something to show', async () => {
  await seedDemo(db); await seedDemo(db)
  assert.equal((await db.all(`select 1 from venues where is_sample`)).length, 2)
  const lina = (await db.one(`select id from users where phone='+962790000001'`))!, cookie = await signedIn(lina as any)
  for (const p of ['/', '/me', '/ranks', '/venues/sample-racket-club']) assert.doesNotMatch(await (await req(p, { cookie })).text(), /undefined|NaN|\[object/, p)
  assert.ok(await db.one(`select 1 from ratings where user_id=$1`, [lina.id]))
})

test('a player gets a player page, and a venue is kept on its own side', async () => {
  const demo = await freshDb(), site = buildApp({ db: demo, signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [] })
  await seedDemo(demo)
  const as = async (who: string, next: string) => { const r = await site.request(`${BASE}/demo/as`, { method: 'POST', headers: { origin: BASE }, body: new URLSearchParams({ who, next }) }); return { to: r.headers.get('location'), cookie: r.headers.get('set-cookie')!.split(';')[0]! } }
  const page = async (path: string, cookie = '') => (await site.request(BASE + path, { headers: { cookie } })).text()
  const lina = await as('player', '/me')
  assert.equal(lina.to, '/me')
  assert.doesNotMatch(await page('/me', lina.cookie), /href="\/manage/)
  const huda = await as('venue', '/manage')
  assert.equal(huda.to, '/manage')
  const own = await page('/me', huda.cookie)
  assert.match(own, /class="pcard"/)
  assert.doesNotMatch(own, /href="\/manage\/sample/, 'venue tools are not on the player page')
  assert.match(await page('/manage', huda.cookie), /href="\/manage\/sample-racket-club"/)
  assert.match(await page('/login?next=/me'), /class="mine"/)
  const fresh = await as('new', '/me'), again = await as('new', '/me')
  assert.match(fresh.to!, /^\/me\/profile/)
  assert.notEqual(fresh.cookie, again.cookie)
  // The wanderer has no account, and nothing of whoever was here before is left. The pass of a phone stays.
  const gone = await site.request(`${BASE}/demo/as`, { method: 'POST', headers: { origin: BASE, cookie: `${huda.cookie}; lang=ar; look=dark; phone=pass` }, body: new URLSearchParams({ who: 'wanderer' }) }), off = gone.headers.getSetCookie().filter((s) => /Max-Age=0/.test(s))
  assert.equal(gone.headers.get('location'), '/')
  for (const k of ['session', 'known', 'mine', 'side', 'lang', 'look', 'desk', 'mydesk', 'counter', 'asked', 'city']) assert.ok(off.some((s) => s.startsWith(`${k}=`)), k)
  assert.ok(!off.some((s) => s.startsWith('phone=')))
  assert.match((await site.request(`${BASE}/manage`, { headers: { cookie: huda.cookie } })).headers.get('location')!, /^\/login/, 'the account is signed out')
  assert.equal((await app.request(`${BASE}/demo/as`, { method: 'POST', headers: { origin: BASE }, body: new URLSearchParams({ who: 'player' }) })).status, 303, 'without samples it only sends people back')
  assert.equal((await app.request(`${BASE}/demo/as`, { method: 'POST', headers: { origin: BASE }, body: new URLSearchParams({ who: 'player' }) })).headers.get('set-cookie')?.includes('session='), false)
  await demo.close()
})

test('the button at the top changes between light and dark, and the address stays', async () => {
  const { staff } = await liveVenue(db, 'look'), cookie = await signedIn(staff)
  assert.match(await (await req('/manage/look', { cookie })).text(), /href="\/manage\/look\?look=dark"/)
  const r = await req('/manage/look?day=2030-01-01&look=dark', { cookie })
  assert.equal(r.headers.get('location'), '/manage/look?day=2030-01-01'); assert.match(r.headers.get('set-cookie')!, /^look=dark/)
  assert.match(await (await req('/manage/look', { cookie: `${cookie}; look=dark` })).text(), /<html[^>]*data-look="dark"/)
  assert.match(await (await req('/manage/look', { cookie: `${cookie}; look=x"y` })).text(), /<html[^>]*data-look="light"/)
})
