/** The front desk: what the screen on the counter can do, and everything it must not be able to do. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addDays, today, type User } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import { addComment } from '../src/core/comments.ts'
import * as D from '../src/core/desk.ts'
import { history } from '../src/core/history.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import * as K from '../src/core/customers.ts'
import * as P from '../src/core/passes.ts'
import { letters } from '../src/web/messages.tsx'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example', PIN = '4826'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())

const req = (path: string, o: { cookie?: string; form?: Record<string, string>; origin?: string } = {}) =>
  app.request(BASE + path, { method: o.form ? 'POST' : 'GET', redirect: 'manual', body: o.form && new URLSearchParams(o.form), headers: { ...(o.cookie && { cookie: o.cookie }), ...(o.form && { origin: o.origin ?? BASE }) } })
const set = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith('desk=')) ?? ''
/** What the page says after a change. */
const said = (r: Response) => decodeURIComponent(r.headers.getSetCookie().find((c) => c.startsWith('flash=')) ?? '')
const guest = (court: { id: number }, start_min: number, u: User, date = tomorrow()) => B.book(db, u, { court_id: court.id, date, start_min, minutes: 60, source: 'web' })
/** A venue with a link and one connected device. */
async function counter(slug: string, auto = true) {
  const at = await liveVenue(db, slug, auto), token = await D.makeDeskLink(db, at.staff, at.venue, PIN), secret = await D.connectDesk(db, token, PIN, 'Counter ' + slug)
  return { ...at, token, secret, cookie: `desk=${secret}`, desk: (await D.findDesk(db, secret))! }
}
const add = (at: { court: { id: number } }, start_min: number, over = {}) => ({ court_id: at.court.id, date: tomorrow(), start_min, minutes: 60, name: 'Walk in', ...over })

test('a device is connected once with the link and the PIN, and the link is in no address', async () => {
  const at = await liveVenue(db, 'one'), hers = `session=${await U.startSession(db, at.staff.id)}`
  await req('/manage/one/desk', { cookie: hers, form: { ask: '1', pin: '12' } })
  assert.equal((await D.deskState(db, at.staff, at.venue)).link, undefined)
  const made = await req('/manage/one/desk', { cookie: hers, form: { ask: '1', pin: PIN } })
  assert.equal(made.headers.get('location'), '/manage/one/setup?open=desk#desk')
  const { token } = (await D.deskState(db, at.staff, at.venue)).link!
  assert.match(await (await req('/manage/one/setup', { cookie: hers })).text(), new RegExp(`/desk/connect#${token}`))
  assert.equal((await req('/desk')).headers.get('location'), '/desk/connect')

  const ask = await req('/desk/connect', { form: { link: `${BASE}/desk/connect#${token}` } }), page = await ask.text()
  assert.match(page, /name="pin"/)
  assert.deepEqual([set(ask), ask.headers.get('referrer-policy'), ask.headers.get('cache-control')], ['', 'same-origin', 'no-store'])
  const wrong = await req('/desk/connect', { form: { link: token, ready: '1', pin: '1357', name: 'x' } })
  assert.deepEqual([wrong.status, set(wrong)], [400, ''])
  const done = await req('/desk/connect', { form: { link: token, ready: '1', pin: PIN, name: 'Tablet' } }), cookie = set(done)
  assert.match(await (await req('/desk/connect', { cookie })).text(), /This device is connected to/)
  assert.equal(done.headers.get('location'), '/desk')
  for (const flag of [/HttpOnly/i, /SameSite=Lax/i, /Path=\/desk(;|$)/i, /Secure/i]) assert.match(cookie, flag)
  assert.ok(!cookie.includes(token))
  const kept = await db.one(`select secret_hash from desk_devices where venue_id=$1`, [at.venue.id])
  assert.ok(!cookie.includes(kept!.secret_hash), 'only a hash is kept')
  const screen = await (await req('/desk', { cookie: cookie.split(';')[0] })).text()
  assert.match(screen, /data-desk/)
  assert.ok(!screen.includes(token))
  // The PIN is not kept in a form anybody could read.
  assert.ok(!(await db.one(`select pin_hash from desk_links where venue_id=$1`, [at.venue.id]))!.pin_hash.includes(PIN))
})

test('a PIN is 4 to 6 numbers and not an easy one', () => {
  for (const [pin, key] of [['123', 'err_pin_form'], ['1234567', 'err_pin_form'], ['12a4', 'err_pin_form'], ['', 'err_pin_form'], ['1111', 'err_pin_easy'], ['1234', 'err_pin_easy'], ['987654', 'err_pin_easy']]) assert.throws(() => D.readPin(pin), { key })
  assert.equal(D.readPin('٤٨٢٦'), PIN)
})

test('guessing the PIN: a pause after 5, the link stops after 20, and many at once count too', async () => {
  const at = await liveVenue(db, 'guess'), token = await D.makeDeskLink(db, at.staff, at.venue, PIN), turn = (pin = '7391') => code(D.connectDesk(db, token, pin, 'x'))
  for (let i = 0; i < 4; i++) assert.equal(await turn(), 'err_pin_wrong')
  assert.equal(await turn(), 'err_desk_wait')
  assert.equal(await turn(PIN), 'err_desk_wait', 'even the right one waits')
  const later = () => db.all(`update desk_links set tried_at = now() - interval '16 minutes' where token=$1`, [token])
  await later()
  const many = await Promise.all(Array.from({ length: 12 }, () => turn()))
  assert.equal(many.filter((k) => k === 'err_pin_wrong').length, 4)
  assert.equal((await db.one(`select tries from desk_links where token=$1`, [token]))!.tries, 10)
  for (const last of ['err_desk_wait', 'err_desk_stopped']) { await later(); for (let i = 0; i < 4; i++) assert.equal(await turn(), 'err_pin_wrong'); assert.equal(await turn(), last) }
  await later()
  assert.equal(await turn(PIN), 'err_desk_stopped')
  assert.equal((await D.deskState(db, at.staff, at.venue)).link!.stopped, true)
  assert.equal((await db.one(`select count(*)::int n from desk_devices where venue_id=$1`, [at.venue.id]))!.n, 0)
  // Getting in forgets the wrong ones.
  const fresh = await D.makeDeskLink(db, at.staff, at.venue, PIN)
  await code(D.connectDesk(db, fresh, '7391', 'x')); await D.connectDesk(db, fresh, PIN, 'x')
  assert.equal((await db.one(`select tries from desk_links where token=$1`, [fresh]))!.tries, 0)
  // And there is an end to how many devices there can be.
  for (let i = 1; i < D.DESK_LIMITS.devices; i++) await D.connectDesk(db, fresh, PIN, `d${i}`)
  assert.equal(await code(D.connectDesk(db, fresh, PIN, 'one more')), 'err_desk_full')
})

