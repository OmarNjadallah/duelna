/** Public courts: found by everybody, reserved by nobody. And a game there from the first person to what the others say. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { ahead, count, gain, parse, stake } from '../public/score.js'
import * as D from '../src/core/duels.ts'
import * as M from '../src/core/matches.ts'
import * as P from '../src/core/play.ts'
import * as G from '../src/core/public.ts'
import { deleteAccount } from '../src/core/account.ts'
import type { City, User } from '../src/core/base.ts'
import { setLevel, startSession } from '../src/core/users.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { amman, code, freshDb, person, tomorrow } from './helpers.ts'

let db: Db, city: City
const PLACES = [{ id: 'public-park-field', name: 'Park field', status: 'shown', courts: [{ sport: 'football', count: 2 }, { sport: 'basketball', count: 1 }], lat: 31.98, lng: 35.9, how_to_play: 'book_first', area: 'Park', hours: { summer: '08:00-22:00', winter: '08:00-21:00', closed: 'Monday', as_of: '2022-11-01' }, family_rules: 'Families only on Thursday and Friday', fee: { text: 'free' } }, { id: 'public-old-court', name: 'Old court', status: 'likely', courts: [{ sport: 'padel', count: 1 }] }, { id: 'public-an-outline', name: 'Outline', status: 'unsettled', courts: [{ sport: 'padel', count: 1 }] }]
const FILE = { places: PLACES, city_booking: { url: 'https://example.org/book', phone: '117180' } }
before(async () => { db = await freshDb(); city = await amman(db); await G.importPublic(db, FILE) })
after(() => db.close())
const crew = async (n: number, sport = 'soccer', level = 3) => { const us = await Promise.all(Array.from({ length: n }, (_, i) => person(db, `P${i}`))); for (const u of us) await setLevel(db, u.id, sport, level); return us }
const open = async (us: User[], o: Record<string, unknown> = {}) => { const g = await D.createDuel(db, us[0]!, city, { public: 'park-field', sport: 'soccer', date: tomorrow(), start_min: 1200, spots: us.length, ...o }); for (const u of us.slice(1)) assert.equal(await M.join(db, u, g), 'in'); return g }
const now = (g: number) => db.all(`update matches set starts_at=now() - interval '1 minute' where id=$1`, [g])
const sides = async (g: number) => new Map((await db.all(`select user_id, side from match_players where match_id=$1 and state='in'`, [g])).map((r) => [r.user_id as number, r.side as P.Side]))
const mu = async (u: User, sport = 'soccer') => (await P.rating(db, u.id, sport, (await P.season(db)).id)).mu

test('scores are counted as each sport counts them', () => {
  const play = (sport: string, log: string) => count(sport, log)
  assert.deepEqual([play('soccer', 'aab').text, play('soccer', 'aab').winner, play('soccer', '').winner, play('basketball', 'cfa').text], ['2-1', 'a', 'draw', '3-3'])
  assert.deepEqual(play('padel', 'aab').big, ['30', '15'])
  assert.deepEqual(play('padel', 'aaabbba').sets, [[1, 0]], 'at 40 all the next point wins')
  assert.deepEqual([play('tennis', 'aaabbba').big, play('tennis', 'aaabbbaa').sets], [['Ad', '40'], [[1, 0]]])
  const game = 'aaaa', set = game.repeat(6)
  assert.deepEqual([play('padel', set + set).text, play('padel', set + set).over, play('padel', set + set + 'b').text], ['6-0, 6-0', true, '6-0, 6-0'])
  const six = (game + 'bbbb').repeat(6)
  assert.deepEqual([play('padel', six + 'aab').big, play('padel', six + 'a'.repeat(7)).text], [['2', '1'], '7-6'])
  assert.deepEqual([play('padel', set + 'bbbb'.repeat(3)).text, play('padel', set + 'bbbb'.repeat(3)).winner], ['6-0, 0-3', 'a'])
  assert.equal(play('pickleball', 'a'.repeat(10) + 'b'.repeat(10) + 'ab').sets.length, 1)
  assert.equal(play('pickleball', 'a'.repeat(22)).over, true)
})
test('the counter says what the next point is worth and what the last one brought', () => {
  const game = 'aaaa', set = game.repeat(6)
  assert.deepEqual([stake('padel', 'aaabbb'), stake('padel', 'aaabb'), stake('tennis', 'aaabbb')], [{ a: 'golden', b: 'golden' }, { a: '', b: '' }, { a: '', b: '' }])
  assert.deepEqual([stake('padel', set.slice(1)), stake('padel', set + set.slice(1)), stake('soccer', 'a'), stake('padel', set + set)].map((k) => k.a), ['set', 'match', '', ''])
  assert.deepEqual(stake('volleyball', 'a'.repeat(24) + 'b'.repeat(24)), { a: '', b: '' })
  assert.deepEqual(['a', 'aaa', 'aaaa', set, set + set, set + set + 'a', ''].map((l) => gain('padel', l)?.what), ['+15', '+10', 'game', 'set', 'set', undefined, undefined])
  assert.deepEqual([gain('basketball', 'af'), gain('volleyball', 'b')], [{ side: 'b', what: '+3' }, { side: 'b', what: '+1' }])
  assert.deepEqual([ahead(count('padel', set.replaceAll('a', 'b') + 'a')), ahead(count('soccer', 'aab'))], ['6-0', '2-1'])
  assert.deepEqual([parse('6-0, 3-6, 6-4', 'a'), parse('6-4 6-3', 'a'), parse('6-0, 0-3', 'a'), parse('2-2', 'draw')], [[[6, 0], [3, 6], [6, 4]], [[6, 4], [6, 3]], [[6, 0], [0, 3]], [[2, 2]]])
  // Written the other way round, or in words: shown as it was written, never as the wrong side's sets.
  assert.deepEqual([parse('6-4 6-3', 'b'), parse('we won', 'a'), parse('', 'a')], [undefined, undefined, undefined])
})
test('the rank after a game: five games to a rank, then what each one moved, and nothing for a friendly', async () => {
  const us = await crew(8), me = us[0]!, seen: Awaited<ReturnType<typeof P.climb>>[] = [], ids: number[] = []
  for (let i = 0; i < 6; i++) { const g = await open([me, us[1 + i]!]); await now(g); await D.kickOff(db, me, g, []); await D.finish(db, me, g, (await sides(g)).get(me.id)!.repeat(2)); await D.answer(db, us[1 + i]!, g, true); ids.push(g); seen.push(await P.climb(db, g, me.id)) }
  assert.deepEqual(seen.slice(0, 4).map((k) => [k!.nth, k!.left, k!.tier]), [[1, 4, undefined], [2, 3, undefined], [3, 2, undefined], [4, 1, undefined]])
  const [first, then] = seen.slice(4), badge = (await P.badges(db, me.id))[0]!
  assert.deepEqual([first!.up, first!.moved], [true, undefined], 'the fifth game gives the rank')
  assert.deepEqual([then!.points, then!.tier, then!.division], [badge.points, badge.tier, badge.division])
  assert.equal(then!.moved, then!.points! - first!.points!)
  assert.deepEqual(P.tier(then!.points! + then!.next!.by).name, then!.next!.name)
  assert.equal((await P.climb(db, ids[0]!, me.id))!.nth, 1, 'an old game keeps what it was')
  assert.deepEqual([P.nextStep(1000)!.by, P.nextStep(1199)!.name, P.nextStep(2100)], [67, 'silver', undefined])
  const f = await open([me, us[1]!, us[2]!], { spots: 3 }); await now(f); await D.kickOff(db, me, f, []); await D.finish(db, me, f, 'a')
  const s = await sides(f); await D.answer(db, us.find((u) => s.has(u.id) && s.get(u.id) !== s.get(me.id))!, f, true)
  assert.equal(await P.climb(db, f, me.id), undefined)
  const BASE = 'http://play.example', app = buildApp({ db, env: 'dev', signIn: 'invite', samples: false, players: false, duels: true, baseUrl: BASE, adminPhones: [] }), session = await startSession(db, me.id)
  for (const lang of ['en', 'ar']) for (const g of [ids[0], ids[5], f]) { const r = await app.request(`${BASE}/duels/${g}`, { headers: { cookie: `session=${session}; lang=${lang}` } }), page = await r.text(); assert.equal(r.status, 200); assert.match(page, /<table class="tv/); assert.doesNotMatch(page, />\s*du_[a-z]/) }
})
test('a public court is listed with the next game that needs people, and leaves the list with the file', async () => {
  const [a, b] = await crew(2), g = await D.createDuel(db, a!, city, { public: 'park-field', sport: 'soccer', date: tomorrow(), start_min: 1140, spots: 10 })
  await M.join(db, b!, g)
  const p = await G.publicCourt(db, 'park-field')
  assert.deepEqual([p.games, p.next_id, p.next_in, p.next_spots, p.sports], [1, g, 2, 10, ['soccer', 'basketball']])
  const { match } = await M.getMatch(db, g)
  assert.deepEqual([match.public_slug, match.mode, match.place_slug, match.slug], ['park-field', 'ranked', null, null])
  assert.equal(await code(D.createDuel(db, a!, city, { public: 'park-field', sport: 'padel', date: tomorrow(), start_min: 1140, spots: 4 })), 'err_sport')
  assert.equal(await code(D.createDuel(db, a!, city, { public: 'nowhere', sport: 'padel', date: tomorrow(), start_min: 1140, spots: 4 })), 'err_not_found')
  await M.cancelMatch(db, a!, g)
  await G.importPublic(db, { places: PLACES.slice(0, 1) })
  assert.equal(await code(G.publicCourt(db, 'old-court')), 'err_not_found')
  await G.importPublic(db, FILE)
  const all = await G.publicCourts(db, city.id), park = all.find((p) => p.slug === 'park-field')!
  assert.deepEqual(all.map((p) => [p.slug, p.open]), [['park-field', 'book'], ['old-court', 'ask']], 'an outline on a map is not proof of a public court')
  assert.deepEqual([park.courts, park.facts], [3, { free: true, hours: { from: 480, to: 1320, winter: 1260, off: 1, as_of: '2022-11-01' }, families: 'weekend', book: { url: 'https://example.org/book', phone: '117180' } }])
})
test('whoever came plays: sides are even again, a late one comes back, and one person counts', async () => {
  const us = await crew(6), g = await open(us, { spots: 8 })
  assert.equal(await code(D.kickOff(db, us[0]!, g, [])), 'du_early')
  await now(g)
  assert.equal(await code(D.kickOff(db, await person(db), g, [])), 'err_not_in_match')
  await D.kickOff(db, us[1]!, g, [us[0]!.id, us[5]!.id, us[1]!.id])
  let s = await sides(g)
  assert.deepEqual([s.size, [...s.values()].filter((k) => k === 'a').length], [4, 2])
  await D.iCame(db, us[0]!, g)
  assert.equal((await sides(g)).size, 5)
  assert.equal(await code(D.saveScore(db, us[2]!, g, 'ab')), 'du_other_counts')
  await D.takeOver(db, us[2]!, g); await D.saveScore(db, us[2]!, g, 'ab')
  assert.equal(await code(D.saveScore(db, us[2]!, g, 'abz')), 'err_input')
  assert.equal(await code(D.finish(db, us[2]!, g, '')), 'du_no_score')
  await D.finish(db, us[2]!, g, 'aba')
  // Three against two is a friendly.
  const r = (await P.getResult(db, g))!; s = await sides(g)
  assert.deepEqual([r.winner, r.score, (await M.getMatch(db, g)).match.mode], ['a', '2-1', 'casual'])
  assert.equal(await code(D.finish(db, us[2]!, g, 'aba')), 'err_reported')
})
test('fewer than planned but even still moves ranks', async () => {
  const us = await crew(4), g = await open(us, { spots: 10 }); await now(g)
  await D.kickOff(db, us[0]!, g, []); await D.finish(db, us[0]!, g, 'a')
  const s = await sides(g), other = us.find((u) => s.get(u.id) !== s.get(us[0]!.id))!
  await D.answer(db, other, g, true)
  assert.equal((await P.getResult(db, g))!.counted_for_rank, true)
})
test('the questions: about others only, the same ones each time, more with more people', async () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => ({ user_id: i + 1, name: `P${i}`, side: (i % 2 ? 'b' : 'a') as P.Side }))
  assert.deepEqual([2, 4, 8, 10].map((n) => D.pairsFor(1, 1, names(n)).length), [0, 2, 3, 4])
  for (const n of [4, 10]) for (let v = 1; v <= n; v++) { const p = D.pairsFor(7, v, names(n)); assert.ok(p.every(([a, b]) => a.user_id < b.user_id && a.user_id !== v && b.user_id !== v)); assert.deepEqual(p, D.pairsFor(7, v, names(n))) }
  assert.ok(D.pairsFor(7, 3, names(10)).slice(0, 2).every(([a, b]) => a.side === b.side))
})
test('what people say counts once, together, after the score is confirmed, and only by a little', async () => {
  const us = await crew(6), star = us[3]!, g = await open(us); await now(g)
  await D.kickOff(db, us[0]!, g, [])
  assert.equal(await D.asksFor(db, g, us[0]!.id), undefined, 'nothing to ask before there is a score')
  await D.finish(db, us[0]!, g, 'ab')
  const tell = async (u: User) => { const asks = (await D.asksFor(db, g, u.id))!; await D.say(db, u, g, { again: true, better: Object.fromEntries(asks.map((k) => [`${k.a}-${k.b}`, k.a === star.id ? 'a' : k.b === star.id ? 'b' : 'same'])) }) }
  assert.equal(await code(D.say(db, us[0]!, g, { better: { [`${us[0]!.id}-${us[1]!.id}`]: 'a' } })), 'err_input', 'nobody speaks about themselves')
  for (const u of us.slice(0, 5)) await tell(u)
  assert.equal(await code(tell(us[0]!)) === 'ok', false)
  const s = await sides(g); await D.answer(db, us.find((u) => s.get(u.id) !== s.get(us[0]!.id))!, g, true)
  const before = await mu(star)
  await tell(us[5]!)
  const after = await mu(star)
  assert.ok(after > before && after - before <= D.MOST + 1e-9, `${before} to ${after}`)
  assert.equal(await D.asksFor(db, g, us[0]!.id), undefined)
  assert.equal(await db.tx((q) => D.countVotes(q, g, true)), false, 'never twice')
})
test('answers of a game whose time is over count without the missing ones, and a leaver takes theirs along', async () => {
  const us = await crew(4), g = await open(us); await now(g)
  await D.kickOff(db, us[0]!, g, []); await D.finish(db, us[0]!, g, 'a')
  const s = await sides(g); await D.answer(db, us.find((u) => s.get(u.id) !== s.get(us[0]!.id))!, g, true)
  const asks = (await D.asksFor(db, g, us[1]!.id))!
  await D.say(db, us[1]!, g, { again: false, better: { [`${asks[0]!.a}-${asks[0]!.b}`]: 'a' } })
  assert.equal(await D.countLate(db), 0)
  await db.all(`update results set created_at=now() - interval '3 days' where match_id=$1`, [g])
  assert.equal(await D.countLate(db), 1)
  await deleteAccount(db, us[1]!)
  assert.equal((await db.one(`select count(*)::int n from peer_votes where voter_id=$1`, [us[1]!.id]))!.n, 0)
})
test('the pages: out of sight where it is switched off, and a late arrival is never marked as missing', async () => {
  const BASE = 'http://play.example', make = (duels: boolean) => buildApp({ db, env: 'dev', signIn: 'invite', samples: false, players: false, duels, baseUrl: BASE, adminPhones: [] }), on = make(true), off = make(false)
  const paths = ['/duels', '/public/park-field', '/public/park-field?card=1', '/score', '/score?sport=padel']
  for (const p of paths) {
    assert.equal((await off.request(BASE + p)).status, 404, `${p} is off`)
    for (const lang of ['en', 'ar']) { const r = await on.request(BASE + p, { headers: { cookie: `lang=${lang}` } }); assert.equal(r.status, 200, p); assert.doesNotMatch(await r.text(), />\s*du_[a-z]/, `${p} has a word nobody wrote in ${lang}`) }
  }
  const map = async (site: typeof on) => (await (await site.request(`${BASE}/venues`)).text()).includes('"publics":[')
  assert.deepEqual([await map(on), await map(off)], [true, false])
  const us = await crew(4), g = await open(us, { spots: 4 }), cookie = `session=${await startSession(db, us[0]!.id)}`
  await now(g)
  const page = await (await on.request(`${BASE}/duels/${g}`, { headers: { cookie } })).text()
  assert.match(page, /name="seen"/)
  const start = new URLSearchParams([['seen', String(us[1]!.id)], ['here', String(us[1]!.id)], ['seen', String(us[2]!.id)]])
  assert.equal((await on.request(`${BASE}/duels/${g}/start`, { method: 'POST', body: start, headers: { cookie, origin: BASE } })).status, 303)
  assert.deepEqual([...(await sides(g)).keys()].sort((a, b) => a - b), [us[0]!.id, us[1]!.id, us[3]!.id].sort((a, b) => a - b), 'the third was seen and unticked, the fourth joined later')
})
test('somebody new joins or posts in one go, with their name on the same page, and what they chose survives signing in', async () => {
  const BASE = 'http://play.example', app = buildApp({ db, env: 'dev', signIn: 'invite', samples: false, players: false, duels: true, baseUrl: BASE, adminPhones: [] })
  const send = (path: string, form: Record<string, string>, cookie = '') => app.request(BASE + path, { method: 'POST', body: new URLSearchParams(form), headers: { cookie, origin: BASE } })
  const out = await send('/public/park-field/games', { sport: 'soccer', date: tomorrow(), time: '18:30', spots: '12', already: '3' }), next = new URL(out.headers.get('location')!, BASE).searchParams.get('next')!
  assert.equal(next, `/public/park-field?sport=soccer&date=${tomorrow()}&time=18%3A30&spots=12&already=3#new`)
  const page = await (await app.request(BASE + next)).text()
  assert.match(page, new RegExp(`value="${tomorrow()}" checked`)); assert.match(page, /value="18:30"/); assert.match(page, /name="already"[^>]*value="3"[^>]*checked/)
  const g = await open(await crew(2), { spots: 4 }), fresh = await person(db, ''), cookie = `session=${await startSession(db, fresh.id)}`
  assert.match(await (await app.request(`${BASE}/duels/${g}`, { headers: { cookie } })).text(), /name="name"/)
  await send(`/duels/${g}/join`, { name: 'Rami', level: '3' }, cookie)
  assert.equal((await sides(g)).size, 2, 'not without agreeing to how details are used')
  assert.equal((await send(`/duels/${g}/join`, { name: 'Rami', level: '3', agree: '1' }, cookie)).status, 303)
  assert.ok((await sides(g)).has(fresh.id))
})
test('a game that starts early keeps the time people agreed on', async () => {
  const us = await crew(4), g = await open(us, { spots: 4 })
  const plan = (await db.one(`update matches set starts_at=date_trunc('minute', now()) + interval '40 minutes' where id=$1 returning starts_at`, [g]))!.starts_at as Date
  await D.kickOff(db, us[0]!, g, [])
  const { match } = await M.getMatch(db, g, us[0]!)
  assert.equal(+match.planned_at!, +plan); assert.ok(match.starts_at <= new Date())
})
