/** Getting in, getting back in, and shutting someone out. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { User } from '../src/core/base.ts'
import type { Db } from '../src/db.ts'
import * as A from '../src/core/account.ts'
import * as B from '../src/core/bookings.ts'
import { readBusy } from '../src/core/busy.ts'
import * as M from '../src/core/matches.ts'
import * as G from '../src/core/open.ts'
import * as K from '../src/core/calendars.ts'
import { history } from '../src/core/history.ts'
import { forgetOld } from '../src/core/usage.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { TZ, adminCookie, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, o: { cookie?: string; form?: Record<string, string> } = {}) =>
  app.request(BASE + path, { method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form), headers: { ...(o.cookie && { cookie: o.cookie }), ...(o.form && { origin: BASE }) } })
const cookieFor = async (u: { id: number }) => `session=${await U.startSession(db, u.id)}`
const sessionOf = (r: Response) => /session=[^;]+/.exec(r.headers.get('set-cookie') ?? '')?.[0]
const joining = async (phone: string) => ({ phone, name: 'Adam', agree: '1', lang: 'en', cityId: (await amman(db)).id, dial: '962' })

test('an admin can let a signed-out person back into their own account', async () => {
  const admin = await person(db, 'Boss', { is_admin: true }), ann = await person(db, 'Ann'), cookie = await adminCookie(db, admin), hers = await cookieFor(ann)
  assert.match(await (await req('/logout', { cookie: hers })).text(), /you need a new link/)
  await req('/logout', { cookie: hers, form: {} })
  assert.equal((await req('/me', { cookie: hers })).status, 303)
  assert.match(await (await req(`/admin/people?q=${ann.phone.slice(-7)}`, { cookie })).text(), /Ann[\s\S]*Number not checked/)
  const page = await (await req(`/admin/people/${ann.id}/link`, { cookie, form: {} })).text(), link = /\/join\/[\w-]+/.exec(page)![0]
  const back = sessionOf(await req(link, { form: {} }))!
  assert.match(await (await req('/me', { cookie: back })).text(), /<h1>Ann/)
  assert.equal(sessionOf(await req(link, { form: {} })), undefined, 'it works once')
  // Nobody else can make one, or see who is here.
  assert.equal((await req('/admin/people', { cookie: back })).headers.get('location'), '/admin/login?next=%2Fadmin%2Fpeople')
  assert.notEqual((await req(`/admin/people/${admin.id}/link`, { cookie: back, form: {} })).status, 200)
  assert.equal(await code(A.createInvite(db, 'device', { by: ann, userId: admin.id })), 'err_forbidden')
  assert.equal(await code(A.signOutPerson(db, ann, admin.id)), 'err_forbidden')
})

test('signing out everywhere ends the lost phone, its links and its assistants, and keeps this one', async () => {
  const u = await person(db, 'Lost'), here = await cookieFor(u), phone = await cookieFor(u), link = await A.createInvite(db, 'device', { by: u, userId: u.id })
  await db.all(`insert into oauth_clients (id, name, redirect_uris) values ('c1','App','{}') on conflict do nothing`)
  await db.all(`insert into oauth_grants (user_id, client_id) values ($1,'c1')`, [u.id])
  await db.all(`insert into push_devices (endpoint,user_id,p256dh,auth) values ('https://push.example/1',$1,'a','b')`, [u.id])
  await req('/me/sign-out-others', { cookie: here, form: {} })
  assert.deepEqual([(await req('/me', { cookie: here })).status, (await req('/me', { cookie: phone })).status, (await req(`/join/${link}`)).status], [200, 303, 404])
  assert.equal((await db.one(`select (select count(*)::int from push_devices where user_id=$1) + (select count(*)::int from oauth_grants where user_id=$1 and not revoked) n`, [u.id]))!.n, 0)
  await A.signOutPerson(db, await person(db, 'Boss 2', { is_admin: true }), u.id)
  assert.equal((await req('/me', { cookie: here })).status, 303)
})

test('only the newest admin link works, and only once', async () => {
  const [old, now] = [await A.createInvite(db, 'admin', {}), await A.createInvite(db, 'admin', {})]
  assert.equal(await code(A.useInvite(db, old, await joining('0790000011'))), 'err_invite')
  await A.useInvite(db, now, await joining('0790000012'))
  assert.equal(await code(A.useInvite(db, now, await joining('0790000013'))), 'err_invite')
})

test('a typed number is marked as not checked until its owner signs in, which shuts out whoever typed it', async () => {
  const phone = '+962790000021', first = await A.useInvite(db, await A.createInvite(db, 'new', {}), await joining(phone)), sneak = (await U.sessionUser(db, first))!
  const { venue } = await liveVenue(db, 'claimed')
  await V.claimVenue(db, sneak, venue.id, 'I run it')
  assert.equal((await V.pendingClaims(db))[0]!.checked, false)
  const signIn = async () => { const { code } = await U.requestCode(db, phone); return U.verifyCode(db, phone, code, 'en') }
  const asked = await signIn()
  assert.ok(asked.ask && !asked.token, 'nobody is signed in before they say whose account it is')
  assert.equal(await U.sessionUser(db, first), undefined)
  assert.equal((await V.pendingClaims(db)).length, 0, 'a request made by whoever typed the number is not the owner’s')
  const owner = await U.sayWhose(db, asked.ask!, true, { lang: 'en' })
  assert.equal(owner.user.id, sneak.id)
  await signIn()
  assert.ok(await U.sessionUser(db, owner.token), 'signing in again leaves the other device alone')
})

test('admin and venue access stay with whoever was trusted, not with a mistyped number', async () => {
  const signIn = async (u: User, now?: User) => { const { code } = await U.requestCode(db, u.phone); const r = await U.verifyCode(db, u.phone, code, 'en', [], undefined, now); return r.user ?? (await U.sayWhose(db, r.ask, true, { lang: 'en' })).user }
  const boss = await person(db, 'Boss 3', { is_admin: true }), typo = await person(db, 'Typo', { is_admin: true }), { staff, venue } = await liveVenue(db, 'typo')
  assert.equal((await signIn(boss, boss)).is_admin, true, 'confirming while signed in changes nothing')
  assert.equal((await signIn(boss)).is_admin, true, 'nor does coming back later')
  await db.all(`delete from admin_keys`); assert.equal(await code(signIn(typo)), 'err_admin_first', 'nobody else could get in as admin, so nothing is taken away')
  await db.all(`insert into admin_keys (user_id, password_hash, app_secret) values ($1,'x','x')`, [boss.id])
  assert.equal((await signIn(typo)).is_admin, false)
  await signIn(staff)
  assert.equal(await code(V.requireStaff(db, staff, venue.id)), 'err_not_staff')
})

test('weekly games and tournaments a removed manager set up go to someone still there', async () => {
  const { staff, venue, court } = await liveVenue(db, 'weekly'), old = await person(db, 'Ex'), ann = await person(db, 'Ann')
  await db.all(`insert into venue_staff values ($1,$2)`, [venue.id, old.id])
  await G.addOpenHour(db, old, venue, { court_id: court.id, weekday: 3, start_min: 1200, minutes: 60, spots: 4, min_players: 1 })
  const g = (await db.one(`select id from matches where host_id=$1`, [old.id]))!.id
  await M.join(db, ann, g, 3)
  await V.removePerson(db, staff, venue.id, old.id)
  const seen = await M.getMatch(db, g, old)
  assert.deepEqual([seen.isHost, seen.players.some((p) => p.phone)], [false, false])
  assert.equal(await code(M.cancelMatch(db, old, g)), 'err_forbidden')
  assert.equal((await M.getMatch(db, g, staff)).isHost, true)
  assert.equal((await db.one(`select count(*)::int n from open_hours where added_by=$1`, [old.id]))!.n, 0)
  // The same when they delete their account instead. With nobody left, the weekly game stops.
  const third = await person(db, 'Third')
  await db.all(`insert into venue_staff values ($1,$2)`, [venue.id, third.id])
  await A.deleteAccount(db, staff)
  assert.deepEqual([(await M.getMatch(db, g, third)).isHost, (await M.getMatch(db, g)).match.status], [true, 'open'])
  await A.deleteAccount(db, third)
  assert.equal((await M.getMatch(db, g)).match.status, 'cancelled')
  assert.equal((await db.one(`select active from open_hours where court_id=$1`, [court.id]))!.active, false)
})

test('a person can be removed from a venue, their links stop, and it is written down', async () => {
  const { staff, venue, court } = await liveVenue(db, 'team', false), second = await person(db, 'Second')
  await db.all(`insert into venue_staff values ($1,$2)`, [venue.id, second.id])
  await K.feedLink(db, second, venue); await db.all(`update venues set desk_token='old-kind-of-desk-link-1' where id=$1`, [venue.id])
  const old = await V.getVenue(db, 'team')
  assert.equal(await code(V.removePerson(db, await person(db), venue.id, staff.id)), 'err_not_staff')
  await V.removePerson(db, staff, venue.id, second.id)
  assert.equal(await code(V.requireStaff(db, second, venue.id)), 'err_not_staff')
  assert.deepEqual([await code(K.feed(db, old.feed_token!)), await code(B.deskRequests(db, old.desk_token!))], ['err_not_found', 'err_not_found'])
  const e = (await history(db, staff, [venue.id])).list[0]!
  assert.deepEqual([e.action, e.who, e.person], ['person_removed', 'Staff', 'Second'])
  assert.equal(await code(V.removePerson(db, staff, venue.id, staff.id)), 'err_last_person')
  // A hidden venue's links stop too, and work again if it comes back.
  const now = await V.getVenue(db, 'team')
  await B.book(db, await person(db), { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  await db.all(`update venues set status='hidden' where id=$1`, [venue.id])
  assert.deepEqual([(await req(`/desk/${now.desk_token}`)).status, (await req(`/calendar/${now.feed_token}.ics`)).status], [404, 404])
  await db.all(`update venues set status='live' where id=$1`, [venue.id])
  assert.equal((await req(`/calendar/${now.feed_token}.ics`)).status, 200)
  await K.feedLink(db, staff, now, false, true)
  assert.equal(await code(K.feed(db, now.feed_token!)), 'err_not_found')
})

test('a calendar built to take forever is refused, and nobody else waits for it', async () => {
  const file = (n: number) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...Array.from({ length: n }, (_, i) => `BEGIN:VEVENT\r\nUID:${i}\r\nDTSTART:20000101T0000${String(i % 60).padStart(2, '0')}Z\r\nDTEND:20000101T010000Z\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n')
  // From noon, because the event is on from midnight to one, and a sixth one would count while it is running.
  const from = new Date(Math.floor(Date.now() / 864e5) * 864e5 + 12 * 36e5), to = new Date(+from + 5 * 864e5)
  let longest = 0, last = performance.now()
  const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now() }, 5)
  await assert.rejects(readBusy(file(200), from, to, TZ))
  await assert.rejects(readBusy(file(9), from, to, TZ, 1), /too long/)
  clearInterval(beat)
  assert.ok(longest < 500, `held up for ${Math.round(longest)} ms`)
  assert.equal((await readBusy(file(1), from, to, TZ)).length, 5, 'one that has repeated since 2000 is still read')
})

test('old sessions, codes and links are thrown away', async () => {
  const u = await person(db)
  await db.all(`insert into sessions values ('old',$1,now() - interval '3 days')`, [u.id])
  await U.startSession(db, u.id)
  await forgetOld(db)
  assert.equal((await db.one(`select count(*)::int n from sessions where user_id=$1`, [u.id]))!.n, 1)
})

test('an invitation labelled with a number opens only for that number, however it was written', async () => {
  const admin = await person(db, 'Inviting', { is_admin: true }), make = (label: string, dial?: string) => A.createInvite(db, 'new', { by: admin, label, dial })
  for (const [i, label] of ['+962790007700', '0790007701', '079 000 7702', '00962790007703', '٠٧٩٠٠٠٧٧٠٤', ' \u2066+962 79-000-7705\u2069 '].entries()) {
    const link = await make(label)
    assert.equal(await code(A.useInvite(db, link, await joining('0790007799'))), 'err_mgr_other', label)
    await A.useInvite(db, link, await joining(`079000770${i}`))
  }
  // One that was made before this with the number as typed is bound too.
  const old = await make('Lina'); await db.all(`update invites set label='0790007710' where label='Lina'`)
  assert.equal(await code(A.useInvite(db, old, await joining('0790007799'))), 'err_mgr_other')
  // The number belongs to the country of the city, a second link replaces the first, a mistake makes no link, and a name is a name.
  const first = await make('050 123 4567', '971'), second = await make('+971501234567'); assert.equal(await code(A.useInvite(db, first, await joining('+971501234567'))), 'err_invite'); await A.useInvite(db, second, await joining('+971501234567'))
  assert.equal(await code(make('079000771')), 'err_phone')
  for (const [i, name] of ['Team 5', '12', 'Sami 0790007720'].entries()) await A.useInvite(db, await make(name), await joining(`079000773${i}`))
})
