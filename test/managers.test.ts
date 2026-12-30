/** A second person who runs a venue, and the forms of its settings. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { User } from '../src/core/base.ts'
import type { Db } from '../src/db.ts'
import * as A from '../src/core/account.ts'
import * as B from '../src/core/bookings.ts'
import { history } from '../src/core/history.ts'
import * as M from '../src/core/managers.ts'
import { forgetOld } from '../src/core/usage.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'code', samples: false, baseUrl: BASE, adminPhones: [], sendCode: async () => {} }) })
after(() => db.close())
const req = async (path: string, u?: User, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { ...(u && { cookie: `session=${await U.startSession(db, u.id)}` }), ...(form && { origin: BASE, referer: `${BASE}/manage` }) } })
/** What the page says after a press. */
const said = (r: Response) => { const f = /flash=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return f && JSON.parse(decodeURIComponent(f))[0] }
const checked = async (name: string) => { const u = await person(db, name); await db.all(`update users set phone_checked_at=now() where id=$1`, [u.id]); return u }

test('a second manager is asked by phone number and gets in only by saying yes', async () => {
  const { staff, venue } = await liveVenue(db, 'two'), friend = await checked('Friend'), other = await checked('Other')
  const r = await req('/manage/two/people', staff, { phone: friend.phone })
  assert.equal(said(r), 'mg_ready'); assert.equal(r.headers.get('location'), '/manage/two/setup?open=people#people')
  assert.equal(await V.isStaff(db, friend, venue.id), false)
  const [i] = await M.invites(db, staff, venue.id), page = await (await req('/manage/two/setup', staff)).text()
  assert.match(page, new RegExp(`https://wa\\.me/${friend.phone.slice(1)}\\?text=[^"]*${encodeURIComponent(`${BASE}/run/${i!.token}`)}`))
  // Looking changes nothing, and nobody else can use the link.
  const seen = await req(`/run/${i!.token}`)
  assert.equal(seen.headers.get('referrer-policy'), 'same-origin'); assert.equal(seen.headers.get('cache-control'), 'no-store')
  assert.match(await seen.text(), new RegExp(`/login\\?next=%2Frun%2F${i!.token}`))
  const wrong = await (await req(`/run/${i!.token}`, other)).text()
  assert.doesNotMatch(wrong, new RegExp(`action="/run/`)); assert.ok(!wrong.includes(friend.phone))
  assert.equal(said(await req(`/run/${i!.token}`, other, {})), 'err_mgr_other')
  assert.match((await req(`/run/${i!.token}`, undefined, {})).headers.get('location')!, /^\/login/)
  await req(`/run/${i!.token}`, friend)
  assert.equal(await V.isStaff(db, friend, venue.id), false)
  const yes = await req(`/run/${i!.token}`, friend, {})
  assert.deepEqual([said(yes), yes.headers.get('location')], ['iv_in', '/manage/two'])
  assert.equal(await V.isStaff(db, friend, venue.id), true)
  assert.equal((await req(`/run/${i!.token}`, friend)).status, 404, 'the link works once')
  const log = (await history(db, staff, [venue.id])).list.slice(0, 2)
  assert.deepEqual(log.map((e) => [e.action, e.who]), [['person_added', 'Friend'], ['person_invited', 'Staff']])
  assert.ok(!JSON.stringify(log).includes(friend.phone)); assert.equal(said(await req('/manage/two/people', staff, { phone: friend.phone })), 'err_mgr_here')
  // Now either can go, but not both.
  await V.removePerson(db, friend, venue.id, staff.id)
  assert.equal(await code(V.removePerson(db, friend, venue.id, friend.id)), 'err_last_person')
})

test('a number that was only typed is not enough where codes are sent', async () => {
  const { staff, venue } = await liveVenue(db, 'typed'), typed = await person(db, 'Typed')
  await M.invite(db, staff, venue, typed.phone)
  const token = (await M.invites(db, staff, venue.id))[0]!.token
  assert.equal(await code(M.accept(db, typed, token, true)), 'err_mgr_check')
  await M.accept(db, typed, token, false)
  assert.equal(await V.isStaff(db, typed, venue.id), true)
})

