/** The short ways: all courts of a new venue on one screen, one more court like the last, and one press that saves and opens WhatsApp. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { addDays, type User } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import * as M from '../src/core/managers.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { nextName } from '../src/web/setup.tsx'
import { amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://play.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'code', samples: false, baseUrl: BASE, adminPhones: [], sendCode: async () => {} }) })
after(() => db.close())
const req = async (path: string, u?: User, form?: Record<string, string>) => app.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { ...(u && { cookie: `session=${await U.startSession(db, u.id)}` }), ...(form && { origin: BASE }) } })
const said = (r: Response) => { const f = /flash=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return f && JSON.parse(decodeURIComponent(f))[0] }
const page = async (path: string, u: User) => (await req(path, u)).text()
/** A venue on the list that somebody runs, without a court. */
async function bare(slug: string) {
  const { staff, venue } = await liveVenue(db, slug)
  await db.all(`delete from courts where venue_id=$1`, [venue.id]); await V.setLive(db, staff, venue, false)
  return { staff, venue, now: async () => { const v = await V.getVenue(db, slug); return { live: v.status === 'live', courts: (await V.courtsOf(db, [v.id])).get(v.id) ?? [] } } }
}
const FORM = { n_padel: '3', p_padel: '20', e_padel: '35.5', n_soccer: '1', p_soccer: '٤٠', n_tennis: '0', open: '10:00', close: '00:00', live: '1' }

test('one screen gives a new venue all its courts, opens it, and shows the link', async () => {
  const { staff, now } = await bare('quick')
  for (const p of ['/manage/quick', '/manage/home', '/manage/prices?venue=quick']) assert.match(await page(p, staff), /action="\/manage\/quick\/first-courts"/, p)
  const r = await req('/manage/quick/first-courts', staff, FORM), { live, courts } = await now()
  assert.deepEqual([r.status, r.headers.get('location'), said(r)], [303, '/manage/quick/setup', 's_now_on']); assert.equal(live, true)
  assert.deepEqual(courts.map((c) => [c.name, c.sport, c.open_min, c.close_min, c.price_minor, c.peak_price_minor, c.peak_from_min]), [
    ['Padel 1', 'padel', 600, 1440, 20_000, 35_500, 1020], ['Padel 2', 'padel', 600, 1440, 20_000, 35_500, 1020], ['Padel 3', 'padel', 600, 1440, 20_000, 35_500, 1020], ['Soccer 1', 'soccer', 600, 1440, 40_000, null, courts[3]!.peak_from_min]])
  assert.match(await page('/manage/quick/setup', staff), /\/b\/quick/)
  // Pressed twice, or sent again from an old page, it adds nothing.
  await req('/manage/quick/first-courts', staff, FORM); assert.equal((await now()).courts.length, 4)
})

test('what is wrong is said before anything is written, and a stranger adds nothing', async () => {
  const { staff, now } = await bare('strict')
  const say = async (more: Record<string, string>, u = staff) => said(await req('/manage/strict/first-courts', u, { ...FORM, ...more }))
  assert.equal(await say({ n_padel: '0', n_soccer: '' }), 'qk_none')
  assert.equal(await say({ n_padel: '99' }), 'err_input'); assert.equal(await say({ n_padel: '1.5' }), 'err_input')
  // The last court is wrong, so the ones before it aren't there either.
  assert.ok(await say({ p_soccer: '' })); assert.ok(await say({ close: '10:00', open: '25:00' }))
  await say({}, await person(db, 'Stranger'))
  assert.deepEqual(await now(), { live: false, courts: [] })
  assert.equal(await code(V.firstCourts(db, await person(db, 'Other'), (await V.getVenue(db, 'strict')).id, { sorts: [{ sport: 'padel', n: 1, name: 'Padel', price: '20' }], open: '09:00', close: '00:00', peak_from: '17:00' })), 'err_not_staff')
  // Saved for later: the courts are there and nobody can book them.
  await req('/manage/strict/first-courts', staff, { ...FORM, live: '0' }); const then = await now(); assert.deepEqual([then.live, then.courts.length], [false, 4])
})

