/** Cashiers with a phone of their own: who can add them, what their link opens, and that removing them shuts it at once. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { undoCount } from '../src/core/customers.ts'
import * as D from '../src/core/desk.ts'
import { history } from '../src/core/history.ts'
import { requestCode, sayWhose, startSession, verifyCode } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, cookie = '', form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { ...(cookie && { cookie }), ...(form && { origin: BASE }) } })
const deskCookie = (r: Response) => r.headers.getSetCookie().find((c) => c.startsWith('desk='))?.split(';')[0]
/** A venue with one cashier, whose link nobody has opened. */
async function club(slug: string, name = 'Sara') {
  const at = await liveVenue(db, slug), id = await D.addCashier(db, at.staff, at.venue, { name, phone: '0791234567' }), get = async () => (await D.cashiers(db, at.staff, at.venue)).find((c) => c.id === id)!
  return { ...at, id, get, token: (await get()).token!, boss: `session=${await startSession(db, at.staff.id)}` }
}

test('two cashiers, two phones, and History knows them apart', async () => {
  const c = await club('pair'), two = await D.addCashier(db, c.staff, c.venue, { name: 'Yazan' }), links = await D.cashiers(db, c.staff, c.venue)
  const desks = await Promise.all(links.map(async (l) => (await D.findDesk(db, await D.connectCashier(db, l.token, undefined, l.phone ?? undefined)))!))
  assert.deepEqual(desks.map((d) => [d.person, d.own]), [['Sara', true], ['Yazan', true]])
  for (const [i, d] of desks.entries()) await D.deskAdd(db, d, { court_id: c.court.id, date: tomorrow(), start_min: 1080 + i * 60, minutes: 60, name: 'Guest' })
  assert.deepEqual((await history(db, c.staff, [c.venue.id])).list.filter((h) => h.action === 'added').map((h) => h.data.device).toSorted(), ['Sara', 'Yazan'])
  assert.equal(await code(D.deskEnter(db, desks[0]!, two, links[1]!.pin)), 'err_status', 'nobody works under another name on their own phone')
  // One goes, the other goes on.
  await D.removeCashier(db, c.staff, c.venue, two)
  assert.equal(await code(D.deskAdd(db, desks[1]!, { court_id: c.court.id, date: tomorrow(), start_min: 1320, minutes: 60, name: 'Guest' })), 'err_desk_off')
  await D.deskAdd(db, desks[0]!, { court_id: c.court.id, date: tomorrow(), start_min: 1260, minutes: 60, name: 'Guest' })
})

test('a link connects one phone: not twice, not two at once, not after a week, and not by looking at it', async () => {
  const c = await club('once'), look = await req('/desk/connect', '', { link: `${BASE}/desk/connect#${c.token}` }), page = await look.text()
  assert.match(page, /Hello Sara/); assert.doesNotMatch(page, /name="pin"/); assert.equal(deskCookie(look), undefined)
  const both = await Promise.all([1, 2].map(() => req('/desk/connect', '', { link: c.token, ready: '1', phone: '0791234567' }))), mine = both.map(deskCookie).filter(Boolean)
  assert.equal(mine.length, 1)
  assert.match(await (await req('/desk', mine[0])).text(), /This phone is yours/)
  assert.equal(await code(D.connectCashier(db, c.token, undefined, '0791234567')), 'err_desk_link')
  await D.renewCashier(db, c.staff, c.venue, c.id)
  assert.equal((await req('/desk', mine[0])).headers.get('location'), '/desk/connect', 'the old phone is out')
  const fresh = (await c.get()).token!
  await db.all(`update cashiers set token_until = now() - interval '1 minute' where id=$1`, [c.id])
  assert.equal(await code(D.connectCashier(db, fresh, undefined, '0791234567')), 'err_desk_link'); assert.equal((await c.get()).token, null)
})