test('only managers invite and take back, at their own venue', async () => {
  const { staff, venue } = await liveVenue(db, 'mine-only'), { staff: theirs, venue: far } = await liveVenue(db, 'far'), guest = await person(db, 'Guest')
  assert.equal(await code(M.invite(db, guest, venue, '0791234567')), 'err_not_staff')
  assert.equal(await code(M.invites(db, theirs, venue.id)), 'err_not_staff')
  assert.equal(said(await req('/manage/mine-only/people', theirs, { phone: '0791234567' })), 'err_not_staff')
  await M.invite(db, staff, venue, '0791234567')
  const i = (await M.invites(db, staff, venue.id))[0]!
  assert.equal(await code(M.takeBack(db, theirs, venue, i.id)), 'err_not_staff')
  assert.equal(await code(M.takeBack(db, theirs, far, i.id)), 'err_not_found')
  assert.equal(said(await req(`/manage/mine-only/people/invites/${i.id}/cancel`, staff, {})), 'mg_taken')
  assert.equal(await code(M.findManagerInvite(db, i.token)), 'err_mgr_gone')
  assert.equal(await code(M.invite(db, staff, venue, '12')), 'err_phone')
})

test('the form and the link say the same about a number with an account and one without', async () => {
  const { staff } = await liveVenue(db, 'quiet-1'), { venue: b, staff: sb } = await liveVenue(db, 'quiet-2'), known = await checked('Known'), { venue: a } = { venue: await V.getVenue(db, 'quiet-1') }
  const look = async (v: V.Venue, by: User, phone: string) => {
    const r = await req(`/manage/${v.slug}/people`, by, { phone }), i = (await M.invites(db, by, v.id))[0]!, clean = (s: string) => s.replace(/ data-account="\d+"/, '').replaceAll(i.token, 'T').replaceAll(v.slug, 'V').replaceAll(phone.slice(1), 'P').replaceAll(phone.slice(-3), 'E')
    return [r.status, said(r), clean(await (await req(`/run/${i.token}`)).text()), clean(await (await req(`/run/${i.token}`, by)).text())]
  }
  assert.deepEqual(await look(a, staff, known.phone), await look(b, sb, '+962799999321'))
})

test('there is a limit to how many are asked, and asking twice keeps the same link', async () => {
  const { staff, venue } = await liveVenue(db, 'many'), num = (n: number) => `+96279800${String(n).padStart(4, '0')}`
  await M.invite(db, staff, venue, num(0)); const first = (await M.invites(db, staff, venue.id))[0]!
  await M.invite(db, staff, venue, num(0))
  assert.deepEqual((await M.invites(db, staff, venue.id)).map((i) => i.token), [first.token])
  for (let n = 1; n < M.LIMITS.waiting; n++) await M.invite(db, staff, venue, num(n))
  assert.equal(await code(M.invite(db, staff, venue, num(50))), 'err_mgr_waiting')
  // Taking them back does not give new ones, not even through another venue.
  const drop = async () => { for (const i of await M.invites(db, staff, venue.id)) await M.takeBack(db, staff, venue, i.id) }
  await drop()
  for (let n = 10; n < 10 + M.LIMITS.perDay - M.LIMITS.waiting; n++) await M.invite(db, staff, venue, num(n))
  await drop()
  assert.equal(await code(M.invite(db, staff, venue, num(51))), 'err_mgr_many')
  const { venue: second } = await liveVenue(db, 'many-2')
  await db.all(`insert into venue_staff values ($1,$2)`, [second.id, staff.id])
  assert.equal(await code(M.invite(db, staff, second, num(52))), 'err_mgr_many')
})

