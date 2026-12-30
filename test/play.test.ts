import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, localTime, parseMoney, major, today, weekOf, type City } from '../src/core/base.ts'
import * as M from '../src/core/matches.ts'
import * as P from '../src/core/play.ts'
import * as Q from '../src/core/queue.ts'
import { setLevel, userById } from '../src/core/users.ts'
import { TZ, amman, code, freshDb, person, tomorrow } from './helpers.ts'

let db: Db, city: City
before(async () => { db = await freshDb(); city = await amman(db) })
after(() => db.close())

const four = async (level = 3) => { const p = await Promise.all([1, 2, 3, 4].map((i) => person(db, `P${i}`))); for (const u of p) await setLevel(db, u.id, 'padel', level); return p }
/** A full game that has already been played, `days` days ago. With no days it is always in this week, also in the first hours of a Sunday. */
async function played(us: any[], o: Record<string, any> = {}, days = 0) {
  const g = await M.createMatch(db, us[0], city, { sport: 'padel', date: tomorrow(), start_min: 1200, spots: us.length, ...o })
  for (const u of us.slice(1)) assert.equal(await M.join(db, u, g), 'in')
  await db.all(`update matches set starts_at = greatest(now() - interval '2 hours', $3::timestamptz) - $2 * interval '1 day' where id=$1`, [g, days, at(weekOf(today(TZ)), 0, TZ)])
  return g
}
const sides = async (g: number) => Object.fromEntries((await db.all(`select user_id, side from match_players where match_id=$1`, [g])).map((r) => [r.user_id, r.side]))
/** Reports a win for the first player's side and has the other side confirm. */
async function settle(us: any[], g: number) {
  const s = await sides(g), mine = s[us[0].id], other = us.find((u) => s[u.id] !== mine)
  await P.report(db, us[0], g, { winner: mine, score: '6-4' })
  await P.answer(db, other, g, true)
  return { mine, other, s }
}

test('ratings: winners rise, losers fall, upsets move more, and certainty grows', () => {
  const r = { mu: 25, sigma: 25 / 3 }, strong = { mu: 32, sigma: 4 }, weak = { mu: 20, sigma: 4 }
  const [[a], [b]] = P.rate([r], [r], 'a')
  assert.ok(a!.mu > 25 && b!.mu < 25 && a!.sigma < r.sigma)
  const expected = P.rate([strong], [weak], 'a')[0][0]!.mu - 32, upset = P.rate([strong], [weak], 'b')[1][0]!.mu - 20
  assert.ok(upset > expected * 2)
  assert.deepEqual([P.tier(999).name, P.tier(1000).division, P.tier(1199).division, P.tier(1200).name, P.tier(9000).name], ['bronze', 3, 1, 'silver', 'legend'])
})

test('the score says how clear a win was', () => {
  const m = P.margin, close = m('6-4, 6-4', 'a', 'padel')!, easy = m('6-1, 6-0', 'a', 'padel')!
  assert.ok(easy > close * 2 && close > 0)
  assert.equal(m('4-6, 4-6', 'b', 'padel'), -close)
  assert.equal(m('٦-٤، ٦-٤', 'a', 'padel'), close, 'Arabic digits')
  assert.ok(m('2-0', 'a', 'padel')! > m('2-1', 'a', 'padel')! && m('2-0', 'a', 'padel')! < 2, 'sets, not games')
  assert.deepEqual([m('', 'a'), m('good game', 'a'), m('3-1', 'b', 'soccer'), m('2-2', 'draw', 'soccer')], [undefined, undefined, undefined, 0], 'a score that says the other side won is left out')
  assert.ok(m('0-6, 7-6, 7-6', 'a', 'tennis')! < 0, 'more games, but not the match')
  const r = { mu: 25, sigma: 5 }, up = (s: string) => P.rate([r], [r], 'a', m(s, 'a', 'soccer'))[0][0]!.mu - 25
  assert.ok(up('5-0') > up('2-1') && up('2-1') > 0 && up('') > up('2-1') && up('') < up('5-0'), 'no score is a usual win')
  assert.ok(P.rate([{ mu: 40, sigma: 3 }], [{ mu: 15, sigma: 3 }], 'a', 0.1)[0][0]!.mu > 40, 'winning never costs anything')
})