test('only managers of that venue add, see, renew and remove cashiers', async () => {
  const c = await club('gate'), other = await club('gate2'), stranger = await person(db, 'Stranger'), desk = (await D.findDesk(db, await D.connectCashier(db, c.token, undefined, '0791234567')))!
  for (const u of [stranger, other.staff]) for (const go of [() => D.cashiers(db, u, c.venue), () => D.addCashier(db, u, c.venue, { name: 'Mole' }), () => D.renewCashier(db, u, c.venue, c.id), () => D.removeCashier(db, u, c.venue, c.id)]) assert.equal(await code(go()), 'err_not_staff')
  assert.equal(await code(D.removeCashier(db, other.staff, other.venue, c.id)), 'err_not_found'); assert.equal(await code(D.renewCashier(db, other.staff, other.venue, c.id)), 'err_not_found')
  await req('/manage/gate/cashiers', other.boss, { name: 'Mole' }); await req('/manage/settings/cashiers', other.boss, { name: 'Mole', venue: 'gate' })
  assert.equal((await D.cashiers(db, c.staff, c.venue)).length, 1)
  // The phone of a cashier is not a way into the managers' pages.
  assert.notEqual((await req('/manage/gate/setup', `desk=x${desk.id}`)).status, 200)
})

test('the same name twice, no name, and more than twenty are refused', async () => {
  const c = await club('names')
  assert.equal(await code(D.addCashier(db, c.staff, c.venue, { name: 'SARA' })), 'err_cashier_here'); assert.equal(await code(D.addCashier(db, c.staff, c.venue, { name: ' ' })), 'err_cashier_name')
  for (let n = 1; n < D.DESK_LIMITS.cashiers; n++) await D.addCashier(db, c.staff, c.venue, { name: `Cashier ${n}` })
  assert.equal(await code(D.addCashier(db, c.staff, c.venue, { name: 'One more' })), 'err_cashier_many')
})

test('the shared counter and the cashiers do not disturb each other, and removing a manager shuts both', async () => {
  const c = await club('mix'), own = await D.connectCashier(db, c.token, undefined, '0791234567'), first = await D.makeDeskLink(db, c.staff, c.venue), shared = await D.connectDesk(db, first, '', 'Tablet'), on = async (k: string) => !!(await D.findDesk(db, k))
  assert.deepEqual((await D.deskState(db, c.staff, c.venue)).devices.map((d) => d.name), ['Tablet'])
  assert.match(await (await req('/desk', `desk=${shared}`)).text(), /name="cashier" value="\d+"[^>]*\/?><span>Sara</)
  await D.stopDesk(db, c.staff, c.venue)
  assert.deepEqual([await on(own), await on(shared)], [true, false])
  const friend = await person(db, 'Friend'), late = await D.addCashier(db, c.staff, c.venue, { name: 'Late' })
  await db.all(`insert into venue_staff values ($1,$2)`, [c.venue.id, friend.id]); await V.removePerson(db, c.staff, c.venue.id, friend.id)
  assert.equal(await on(own), false)
  assert.deepEqual((await D.cashiers(db, c.staff, c.venue)).map((k) => [k.name, k.token]), [['Sara', null], ['Late', null]]); assert.ok(late)
})

test('only the cashier who made a count can take it back, also on a new phone, or a manager', async () => {
  const c = await club('counted'), two = await D.addCashier(db, c.staff, c.venue, { name: 'Yazan' }), open = async (id: number) => (await D.findDesk(db, await D.connectCashier(db, (await D.cashiers(db, c.staff, c.venue)).find((k) => k.id === id)!.token!, undefined, '0791234567')))!
  const sara = await open(c.id), yazan = await open(two), tablet = await D.connectDesk(db, await D.makeDeskLink(db, c.staff, c.venue), '', 'Tablet'), at = async (id: number) => { await D.deskEnter(db, (await D.findDesk(db, tablet))!, id, (await D.cashiers(db, c.staff, c.venue)).find((k) => k.id === id)!.pin); return (await D.findDesk(db, tablet))! }, shared = await at(two)
  await D.deskCount(db, sara, { counted: 5000, seen: 0 })
  const { id } = (await D.deskCounted(db, sara))!
  for (const d of [yazan, shared]) { assert.equal(await D.deskCounted(db, d), undefined); assert.equal(await code(D.deskCountOff(db, d, id)), 'err_status') }
  await D.renewCashier(db, c.staff, c.venue, c.id)
  await D.deskCountOff(db, await open(c.id), id)
  await D.deskCount(db, shared, { counted: 5000, seen: 0 })
  assert.equal(await D.deskCounted(db, yazan), undefined)
  const theirs = (await D.deskCounted(db, shared))!.id
  // A colleague who takes over at the same counter can't take it back either.
  assert.equal(await D.deskCounted(db, await at(c.id)), undefined)
  await undoCount(db, c.staff, c.venue, theirs)
  assert.equal(await D.deskCounted(db, shared), undefined)
})