test('invitations end by themselves, with the person who made them, and with the account they are for', async () => {
  const { staff, venue } = await liveVenue(db, 'ends'), second = await person(db, 'Second'), friend = await checked('Friend 2')
  await db.all(`insert into venue_staff values ($1,$2)`, [venue.id, second.id])
  await M.invite(db, second, venue, friend.phone)
  const token = (await M.invites(db, staff, venue.id))[0]!.token
  await V.removePerson(db, staff, venue.id, second.id)
  assert.equal(await code(M.accept(db, friend, token, true)), 'err_mgr_gone')
  await M.invite(db, staff, venue, friend.phone)
  const late = (await M.invites(db, staff, venue.id))[0]!
  await db.all(`update manager_invites set expires_at=now() where id=$1`, [late.id])
  assert.deepEqual([(await M.invites(db, staff, venue.id)).length, await code(M.accept(db, friend, late.token, true))], [0, 'err_mgr_gone'])
  await M.invite(db, staff, venue, friend.phone)
  assert.notEqual((await M.invites(db, staff, venue.id))[0]!.token, late.token)
  await A.deleteAccount(db, friend)
  assert.equal((await db.one(`select count(*)::int n from manager_invites where phone=$1`, [friend.phone]))!.n, 0)
  await M.invite(db, staff, venue, '0798765432')
  await db.all(`update manager_invites set created_at=now() - interval '31 days'`); await forgetOld(db)
  assert.equal((await db.one(`select count(*)::int n from manager_invites`))!.n, 0)
})

