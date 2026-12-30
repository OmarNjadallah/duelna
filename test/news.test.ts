import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import type { City } from '../src/core/base.ts'
import { buildApp } from '../src/server.ts'
import { deleteAccount } from '../src/core/account.ts'
import * as B from '../src/core/bookings.ts'
import * as M from '../src/core/matches.ts'
import * as N from '../src/core/alerts.ts'
import * as P from '../src/core/play.ts'
import * as U from '../src/core/users.ts'
import { alertWords } from '../src/web/alerts.tsx'
import { amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'http://localhost:3000'
let db: Db, city: City, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); city = await amman(db); app = buildApp({ db, signIn: 'demo', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const game = (u: any, o = {}) => M.createMatch(db, u, city, { sport: 'padel', date: tomorrow(), start_min: 1200, spots: 4, ...o } as any)
const kinds = async (u: any) => (await N.listAlerts(db, u)).map((a) => a.kind)
const get = async (path: string, u?: { id: number }, form?: Record<string, string>, headers: Record<string, string> = {}) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, ...(u ? { cookie: `session=${await U.startSession(db, u.id)}` } : {}), ...headers } })

test('people hear about their game, and a deleted name goes from the news', async () => {
  const [h, a, b, c, d] = await Promise.all(['Host', 'Ann', 'Ben', 'Cleo', 'Dan'].map((n) => person(db, n))) as any[]
  const g = await game(h)
  for (const u of [a, b, c, d]) await M.join(db, u, g, 3)
  assert.deepEqual(await kinds(h), ['full', 'joined', 'joined']) // The last one in fills it, which says enough.
  assert.deepEqual(await kinds(a), ['full'])
  await M.leave(db, a, g)
  assert.deepEqual(await kinds(d), ['moved_up'])
  const page = await (await get('/alerts', h)).text()
  assert.match(page, /Ann left your game/)
  // Looking at the page reads nothing. Opening one reads it, and one press reads all.
  const had = await N.unread(db, h); assert.ok(had > 1)
  await get(`/alerts/${/<li id="n(\d+)" class="al new"/.exec(page)![1]!}`, h); assert.equal(await N.unread(db, h), had - 1)
  await get('/alerts/read', h, {}); assert.equal(await N.unread(db, h), 0)
  assert.match(page, /data-news-shut[^>]*>×/) // The page has a way out.
  // An old one still leads to what it is about, behind many newer ones, and never to somebody else's.
  const old = (await N.listAlerts(db, h)).at(-1)!
  await db.all(`insert into alerts (user_id,kind,match_id,vars,read_at) select $1,'joined',$2,'{}',now() from generate_series(1,60)`, [h.id, g])
  assert.equal((await get(`/alerts/${old.id}`, h)).headers.get('location'), `/games/${g}`)
  assert.equal((await get(`/alerts/${old.id}`, b)).headers.get('location'), '/alerts')
  assert.equal((await get(`/alerts/${'9'.repeat(20)}`, b)).status, 404)
  await db.all(`delete from alerts where user_id=$1 and id > $2 and vars='{}'`, [h.id, old.id])
  await deleteAccount(db, a)
  const left = (await N.listAlerts(db, h)).find((x) => x.kind === 'left')!
  assert.equal(alertWords(left, 'en').title, 'A player left your game')
})

test('a full game only moves when every player agrees', async () => {
  const h = await person(db, 'H'), a = await person(db, 'A'), b = await person(db, 'B'), stranger = await person(db, 'S'), g = await game(h)
  assert.equal(await M.changeMatch(db, h, g, { date: tomorrow(), start_min: 1140 }), 'saved') // Nobody else yet.
  await M.join(db, a, g, 3); await M.join(db, b, g, 3)
  const time = async () => +(await M.getMatch(db, g)).match.starts_at, was = await time()
  assert.equal(await M.changeMatch(db, h, g, { date: tomorrow(), start_min: 1260 }), 'asked')
  assert.equal(await code(M.answerChange(db, stranger, g, true)), 'err_not_found')
  await M.answerChange(db, a, g, true)
  assert.equal(await time(), was)
  assert.match(await (await get(`/games/${g}`, b)).text(), /I agree/)
  await M.answerChange(db, b, g, true)
  assert.equal(await time(), was + 2 * 3_600_000)
  await M.changeMatch(db, h, g, { date: tomorrow(), start_min: 1000 })
  await M.answerChange(db, a, g, false)
  assert.equal(await M.pendingChange(db, g), null)
  assert.equal(await time(), was + 2 * 3_600_000)
  // Whoever would not agree can also just leave, and then the rest decide.
  await M.changeMatch(db, h, g, { date: tomorrow(), start_min: 1000 })
  await M.answerChange(db, a, g, true); await M.leave(db, b, g)
  assert.notEqual(await time(), was + 2 * 3_600_000)
  // Naming a first venue changes nothing people agreed to.
  assert.equal(await M.changeMatch(db, h, g, { place: 'Khalda' }), 'saved')
  assert.equal(await code(M.changeMatch(db, a, g, { place: 'x' })), 'err_forbidden')
})