test('a desk of one venue can do nothing with a booking of another', async () => {
  const a = await counter('a-side'), b = await counter('b-side', false), u = await person(db, 'Lina Secret'), theirs = await guest(b.court, 1200, u), n = theirs.id
  assert.deepEqual(await Promise.all([D.deskBooking(db, a.desk, n), D.deskDecide(db, a.desk, n, true), D.deskPay(db, a.desk, n, 100, 'cash', 0), D.deskAbsent(db, a.desk, n), D.deskUndo(db, a.desk, n), D.deskPhone(db, a.desk, n, '0791234567'), D.deskMessage(db, a.desk, n, 'details'), D.deskTell(db, a.desk, n), D.deskAdd(db, a.desk, add(b, 1080)), D.deskHere(db, a.desk, n, true), D.deskSplit(db, a.desk, n, 4, 0)].map(code)), Array(11).fill('err_not_found'))
  for (const p of [`/desk/bookings/${n}`, `/desk/card?booking=${n}&amount=5&seen=0`]) { const r = await req(p, { cookie: a.cookie }); assert.equal(r.status, 404); assert.doesNotMatch(await r.text(), /Lina/) }
  for (const action of ['accept', 'decline', 'paid', 'no_show', 'undo', 'phone']) await req(`/desk/bookings/${n}`, { cookie: a.cookie, form: { action, amount: '5', by: 'cash', seen: '0', phone: '0791234567' } })
  const now = (await B.getBooking(db, n))!
  assert.deepEqual([now.status, now.paid_minor], ['pending', 0])
  assert.doesNotMatch(await (await req(`/desk?date=${tomorrow()}`, { cookie: a.cookie })).text(), /Lina/)
  assert.match(await (await req(`/desk?date=${tomorrow()}`, { cookie: b.cookie })).text(), /Lina/)
  // The person that stands for a desk is refused by the core for another venue as well.
  const by = { id: 0, name: 'x', phone: '', via: 'desk', desk: { device: a.desk.id, venue: a.venue.id } } as unknown as User
  assert.equal(await code(V.requireStaff(db, by, a.venue.id)), 'ok')
  assert.equal(await code(V.requireStaff(db, by, b.venue.id)), 'err_not_staff')
  assert.equal(await code(V.requireStaff(db, { ...by, desk: { device: a.desk.id, venue: b.venue.id } } as User, b.venue.id)), 'err_not_staff')
})

test('a device that was disconnected, ran out or never was gets nothing, at once', async () => {
  const at = await counter('gone'), paths = ['/desk/bookings/1', '/desk/card?booking=1'], shut = async (cookie: string) => {
    assert.equal((await req('/desk/alive', { cookie })).status, 401)
    for (const p of ['/desk', ...paths]) assert.equal((await req(p, { cookie })).headers.get('location'), '/desk/connect')
    const r = await req('/desk/add', { cookie, form: { court: String(at.court.id), date: tomorrow(), time: '20:00', minutes: '60', name: 'Nobody' } })
    assert.ok(!said(r).includes('added'))
    assert.equal((await db.all(`select 1 from bookings where court_id=$1`, [at.court.id])).length, 0)
  }
  assert.equal((await req('/desk/alive', { cookie: at.cookie })).status, 204)
  const second = await D.connectDesk(db, at.token, PIN, 'Second'), id2 = (await D.findDesk(db, second))!.id
  await db.all(`update desk_devices set expires_at = now() - interval '1 second' where id=$1`, [at.desk.id])
  await shut(at.cookie)
  assert.equal(await code(D.deskAdd(db, at.desk, add(at, 1200))), 'err_desk_off')
  // Nobody but this venue's managers can disconnect one.
  const other = await liveVenue(db, 'gone2')
  assert.equal(await code(D.closeDevices(db, other.staff, at.venue, id2)), 'err_not_staff')
  assert.equal(await code(D.closeDevices(db, other.staff, other.venue, id2)), 'err_not_found')
  assert.equal((await req('/desk/alive', { cookie: `desk=${second}` })).status, 204)
  await req('/manage/gone/desk/disconnect', { cookie: `session=${await U.startSession(db, at.staff.id)}`, form: { device: String(id2) } })
  await shut(`desk=${second}`)
  for (const made of ['desk=x', `desk=${at.token}`, 'desk=', `desk=${id2}`]) await shut(made)
  // The link still works after that, but not once there is a new one, and that disconnects everybody.
  const third = await D.connectDesk(db, at.token, PIN, 'Third')
  const fresh = await D.makeDeskLink(db, at.staff, at.venue)
  await shut(`desk=${third}`)
  assert.equal(await code(D.connectDesk(db, at.token, PIN, 'x')), 'err_desk_link')
  const fourth = await D.connectDesk(db, fresh, '', 'No PIN')
  await D.stopDesk(db, at.staff, at.venue)
  await shut(`desk=${fourth}`)
  assert.equal(await code(D.connectDesk(db, fresh, '', 'x')), 'err_desk_link')
})

test('a hidden venue shuts its desks, and taking a person off it shuts them for good', async () => {
  const at = await counter('team-desk'), second = await person(db, 'Second')
  await db.all(`insert into venue_staff values ($1,$2)`, [at.venue.id, second.id])
  await db.all(`update venues set status='hidden' where id=$1`, [at.venue.id])
  assert.equal(await D.findDesk(db, at.secret), undefined)
  assert.equal(await code(D.connectDesk(db, at.token, PIN, 'x')), 'err_desk_link')
  await db.all(`update venues set status='live' where id=$1`, [at.venue.id])
  assert.ok(await D.findDesk(db, at.secret))
  await V.removePerson(db, at.staff, at.venue.id, second.id)
  assert.equal(await D.findDesk(db, at.secret), undefined)
  assert.equal(await code(D.connectDesk(db, at.token, PIN, 'x')), 'err_desk_link')
  const { link } = await D.deskState(db, at.staff, at.venue)
  assert.ok(link!.pin && link!.token !== at.token)
  assert.ok(await D.connectDesk(db, link!.token, PIN, 'Again'))
})