test('a court goes out of service and back on its own, and saving the form leaves that alone', async () => {
  const { staff, venue, court } = await liveVenue(db, 'rest'), form = { id: String(court.id), name: 'Court 1', sport: 'padel', open: '16:00', close: '01:00', price: '20', peak_price: '', peak_from: '17:00' }
  const held = await B.book(db, await person(db), { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  assert.equal(await code(V.useCourt(db, await person(db), venue.id, court.id, false)), 'err_not_staff')
  const off = await req(`/manage/rest/courts/${court.id}/use`, staff, { on: '0' })
  assert.deepEqual([said(off), off.headers.get('location')], ['ct_stopped_n', `/manage/prices?venue=rest&open=court-${court.id}#court-${court.id}`])
  // The calendar shows only courts in service, so a booking to come keeps it there.
  assert.equal((await V.courts(db, venue.id)).length, 1)
  await db.all(`update bookings set status='cancelled' where id=$1`, [held.id])
  assert.equal(said(await req(`/manage/rest/courts/${court.id}/use`, staff, { on: '0' })), 'ct_stopped')
  assert.equal(said(await req('/manage/rest/courts', staff, form)), 'saved')
  const [now] = await V.courts(db, venue.id, true)
  assert.deepEqual([now!.active, now!.peak_price_minor], [false, null])
  assert.match(await (await req('/manage/prices?venue=rest', staff)).text(), /This court is out of service/)
  assert.equal(said(await req(`/manage/rest/courts/${court.id}/use`, staff, { on: '1' })), 'ct_backed')
  assert.equal((await V.courts(db, venue.id)).length, 1)
  assert.deepEqual((await history(db, staff, [venue.id])).list[0]!.data.changed, [['active', false, true]])
})

test('every part of the settings has its place, and says what the rules mean', async () => {
  const { staff, venue } = await liveVenue(db, 'parts')
  for (const lang of ['en', 'ar']) {
    const html = await (await app.request(`${BASE}/manage/parts/setup`, { headers: { cookie: `session=${await U.startSession(db, staff.id)}; lang=${lang}` } })).text()
    const courts = await (await req('/manage/prices?venue=parts', staff)).text()
    // Courts, their hours and their map stand with the prices, and in one place only.
    for (const id of ['courts', 'new-court', 'map', 'hours']) { assert.equal(courts.split(`id="${id}"`).length, 2, id); assert.equal(html.split(`id="${id}"`).length, 1, id) }
    for (const id of ['about', 'period', 'rules', 'link', 'open', 'desk', 'deposit', 'tax', 'people', 'assistant', 'connections']) assert.equal(html.split(`id="${id}"`).length, 2, id)
    assert.doesNotMatch(html, />(ru|og|mg|ct|iv|cn|s|hr|pn|tx|tc|as|bl)_\w+</)
    if (lang === 'en') { assert.match(html, /You can answer until 60 minutes before the game/); assert.match(html, /Until 6 hours before the game/) } else assert.match(html, /حتى 6 ساعات قبل الموعد/)
  }
  const rules = { confirm: 'known', hold: '30', cancel_hours: '0', tax: '16', deposit: '20', pay_to: 'CliQ: PARTS' }, r = await req('/manage/parts/settings', staff, rules)
  assert.equal(r.headers.get('location'), '/manage/parts/setup?open=tax#tax')
  const v = await V.getVenue(db, venue.slug)
  assert.deepEqual([v.auto_confirm, v.hold_minutes, v.cancel_hours, v.tax_percent, v.deposit_percent, v.pay_to], [true, 30, 0, 16, 20, 'CliQ: PARTS'])
  // One answer to "who confirms", and a form that sends only its own fields leaves the rest alone.
  await req('/manage/parts/settings', staff, { confirm: 'all', hold: '30', cancel_hours: '0' })
  const w = await V.getVenue(db, venue.slug); assert.deepEqual([w.auto_confirm, w.guest_auto, w.tax_percent, w.deposit_percent], [true, true, 16, 20])
  await req('/manage/parts/settings', staff, { confirm: 'me', hold: '30', cancel_hours: '0' })
  const m = await V.getVenue(db, venue.slug); assert.equal(m.auto_confirm, false)
})

test('somebody asked for all venues gets one link, and one yes lets them into every one', async () => {
  const { staff, venue } = await liveVenue(db, 'all-a'), b = await liveVenue(db, 'all-b'), mate = await checked('Mate'), other = await checked('Else')
  await db.all(`insert into venue_staff values ($1,$2)`, [b.venue.id, staff.id])
  assert.equal(said(await req('/manage/settings/people', staff, { phone: mate.phone })), 'mg_ready')
  const [i] = await M.invites(db, staff, venue.id), page = await (await req('/manage/settings?open=people', staff)).text()
  assert.equal(page.match(/https:\/\/wa\.me\/[^"]*run%2F/g)?.length, 1)
  // Only the person with that number reads which other venues it is about.
  assert.doesNotMatch(await (await req(`/run/${i!.token}`, other)).text(), /Accepting also/); assert.match(await (await req(`/run/${i!.token}`, mate)).text(), /Accepting also adds you to/)
  assert.equal(said(await req(`/run/${i!.token}`, other, {})), 'err_mgr_other'); assert.equal(await V.isStaff(db, other, b.venue.id), false)
  assert.equal(said(await req(`/run/${i!.token}`, mate, {})), 'iv_in')
  for (const v of [venue, b.venue]) assert.equal(await V.isStaff(db, mate, v.id), true)
  assert.equal(said(await req('/manage/settings/people', staff, { phone: mate.phone })), 'err_mgr_here')
  // Taken back everywhere at once, and removed everywhere at once. A stranger changes nothing.
  await req('/manage/settings/people', staff, { phone: other.phone }); await req('/manage/settings/people/cancel', staff, { phone: other.phone })
  for (const v of [venue, b.venue]) assert.equal((await M.invites(db, staff, v.id)).length, 0)
  await req(`/manage/settings/people/${mate.id}/remove`, other, {}); assert.equal(await V.isStaff(db, mate, venue.id), true)
  assert.equal(said(await req(`/manage/settings/people/${mate.id}/remove`, staff, {})), 'v_removed')
  for (const v of [venue, b.venue]) assert.equal(await V.isStaff(db, mate, v.id), false)
  assert.equal(said(await req(`/manage/settings/people/${staff.id}/remove`, staff, {})), 'err_input')
})
