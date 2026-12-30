import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { deleteAccount } from '../src/core/account.ts'
import { addTester } from '../src/core/testers.ts'
import { startSession, userById } from '../src/core/users.ts'
import { ACTIONS, forgetOld, sendOutside, stats, track, usageLines, usageLog } from '../src/core/usage.ts'
import { buildApp } from '../src/server.ts'
import { adminCookie, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'http://localhost:3000'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, signIn: 'demo', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const events = () => db.all(`select user_id, kind, name, props from events order by id`)
const req = async (path: string, u?: { id: number }, form?: Record<string, string>, headers = {}) =>
  app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { ...(u ? { cookie: `session=${await startSession(db, u.id)}` } : {}), ...(form ? { origin: BASE } : {}), ...headers } })

test('pages, buttons and problems are counted, and nothing personal is kept', async () => {
  const host = await person(db, 'Host'), guest = await person(db, 'Guest')
  await req('/')
  await req('/', undefined, undefined, { 'sec-purpose': 'prefetch' })
  const r = await req('/games', host, { sport: 'padel', kind: 'players', mode: 'casual', date: tomorrow(), time: '20:00', minutes: '90', spots: '4', guests: '0', level_min: '1', level_max: '5', who: 'anyone', note: 'call me on 0791112223', place: 'My street' })
  const game = /\/games\/(\d+)/.exec(r.headers.get('location')!)![1]!
  await req(`/games/${game}/join`, guest, {})
  await req(`/games/${game}/join`, guest, { level: '3' })
  const seen = await events()
  assert.deepEqual(seen.map((e) => [e.kind, e.name, e.user_id]), [['page', 'play', null], ['action', 'post_game', host.id], ['problem', 'join_game', guest.id], ['action', 'join_game', guest.id]])
  assert.equal(seen[1]!.props.sport, 'padel')
  assert.equal(seen[2]!.props.reason, 'err_level_needed')
  assert.doesNotMatch(JSON.stringify(seen), /0791112223|street/)
})