test('the cookie of a desk opens no other page, and shows no totals', async () => {
  const at = await counter('walls'), u = await person(db, 'Omar'), b = await guest(at.court, 1200, u)
  await db.all(`update bookings set note='kept for managers' where id=$1`, [b.id])
  for (const p of ['', '/customers', '/prices', '/money', '/history', '/setup', '/hours', '/week', '/regulars', `/bookings/${b.id}`]) for (const root of ['/manage/walls', '/manage']) {
    const r = await req(root + p, { cookie: at.cookie })
    assert.ok([303, 302, 401, 403, 404].includes(r.status), `${root + p} answered ${r.status}`)
    assert.doesNotMatch(await r.text(), /Omar/)
  }
  // Nor by putting the same secret where a signed-in person's would be.
  assert.notEqual((await req('/manage', { cookie: `session=${at.secret}` })).status, 200)
  for (const [p, f] of [['/desk', { ask: '1', pin: '7391' }], ['/desk/off', {}], ['/desk/disconnect', {}], ['/prices', { price: '1' }], ['/settings', { live: '1' }]] as [string, Record<string, string>][]) await req('/manage/walls' + p, { cookie: at.cookie, form: f })
  assert.equal((await D.deskState(db, at.staff, at.venue)).link!.token, at.token)
  assert.equal((await req('/desk/alive', { cookie: at.cookie })).status, 204)
  // Somebody else who is signed in to the same browser does not show through either.
  const both = await (await req(`/desk?date=${tomorrow()}`, { cookie: `${at.cookie}; session=${await U.startSession(db, (await person(db, 'Passer')).id)}` })).text()
  assert.match(both, /Omar/)
  assert.doesNotMatch(both + await (await req(`/desk/bookings/${b.id}`, { cookie: at.cookie })).text(), /kept for managers/)
  assert.doesNotMatch(both, /href="\/manage/)
  assert.ok((await D.deskDay(db, at.desk, tomorrow())).bookings.every((x) => !('no_shows' in x)))
})

test('a manager connects the counter in the browser they are signed in to', async () => {
  const at = await counter('own'), hers = `session=${await U.startSession(db, at.staff.id)}`, page = await (await req('/desk/connect', { cookie: hers })).text()
  // What public/app.js puts in every form: whose page it is on. The front desk is nobody's.
  assert.doesNotMatch(page, /data-account="\d/)
  const done = await req('/desk/connect', { cookie: hers, form: { link: at.token, ready: '1', pin: PIN, name: 'Same browser', page_of: '' } }), cookie = `${hers}; ${set(done).split(';')[0]}`
  assert.equal(done.headers.get('location'), '/desk')
  const lana = await D.addCashier(db, at.staff, at.venue, { name: 'Lana' }), pin = (await D.cashiers(db, at.staff, at.venue))[0]!.pin!
  assert.equal((await req('/desk/person', { cookie, form: { cashier: String(lana), pin, page_of: '' } })).headers.get('location'), '/desk')
  assert.match(await (await req('/desk', { cookie })).text(), /<h2>Lana<\/h2>/)
  // Connecting a counter signed them out here. Everywhere else such a form still does nothing.
  assert.equal(await U.sessionUser(db, hers.slice(8)), undefined); const again = `session=${await U.startSession(db, at.staff.id)}`
  assert.match(decodeURIComponent((await req('/manage/own/desk/off', { cookie: again, form: { page_of: '' } })).headers.get('set-cookie') ?? ''), /err_other_user/)
})
test('the days a desk sees and books: yesterday to two weeks from now', async () => {
  const at = await counter('range'), t = today(TZ), far = addDays(t, D.DESK_DAYS.ahead + 1), u = await person(db, 'Faraway')
  assert.equal((await D.deskDay(db, at.desk, addDays(t, 14))).date, addDays(t, 14))
  for (const d of [far, addDays(t, -2), 'x', '2020-01-01']) assert.notEqual((await D.deskDay(db, at.desk, d)).date, d)
  assert.equal(await code(D.deskAdd(db, at.desk, add(at, 1200, { date: far }))), 'err_desk_day')
  await B.addByVenue(db, at.staff, at.venue, { court_id: at.court.id, date: far, start_min: 1200, minutes: 60, name: u.name })
  const n = (await db.one(`select max(id)::int id from bookings`))!.id
  assert.equal(await code(D.deskBooking(db, at.desk, n)), 'err_not_found')
  assert.equal(await code(D.deskPay(db, at.desk, n, 3000, 'cash', 0)), 'err_not_found')
})

test('another site cannot press for a desk, and one device cannot do much at once', async () => {
  const at = await counter('calm'), f = { court: String(at.court.id), date: tomorrow(), time: '20:00', minutes: '60', name: 'Forged' }
  assert.equal((await req('/desk/add', { cookie: at.cookie, form: f, origin: 'https://evil.example' })).status, 403)
  assert.equal((await D.deskDay(db, at.desk, tomorrow())).bookings.length, 0)
  const keys: string[] = []
  for (let i = 0; i < D.DESK_LIMITS.perMinute + 2; i++) keys.push(await code(D.deskAbsent(db, at.desk, 1e6)))
  assert.deepEqual([keys[0], keys.at(-1)], ['err_not_found', 'err_desk_fast'])
  assert.equal(await code(D.deskAdd(db, at.desk, add(at, 1200))), 'err_desk_fast')
  // The limit on new bookings is for all desks of the venue together.
  await db.all(`update desk_devices set acts_at = now() - interval '2 minutes'`)
  await db.all(`insert into history (venue_id, action, via) select $1, 'added', 'desk' from generate_series(1, ${D.DESK_LIMITS.adds})`, [at.venue.id])
  assert.equal(await code(D.deskAdd(db, at.desk, add(at, 1200))), 'err_desk_fast')
})

test('at the counter: book, take the money, take it back, and History says which device', async () => {
  const at = await counter('work'), n = await D.deskAdd(db, at.desk, add(at, 1200, { phone: '0791112233' })), get = async () => (await B.getBooking(db, n))!
  assert.deepEqual([(await get()).price_minor, (await get()).source, (await get()).status], [30_000, 'venue', 'confirmed'])
  assert.notEqual(await code(D.deskAdd(db, at.desk, add(at, 1230))), 'ok', 'the court is taken')
  assert.equal(await code(D.deskAdd(db, at.desk, add(at, 600))), 'err_closed')
  assert.equal(await code(D.deskPay(db, at.desk, n, -100, 'cash', 0)), 'err_money')
  assert.equal(await code(D.deskPay(db, at.desk, n, 1000, 'online', 0)), 'err_money')
  assert.notEqual(await code(D.deskPay(db, at.desk, n, 90_000, 'cash', 0)), 'ok', 'not more than is left')
  await req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { action: 'paid', amount: '30', by: 'cash', seen: '0', date: tomorrow() } })
  assert.equal((await get()).paid_minor, 30_000)
  await req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { action: 'paid', amount: '30', by: 'cash', seen: '0', date: tomorrow() } })
  assert.equal((await get()).paid_minor, 30_000, 'pressed twice, counted once')
  await D.deskUndo(db, at.desk, n)
  assert.equal((await get()).paid_minor, 0)
  // A card is typed on the machine first.
  const step = await req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { action: 'paid', amount: '10', by: 'card', seen: '0', date: tomorrow() } })
  assert.match(step.headers.get('location')!, /^\/desk\/card\?/)
  assert.equal((await get()).paid_minor, 0)
  assert.match(await (await req(step.headers.get('location')!, { cookie: at.cookie })).text(), /data-cardstep/)
  const wa = (await req(`/desk/bookings/${n}/message`, { cookie: at.cookie, form: { what: 'details' } })).headers.get('location')!
  assert.match(wa, /^https:\/\/wa\.me\/962791112233\?text=/)
  assert.ok(!wa.includes(at.token))
  // A booking typed by mistake can go again, but not one a customer or a manager made.
  assert.equal(await D.deskUndo(db, at.desk, n), 'added')
  assert.equal((await get()).status, 'cancelled')
  const own = await guest(at.court, 1080, await person(db, 'Guest'))
  assert.equal(await code(D.deskUndo(db, at.desk, own.id)), 'err_status')
  await B.addPayment(db, at.staff, own.id, 5000, 'cash', { seen: 0 })
  assert.equal(await code(D.deskUndo(db, at.desk, own.id)), 'err_status', 'what a manager took is not the desk\'s to undo')
  const page = await (await req('/manage/history', { cookie: `session=${await U.startSession(db, at.staff.id)}` })).text()
  assert.match(page, /Front desk, Counter work/)
  const list: string[] = (await history(db, at.staff, [at.venue.id])).list.map((e) => e.action)
  for (const a of ['added', 'paid', 'desk_in', 'desk_on']) assert.ok(list.includes(a), a)
})