test('a result counts only when the other side confirms it', async () => {
  const us = await four(), g = await played(us, { mode: 'ranked' }), s = await sides(g)
  const mine = s[us[0]!.id], mate = us.find((u, i) => i && s[u.id] === mine)!, other = us.find((u) => s[u.id] !== mine)!
  assert.equal(await code(P.report(db, await person(db), g, { winner: 'a' })), 'err_not_in_match')
  await P.report(db, us[0]!, g, { winner: mine, score: '6-4' })
  assert.equal(await code(P.report(db, other, g, { winner: 'draw' })), 'err_reported')
  assert.equal(await code(P.answer(db, us[0]!, g, true)), 'err_cannot_answer')
  assert.equal(await code(P.answer(db, mate, g, true)), 'err_cannot_answer')
  assert.equal((await P.badges(db, us[0]!.id)).length, 0)
  await P.answer(db, other, g, false)
  assert.equal((await P.getResult(db, g))!.status, 'disputed')
  await P.report(db, other, g, { winner: mine })
  assert.deepEqual((await P.toSettle(db, us[0]!)).map((x) => x.needs), ['answer'])
  // Both people on the other side tapping at once must pay out once.
  const both = await Promise.all([code(P.answer(db, us[0]!, g, true)), code(P.answer(db, mate, g, true))])
  assert.deepEqual(both.sort(), ['err_cannot_answer', 'ok'])
  assert.equal((await db.all(`select 1 from player_results where match_id=$1`, [g])).length, 4)
  const [win, lose] = [await P.badges(db, us[0]!.id), await P.badges(db, other.id)]
  assert.deepEqual([win[0]!.played, win[0]!.won, lose[0]!.won, win[0]!.points], [1, 1, 0, null])
})

test('the same four move ranks three times a week at most, and casual games never do', async () => {
  const us = await four()
  await settle(us, await played(us))
  assert.equal((await P.badges(db, us[0]!.id)).length, 0)
  for (let i = 0; i < 4; i++) await settle(us, await played(us, { mode: 'ranked' }))
  assert.equal((await P.badges(db, us[0]!.id))[0]!.played, 3)
})

test('ranked needs real, even sides, and a rank shows after five games', async () => {
  const us = await four()
  assert.equal(await code(M.createMatch(db, us[0]!, city, { sport: 'padel', mode: 'ranked', date: tomorrow(), start_min: 1200, spots: 4, guests: 1 })), 'err_ranked_guests')
  const g = await played(us, { mode: 'ranked' })
  await db.all(`delete from match_players where match_id=$1 and user_id=$2`, [g, us[3]!.id])
  assert.equal(await code(P.report(db, us[0]!, g, { winner: 'a' })), 'err_not_full')
  for (let i = 0; i < 5; i++) { const more = [us[0]!, ...(await four()).slice(1)]; await settle(more, await played(more, { mode: 'ranked' })) }
  const top = await P.ladder(db, city.id, 'padel')
  assert.deepEqual(top.rows.map((r) => r.id), [us[0]!.id])
  assert.ok(top.rows[0]!.tier && top.rows[0]!.points)
})

test('sides come out even', async () => {
  const us = await four()
  for (const [i, l] of [5, 5, 1, 1].entries()) await setLevel(db, us[i]!.id, 'padel', l)
  const s = await sides(await played(us))
  assert.notEqual(s[us[0]!.id], s[us[1]!.id])
  assert.notEqual(s[us[2]!.id], s[us[3]!.id])
})