test('how fast new people get a game, and who comes back, without admins and made-up people', async () => {
  const quick = await person(db, 'Quick'), slow = await person(db, 'Slow'), boss = await person(db, 'Boss'), fake = await person(db, 'Fake (sample)')
  await db.all(`update users set is_admin=true where id=$1`, [boss.id])
  const before = await stats(db, 7)
  const m = (await db.one(`select id from matches limit 1`))!.id
  await db.all(`update users set created_at=now() - interval '1 hour' where id = any($1::bigint[])`, [[quick.id, slow.id]])
  await db.all(`insert into match_players (match_id, user_id, state, joined_at) values ($1,$2,'in',now() - interval '59 minutes'), ($1,$3,'in',now())`, [m, quick.id, slow.id])
  const s = await stats(db, 7)
  assert.equal(s.funnel.new_people, before.funnel.new_people)
  assert.equal(s.funnel.joined, before.funnel.joined + 2)
  assert.equal(s.fast, before.fast + 1)
  await db.all(`update users set created_at=now() - interval '10 days' where id=$1`, [slow.id])
  await db.all(`insert into visits values ($1, current_date - 8), ($2, current_date)`, [slow.id, fake.id])
  const month = await stats(db, 30)
  assert.deepEqual([month.full_week, month.back_full_week], [1, 1])
  assert.equal(month.days.length, 30)
  assert.equal(month.days.at(-1)!.n + 0, (await stats(db, 7)).days.at(-1)!.n)
  assert.match((await req('/admin/stats', quick)).headers.get('location')!, /^\/admin\/login/)
  for (const lang of ['en', 'ar']) { const page = await (await req('/admin/stats?days=30', boss, undefined, { cookie: `${await adminCookie(db, boss, BASE)}; lang=${lang}` })).text(); assert.match(page, /class="goal"/); assert.doesNotMatch(page, /undefined|NaN|\[object/) }
})

test('events go outside only as codes, once, and are kept back when that fails', async () => {
  const u = await person(db, 'Private Person')
  await track(db, u, 'action', 'find_match', { sport: 'soccer' })
  const bodies: string[] = []
  const answer = (status: number) => (async (_: unknown, i: RequestInit) => { bodies.push(String(i.body)); return new Response('', { status }) }) as unknown as typeof fetch
  await assert.rejects(sendOutside(db, { key: 'k', host: 'https://stats.test', send: answer(500) }))
  const n = await sendOutside(db, { key: 'k', host: 'https://stats.test', send: answer(200) })
  assert.equal(n, (await events()).length)
  assert.equal(await sendOutside(db, { key: 'k', host: 'https://stats.test', send: answer(200) }), 0)
  assert.doesNotMatch(bodies[1]!, /Private|\+962|user_id/)
  const mine = JSON.parse(bodies[1]!).batch.at(-1)
  assert.equal(mine.event, 'action: find_match')
  assert.match(mine.distinct_id, /^[0-9a-f]{32}$/)
})

test('a deleted account takes its events with it, and old ones go', async () => {
  const u = await person(db, 'Leaver')
  await track(db, u, 'page', 'me')
  await deleteAccount(db, (await userById(db, u.id))!)
  assert.equal((await db.one(`select count(*)::int n from events where user_id=$1`, [u.id]))!.n, 0)
  await track(db, undefined, 'page', 'play')
  await db.all(`update events set at=now() - interval '401 days'`)
  await forgetOld(db)
  assert.equal((await events()).length, 0)
})

test('the log line tells testers, admins, robots and visitors apart, and holds nothing personal', async () => {
  await db.all(`delete from events`)
  const club = await liveVenue(db, 'log-club'), boss = await person(db, 'Omar Boss', { is_admin: true }), key = await addTester(db, { name: 'Private Tester', role: 'customer' })
  const site = buildApp({ db, env: 'test', signIn: 'invite', samples: true, players: false, baseUrl: BASE, adminPhones: [] }), get = (path: string, headers = {}, form?: Record<string, string>) => site.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { ...headers, ...(form ? { origin: BASE } : {}) } })
  await get('/venues')
  await get('/b/log-club', { referer: `${BASE}/venues` })
  await get('/venues/log-club/mine')
  await get(`/venues/log-club/times?date=${tomorrow()}`, { referer: `${BASE}/venues` })
  await get(`/venues/log-club/times?date=${tomorrow()}`, { 'x-live': '1' })
  await get('/venues', { cookie: `tester=${key}` })
  await get('/venues', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' })
  await get('/venues', { cookie: await adminCookie(db, boss, BASE) })
  await get('/manage/home', { cookie: `session=${await startSession(db, club.staff.id)}` })
  await get('/desk/connect', {}, { link: 'my secret words 0791112223' })
  const all = await addTester(db, { name: 'Private Tour', role: 'all' })
  await get('/test/step/2', { cookie: `tester=${all}` }, {})
  await get('/test/how', { cookie: `tester=${all}` }, { task: 'book' })
  await get('/test/how', { cookie: `tester=${all}` }, { task: 'my secret words' })
  const line = (await usageLines(db)).at(-1)!, data = JSON.parse(line.slice(6)), has = (who: string, kind: string, name: string) => data.rows.find((r: string[]) => r[0] === who && r[1] === kind && r[2] === name)?.[4]
  assert.deepEqual([has('visitor', 'page', 'venues'), has('visitor', 'page', 'booking_page'), has('visitor', 'action', 'open_courts'), has('visitor', 'action', 'see_day'), has('tester', 'page', 'venues'), has('admin', 'page', 'venues'), has('venue', 'page', 'manage_home')], [1, 1, 1, 1, 1, 1, 1])
  assert.ok(data.rows.some((r: string[]) => r[0] === 'desk' && r[1] === 'problem' && r[2] === 'connect_desk'))
  assert.deepEqual(data.rows.filter((r: string[]) => /^test_(step|how)$/.test(r[2]!) && r[1] === 'action').map((r: string[]) => [r[2], r[3]]).sort(), [['test_how', 'book'], ['test_step', '2']], 'where testers are, and which task they asked help for')
  assert.deepEqual(data.ways, [['visitor', 'venues', 'booking_page', 1]])
  assert.doesNotMatch(line, /Private|Boss|0791112223|secret|log-club|robot/)
  assert.equal((await stats(db, 7)).counts.find((k) => k.kind === 'page' && k.name === 'venues')!.n, 2, 'admins and robots are left out of the numbers')
  const news = usageLog(db)
  assert.equal((await news()).length, 1)
  assert.equal((await news()).length, 0, 'said once')
  await get('/venues')
  assert.equal((await news()).length, 1)
})

test('every button of the front desk is counted, and a page keeps its name on the map', () => {
  const routes = app.routes.filter((r) => r.method === 'POST' && r.path.startsWith('/desk')).map((r) => r.path)
  assert.deepEqual(routes.filter((r) => !ACTIONS[r]), [])
})
