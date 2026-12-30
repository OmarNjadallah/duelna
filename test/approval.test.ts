/** Women-only games, removing and blocking, and changing the answer those games rest on. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { User } from '../src/core/base.ts'
import type { Db } from '../src/db.ts'
import * as K from '../src/core/cups.ts'
import * as M from '../src/core/matches.ts'
import * as U from '../src/core/users.ts'
import { enqueue } from '../src/core/queue.ts'
import { tools } from '../src/mcp.ts'
import { buildApp } from '../src/server.ts'
import { addDays, today, type City } from '../src/core/base.ts'
import { TZ, amman, code, freshDb, person, tomorrow } from './helpers.ts'

let db: Db, city: City
before(async () => { db = await freshDb(); city = await amman(db) })
after(() => db.close())
const woman = (name: string) => person(db, name, { gender: 'woman' })
const game = (host: User, over = {}) => M.createMatch(db, host, city, { sport: 'padel', date: tomorrow(), start_min: 1200, spots: 3, who: 'women', ...over })
const sees = async (g: number, viewer: User, other: User) => { const d = await M.getMatch(db, g, viewer); return !!(d.players.find((p) => p.id === other.id)?.phone ?? d.captains.find((c) => c.id === other.id)?.phone) }
const kinds = async (u: User) => (await db.all(`select kind from alerts where user_id=$1 order by id`, [u.id])).map((a) => a.kind)

test('the host of a women-only game lets each player in, and no number shows before that', async () => {
  const [host, ann, bea, cat, dee] = await Promise.all(['Host', 'Ann', 'Bea', 'Cat', 'Dee'].map(woman)) as [User, User, User, User, User]
  const g = await game(host)
  assert.equal(await M.join(db, ann, g, 3), 'asking')
  assert.equal(await M.join(db, ann, g, 3), 'asking')
  assert.deepEqual([await sees(g, host, ann), await sees(g, ann, host), (await M.getMatch(db, g)).match.joined, (await M.getMatch(db, g, bea)).players.length], [false, false, 1, 1])
  assert.deepEqual(await kinds(host), ['asking'])
  // The same through an assistant.
  const tool = (name: string) => tools(db, 'https://x.example').find((t) => t.name === name)!
  assert.ok(!JSON.stringify([await tool('game_details').run({ game_id: g }, host, city), await tool('game_details').run({ game_id: g }, ann, city)]).includes(ann.phone))
  assert.equal(await code(M.letIn(db, ann, g, ann.id, true)), 'err_forbidden')
  await M.letIn(db, host, g, ann.id, true)
  assert.deepEqual([await sees(g, host, ann), await sees(g, ann, host), await kinds(ann)], [true, true, ['let_in']])
  // The last place goes to one of two, and the other one waits.
  for (const u of [bea, cat]) await M.join(db, u, g, 3)
  await M.letIn(db, host, g, bea.id, true); await M.letIn(db, host, g, cat.id, true)
  assert.deepEqual((await M.getMatch(db, g, host)).players.map((p) => p.state), ['in', 'in', 'in', 'waiting'])
  await M.removePlayer(db, host, g, ann.id)
  assert.deepEqual([await sees(g, host, cat), await sees(g, cat, host), await sees(g, ann, host), await code(M.join(db, ann, g, 3))], [true, true, false, 'err_not_welcome'])
  await M.join(db, dee, g, 3); await M.letIn(db, host, g, dee.id, false)
  assert.deepEqual([await code(M.join(db, dee, g, 3)), await kinds(dee)], ['err_not_welcome', ['not_in']])
  await M.allowBack(db, host, g, dee.id)
  assert.equal(await M.join(db, dee, g, 3), 'asking')
  await M.cancelMatch(db, host, g)
  assert.equal((await kinds(dee)).at(-1), 'off')
})

test('quick match does not skip the host, and somebody the host invited needs no second yes', async () => {
  const [a, b, c] = [await woman('Q1'), await woman('Q2'), await woman('Q3')], day = addDays(today(TZ), 4)
  await enqueue(db, a, city, { sport: 'tennis', day, from_min: 1080, to_min: 1260, level: 3, who: 'women' })
  const g = (await enqueue(db, b, city, { sport: 'tennis', day, from_min: 1080, to_min: 1260, level: 3 }))!
  assert.equal(await M.join(db, b, g), 'asking')
  assert.equal(await sees(g, a, b), false)
  const own = await game(a)
  await M.savePost(db, c, city, { sport: 'padel', days: [0, 1, 2, 3, 4, 5, 6], from_min: 0, to_min: 1439, level: 3 })
  await M.invite(db, a, own, c.id)
  assert.equal(await sees(own, a, c), false)
  assert.equal(await M.join(db, c, own), 'in')
})

test('a women-only team challenge waits for the captain who made it', async () => {
  const [a, b, c] = [await woman('T1'), await woman('T2'), await woman('T3')], team = (u: User) => M.createTeam(db, u, city, { name: `Team ${u.name}`, sport: 'padel', level: 3 })
  const [ta, tb, tc] = [await team(a), await team(b), await team(c)], g = await game(a, { kind: 'teams', team_id: ta })
  assert.equal(await M.acceptChallenge(db, b, g, tb), 'asking')
  await M.acceptChallenge(db, c, g, tc)
  assert.deepEqual([(await M.getMatch(db, g)).match.away_team_id, await sees(g, a, b), await sees(g, b, a)], [null, false, false])
  await M.letIn(db, a, g, b.id, true)
  assert.deepEqual([(await M.getMatch(db, g)).match.away_team_id, await sees(g, a, b), await sees(g, b, a), await kinds(c)], [tb, true, true, ['not_in']])
})

test('blocking keeps two people out of each other’s games, now and later', async () => {
  const [host, pest, other] = [await person(db, 'H'), await person(db, 'Pest'), await person(db, 'Other')], open = { who: 'anyone', spots: 4 }
  const [one, theirs] = [await game(host, open), await game(pest, { ...open, sport: 'tennis' })]
  await M.join(db, pest, one, 3); await M.join(db, host, theirs, 3)
  await M.block(db, host, pest.id)
  assert.deepEqual([(await M.getMatch(db, one)).match.joined, (await M.getMatch(db, theirs)).match.joined], [1, 1])
  const later = await game(host, open)
  assert.deepEqual([await code(M.join(db, pest, later, 3)), await code(M.join(db, host, theirs, 3)), await M.join(db, other, later, 3)], ['err_not_welcome', 'err_not_welcome', 'in'])
  await M.savePost(db, pest, city, { sport: 'padel', days: [0, 1, 2, 3, 4, 5, 6], from_min: 0, to_min: 1439, level: 3 })
  assert.equal((await M.suggestPlayers(db, host, later)).some((p) => p.id === pest.id), false)
  assert.equal(await code(M.invite(db, host, later, pest.id)), 'err_not_looking')
  // Quick match passes over the pair and still finds the others.
  const day = addDays(today(TZ), 6), ask = (u: User) => enqueue(db, u, city, { sport: 'squash', day, from_min: 1080, to_min: 1260, level: 3 })
  assert.deepEqual([await ask(host), await ask(pest)], [null, null])
  const g = (await ask(other))!
  assert.ok(g)
  assert.equal((await db.one(`select count(*)::int n from match_players where match_id=$1 and user_id in ($2,$3)`, [g, host.id, pest.id]))!.n, 1)
  await M.unblock(db, host, pest.id)
  assert.equal(await M.join(db, pest, later, 3), 'in')
})

test('blocking a captain ends the team game they agreed on, and the page still opens', async () => {
  const [a, b] = [await person(db, 'Cap A'), await person(db, 'Cap B')], team = (u: User) => M.createTeam(db, u, city, { name: `Club ${u.name}`, sport: 'soccer', level: 3 })
  const [ta, tb] = [await team(a), await team(b)], make = () => M.createMatch(db, a, city, { sport: 'soccer', kind: 'teams', team_id: ta, date: tomorrow(), start_min: 1200, spots: 10 })
  const [coming, old] = [await make(), await make()]
  for (const g of [coming, old]) await M.acceptChallenge(db, b, g, tb)
  await db.all(`update matches set starts_at = now() - interval '2 days' where id=$1`, [old])
  await M.block(db, a, b.id)
  assert.equal((await M.getMatch(db, coming)).match.away_team_id, null)
  assert.equal(await code(M.acceptChallenge(db, b, coming, tb)), 'err_not_welcome')
  assert.equal(await sees(old, a, b), false)
  const app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] })
  for (const u of [a, b]) for (const g of [coming, old]) assert.equal((await app.request(`https://p.example/games/${g}`, { headers: { cookie: `session=${await U.startSession(db, u.id)}` } })).status, 200)
})

test('an approved change ends the women-only games, teams and numbers that rested on the old answer', async () => {
  const [x, y, z, admin] = [await woman('X'), await woman('Y'), await woman('Z'), await person(db, 'Boss 2', { is_admin: true })], team = (u: User) => M.createTeam(db, u, city, { name: `Side ${u.name}`, sport: 'padel', level: 3 })
  const [own, theirs, played] = [await game(x), await game(y), await game(x)], [tx, ty, tz] = [await team(x), await team(y), await team(z)], duel = await game(y, { kind: 'teams', team_id: ty })
  for (const g of [own, played]) { await M.join(db, y, g, 3); await M.letIn(db, x, g, y.id, true) }
  await M.join(db, x, theirs, 3); await M.letIn(db, y, theirs, x.id, true)
  await M.acceptChallenge(db, x, duel, tx); await M.letIn(db, y, duel, x.id, true)
  await db.all(`update matches set starts_at = now() - interval '2 days' where id=$1`, [played])
  const cup = await K.createCup(db, z, city, { name: 'Cup', sport: 'padel', size: 4, who: 'women', date: tomorrow(), start_min: 1200 })
  await K.enterCup(db, x, cup, tx); await K.acceptTeam(db, z, cup, tx, true)
  await db.all(`update users set gender_set=true where id=$1`, [x.id])
  await U.saveProfile(db, x, { name: 'Xena', gender: 'man' })
  await U.decideGender(db, admin, x.id, true)
  const now = (await U.userById(db, x.id))!, m = async (g: number) => (await M.getMatch(db, g)).match
  assert.deepEqual([(await m(own)).status, (await m(theirs)).joined, (await m(duel)).away_team_id, (await K.getCup(db, cup)).teams.length], ['cancelled', 1, null, 0])
  assert.deepEqual([await sees(own, now, y), await sees(played, now, y)], [false, false])
  await U.saveProfile(db, now, { name: 'Xena', gender: '' })
  const blank = (await U.userById(db, x.id))!
  assert.deepEqual([blank.gender ?? '', await sees(played, blank, y)], ['', false])
})

test('the organiser of a women-only tournament accepts each team before the draw', async () => {
  const host = await person(db, 'Org'), caps = await Promise.all(['C1', 'C2', 'C3', 'C4', 'C5'].map(woman)), teams = await Promise.all(caps.map((u) => M.createTeam(db, u, city, { name: `Five ${u.name}`, sport: 'padel', level: 3 })))
  const cup = await K.createCup(db, host, city, { name: 'Ladies', sport: 'padel', size: 4, who: 'women', date: tomorrow(), start_min: 1200 }), seen = async (u?: User) => { const d = await K.getCup(db, cup, u); return [d.teams.length, d.asking.length] }
  for (const [i, u] of caps.entries()) assert.equal(await K.enterCup(db, u, cup, teams[i]!), 'asking')
  assert.deepEqual([await seen(host), await seen(caps[0]), await seen()], [[0, 5], [0, 1], [0, 0]])
  assert.equal(await code(K.drawCup(db, host, cup)), 'err_cup_few')
  assert.equal(await code(K.acceptTeam(db, caps[0]!, cup, teams[0]!, true)), 'err_forbidden')
  for (const t of teams.slice(0, 3)) await K.acceptTeam(db, host, cup, t, true)
  await K.acceptTeam(db, host, cup, teams[3]!, false)
  assert.equal(await code(K.enterCup(db, caps[3]!, cup, teams[3]!)), 'err_not_welcome')
  await K.drawCup(db, host, cup)
  const d = await K.getCup(db, cup, host), playing = new Set(d.games.flatMap((g) => [g.team_a, g.team_b]).filter(Boolean))
  assert.deepEqual([playing.size, playing.has(teams[4]!), d.asking.length, (await kinds(caps[4]!)).at(-1)], [3, false, 0, 'cup_no'])
})

test('the first answer is free, a later one waits for an admin', async () => {
  const man = await person(db, 'Man'), admin = await person(db, 'Boss', { is_admin: true }), now = async () => (await U.userById(db, man.id))!
  assert.deepEqual(await U.saveProfile(db, man, { name: 'Man', gender: 'man' }), { asked: false })
  assert.deepEqual(await U.saveProfile(db, await now(), { name: 'Man', gender: 'woman' }), { asked: true })
  assert.equal((await now()).gender, 'man')
  // Going through "rather not say" does not get around it.
  assert.deepEqual(await U.saveProfile(db, await now(), { name: 'Man', gender: '' }), { asked: false })
  assert.equal((await now()).gender, null)
  assert.deepEqual(await U.saveProfile(db, await now(), { name: 'Man', gender: 'woman' }), { asked: true })
  assert.equal(await code(U.decideGender(db, man, man.id, true)), 'err_forbidden')
  await U.decideGender(db, admin, man.id, false)
  assert.equal((await now()).gender, null)
  await U.saveProfile(db, await now(), { name: 'Man', gender: 'woman' })
  await U.decideGender(db, admin, man.id, true)
  assert.equal((await now()).gender, 'woman')
})

test('the pages: asking, answering, removing with a block, and undoing it', async () => {
  const app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] })
  const as = async (u: User) => { const cookie = `session=${await U.startSession(db, u.id)}`; return (path: string, form?: Record<string, string>) => app.request(`https://p.example${path}`, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie, ...(form && { origin: 'https://p.example' }) } }) }
  const [h, p] = [await woman('Hana'), await woman('Pia')], [host, player] = [await as(h), await as(p)], g = await game(h)
  assert.match(await (await player(`/games/${g}`)).text(), /Ask to join/)
  await player(`/games/${g}/join`, { level: '3' })
  assert.match(await (await player(`/games/${g}`)).text(), /has not answered yet/)
  const page = await (await host(`/games/${g}`)).text()
  assert.ok(/Who can play\?[\s\S]*Pia/.test(page) && !page.includes(p.phone))
  await host(`/games/${g}/answer-player`, { player: String(p.id), ok: '1' })
  assert.ok((await (await host(`/games/${g}`)).text()).includes(p.phone))
  await host(`/games/${g}/remove`, { player: String(p.id), block: '1' })
  assert.match(await (await host(`/games/${g}`)).text(), /Removed from this game[\s\S]*Pia/)
  assert.match(await (await host('/me/profile')).text(), /People you blocked[\s\S]*Pia/)
  await host(`/u/${p.id}/block`, { off: '1' })
  assert.doesNotMatch(await (await host('/me/profile')).text(), /People you blocked/)
})