test('a new venue comes with its courts, and with a bad price it does not come at all', async () => {
  await amman(db); const { staff } = await liveVenue(db, 'first-one'), mine = async () => (await V.staffVenues(db, staff)).map((v) => v.name_en)
  const had = (await mine()).length
  assert.ok(said(await req('/manage/new', staff, { ...FORM, name_en: 'No Courts Club', n_padel: '0', n_soccer: '0' })) === 'qk_none'); assert.equal((await mine()).length, had)
  for (const bad of [{ p_soccer: 'x' }, { e_padel: 'x' }, { open: 'x' }, { close: '' }]) { assert.match(said(await req('/manage/new', staff, { ...FORM, name_en: 'Bad Form Club', ...bad })), /^err_/, JSON.stringify(bad)); assert.equal((await mine()).length, had, JSON.stringify(bad)) }
  const r = await req('/manage/new', staff, { ...FORM, name_en: 'Second Club' }), slug = /^\/manage\/([^/]+)\/setup/.exec(r.headers.get('location')!)![1]!, v = await V.getVenue(db, slug)
  assert.deepEqual([v.name_en, v.status, v.sports.toSorted(), (await V.courtsOf(db, [v.id])).get(v.id)?.length], ['Second Club', 'live', ['padel', 'soccer'], 4])
})

