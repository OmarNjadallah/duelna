import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at, normalPhone, today, type City } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as M from '../src/core/matches.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { importVenues } from '../src/import.ts'
import { TZ, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

let db: Db, city: City
before(async () => { db = await freshDb(); city = await amman(db) })
after(() => db.close())

const book = (u: any, court: any, start: number, minutes = 60, date = tomorrow()) => B.book(db, u, { court_id: court.id, date, start_min: start, minutes, source: 'web' })

test('phone numbers', () => {
  for (const p of ['0791234567', '791234567', '+962 79 123 4567', '00962791234567', '٠٧٩١٢٣٤٥٦٧']) assert.equal(normalPhone(p), '+962791234567')
  assert.throws(() => normalPhone('12345'))
})

test('ten people asking for one slot at once: exactly one gets it', async () => {
  const { court } = await liveVenue(db, 'race')
  const users = await Promise.all(Array.from({ length: 10 }, () => person(db)))
  // Overlapping starts, not just identical ones.
  const got = await Promise.all(users.map((u, i) => code(book(u, court, 1200 + (i % 3) * 30, 90))))
  assert.equal(got.filter((g) => g === 'ok').length, 1)
  assert.ok(got.every((g) => g === 'ok' || g === 'err_taken'), got.join())
})

test('free times, peak prices and closing after midnight', async () => {
  const { venue, court } = await liveVenue(db, 'hours')
  const u = await person(db)
  assert.equal((await book(u, court, 1050, 60)).price_minor, 25_000) // half off-peak, half peak
  assert.equal(await code(book(u, court, 1470, 60)), 'err_closed') // 00:30 to 01:30
  const late = await book(u, court, 1440, 60) // midnight to 1 am
  assert.equal(late.starts.getTime(), at(tomorrow(), 1440, TZ).getTime())
  const [a] = await B.availability(db, venue, tomorrow(), 60)
  const starts = a!.slots.map((s) => s.start_min)
  assert.ok(starts.includes(960) && starts.includes(990) && !starts.includes(1020) && !starts.includes(1080) && starts.includes(1110) && starts.includes(1380) && !starts.includes(1410))
  // The after-midnight booking is on the sheet for the night it belongs to, and not the next day's.
  const { staff } = await db.one(`select user_id staff from venue_staff where venue_id=$1`, [venue.id]) as any
  const s = (await U.userById(db, staff))!
  assert.equal((await B.daySheet(db, s, venue, tomorrow())).bookings.length, 2)
  assert.equal((await B.daySheet(db, s, venue, addDays(tomorrow(), 1))).bookings.length, 0)
})

test('a request holds the court until it expires', async () => {
  const { court, staff } = await liveVenue(db, 'ask', false)
  const [a, b] = [await person(db), await person(db)]
  const r = await book(a, court, 1200)
  assert.equal(r.status, 'pending')
  assert.equal(await code(book(b, court, 1200)), 'err_taken')
  await db.all(`update bookings set expires_at = now() - interval '1 minute' where id=$1`, [r.id])
  assert.equal((await book(b, court, 1200)).status, 'pending')
  assert.equal(await code(B.updateByVenue(db, staff, r.id, 'confirm')), 'err_status')
})

test('listed venues cannot be booked, and only staff can manage', async () => {
  const { court, venue, staff } = await liveVenue(db, 'closed')
  const u = await person(db), other = await liveVenue(db, 'rival')
  const b = await book(u, court, 1200)
  assert.equal(await code(B.updateByVenue(db, other.staff, b.id, 'cancel')), 'err_not_staff')
  assert.equal(await code(B.daySheet(db, u, venue, today(TZ))), 'err_not_staff')
  await V.saveSettings(db, staff, venue.id, { live: false, auto_confirm: true, hold_minutes: 60, cancel_hours: 6 })
  assert.equal(await code(book(u, court, 1320)), 'err_not_bookable')
  assert.deepEqual(await B.availability(db, await V.getVenue(db, 'closed'), tomorrow()), [])
})

test('cancelling follows the venue rule and frees the court', async () => {
  const { court, venue, staff } = await liveVenue(db, 'cancel')
  const [a, b] = [await person(db), await person(db)]
  const x = await book(a, court, 1200)
  assert.equal(await code(B.cancelMine(db, b, x.id)), 'err_not_found')
  await B.cancelMine(db, a, x.id)
  const y = await book(b, court, 1200)
  await V.saveSettings(db, staff, venue.id, { live: true, auto_confirm: true, hold_minutes: 60, cancel_hours: 72 })
  // Inside the venue's notice: only for half an hour after booking, and never once the game has begun.
  const age = (minutes: number) => db.all(`update bookings set created_at=now() - make_interval(mins => $2) where id=$1`, [y.id, minutes])
  await age(31); assert.equal(await code(B.cancelMine(db, b, y.id)), 'err_cannot_cancel')
  const old = (await B.getBooking(db, y.id))!; assert.equal(B.canChange(old), false)
  assert.equal(B.canCancel({ ...old, created: old.starts }, old.starts), false)
  await age(29); assert.ok(B.canChange((await B.getBooking(db, y.id))!)); await B.cancelMine(db, b, y.id)
  assert.equal((await B.getBooking(db, y.id))!.status, 'cancelled')
})

test('weekly bookings skip clashes and say so; payment and no-show', async () => {
  const { court, venue, staff } = await liveVenue(db, 'weekly')
  await book(await person(db), court, 1200, 60, addDays(tomorrow(), 14))
  const r = await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, name: 'Regulars', phone: '0791111111', weeks: 4 })
  assert.equal(r.booked.length, 3)
  assert.deepEqual(r.clashes, [addDays(tomorrow(), 14)])
  const first = (await B.daySheet(db, staff, venue, tomorrow())).bookings[0]!
  await B.updateByVenue(db, staff, first.id, 'paid', { minor: 30_000, by: 'cliq' })
  assert.equal((await B.daySheet(db, staff, venue, tomorrow())).totals.paid, 30_000)
  assert.equal(await code(B.updateByVenue(db, staff, first.id, 'no_show')), 'err_status') // not started yet
  await B.updateByVenue(db, staff, first.id, 'cancel_series')
  assert.equal((await B.daySheet(db, staff, venue, addDays(tomorrow(), 21))).bookings.length, 0)
})