test('a request is answered, and a customer who did not come is marked and unmarked', async () => {
  const at = await counter('ask', false), u = await person(db, 'Rana'), yes = await guest(at.court, 1080, u), no = await guest(at.court, 1200, u)
  assert.match(await (await req('/desk', { cookie: at.cookie })).text(), /id="confirm"[\s\S]*Rana/)
  // The desk is on today, the request is for tomorrow: the calendar goes there.
  const said = await req(`/desk/bookings/${yes.id}`, { cookie: at.cookie, form: { action: 'accept', date: today(TZ) } })
  assert.equal(said.headers.get('location'), `/desk?date=${tomorrow()}&new=${yes.id}`); assert.match(decodeURIComponent(said.headers.getSetCookie().find((s) => s.startsWith('flash=')) ?? ''), /done_confirm_on.*Rana/)
  await req(`/desk/bookings/${no.id}`, { cookie: at.cookie, form: { action: 'decline' } })
  assert.deepEqual([(await B.getBooking(db, yes.id))!.status, (await B.getBooking(db, no.id))!.status], ['confirmed', 'declined'])
  assert.notEqual(await code(D.deskAbsent(db, at.desk, yes.id)), 'ok', 'not before it began')
  await db.all(`update bookings set during = tstzrange(now() - interval '30 minutes', now() + interval '30 minutes') where id=$1`, [yes.id])
  await D.deskAbsent(db, at.desk, yes.id)
  assert.equal((await B.getBooking(db, yes.id))!.status, 'no_show')
  await D.deskUndo(db, at.desk, yes.id)
  assert.equal((await B.getBooking(db, yes.id))!.status, 'completed')
})

test('an old link only answers requests, until a new one takes its place', async () => {
  const at = await liveVenue(db, 'oldlink', false), old = 'old-kind-of-desk-link-9', u = await person(db, 'Asker')
  await db.all(`update venues set desk_token=$2 where id=$1`, [at.venue.id, old])
  const sure = await guest(at.court, 1080, await person(db, 'Hidden Name'))
  await B.updateByVenue(db, at.staff, sure.id, 'confirm')
  const b = await guest(at.court, 1200, u), page = await req(`/desk/${old}`), text = await page.text()
  assert.match(text, /Asker/)
  assert.doesNotMatch(text, /Hidden Name|data-desk/)
  assert.equal(set(page), '')
  assert.equal(await code(D.connectDesk(db, old, '', 'x')), 'err_desk_link')
  await req(`/desk/${old}/${b.id}`, { form: { action: 'paid', amount: '30', by: 'cash', seen: '0', ok: '1' } })
  assert.deepEqual([(await B.getBooking(db, b.id))!.status, (await B.getBooking(db, b.id))!.paid_minor], ['confirmed', 0])
  assert.equal((await D.deskState(db, at.staff, await V.getVenue(db, 'oldlink'))).old, true)
  await D.makeDeskLink(db, at.staff, at.venue, PIN)
  assert.equal((await req(`/desk/${old}`)).status, 404)
})

test('without a script everything is a page of its own', async () => {
  const at = await counter('plain'), n = await D.deskAdd(db, at.desk, add(at, 1200)), q = `date=${tomorrow()}`
  assert.match(await (await req('/desk/connect')).text(), /<form[^>]*method="post" action="\/desk\/connect"/)
  const form = await (await req(`/desk?${q}&court=${at.court.id}&time=18:00&add=1`, { cookie: at.cookie })).text()
  assert.match(form, /action="\/desk\/add"/)
  assert.doesNotMatch(form.split('id="add"')[1]!.split('>')[0]!, /popover/)
  assert.match(await (await req(`/desk/bookings/${n}`, { cookie: at.cookie })).text(), /name="action" value="paid"/)
  await req('/desk/leave', { cookie: at.cookie, form: {} })
  assert.equal(await D.findDesk(db, at.secret), undefined)
})