test('one more court is like the last one until somebody says otherwise', async () => {
  const like = (name: string, ...taken: string[]) => nextName(name, [name, ...taken].map((name) => ({ name })))
  assert.deepEqual([like('Padel 2'), like('Padel 2', 'padel 3'), like('Pitch B'), like('Main'), like('ملعب 9'), like('Court'), like('Pitch Y', 'Pitch Z')], ['Padel 3', 'Padel 4', 'Pitch C', 'Main 2', 'ملعب 10', 'Court 2', 'Pitch Z2'])
  const { staff } = await bare('more'); await req('/manage/more/first-courts', staff, { ...FORM, n_soccer: '0' })
  assert.match(await page('/manage/prices?venue=more&open=new-court', staff), /name="name"[^>]*value="Padel 4"/)
  // With several sports it is one more of the biggest one, and one press makes it one of another.
  const mixed = (await bare('mixed-b')).staff; await req('/manage/mixed-b/first-courts', mixed, FORM); const form = await page('/manage/prices?venue=mixed-b&open=new-court', mixed)
  assert.match(form, /name="name"[^>]*value="Padel 4"/); assert.deepEqual([...form.matchAll(/data-like-court="([^"]+)"/g)].slice(0, 2).map((m) => { const o = JSON.parse(m[1]!.replaceAll('&quot;', '"')); return [o.name, o.sport, o.open, o.price, o.peak_price, o.flat] }), [['Padel 4', 'padel', '10:00', '20', '35.5', false], ['Soccer 2', 'soccer', '10:00', '40', '', true]])
})

test('one press adds a cashier or a manager and opens WhatsApp with their link', async () => {
  const { staff, venue } = await liveVenue(db, 'send'), b = await liveVenue(db, 'send-b'); await db.all(`insert into venue_staff values ($1,$2)`, [b.venue.id, staff.id])
  const to = async (path: string, form: Record<string, string>) => { const r = await req(path, staff, { ...form, send: '1' }), u = new URL(r.headers.get('location')!, BASE); return { r, at: u.origin + u.pathname, text: u.searchParams.get('text') ?? '' } }
  const c = await to('/manage/send/cashiers', { name: 'Dina', phone: '0791234568' }); const [dina] = await D.cashiers(db, staff, venue)
  assert.equal(c.at, 'https://wa.me/962791234568'); assert.ok(c.text.includes(`${BASE}/desk/connect#${dina!.token}`)); assert.equal(said(c.r), 'ca_ready')
  const m = await to('/manage/send/people', { phone: '0791234569' }), i = (await M.invites(db, staff, venue.id)).find((i) => i.phone.endsWith('791234569'))!
  assert.equal(m.at, 'https://wa.me/962791234569'); assert.ok(m.text.includes(`${BASE}/run/${i.token}`)); assert.equal(said(m.r), 'mg_ready')
  const all = await to('/manage/settings/people', { phone: '0791234570' }); assert.equal(all.at, 'https://wa.me/962791234570'); assert.match(all.text, /\/run\//)
  // What can't be saved stays on our own page and says why, and so does a form sent without the button.
  for (const [path, form] of [['/manage/send/cashiers', { name: 'Dina', phone: '' }], ['/manage/send/people', { phone: '12' }]] as const) assert.equal((await to(path, form)).at.startsWith(BASE), true, path)
  assert.match((await req('/manage/send/cashiers', staff, { name: 'Rami', phone: '0791234571' })).headers.get('location')!, /^\/manage\/send\/setup/)
})

test('codes and the PIN of the counter say how long they are, so the page can send them with the last digit', async () => {
  const { staff, venue } = await liveVenue(db, 'digits'); await D.addCashier(db, staff, venue, { name: 'Sara' })
  const key = await D.connectDesk(db, await D.makeDeskLink(db, staff, venue), '', 'Tablet'), desk = await (await app.request(`${BASE}/desk`, { headers: { cookie: `desk=${key}` } })).text()
  assert.match(desk, /name="pin" data-full="4"/)
  const asked = await req('/login', undefined, { phone: '0791234599' }); assert.match(await asked.text(), /<input(?=[^>]*name="code")(?=[^>]*data-full="6")/)
})

test('a whole day closes the chosen courts for customers and cancels nobody', async () => {
  const { staff, venue, court } = await liveVenue(db, 'dayoff'), day = tomorrow(), lina = await person(db, 'Lina')
  await V.saveCourt(db, staff, venue.id, { sport: 'padel', name: 'Second', open: '09:00', close: '23:00', price: '20' })
  const all = (await V.courtsOf(db, [venue.id])).get(venue.id)!, second = all.find((c) => c.id !== court.id)!, book = (court_id: number, start_min: number) => B.book(db, lina, { court_id, date: day, start_min, minutes: 60, source: 'web' })
  const kept = await book(court.id, 1080), form = { block: '1', whole: '1', court: String(court.id), also: String(second.id), date: day, time: '18:00', minutes: '60' }
  assert.match(await page('/manage/dayoff?add=1', staff), /name="whole"/)
  const other = await liveVenue(db, 'dayoff-b'); assert.equal(said(await req('/manage/dayoff/add', staff, { ...form, also: String(other.court.id) })), 'err_not_found'); await book(second.id, 1200)
  assert.equal(said(await req('/manage/dayoff/add', staff, form)), 'ad_whole_done')
  for (const id of [court.id, second.id]) await assert.rejects(book(id, 840))
  assert.equal((await B.getBooking(db, kept.id))!.status, kept.status)
  // Without "All day" it blocks the time that was chosen, and says that it did.
  assert.equal(said(await req('/manage/dayoff/add', staff, { ...form, whole: '', date: addDays(day, 1) })), 'ad_blocked_n')
  // What was closed in one go opens again in one go, from any of its courts. A booking has no such button.
  const shut = await db.all<{ id: number }>(`select id::int from bookings where kind='block' and status='confirmed' and court_id = any($1) order by id`, [[court.id, second.id]]); assert.equal(shut.length, 2)
  assert.match(await page(`/manage/dayoff/bookings/${shut[1]!.id}`, staff), /Open all 2 again/); assert.doesNotMatch(await page(`/manage/dayoff/bookings/${kept.id}`, staff), /again</)
  assert.equal(said(await req(`/manage/dayoff/bookings/${kept.id}`, staff, { action: 'reopen_all' })), 'err_not_found'); assert.equal(said(await req(`/manage/dayoff-b/bookings/${shut[0]!.id}`, other.staff, { action: 'reopen_all' })), 'err_not_found')
  assert.equal(said(await req(`/manage/dayoff/bookings/${shut[1]!.id}`, staff, { action: 'reopen_all', date: addDays(day, 1) })), 'reopen_done')
  assert.equal((await db.one(`select count(*)::int n from bookings where id = any($1) and status='confirmed'`, [shut.map((k) => k.id)]))!.n, 0); assert.equal((await B.getBooking(db, kept.id))!.status, kept.status)
  assert.equal(said(await req('/manage/dayoff/add', staff, { block: '1', court: form.court, time: form.time, minutes: form.minutes, date: addDays(day, 2) })), 'ad_blocked')
})