test('streaks count weeks, a shield covers a missed one, and too few shields are not wasted', async () => {
  const us = await four(), u = us[0]!, shields = async () => (await P.powerUps(db, u.id)).find((p) => p.kind === 'shield')!.qty
  // The first game hands over one shield. Two games, a missed week, then this week.
  await settle(us, await played(us, {}, 0))
  await db.all(`delete from player_results where user_id=$1`, [u.id])
  await db.all(`update power_ups set qty=1 where user_id=$1 and kind='shield'`, [u.id])
  const now = weekOf(today(TZ)), old = async (weeksAgo: number) => {
    const g = await played(us)
    await db.all(`insert into player_results values ($1,$2,'padel','won',false,0,100,null,null,$3,now())`, [g, u.id, addDays(now, -7 * weeksAgo)])
  }
  await old(3); await old(2)
  assert.deepEqual(await P.streak(db, u.id, TZ), { weeks: 2, playedThisWeek: false, shieldsNeeded: 1 })
  await settle(us, await played(us))
  assert.deepEqual(await P.streak(db, u.id, TZ), { weeks: 3, playedThisWeek: true, shieldsNeeded: 0 })
  assert.equal((await db.all(`select 1 from shielded_weeks where user_id=$1`, [u.id])).length, 1)
  // With no shield, the streak restarts and nothing goes below zero.
  const them = await four(), v = them[0]!
  const g = await played(them)
  await db.all(`insert into player_results values ($1,$2,'padel','won',false,0,100,null,null,$3,now())`, [g, v.id, addDays(now, -28)])
  await settle(them, await played(them))
  assert.equal((await P.streak(db, v.id, TZ)).weeks, 1)
  assert.ok((await shields()) >= 0)
})

test('XP, double XP and levels; power-ups run out and never touch a rank', async () => {
  const us = await four()
  const g = await M.createMatch(db, us[0]!, city, { sport: 'padel', mode: 'ranked', date: tomorrow(), start_min: 1200, spots: 4 })
  assert.equal(await code(P.usePowerUp(db, us[0]!, g, 'double_xp')), 'err_no_power_up')
  await db.all(`insert into power_ups values ($1,'double_xp',1),($1,'spotlight',1)`, [us[0]!.id])
  await P.usePowerUp(db, us[0]!, g, 'double_xp')
  assert.equal(await code(P.usePowerUp(db, us[0]!, g, 'double_xp')), 'err_power_up')
  assert.equal(await code(P.usePowerUp(db, us[1]!, g, 'spotlight')), 'err_power_up')
  await P.usePowerUp(db, us[0]!, g, 'spotlight')
  assert.equal((await M.listMatches(db, city))[0]!.id, g)
  for (const u of us.slice(1)) await M.join(db, u, g)
  await db.all(`update matches set starts_at=now() - interval '1 hour' where id=$1`, [g])
  await settle(us, g)
  const a = await P.matchRewards(db, g, us[0]!.id), all = await db.all(`select * from player_results where match_id=$1`, [g])
  assert.equal(a!.xp, 2 * (100 + 50 + 30 + 60)) // won, hosted, met three people, doubled
  const partner = all.find((r) => r.user_id !== us[0]!.id && r.outcome === 'won')!
  assert.equal(a!.points_after - a!.points_before, partner.points_after - partner.points_before)
  assert.ok((await userById(db, us[0]!.id))!.xp >= 480)
  assert.deepEqual([P.playerLevel(0).level, P.playerLevel(149).level, P.playerLevel(150).level, P.playerLevel(450).level], [1, 1, 2, 3])
})

test('quests pay once a week', async () => {
  const us = await four(), week = weekOf(today(TZ))
  for (let i = 0; i < 4; i++) await settle(us, await played(us))
  const done = await db.all(`select quest from quests_done where user_id=$1 and week=$2`, [us[0]!.id, week])
  assert.equal(new Set(done.map((d) => d.quest)).size, done.length)
  assert.ok(done.length >= 1)
  for (const q of await P.quests(db, us[0]!.id, TZ)) assert.ok(q.have <= q.goal)
})

test('power cards stay hidden from the other side until played', async () => {
  const us = await four(), g = await played(us, { mode: 'arcade' }), s = await sides(g)
  const mine = s[us[0]!.id], theirs = us.find((u) => s[u.id] !== mine)!
  const hand = await P.cards(db, g, mine)
  assert.equal(hand.length, 3)
  assert.equal(await code(P.playCard(db, theirs, g, 'nope')), 'err_card')
  await P.playCard(db, us[0]!, g, hand[0]!.card)
  assert.equal(await code(P.playCard(db, us[0]!, g, hand[0]!.card)), 'err_card')
  const seen = await P.cards(db, g, s[theirs.id])
  assert.equal(seen.filter((c) => c.side === mine).length, 1)
  assert.equal((await P.cards(db, g, null)).length, 1)
})