test('a message never holds the link that can cancel, and only that link makes the page the customer\'s own', async () => {
  const at = await counter('nocancel', false), book = async (start_min: number) => (await B.book(db, { guest: true, name: 'Guest', phone: '0791112233', lang: 'en' }, { court_id: at.court.id, date: tomorrow(), start_min, minutes: 60, source: 'web', channel: 'link' })) as B.Booking
  const b = await book(1080), token = b.guest_token!
  await req(`/desk/bookings/${b.id}`, { cookie: at.cookie, form: { action: 'accept' } })
  const wa = async (path: string, form = {}) => new URL((await req(`/desk/bookings/${b.id}/${path}`, { cookie: at.cookie, form })).headers.get('location')!).searchParams.get('text')!
  const texts = [await wa('tell'), await wa('message', { what: 'details' }), await wa('message', { what: 'remind' })]
  for (const text of texts) assert.ok(!text.includes(token))
  assert.doesNotMatch(await (await req(`/desk/bookings/${b.id}`, { cookie: at.cookie })).text(), new RegExp(token))
  const link = texts[1]!.match(/\/r\/\S+/)![0].replace(/\.$/, ''), page = await (await req(link)).text()
  assert.match(page, /You(&#39;|')re playing/); assert.doesNotMatch(page, /Guest|JOD/)
  assert.ok(!page.includes(token))
  assert.doesNotMatch(page, /\/cancel/); assert.match(page, /booking\.ics/)
  for (const p of [`${link}/cancel`, `/r/${link.split('/').at(-1)}/cancel`]) await req(p, { form: {} })
  assert.equal((await req(link.replace(/.$/, (l) => (l === '0' ? '1' : '0')))).status, 404)
  assert.equal((await B.getBooking(db, b.id))!.status, 'confirmed')
  // The guest's own link still cancels.
  const open = await req(`/r/${token}`); assert.equal(open.headers.get('location'), link)
  const cookie = /mine=[^;]+/.exec(open.headers.get('set-cookie')!)![0]
  assert.match(await (await req(link, { cookie })).text(), /\/cancel/)
  await req(`${link}/cancel`, { cookie, form: {} })
  assert.equal((await B.getBooking(db, b.id))!.status, 'cancelled')
})

test('a booking outside the opening hours is on the screen, so the counter never sees an empty court that is taken', async () => {
  const at = await counter('early-bird'), early = await B.addByVenue(db, at.staff, at.venue, { ...add(at, 600), name: 'Early group' } as any)
  assert.ok(early)
  assert.match(await (await req(`/desk?date=${tomorrow()}`, { cookie: at.cookie })).text(), /<b dir="auto">Early group<\/b>/)
})

test('counting the drawer: the desk sees what should be there, and the manager who counted', async () => {
  const at = await counter('drawer'), b = await D.deskAdd(db, at.desk, add(at, 1200))
  await D.deskPay(db, at.desk, b, 30_000, 'cash', 0)
  const sara = await D.addCashier(db, at.staff, at.venue, { name: 'Sara' }); await req('/desk/person', { cookie: at.cookie, form: { cashier: String(sara), pin: (await D.cashiers(db, at.staff, at.venue))[0]!.pin! } }); at.desk = (await D.findDesk(db, at.secret))!
  assert.match((await (await req('/desk', { cookie: at.cookie })).text()).split('id="drawer"')[1]!, /How much cash is in the drawer now\?[\s\S]*at least JOD\s30/)
  // Money that came in while they counted: they look again.
  assert.equal(await code(D.deskCount(db, at.desk, { counted: 1, seen: 1 })), 'err_cash_moved')
  const r = await req('/desk/count', { cookie: at.cookie, form: { counted: '25', seen: '30000' } }), page = await (await req('/desk', { cookie: at.cookie })).text(), drawer = page.split('id="drawer"')[1]!.split('id="calendar"')[0]!
  assert.match(drawer, /JOD\s5 missing/); assert.match(drawer, /You counted JOD\s25\. There should be JOD\s30/); assert.match(said(r), /cq_short/)
  const { counts: [k] } = await K.cash(db, at.staff, at.venue)
  assert.deepEqual([k!.taken_minor, k!.counted_minor, k!.difference, k!.who], [30_000, 25_000, -5000, 'Sara, Counter drawer'])
  await req('/desk/count', { cookie: at.cookie, form: { took: String(k!.id), out: '5', note: 'Water' } }); const [k2] = (await K.cash(db, at.staff, at.venue)).counts; assert.deepEqual([k2!.out_minor, k2!.difference, k2!.note], [5_000, 0, 'Water'])
  assert.match(await (await req('/manage/history', { cookie: `session=${await U.startSession(db, at.staff.id)}` })).text(), /Front desk, Sara, Counter drawer/)
  // The desk takes back its own latest count, and not one a manager made.
  await D.deskCountOff(db, at.desk, k!.id)
  assert.equal((await K.cash(db, at.staff, at.venue)).taken, 30_000)
  await K.countCash(db, at.staff, at.venue, { counted: 30_000, seen: 30_000 })
  const own = (await K.cash(db, at.staff, at.venue)).counts[0]!.id
  assert.equal(await D.deskCounted(db, at.desk), undefined)
  assert.equal(await code(D.deskCountOff(db, at.desk, own)), 'err_status')
  // A manager still has to have seen the sum.
  assert.equal(await code(K.countCash(db, at.staff, at.venue, { counted: 1, seen: NaN })), 'err_money')
})

test('who has arrived: from an hour before the game, by hand or by paying at the counter', async () => {
  const at = await counter('here'), one = await D.deskAdd(db, at.desk, add(at, 1080)), two = await D.deskAdd(db, at.desk, add(at, 1200)), here = async () => [...(await D.arrivals(db, at.desk, [one, two]))]
  assert.equal(await code(D.deskHere(db, at.desk, one, true)), 'err_status', 'not the day before')
  await db.all(`update bookings set during = tstzrange(now() + interval '30 minutes', now() + interval '60 minutes') where id=$1`, [one])
  await db.all(`update bookings set during = tstzrange(now() + interval '70 minutes', now() + interval '100 minutes') where id=$1`, [two])
  await req(`/desk/bookings/${one}`, { cookie: at.cookie, form: { action: 'here' } }); assert.deepEqual(await here(), [one])
  await req(`/desk/bookings/${one}`, { cookie: at.cookie, form: { action: 'not_here' } }); assert.deepEqual(await here(), [])
  await D.deskPay(db, at.desk, one, 1000, 'cliq', 0); assert.deepEqual(await here(), [], 'a transfer can come from home')
  await D.deskPay(db, at.desk, one, 1000, 'cash', 1000); assert.deepEqual(await here(), [one])
  await D.deskPay(db, at.desk, two, 1000, 'cash', 0); assert.deepEqual(await here(), [one], 'too early to be here for the game')
})

test('four players pay a part each at the counter', async () => {
  const at = await counter('parts'), n = await D.deskAdd(db, at.desk, add(at, 1200)), get = async () => (await B.getBooking(db, n))!, press = (form: Record<string, string>) => req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { stay: '1', date: tomorrow(), ...form } })
  assert.equal((await press({ action: 'split', people: '4', seen: '0' })).headers.get('location'), `/desk/bookings/${n}`)
  await press({ action: 'paid', pick: '1:7.5', by: 'cash', seen: '0' })
  assert.deepEqual([(await get()).paid_minor, B.sharesLeft(await get())], [7500, 3])
  const card = (await press({ action: 'paid', pick: '2:15', by: 'card', seen: '7500' })).headers.get('location')!, step = await (await req(card, { cookie: at.cookie })).text()
  assert.match(step, /name="share" value="2"/); assert.equal((await get()).paid_minor, 7500)
  await press({ action: 'paid', amount: '15', share: '2', by: 'card', typed: '1', seen: '7500' })
  assert.deepEqual([(await get()).paid_minor, B.sharesLeft(await get())], [22_500, 1])
  const parts = await D.deskParts(db, at.desk, await get())
  assert.deepEqual(parts.map((p) => p.undo), [false, true], 'only the last one can be taken back')
  await press({ action: 'paid', amount: '1', by: 'transfer', seen: '22500' }); assert.equal((await get()).paid_minor, 22_500)
})