test('Settings says that the cashiers stay connected when the shared link goes', async () => {
  const c = await club('stay'), page = async () => (await req('/manage/stay/setup?open=desk', c.boss)).text()
  assert.doesNotMatch(await page(), /own phones connected/)
  await D.connectCashier(db, c.token, undefined, '0791234567')
  assert.match(await page(), /with their own phone: 1\./)
})

test('Settings lists them for one venue and for all, and the forms work', async () => {
  const c = await club('list'), second = await liveVenue(db, 'list2')
  await db.all(`insert into venue_staff values ($1,$2) on conflict do nothing`, [second.venue.id, c.staff.id])
  await req('/manage/list/cashiers', c.boss, { name: 'Dina', phone: '0791234568' })
  const added = await req('/manage/settings/cashiers', c.boss, { name: 'Rami', phone: '0791234569', venue: 'list2' })
  assert.equal(added.headers.get('location'), '/manage/settings?open=people#people')
  const one = await (await req('/manage/list/setup?open=people', c.boss)).text(), all = await (await req('/manage/settings?open=people', c.boss)).text()
  assert.match(one, /Sara/); assert.match(one, /Dina/); assert.doesNotMatch(one, /Rami/)
  for (const n of ['Sara', 'Dina', 'Rami']) assert.match(all, new RegExp(n))
  assert.match(one, new RegExp(`https://wa.me/962791234567\\?text=[^"]*${encodeURIComponent(`#${c.token}`)}`))
  await req(`/manage/settings/cashiers/${c.id}/remove`, c.boss, { all: '1', venue: 'list' })
  assert.deepEqual((await D.cashiers(db, c.staff, c.venue)).map((k) => k.name), ['Dina'])
})

test('at a shared counter nobody becomes a colleague by pressing a name', async () => {
  const c = await club('pins'), two = await D.addCashier(db, c.staff, c.venue, { name: 'Yazan' }), key = await D.connectDesk(db, await D.makeDeskLink(db, c.staff, c.venue), '', 'Tablet'), cookie = `desk=${key}`, pin = async (id: number) => (await D.cashiers(db, c.staff, c.venue)).find((k) => k.id === id)!.pin!, on = async () => (await D.findDesk(db, key))!
  const guest = { court_id: c.court.id, date: tomorrow(), start_min: 1080, minutes: 60, name: 'Private Guest' }
  // Before anybody takes over it shows names and nothing of the venue, and does nothing.
  const shut = async () => { const html = await (await req(`/desk?date=${tomorrow()}`, cookie)).text(); assert.match(html, /name="pin"/); assert.doesNotMatch(html, /data-desk|Private Guest|id="drawer"/); assert.equal((await req('/desk/bookings/1', cookie)).headers.get('location'), '/desk'); assert.equal(await code(D.deskAdd(db, await on(), guest)), 'err_desk_who') }
  await shut()
  await req('/desk/person', cookie, { cashier: String(c.id) }); await req('/desk/person', cookie, { cashier: String(c.id), pin: await pin(two) }); await req('/desk/person', cookie, { person: 'Sara' }); assert.equal((await on()).person, '')
  await req('/desk/person', cookie, { cashier: String(c.id), pin: await pin(c.id) }); assert.equal((await on()).person, 'Sara'); await D.deskAdd(db, await on(), guest)
  // Sara is on, and pressing Yazan's name without his PIN changes nothing.
  await req('/desk/person', cookie, { cashier: String(two), pin: await pin(c.id) }); assert.equal((await on()).person, 'Sara')
  await req('/desk/person', cookie, { cashier: String(two), pin: await pin(two) }); assert.equal((await on()).person, 'Yazan')
  await req('/desk/lock', cookie, {}); await shut()
  // A cashier of another venue has no way in, and guessing stops.
  const other = await club('pins2'); assert.equal(await code(D.deskEnter(db, await on(), other.id, (await other.get()).pin)), 'err_desk_wait')
  await req('/desk/person', cookie, { cashier: String(c.id), pin: await pin(c.id) })
  for (let n = 0; n < 5; n++) await code(D.deskEnter(db, await on(), two, '0000')); assert.equal(await code(D.deskEnter(db, await on(), two, await pin(two))), 'err_desk_wait'); assert.equal((await on()).person, 'Sara')
  // A new PIN, half a day, and being removed each end the shift.
  await D.renewPin(db, c.staff, c.venue, c.id); assert.equal((await on()).locked, true)
  await D.renewPin(db, c.staff, c.venue, two); await D.deskEnter(db, await on(), two, await pin(two)); await db.all(`update desk_devices set person_at=now() - interval '13 hours' where person_id=$1`, [two]); assert.equal((await on()).locked, true)
  await D.deskEnter(db, await on(), two, await pin(two)); await D.removeCashier(db, c.staff, c.venue, two); assert.equal((await on()).locked, true)
  assert.equal(await code(D.renewPin(db, other.staff, c.venue, c.id)), 'err_not_staff')
  assert.equal((await history(db, c.staff, [c.venue.id])).list.filter((h) => h.action === 'cashier_pin').length, 2)
  // Without its last cashier the counter stays shut. Connected again, it is a counter without names.
  await D.removeCashier(db, c.staff, c.venue, c.id); assert.equal((await on()).locked, true); assert.match(await (await req('/desk', cookie)).text(), /Nobody from the front desk is left/)
  assert.equal((await D.findDesk(db, await D.connectDesk(db, await D.makeDeskLink(db, c.staff, c.venue), '', 'Tablet')))!.locked, false)
})

test('a cashier\'s link opens only for the number it was made for', async () => {
  const c = await club('number')
  assert.match(await (await req('/desk/connect', '', { link: c.token })).text(), /Your phone number/)
  const no = await req('/desk/connect', '', { link: c.token, ready: '1', phone: '0799999999' }); assert.equal(no.status, 400); assert.equal(deskCookie(no), undefined); assert.match(await no.text(), /for another phone number/)
  assert.equal(await code(D.connectCashier(db, c.token)), 'err_phone')
  assert.ok(deskCookie(await req('/desk/connect', '', { link: c.token, ready: '1', phone: '079 123 4567' })))
  // Guessing the number ends the link.
  await D.renewCashier(db, c.staff, c.venue, c.id); const next = (await c.get()).token!
  for (let n = 0; n < 5; n++) assert.equal(await code(D.connectCashier(db, next, undefined, `079000000${n}`)), 'err_ca_other')
  assert.equal(await code(D.connectCashier(db, next, undefined, '0791234567')), 'err_desk_link')
})

test('the front desk and somebody\'s own bookings meet in one account through a proven number, never through a typed one', async () => {
  const phone = '+962791230077', c = await liveVenue(db, 'meets'), id = await D.addCashier(db, c.staff, c.venue, { name: 'Yazan', phone }), of = async () => (await db.one(`select user_id from cashiers where id=$1`, [id]))!.user_id as number | null, link = async () => (await D.cashiers(db, c.staff, c.venue))[0]!.token!
  // Somebody typed his number into an account. It gets nothing.
  const typed = await person(db, 'Typed'); await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [typed.id, phone])
  await D.renewCashier(db, c.staff, c.venue, id); assert.equal(await of(), null)
  assert.deepEqual(await D.jobOffers(db, typed), [])
  // He proves it. That makes nobody a cashier: he is asked, and it is his once he says yes.
  const { code: word } = await requestCode(db, phone), asked = await verifyCode(db, phone, word, 'en'), { user } = await sayWhose(db, asked.ask!, true, { lang: 'en' }); assert.equal(await of(), null); assert.deepEqual(await D.cashierAt(db, user), [])
  await db.all(`update users set name='Yazan' where id=$1`, [user.id])
  const session = `session=${await startSession(db, user.id)}`, me = async () => (await req('/me', session)).text(); assert.match(await me(), /says you work at their front desk/)
  // Nobody else can answer for him, and an answer counts once.
  await req('/me/job', `session=${await startSession(db, c.staff.id)}`, { cashier: String(id), ok: '1' }); assert.equal(await of(), null)
  await req('/me/job', session, { cashier: String(id), ok: '1' }); assert.equal(await of(), user.id); assert.doesNotMatch(await me(), /says you work/)
  assert.deepEqual((await D.cashierAt(db, user)).map((v) => v.slug), ['meets']); assert.ok((await history(db, c.staff, [c.venue.id])).list.some((h) => h.action === 'cashier_yes'))
  // A second venue that types the same number gets a no. It is not asked again, and the first job stays.
  const d = await liveVenue(db, 'meets2'), other = await D.addCashier(db, d.staff, d.venue, { name: 'Yazan', phone }); assert.equal((await D.cashierAt(db, user)).length, 1); assert.match(await me(), /says you work/)
  await req('/me/job', session, { cashier: String(other), ok: '0' }); assert.equal((await D.cashierAt(db, user)).length, 1); assert.doesNotMatch(await me(), /says you work/)
  assert.equal(await code(D.answerJob(db, user, other, true)), 'err_not_found')
  // A new entry with the same number does not ask again after that no, and a venue that types it many times asks once.
  await D.removeCashier(db, d.staff, d.venue, other); await D.addCashier(db, d.staff, d.venue, { name: 'Again', phone }); assert.deepEqual(await D.jobOffers(db, user), [])
  const e = await liveVenue(db, 'meets3'); for (const name of ['One', 'Two', 'Three']) await D.addCashier(db, e.staff, e.venue, { name, phone })
  assert.equal((await me()).split('says you work').length, 2); await D.answerJob(db, user, (await D.jobOffers(db, user))[0]!.cashier, true); assert.deepEqual(await D.jobOffers(db, user), [])
  // A manager who typed their own number is not asked.
  await db.all(`update users set phone_checked_at=now() where id=$1`, [d.staff.id]); await D.addCashier(db, d.staff, d.venue, { name: 'Self', phone: d.staff.phone }); assert.deepEqual(await D.jobOffers(db, d.staff), [])
  // Signed in with that number, the link needs no typing.
  const page = await (await req('/desk/connect', session, { link: await link() })).text(); assert.doesNotMatch(page, /name="phone"|name="account"/)
  assert.ok(deskCookie(await req('/desk/connect', session, { link: await link(), ready: '1' })))
})

test('every question that opens in place can be closed again', () => {
  // The button that opened it is hidden while it is open, so without one of these there is no way back.
  const dir = join(import.meta.dirname, '../src/web'), all = readdirSync(dir).filter((f) => f.endsWith('.tsx')).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('<details class="sure').slice(1).map((part) => [f, part.slice(0, part.indexOf('</details>'))] as const))
  assert.ok(all.length > 5); for (const [f, part] of all) assert.match(part, /data-shut|<(C\.)?Shut|<Make again/, `${f}: ${part.slice(0, 160)}`)
})

test('Settings says who is a manager and who is a cashier, group by group and line by line', async () => {
  const at = await liveVenue(db, 'groups'), other = await liveVenue(db, 'groups2'), boss = `session=${await startSession(db, at.staff.id)}`; await db.all(`insert into venue_staff values ($1,$2)`, [other.venue.id, at.staff.id]); await D.addCashier(db, at.staff, at.venue, { name: 'Sara' })
  for (const path of ['/manage/groups/setup', '/manage/settings']) {
    const html = await (await req(path, boss)).text(), managers = html.indexOf('<h4>Managers <span'), cashiers = html.indexOf('<h4>Front desk staff <span'); assert.ok(managers > 0 && cashiers > managers, path)
    const first = html.slice(managers, cashiers), second = html.slice(cashiers); assert.ok(first.includes(at.staff.name)); assert.match(first, /<small>Manager/); assert.doesNotMatch(first, /Sara/); assert.match(second, /<b>Sara<\/b><small class="num">Front desk\./)
    assert.match(second, /<details class="sure">(?:(?!<\/details>).)*data-shut/s)
  }
})