test('quick match groups close levels, respects women-only, and nobody lands in two games', async () => {
  const day = addDays(tomorrow(), 1), ask = (u: any, o = {}) => Q.enqueue(db, u, city, { sport: 'tennis', mode: 'ranked', day, from_min: 1080, to_min: 1320, level: 3, ...o })
  const [a, b, c, d] = await Promise.all(['A', 'B', 'C', 'D'].map((n, i) => person(db, n, { gender: i < 2 ? 'woman' : 'man' })))
  assert.equal(await ask(a, { level: 1 }), null)
  assert.equal(await ask(b, { level: 5 }), null) // too far apart to start with
  const g = await ask(c, { level: 5 })
  assert.ok(g)
  const m = await M.getMatch(db, g!, b)
  assert.deepEqual([m.match.mode, m.match.host_id, m.match.spots, localTime(m.match.starts_at, TZ)], ['ranked', b!.id, 2, '18:00'])
  assert.equal(await M.join(db, c!, g!), 'in')
  assert.equal((await Q.myTicket(db, a!))!.waiting, 1)
  assert.equal(await code(ask(d, { who: 'women' })), 'err_women')
  assert.equal(await ask(d, { level: 1, from_min: 600, to_min: 700 }), null) // hours don't meet
  const crowd = await Promise.all(Array.from({ length: 6 }, () => person(db)))
  await Promise.all(crowd.map((u) => ask(u, { sport: 'squash' })))
  const seats = await db.all(`select user_id from match_players p join matches m on m.id=p.match_id where m.sport='squash'`)
  assert.equal(seats.length, 6)
  assert.equal(new Set(seats.map((r) => r.user_id)).size, 6)
})

test('another city: its own clock with summer time, money and dialling code', async () => {
  // The clock jumps from 02:00 to 03:00 on 28 March 2027 in Paris.
  assert.equal(at('2027-03-28', 600, 'Europe/Paris').toISOString(), '2027-03-28T08:00:00.000Z')
  assert.equal(at('2027-03-27', 600, 'Europe/Paris').toISOString(), '2027-03-27T09:00:00.000Z')
  assert.equal(localTime(at('2027-03-28', 1320, 'Europe/Paris'), 'Europe/Paris'), '22:00')
  assert.deepEqual([parseMoney('11.25', 'JOD'), parseMoney('11.25', 'EUR'), parseMoney('1500', 'JPY'), major(1125, 'EUR')], [11250, 1125, 1500, '11.25'])
  const paris = (await db.one(`insert into cities (slug,name_en,country,tz,currency,dial) values ('paris','Paris','FR','Europe/Paris','EUR','33') returning *`)) as City
  const u = await person(db, 'Claire', { city_id: paris.id })
  const g = await M.createMatch(db, u, paris, { sport: 'padel', date: addDays(today('Europe/Paris'), 2), start_min: 1200, spots: 4 })
  assert.equal(localTime((await M.getMatch(db, g)).match.starts_at, 'Europe/Paris'), '20:00')
  assert.ok(!(await M.listMatches(db, city)).some((m) => m.id === g) && (await M.listMatches(db, paris)).some((m) => m.id === g))
})

test('a crowd pressing Find together: everybody lands in at most one game, and games are full', async () => {
  const day = addDays(tomorrow(), 3), crowd = await Promise.all(Array.from({ length: 90 }, (_, i) => person(db, `Crowd ${i}`)))
  const got = await Promise.all(crowd.map((u, i) => Q.enqueue(db, u, city, { sport: 'padel', mode: 'casual', day, from_min: 1080, to_min: 1320, level: 1 + (i % 5) })))
  const seats = await db.all(`select p.user_id, p.match_id from match_players p where p.user_id = any($1::bigint[])`, [crowd.map((u) => u.id)])
  assert.equal(new Set(seats.map((s) => s.user_id)).size, seats.length, 'nobody is in two games')
  for (const [, g] of Map.groupBy(seats, (s) => s.match_id)) assert.equal(g.length, 4)
  assert.ok(seats.length >= 76, `${seats.length} of 90 have a game`)
  for (const [i, u] of crowd.entries()) if (got[i]) assert.ok(seats.some((s) => s.user_id === u.id && s.match_id === got[i]), 'the game they are told about is their own')
  await Q.runQueues(db)
  assert.equal((await db.one(`select count(*)::int n from match_players where user_id = any($1::bigint[])`, [crowd.map((u) => u.id)]))!.n >= seats.length, true)
})