test('finding a booking by name or number stays inside the venue and its days', async () => {
  const at = await counter('find'), other = await counter('find2'), far = addDays(today(TZ), D.DESK_DAYS.ahead + 3), names = async (q: string) => (await D.deskFind(db, at.desk, q)).map((b) => b.customer_name)
  await D.deskAdd(db, at.desk, add(at, 1080, { name: 'Laila Haddad', phone: '0791239876' })); await D.deskAdd(db, other.desk, add(other, 1080, { name: 'Laila Other', phone: '0791239876' }))
  await B.addByVenue(db, at.staff, at.venue, { court_id: at.court.id, date: far, start_min: 1200, minutes: 60, name: 'Laila Later' })
  for (const q of ['laila', '0791239876', '9876', '٩٨٧٦', '+962 79 123']) assert.deepEqual(await names(q), ['Laila Haddad'], q)
  for (const q of ['%', '_a', '7', 'zz', '']) assert.deepEqual(await names(q), [], q)
  // A zero character is refused by the database, so it is an answer and not an error page, and it is never quietly dropped.
  for (const [p, status] of [['/desk?q=%00', 200], ['/desk?q=lai%00la', 400]] as const) assert.equal((await req(p, { cookie: at.cookie })).status, status, p)
  assert.match(await (await req('/desk?q=laila', { cookie: at.cookie })).text(), /id="found"[\s\S]*Laila Haddad/)
})

