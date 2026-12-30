import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { type City, type User } from '../src/core/base.ts'
import { deleteAccount } from '../src/core/account.ts'
import * as N from '../src/core/alerts.ts'
import * as K from '../src/core/cups.ts'
import * as M from '../src/core/matches.ts'
import * as P from '../src/core/play.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { TZ, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'
import { localTime } from '../src/core/base.ts'

let db: Db, city: City
before(async () => { db = await freshDb(); city = await amman(db) })
after(() => db.close())

const cup = (u: User, o = {}) => K.createCup(db, u, city, { name: 'Test Cup', sport: 'soccer', size: 8, date: tomorrow(), start_min: 1200, minutes: 60, gap: 0, courts: 2, ...o })
async function enter(id: number, n: number) {
  const out: { team: number; captain: User }[] = []
  for (let i = 0; i < n; i++) { const captain = await person(db, `Cap ${i}`), team = await M.createTeam(db, captain, city, { name: `Team ${i}`, sport: 'soccer', level: 3 }); await K.enterCup(db, captain, id, team); out.push({ team, captain }) }
  return out
}
const past = (m: number) => db.all(`update matches set starts_at=now() - interval '2 hours' where id=$1`, [m])

test('the bracket: top two seeds meet last, and nobody faces an empty place twice', () => {
  assert.deepEqual(K.bracket(8), [1, 8, 4, 5, 2, 7, 3, 6])
  for (const n of [4, 8, 16]) { const b = K.bracket(n); assert.deepEqual([...b].sort((x, y) => x - y), Array.from({ length: n }, (_, i) => i + 1)); for (let i = 0; i < n; i += 2) assert.equal(b[i]! + b[i + 1]!, n + 1) }
})

test('six teams play down to a winner, on results both captains confirm', async () => {
  const host = await person(db, 'Organiser'), id = await cup(host), teams = await enter(id, 6), cap = (t: number | null) => teams.find((x) => x.team === t)!.captain
  assert.equal((await N.listAlerts(db, host)).filter((a) => a.kind === 'cup_entry').length, 6)
  assert.equal(await code(K.enterCup(db, teams[0]!.captain, id, teams[0]!.team)), 'err_cup_twice')
  assert.equal(await code(K.drawCup(db, teams[0]!.captain, id)), 'err_forbidden')
  await K.drawCup(db, host, id)
  assert.equal(await code(K.drawCup(db, host, id)), 'err_cup_state')
  let { games } = await K.getCup(db, id)
  const first = games.filter((g) => g.round === 1)
  assert.equal(first.length, 4); assert.equal(first.filter((g) => g.walkover).length, 2); assert.equal(first.filter((g) => g.match_id).length, 2)
  // Two courts: places 1 and 2 at eight, 3 and 4 at nine, and the semi-finals after them.
  for (const g of first) if (g.match_id) assert.equal(localTime(g.starts_at!, TZ), g.slot < 2 ? '20:00' : '21:00')
  const one = first.find((g) => g.match_id)!
  assert.equal((await M.listMatches(db, city)).length, 0) // Cup games are not open to join.
  assert.equal(await code(M.cancelMatch(db, cap(one.team_a), one.match_id!)), 'err_cup_game')
  for (let round = 1; round <= 3; round++) for (const g of (await K.getCup(db, id)).games.filter((x) => x.round === round && x.match_id && !x.winner_id)) {
    if (round === 2) assert.equal(localTime(g.starts_at!, TZ), '22:00')
    await past(g.match_id!)
    assert.equal(await code(P.report(db, cap(g.team_a), g.match_id!, { winner: 'draw' })), 'err_cup_draw')
    await P.report(db, cap(g.team_a), g.match_id!, { winner: 'b', score: '1-2' })
    assert.equal((await K.getCup(db, id)).games.find((x) => x.match_id === g.match_id)!.winner_id, null)
    await P.answer(db, cap(g.team_b), g.match_id!, true)
  }
  const done = await K.getCup(db, id)
  assert.equal(done.cup.status, 'done')
  assert.equal(done.cup.winner_id, done.games.at(-1)!.team_b)
  assert.ok((await N.listAlerts(db, cap(done.cup.winner_id))).some((a) => a.kind === 'cup_won'))
  assert.ok((await N.listAlerts(db, host)).some((a) => a.kind === 'cup_done' && a.vars.who === done.cup.winner))
})