const game = (host: any, o = {}) => M.createMatch(db, host, city, { sport: 'padel', date: tomorrow(), start_min: 1200, spots: 4, guests: 1, ...o })

test('the last spot goes to one person, the rest wait and move up', async () => {
  const host = await person(db, 'Host'), us = await Promise.all(Array.from({ length: 6 }, () => person(db)))
  const g = await game(host) // host + 1 guest, 2 spots left
  const states = await Promise.all(us.map((u) => M.join(db, u, g, 3)))
  assert.equal(states.filter((s) => s === 'in').length, 2)
  const playing = us[states.indexOf('in')]!
  await M.leave(db, playing, g)
  const d = await M.getMatch(db, g, host)
  assert.equal(d.match.joined, 3)
  assert.equal(d.players.filter((p) => p.state === 'waiting').length, 3)
  assert.equal(await code(M.leave(db, host, g)), 'err_host_leave')
})

test('level range, women-only and invitations', async () => {
  const host = await person(db, 'Host', { gender: 'woman' }), man = await person(db, 'M', { gender: 'man' }), beginner = await person(db, 'B', { gender: 'woman' })
  const g = await game(host, { who: 'women', level_min: 3, level_max: 4 })
  assert.equal(await code(M.join(db, man, g, 3)), 'err_women')
  assert.equal(await code(M.join(db, beginner, g, 1)), 'err_level')
  assert.equal(await code(M.invite(db, host, g, beginner.id)), 'err_not_looking')
  await M.savePost(db, beginner, city, { sport: 'padel', days: [0, 1, 2, 3, 4, 5, 6], from_min: 1080, to_min: 1380, level: 1 })
  await M.invite(db, host, g, beginner.id)
  assert.equal(await M.join(db, beginner, g), 'in')
  assert.equal(await code(game(man, { who: 'women' })), 'err_women')
})

test('hosts are shown players who fit the time and level', async () => {
  const host = await person(db, 'Host'), fits = await person(db, 'Fits'), early = await person(db, 'Early')
  const all = [0, 1, 2, 3, 4, 5, 6]
  await M.savePost(db, fits, city, { sport: 'squash', days: all, from_min: 1080, to_min: 1380, level: 3 })
  await M.savePost(db, early, city, { sport: 'squash', days: all, from_min: 480, to_min: 600, level: 3 })
  const g = await game(host, { sport: 'squash', spots: 2, guests: 0 })
  assert.deepEqual((await M.suggestPlayers(db, host, g)).map((p) => p.name), ['Fits'])
  assert.deepEqual(await M.suggestPlayers(db, fits, g), [])
})