test('the counter opens the hours that are folded away, and adds a booking on any day of the week it can see', async () => {
  const at = await counter('fold'); await db.all('update courts set open_min=480 where venue_id=$1', [at.venue.id])
  const day = tomorrow(), see = async (q: string) => (await req(`/desk?date=${day}${q}`, { cookie: at.cookie })).text(), first = (h: string) => Number(h.match(/data-first="(\d+)"/)?.[1])
  await D.deskAdd(db, at.desk, add(at, 1260))
  const folded = await see(''), whole = await see('&whole=1')
  assert.match(folded, /class="foldrow num"[^>]*whole=1/); assert.ok(first(whole) < first(folded)); assert.doesNotMatch(whole, /class="foldrow num"[^>]*whole=1/)
  const days = (h: string) => [...h.matchAll(/<a class="agadd[^>]*data-d="([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(days(await see('&view=week')), Array.from({ length: 7 }, (_, i) => addDays(day, i)))
  // Yesterday can be seen, but nothing is booked there. After midnight the desk is still at yesterday, until its last court closes.
  assert.equal(days(await (await req(`/desk?date=${addDays(today(TZ), -1)}&view=week`, { cookie: at.cookie })).text())[0], (await D.deskDay(db, at.desk)).today)
})

test('the one-press counter of the demo is nowhere else', async () => {
  const r = await req('/demo/desk', { form: {} })
  assert.equal(set(r), ''); assert.notEqual(r.headers.get('location'), '/desk')
})

test('a cashier of the demo who was removed is back when somebody presses their button', async () => {
  const at = await counter('back'), here = async () => (await db.all('select name from cashiers where venue_id=$1 and closed_at is null order by name', [at.venue.id])).map((r) => r.name)
  await db.all('delete from cashiers where venue_id=$1', [at.venue.id])
  await D.demoDesk(db, at.venue.slug, 'Sara'); assert.deepEqual(await here(), ['Sara', 'Yazan'])
  await db.all(`update cashiers set closed_at=now() where venue_id=$1 and name='Yazan'`, [at.venue.id])
  await D.demoDesk(db, at.venue.slug, 'Sara'); assert.deepEqual(await here(), ['Sara'])
  await D.demoDesk(db, at.venue.slug, 'Yazan'); await D.demoDesk(db, at.venue.slug, 'Yazan'); assert.deepEqual(await here(), ['Sara', 'Yazan'])
  assert.ok((await db.one(`select p.pin from desk_devices d join cashiers p on p.id=d.person_id where d.venue_id=$1 and p.name='Yazan' order by d.id desc limit 1`, [at.venue.id]))?.pin)
})

test('the page somebody writes about is one of ours, whatever stands between the slashes', async () => {
  const bad = ['//evil.example', '/\0/evil.example', '/\0\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\\evil.example', 'https://evil.example']
  for (const page of [...bad, '/venues']) await req('/feedback', { form: { kind: 'idea', note: `from ${JSON.stringify(page)}`, page } })
  assert.deepEqual((await db.all(`select distinct page from feedback where kind='idea' order by 1`)).map((r) => r.page), ['', '/venues'])
  // The form has a way back without sending anything, also for a cashier.
  const way = async (referer?: string) => (await (await app.request(`${BASE}/feedback`, { headers: referer ? { referer } : {} })).text()).match(/<a class="btn quiet full" href="([^"]*)"/)?.[1]
  assert.deepEqual([await way(`${BASE}/desk`), await way('https://evil.example/desk'), await way()], ['/desk', '/', '/'])
  for (const page of bad) assert.equal(await code(addComment(db, undefined, { note: 'hello', page }, '', 'en')), 'err_input', page)
})

test('the counter moves, corrects, reprices and calls off a booking, and History says who', async () => {
  const at = await counter('quick'), other = await liveVenue(db, 'quick-next', true), sent = (n: number, form: Record<string, string>, cookie = at.cookie) => req(`/desk/bookings/${n}`, { cookie, form })
  const n = await D.deskAdd(db, at.desk, add(at, 1200, { phone: '0791112233' })), get = async (id = n) => (await B.getBooking(db, id))!
  const where = { court: String(at.court.id), date: tomorrow(), minutes: '90' }
  // The price before anything is booked, for the counter and for the venue, and for nobody else.
  const q = `courts=${at.court.id}&date=${tomorrow()}&time=20:00&minutes=60`
  assert.match(await (await req(`/desk/cost?${q}`, { cookie: at.cookie })).text(), /30/)
  assert.equal((await req(`/desk/cost?${q}`)).status, 401)
  assert.ok((await req(`/manage/${at.venue.slug}/cost?${q}`, { cookie: `session=${await U.startSession(db, other.staff.id)}` })).status >= 400)
  await db.all(`update bookings set note='kept for managers' where id=$1`, [n])
  const page = await (await req(`/desk/bookings/${n}`, { cookie: at.cookie })).text()
  assert.match(page, /value="edit"/); assert.doesNotMatch(page, /kept for managers|\/manage\//)
  // Moved, longer, corrected and dearer in one go. The calendar comes back to it.
  const to = (await sent(n, { action: 'edit', ...where, time: '18:00', amount: '40', name: 'Rami A', phone: '0791112233' })).headers.get('location')!
  assert.match(to, new RegExp(`^/desk\\?date=${tomorrow()}&new=${n}`))
  const now = await get()
  assert.deepEqual([now.price_minor, now.customer_name, now.note, (+now.ends - +now.starts) / 60_000], [40_000, 'Rami A', 'kept for managers', 90])
  await sent(n, { action: 'move', ...where, time: '19:00' })
  assert.deepEqual([+(await get()).starts - +now.starts, (await get()).price_minor], [3_600_000, 40_000], 'dragging keeps the price')
  await sent(n, { action: 'price', amount: '25', stay: '1' })
  assert.equal((await get()).price_minor, 25_000)
  // Only the price in the same form: History doesn't call that a move.
  const moves = async () => (await history(db, at.staff, [at.venue.id])).list.filter((e) => e.action === 'moved').length, before = await moves()
  await sent(n, { action: 'edit', ...where, time: '19:00', amount: '28', name: 'Rami A', phone: '0791112233' })
  assert.deepEqual([(await get()).price_minor, await moves()], [28_000, before])
  const go = (o: object, id = n) => code(D.deskEdit(db, at.desk, id, { court_id: at.court.id, date: tomorrow(), start_min: 1140, minutes: 60, ...o }))
  assert.equal(await go({ start_min: 300 }), 'err_closed')
  assert.equal(await go({ date: addDays(tomorrow(), 60) }), 'err_desk_day')
  assert.equal(await go({ court_id: other.court.id }), 'err_not_found')
  // A customer's own booking: moved and made cheaper, never dearer. Another venue's is out of reach.
  const own = await guest(at.court, 1260, await person(db, 'Guest'))
  assert.equal(await go({ start_min: 1260, price_minor: 90_000 }, own.id), 'err_price_up')
  assert.notEqual(await go({ start_min: 1140 }, own.id), 'ok', 'somebody plays then')
  const far = await guest(other.court, 1200, await person(db, 'Far'))
  for (const p of [() => D.deskCancel(db, at.desk, far.id), () => D.deskPrice(db, at.desk, far.id, 0)]) assert.equal(await code(p()), 'err_not_found')
  // Closed time stays a manager's.
  const { ids } = await B.addByVenue(db, at.staff, at.venue, { court_id: at.court.id, date: tomorrow(), start_min: 1080, minutes: 60, block: true })
  assert.equal(await code(D.deskCancel(db, at.desk, ids[0]!)), 'err_status')
  assert.equal(await go({}, ids[0]!), 'err_status')
  await sent(own.id, { action: 'cancel', date: tomorrow() })
  assert.equal((await get(own.id)).status, 'cancelled')
  const list = (await history(db, at.staff, [at.venue.id])).list.filter((e) => e.via === 'desk').map((e) => e.action)
  for (const a of ['moved', 'edited', 'booking_price', 'cancelled'] as const) assert.ok(list.includes(a), a)
})

test('money that came in can\'t disappear behind a cancelled or cheaper booking, and managers see those beside the cash count', async () => {
  const at = await counter('hide'), paid = async (start: number, name: string) => { const n = await D.deskAdd(db, at.desk, add(at, start, { name })); await D.deskPay(db, at.desk, n, 30_000, 'cash', 0); return n }
  const get = async (n: number) => (await B.getBooking(db, n))!, cut = () => K.cutAtDesk(db, at.staff, at.venue)
  const free = await paid(1080, 'Made free'), off = await paid(1140, 'Called off')
  assert.equal((await D.deskUndoable(db, at.desk, await get(free)))?.what, 'payment', 'a slip can be taken back')
  assert.deepEqual(await cut(), [])
  await D.deskPrice(db, at.desk, free, 0); await D.deskCancel(db, at.desk, off)
  for (const n of [free, off]) { assert.equal(await code(D.deskUndo(db, at.desk, n)), 'err_status'); assert.equal((await get(n)).paid_minor, 30_000) }
  // The same through the form that moves it, together with another time.
  const both = await paid(1200, 'Moved cheap')
  await D.deskEdit(db, at.desk, both, { court_id: at.court.id, date: tomorrow(), start_min: 1260, minutes: 60, price_minor: 5000 })
  assert.equal(await code(D.deskUndo(db, at.desk, both)), 'err_status')
  // The other way round: taken back first, then called off. Nothing is hidden there, because managers see both.
  const back = await paid(1200, 'Taken back'); await D.deskUndo(db, at.desk, back); await D.deskCancel(db, at.desk, back)
  // Typed in by mistake and gone at once is not worth a line, and a dearer one neither.
  await D.deskCancel(db, at.desk, await D.deskAdd(db, at.desk, add(at, 1200, { name: 'Mistake' })))
  const up = await D.deskAdd(db, at.desk, add(at, 1200, { name: 'Dearer' })); await D.deskEdit(db, at.desk, up, { court_id: at.court.id, date: tomorrow(), start_min: 1200, minutes: 60, price_minor: 40_000 })
  assert.deepEqual((await cut()).map((e) => [e.customer, e.action, e.paid, e.back]), [['Taken back', 'cancelled', 0, 30_000], ['Moved cheap', 'moved', 30_000, 0], ['Called off', 'cancelled', 30_000, 0], ['Made free', 'booking_price', 30_000, 0]])
  assert.equal((await K.cash(db, at.staff, at.venue)).taken, 90_000, 'the drawer still expects what was recorded')
  // Only managers of this venue, on their own page.
  const page = async (u: User) => (await req(`/manage/${at.venue.slug}/cash`, { cookie: `session=${await U.startSession(db, u.id)}` }))
  assert.match(await (await page(at.staff)).text(), /4 bookings cancelled or made cheaper at the front desk/)
  assert.ok((await page((await liveVenue(db, 'hide-next', true)).staff)).status >= 400)
  assert.doesNotMatch(await (await req('/desk', { cookie: at.cookie })).text(), /made cheaper/)
  // A count at the counter leaves them in sight. A manager's own count begins again.
  await D.deskCount(db, at.desk, { counted: 90_000, seen: 90_000 }); assert.equal((await cut()).length, 4)
  await K.countCash(db, at.staff, at.venue, { counted: 0, seen: 0 }); assert.deepEqual(await cut(), [])
})

test('a booking can go to a court of another sport, at the price of that court, and managers see a dearer place given away for less', async () => {
  const at = await counter('sports'), other = await liveVenue(db, 'sports-next', true), get = async (n: number) => (await B.getBooking(db, n))!
  await V.saveCourt(db, at.staff, at.venue.id, { name: 'Tennis', sport: 'tennis', open: '16:00', close: '01:00', price: '50' })
  const tennis = (await V.courts(db, at.venue.id)).find((c) => c.name === 'Tennis')!, to = (o: object = {}) => ({ court_id: tennis.id, date: tomorrow(), start_min: 1200, minutes: 60, ...o })
  const usual = await D.deskAdd(db, at.desk, add(at, 1200, { name: 'Usual' }))
  // What it will cost and what is free there, before anything is saved, for this counter alone.
  const cost = `/desk/bookings/${usual}/price?${new URLSearchParams({ court: String(tennis.id), date: tomorrow(), time: '20:00', minutes: '60' })}`, room = `/desk/bookings/${usual}/room?date=${tomorrow()}`
  assert.equal((await (await req(cost, { cookie: at.cookie })).json() as { raw: string }).raw, '50')
  const free = await (await req(room, { cookie: at.cookie })).json() as { courts: { id: number }[] }
  assert.deepEqual(free.courts.map((c) => c.id).sort(), [at.court.id, tennis.id].sort()); assert.doesNotMatch(JSON.stringify(free), /Usual/)
  const next = await D.connectDesk(db, await D.makeDeskLink(db, other.staff, other.venue, PIN), PIN, 'Next')
  for (const path of [cost, room, cost.replace('/desk', `/manage/${at.venue.slug}`), room.replace('/desk', `/manage/${at.venue.slug}`)]) for (const cookie of [undefined, `desk=${next}`, `session=${await U.startSession(db, other.staff.id)}`]) assert.notEqual((await req(path, { cookie })).status, 200)
  // The price follows. Given away for less, it stands beside the cash count.
  await D.deskEdit(db, at.desk, usual, to()); assert.deepEqual([(await get(usual)).price_minor, (await get(usual)).court], [50_000, 'Tennis'])
  assert.deepEqual(await K.cutAtDesk(db, at.staff, at.venue), [])
  const cheap = await D.deskAdd(db, at.desk, add(at, 1080, { name: 'Friend' })); await D.deskEdit(db, at.desk, cheap, to({ start_min: 1080, price_minor: 30_000 }))
  assert.deepEqual((await K.cutAtDesk(db, at.staff, at.venue)).map((e) => [e.customer, e.action]), [['Friend', 'moved']])
  // Two people change it at the same time: the second hears that it is another booking now.
  const was = B.stateOf(await get(cheap)); await D.deskPrice(db, at.desk, cheap, 25_000)
  const late = await req(`/desk/bookings/${cheap}`, { cookie: at.cookie, form: { action: 'edit', was, court: String(tennis.id), date: tomorrow(), time: '21:00', minutes: '60', amount: '30', name: 'Friend' } })
  assert.match(said(late), /err_stale/); assert.equal((await get(cheap)).price_minor, 25_000)
  // With an open game on it, the sport stays: other players came for it.
  const u = await person(db, 'Host'), game = await guest(at.court, 1320, u)
  await db.all(`insert into matches (kind,sport,host_id,booking_id,starts_at,minutes,spots,city_id) values ('players','padel',$1,$2,$3,60,4,$4)`, [u.id, game.id, game.starts, u.city_id])
  assert.equal(await code(D.deskEdit(db, at.desk, game.id, to({ start_min: 1320 }))), 'err_sport_game')
  // Somebody who booked it themselves pays the usual price of the new place at most.
  const own = await guest(at.court, 1380, await person(db, 'Own'))
  assert.equal(await code(D.deskEdit(db, at.desk, own.id, to({ start_min: 1380, price_minor: 60_000 }))), 'err_price_up')
  assert.equal(await code(D.deskEdit(db, at.desk, own.id, to({ start_min: 1380 }))), 'ok'); assert.equal((await get(own.id)).price_minor, 50_000)
  // Dearer than they agreed to: they hear the new price and can cancel, also inside the venue's notice and at the same hour.
  const now = await get(own.id); assert.ok(now.moved); assert.ok(B.canCancel(now, new Date(+now.starts - 60_000)))
  assert.deepEqual((await db.all(`select vars->>'from' a, vars->>'to' b from alerts where booking_id=$1 and kind='book_moved'`, [own.id])), [{ a: '30000', b: '50000' }])
  assert.match(decodeURIComponent((await req(`/desk/bookings/${own.id}/tell`, { cookie: at.cookie, form: {} })).headers.get('location')!), /50/)
  for (const event of ['moved', 'booked'] as const) assert.match(letters(BASE)(event, now, [now], 'en').body, /JOD.50/)
  // Two saves of the same form at the same moment: only one goes through.
  const form = B.stateOf(await get(usual)), both = await Promise.all([1260, 1320].map((start_min) => code(D.deskEdit(db, at.desk, usual, to({ start_min: start_min - 60, minutes: 30, was: form })))))
  assert.ok(both.includes('err_stale'), both.join())
})

test('at the counter: a booking without a name gets one with its payment, and somebody who did not come gets another time', async () => {
  const at = await counter('noname'), n = await D.deskAdd(db, at.desk, add(at, 1200, { name: '' })), get = async () => (await B.getBooking(db, n))!, pay = (form: Record<string, string>) => req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { action: 'paid', by: 'cash', date: tomorrow(), ...form } })
  assert.equal((await get()).customer_name, B.NO_NAME); assert.match(await (await req(`/desk/bookings/${n}`, { cookie: at.cookie })).text(), /name="who"/)
  await pay({ amount: '10', seen: '0', who: 'Samer', tel: '12' }); assert.deepEqual([(await get()).customer_name, (await get()).paid_minor], [B.NO_NAME, 0], 'a wrong number takes no money')
  await pay({ amount: '10', seen: '0', who: 'Samer', tel: '0791112244' }); assert.deepEqual([(await get()).customer_name, (await get()).customer_phone, (await get()).paid_minor], ['Samer', '+962791112244', 10_000])
  await pay({ amount: '5', seen: '10000', who: 'Somebody else' }); assert.equal((await get()).customer_name, 'Samer', 'a name that is there stays')
  await db.all(`update bookings set during = tstzrange(now() - interval '3 hours', now() - interval '2 hours'), status='no_show' where id=$1`, [n])
  await req(`/desk/bookings/${n}`, { cookie: at.cookie, form: { action: 'edit', was: B.stateOf(await get()), court: String(at.court.id), date: tomorrow(), time: '20:00', minutes: '60', name: 'Samer', phone: '0791112244', back_date: tomorrow() } })
  assert.deepEqual([(await get()).status, (await get()).ends > new Date(), (await get()).paid_minor], ['confirmed', true, 15_000])
})

test('a game that the front desk paid from a package is listed beside the managers’ cash count, with whose package it was', async () => {
  const at = await counter('passes'), plan = await P.savePlan(db, at.staff, at.venue, { kind: 'package', name: 'Ten games', price_minor: 180_000, games: 10, months: 3 }), pass = await P.sell(db, at.staff, at.venue, { plan, name: 'Holder', phone: '0791234567', method: 'cash' })
  const used = () => K.passesAtDesk(db, at.staff, at.venue), pay = async (start: number, name: string) => { const n = await D.deskAdd(db, at.desk, add(at, start, { name, phone: '0791234567' })); await D.deskUsePass(db, at.desk, n, pass); return n }
  await pay(1080, 'Holder'); const other = await pay(1140, 'Somebody else')
  assert.deepEqual((await used()).map((e) => [e.customer, e.holder, e.other]), [['Somebody else', 'Holder', true], ['Holder', 'Holder', false]])
  const page = await (await req(`/manage/${at.venue.slug}/cash`, { cookie: `session=${await U.startSession(db, at.staff.id)}` })).text()
  assert.match(page, /2 games paid from packages at the front desk/); assert.match(page, /Package of Holder/)
  assert.equal(await code(K.passesAtDesk(db, { ...at.staff, desk: { device: 1, venue: at.venue.id } }, at.venue)), 'err_not_staff')
  await D.deskCancel(db, at.desk, other); assert.equal((await used()).length, 1, 'that game went back')
  await K.countCash(db, at.staff, at.venue, { counted: 0, seen: (await K.cash(db, at.staff, at.venue)).taken }); assert.deepEqual(await used(), [])
})