test('no-shows, withdrawals and an organiser or captain who leaves', async () => {
  const host = await person(db, 'Org2'), id = await cup(host, { size: 4, gap: 7 }), teams = await enter(id, 4), cap = (t: number | null) => teams.find((x) => x.team === t)!.captain
  assert.equal(await code(enter(id, 1)), 'err_cup_full')
  await K.drawCup(db, host, id)
  const [a, b] = (await K.getCup(db, id)).games
  assert.equal(await code(K.decide(db, cap(a!.team_a), id, a!.match_id!, a!.team_a!)), 'err_forbidden')
  assert.equal(await code(K.decide(db, host, id, a!.match_id!, b!.team_a!)), 'err_input')
  await K.decide(db, host, id, a!.match_id!, a!.team_a!)
  assert.equal((await M.getMatch(db, a!.match_id!)).match.status, 'cancelled')
  // The one waiting in the final drops out, so whoever wins the other semi-final wins it all.
  await K.withdraw(db, cap(a!.team_a), id, a!.team_a!)
  await deleteAccount(db, cap(b!.team_a))
  const end = await K.getCup(db, id)
  assert.equal(end.cup.status, 'done'); assert.equal(end.cup.winner_id, b!.team_b)

  const next = await cup(host), [t] = await enter(next, 3)
  await K.drawCup(db, host, next)
  await deleteAccount(db, host)
  assert.equal((await K.getCup(db, next)).cup.status, 'cancelled')
  assert.equal((await db.all(`select 1 from matches where cup_id=$1 and status='open'`, [next])).length, 0)
  assert.ok((await N.listAlerts(db, t!.captain)).some((a) => a.kind === 'cup_off'))
})

test('the pages: sign-up, draw and bracket in both languages', async () => {
  const BASE = 'http://localhost:3000', app = buildApp({ db, signIn: 'demo', samples: false, baseUrl: BASE, adminPhones: [] })
  const host = await person(db, 'Webby'), cookie = `session=${await startSession(db, host.id)}`
  const go = (path: string, form?: Record<string, string>, lang = 'en') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie: `${cookie}; lang=${lang}` } })
  assert.equal((await go('/cups/new')).status, 200)
  const made = await go('/cups', { name: '<b>Cup</b>', sport: 'soccer', size: '4', who: 'anyone', date: tomorrow(), time: '20:00', minutes: '60', courts: '1', gap: '1', place: 'Khalda' })
  const url = made.headers.get('location')!
  assert.match(url, /^\/cups\/\d+$/)
  const id = Number(url.split('/')[2]); await enter(id, 3)
  assert.match(await (await go(url)).text(), /&lt;b&gt;Cup.*Draw the bracket/s)
  await go(url + '/draw', {})
  assert.match(await (await go(url)).text(), /Semi-finals.*Final/s)
  assert.match(await (await go(url, undefined, 'ar')).text(), /نصف النهائي/)
  for (const p of ['/cups', '/teams', `/games/${(await K.getCup(db, id)).games.find((g) => g.match_id)!.match_id}`]) assert.match(await (await go(p)).text(), /&lt;b&gt;Cup/)
})

test('a venue is named as organiser only when its own people run the tournament', async () => {
  const { venue: v, staff } = await liveVenue(db, 'cup-hall')
  const outsider = await person(db, 'Outsider')
  assert.equal((await K.getCup(db, await cup(staff, { place: v.name_en }))).cup.by_venue, true)
  assert.equal((await K.getCup(db, await cup(outsider, { place: v.name_en }))).cup.by_venue, false)
})