test('phone numbers stay between people who play together', async () => {
  const [host, a, b, out] = [await person(db, 'Host'), await person(db, 'A'), await person(db, 'B'), await person(db, 'Out')]
  const g = await game(host, { guests: 0 })
  await M.join(db, a, g, 2); await M.join(db, b, g, 2)
  const seen = async (v?: any) => (await M.getMatch(db, g, v)).players.filter((p) => p.phone).map((p) => p.name).sort()
  assert.deepEqual(await seen(), [])
  assert.deepEqual(await seen(out), [])
  assert.deepEqual(await seen(a), ['Host'])
  assert.deepEqual(await seen(host), ['A', 'B', 'Host'])
})

test('team against team: one opponent, captains then see each other', async () => {
  const [c1, c2, c3] = [await person(db, 'C1'), await person(db, 'C2'), await person(db, 'C3')]
  const mk = (c: any, name: string, level = 3) => M.createTeam(db, c, city, { name, sport: 'soccer', level })
  const [t1, t2, t3] = [await mk(c1, 'One'), await mk(c2, 'Two'), await mk(c3, 'Three')]
  const g = await M.createMatch(db, c1, city, { kind: 'teams', team_id: t1, sport: 'soccer', date: tomorrow(), start_min: 1200 })
  assert.equal(await code(M.acceptChallenge(db, c1, g, t1)), 'err_captain')
  assert.equal(await code(M.acceptChallenge(db, c2, g, t3)), 'err_captain')
  const r = await Promise.all([code(M.acceptChallenge(db, c2, g, t2)), code(M.acceptChallenge(db, c3, g, t3))])
  assert.deepEqual(r.sort(), ['err_challenge_taken', 'ok'])
  assert.equal((await M.getMatch(db, g, c1)).captains.filter((c) => c.phone).length, 2)
  assert.equal((await M.getMatch(db, g, await person(db))).captains.filter((c) => c.phone).length, 0)
})

test('a game shows its court only while the booking stands', async () => {
  const { court } = await liveVenue(db, 'linked')
  const u = await person(db), b = await book(u, court, 1200, 90)
  const g = await M.createMatch(db, u, city, { booking_id: b.id })
  assert.equal((await M.getMatch(db, g)).match.slug, 'linked')
  assert.equal(await code(M.createMatch(db, u, city, { booking_id: b.id })), 'err_booking_used')
  assert.equal(await code(M.createMatch(db, await person(db), city, { booking_id: b.id })), 'err_not_found')
  await B.cancelMine(db, u, b.id)
  assert.equal((await M.getMatch(db, g)).match.slug, null)
})

test('sign-in codes: wrong guesses run out, and a code works once', async () => {
  const { phone, code: c } = await U.requestCode(db, '0795550001')
  const wrong = c === '000000' ? '000001' : '000000'
  const { user } = await U.verifyCode(db, phone, c, 'en')
  assert.equal(user!.phone, phone)
  assert.equal(await code(U.verifyCode(db, phone, c, 'en')), 'err_code')
  const second = await U.requestCode(db, phone)
  await Promise.all(Array.from({ length: 5 }, () => code(U.verifyCode(db, phone, wrong, 'en'))))
  assert.equal(await code(U.verifyCode(db, phone, second.code, 'en')), 'err_code')
  await U.requestCode(db, phone); await U.requestCode(db, phone)
  assert.equal(await code(U.requestCode(db, phone)), 'err_too_many_codes')
})

test('claiming a venue needs an admin, and import never touches a live venue', async () => {
  const row = { id: 'real-club', name: 'Real Club', sports: ['football'], phones: ['+962790000000'], sources: ['https://example.com', 'javascript:alert(1)'], website: 'javascript:alert(1)' }
  await importVenues(db, [row])
  const v = await V.getVenue(db, 'real-club')
  assert.deepEqual([v.status, v.sports, v.website, v.sources], ['listed', ['soccer'], null, ['https://example.com']])
  const owner = await person(db, 'Owner'), admin = await person(db, 'Admin', { is_admin: true })
  await V.claimVenue(db, owner, v.id, 'Manager')
  const claim = (await V.pendingClaims(db)).find((c) => c.slug === 'real-club')!
  assert.equal(await code(V.decideClaim(db, owner, claim.id, true)), 'err_forbidden')
  await V.decideClaim(db, admin, claim.id, true)
  const live = { live: true, auto_confirm: true, hold_minutes: 60, cancel_hours: 6 }
  assert.equal(await code(V.saveSettings(db, owner, v.id, live)), 'err_add_court')
  await V.saveCourt(db, owner, v.id, { name: 'A', sport: 'soccer', open: '09:00', close: '00:00', price: '35' })
  await V.saveSettings(db, owner, v.id, live)
  const again = await importVenues(db, [{ ...row, name: 'Renamed' }])
  assert.deepEqual([again.saved, (await V.getVenue(db, 'real-club')).name_en], [0, 'Real Club'])
})