test('a court booked here fixes the time', async () => {
  const { court } = await liveVenue(db, 'news'), h = await person(db, 'H2'), a = await person(db, 'A2'), g = await game(h)
  await M.join(db, a, g, 3)
  const b = await B.book(db, h, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 90, source: 'web' })
  assert.equal(await M.changeMatch(db, h, g, { booking_id: b.id }), 'saved')
  assert.equal((await M.getMatch(db, g)).match.slug, 'news')
  assert.equal(await code(M.changeMatch(db, h, g, { date: tomorrow(), start_min: 1000 })), 'err_booked_here')
  assert.ok((await kinds(a)).includes('moved'))
})

test('reminders go once, and pushes only to phones that asked', async () => {
  const h = await person(db, 'R1'), a = await person(db, 'R2'), g = await game(h)
  await M.join(db, a, g, 3)
  await db.all(`update matches set starts_at=now() + interval '2 hours' where id=$1`, [g])
  await N.remind(db); await N.remind(db)
  assert.equal((await kinds(a)).filter((k) => k === 'soon').length, 1)
  assert.equal(await code(N.addDevice(db, a, { endpoint: 'https://evil.example/x', p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) })), 'err_input')
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc'
  assert.equal((await get('/push', a, { endpoint, p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) })).status, 200)
  const sent: any[] = []
  await N.pushNew(db, alertWords, async (d, body) => { sent.push([d.endpoint, JSON.parse(body)]); return { gone: true } })
  await N.pushNew(db, alertWords, async () => { throw new Error('sent twice') })
  assert.equal(sent.at(-1)[0], endpoint)
  assert.ok(sent.some(([, p]) => p.title === 'Your game starts soon' && p.url === `/games/${g}`))
  assert.equal((await db.all(`select 1 from push_devices`)).length, 0) // A phone that is gone is forgotten.
  assert.ok((await N.pushKeys(db)).publicKey === (await N.pushKeys(db)).publicKey)
})

test('football: a keeper each, and games say when one is missing', async () => {
  const p = await Promise.all(['K1', 'K2', 'F1', 'F2', 'F3', 'F4'].map((n) => person(db, n)))
  const g = await game(p[0], { sport: 'soccer', spots: 6, pos: 'keeper' })
  assert.ok(M.needsKeeper((await M.getMatch(db, g)).match))
  assert.match(await (await get('/?sport=soccer&keeper=1')).text(), new RegExp(`/games/${g}"`))
  await M.join(db, p[1]!, g, 5)
  await M.setPosition(db, p[1]!, g, 'keeper')
  for (const x of p.slice(2)) await M.join(db, x, g, 3, { pos: 'goalpost' })
  const d = await M.getMatch(db, g), side = (n: string) => d.players.find((x) => x.name === n)!.side
  assert.notEqual(side('K1'), side('K2'))
  assert.equal(M.needsKeeper(d.match), false)
  assert.equal(d.players.find((x) => x.name === 'F1')!.pos, null)
  assert.equal(await code(M.setPosition(db, await person(db), g, 'attack')), 'err_not_in_match')
})

test('padel: a level from elsewhere sets ours and the first ranked guess', async () => {
  const u = await person(db, 'Lvl')
  await U.setLevel(db, u.id, 'padel', '', '4,2')
  assert.deepEqual(await U.levels(db, u.id), [{ sport: 'padel', level: 4, outside: 4.2 }])
  assert.ok(Math.abs((await P.rating(db, u.id, 'padel', 0)).mu - 28) < 0.01)
  await U.setLevel(db, u.id, 'padel', 4); assert.equal((await U.levels(db, u.id))[0]!.outside, 4.2)
  await U.setLevel(db, u.id, 'padel', 2); assert.equal((await U.levels(db, u.id))[0]!.outside, null)
  assert.equal(await code(U.setLevel(db, u.id, 'padel', 3, 9)), 'err_outside')
  assert.equal(await code(U.setLevel(db, u.id, 'padel', '', '')), 'err_level_needed')
})

test('a shared link has a picture, and a result card is for its player only', async () => {
  const h = await person(db, 'Pic'), a = await person(db, 'Opp'), g = await game(h, { spots: 2, sport: 'tennis' })
  const html = await (await get(`/games/${g}?l=ar`)).text(), src = /og:image" content="([^"]+)"/.exec(html)![1]!
  assert.match(src, /preview-ar\.png\?v=/); assert.match(html, /og:description" content="باقي مكان واحد/); assert.match(html, /<html lang="en"/)
  const pic = await get(src.slice(BASE.length))
  assert.equal(pic.headers.get('content-type'), 'image/png')
  assert.deepEqual([...new Uint8Array(await pic.arrayBuffer()).slice(1, 4)], [80, 78, 71])
  assert.equal((await get(`/games/${g}/preview-xx.png`)).status, 404)
  await M.join(db, a, g, 3)
  await db.all(`update matches set starts_at=now() - interval '2 hours' where id=$1`, [g])
  await P.report(db, h, g, { winner: 'a', score: '6-4' })
  assert.equal((await get(`/games/${g}/card.png`, h)).status, 404) // Not confirmed yet.
  await P.answer(db, a, g, true)
  assert.equal((await get(`/games/${g}/card.png`, h)).headers.get('content-type'), 'image/png')
  assert.equal((await get(`/games/${g}/card.png`, await person(db, 'Nosy'))).status, 404)
  for (const f of ['/sw.js', '/app.webmanifest', '/icon-192.png']) assert.equal((await get(f)).status, 200)
  assert.equal((await get('/favicon.ico')).headers.get('location'), '/icon-192.png')
})
