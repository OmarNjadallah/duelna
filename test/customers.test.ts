import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/customers.ts'
import { deleteAccount } from '../src/core/account.ts'
import { addDays, today } from '../src/core/base.ts'
import { history } from '../src/core/history.ts'
import { startSession } from '../src/core/users.ts'
import { forgetOld } from '../src/core/usage.ts'
import { getVenue } from '../src/core/venues.ts'
import { tools } from '../src/mcp.ts'
import { buildApp } from '../src/server.ts'
import { TZ, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = async (path: string, u: { id: number }, form?: Record<string, string>, lang = 'en') =>
  app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie: `session=${await startSession(db, u.id)}; lang=${lang}` } })
type Club = Awaited<ReturnType<typeof liveVenue>>
const add = async ({ staff, venue, court }: Club, date: string, start_min: number, name: string, phone?: string) => {
  await B.addByVenue(db, staff, venue, { court_id: court.id, date, start_min, minutes: 60, name, phone })
  return (await db.one(`select max(id) id from bookings`))!.id as number
}
const past = (n: number) => addDays(today(TZ), -n)

test('customers are put together by number, only for the venue they booked at', async () => {
  const club = await liveVenue(db, 'one'), other = await liveVenue(db, 'two'), { staff, venue } = club
  const a = await add(club, past(9), 1080, 'أحمد', '0791110001'), b = await add(club, past(8), 1080, 'Ahmad K', '+962791110001')
  await add(club, tomorrow(), 1080, 'أحمد', '0791110001')
  const c = await add(club, past(7), 1080, 'Weekly group'); await add(club, past(6), 1080, 'weekly group ')
  await add(other, past(5), 1080, 'أحمد', '0791110001')
  await B.updateByVenue(db, staff, a, 'no_show')
  await B.addPayment(db, staff, b, 10_000, 'cash')
  const all = await K.customers(db, staff, venue)
  assert.equal(all.list.length, 2)
  const ahmad = all.list[0]!
  assert.deepEqual([ahmad.name, ahmad.phone, ahmad.visits, ahmad.coming, ahmad.missed, ahmad.owed, ahmad.paid], ['أحمد', '+962791110001', 1, 1, 1, 20_000, 10_000])
  assert.deepEqual([all.list[1]!.visits, all.list[1]!.owed, all.list[1]!.phone], [2, 60_000, null])
  // Any way people type it: part of the number, Arabic digits, an old name, a name without its hamza.
  for (const q of ['079111', '٠٧٩١١١٠٠٠١', '+962 79 111 0001', '00962791110001', 'ahmad k', 'احمد']) assert.deepEqual((await K.customers(db, staff, venue, { q })).list.map((p) => p.phone), ['+962791110001'], q)
  assert.equal((await K.customers(db, staff, venue, { q: '%' })).list.length, 0)
  assert.deepEqual((await K.customers(db, staff, venue, { show: 'owe' })).list.map((p) => p.owed), [60_000, 20_000])
  // Two groups at once are everybody who is in either, each person once.
  const owe = (await K.customers(db, staff, venue, { show: 'owe' })).list, no = (await K.customers(db, staff, venue, { show: 'missed' })).list, both = await K.customers(db, staff, venue, { show: ['owe', 'missed'] })
  assert.deepEqual(both.list.map((p) => p.ref).sort(), [...new Set([...owe, ...no].map((p) => p.ref))].sort()); assert.equal(both.found, both.list.length)
  assert.deepEqual((await K.everywhere(db, staff, [venue], { show: ['owe', 'missed'] })).list.length, both.found)
  assert.deepEqual(K.readShow('gone,owe,nonsense'), ['gone', 'owe']); assert.equal(K.readShow('x'), undefined)
  assert.deepEqual((await K.customers(db, staff, venue, { show: 'missed' })).list.map((p) => p.missed), [1])
  const cut = await K.customers(db, staff, venue, { limit: 1 })
  assert.deepEqual([cut.list.length, cut.more], [1, true])
  assert.equal((await K.customer(db, staff, venue, a)).visits.length, 3)
  assert.equal((await K.customer(db, staff, venue, c)).visits.length, 2)
  // Another venue's staff see neither the list nor one person through a booking of theirs.
  assert.equal(await code(K.customers(db, other.staff, venue)), 'err_not_staff')
  assert.equal(await code(K.customer(db, other.staff, venue, a)), 'err_not_staff')
  assert.equal(await code(K.customer(db, other.staff, other.venue, a)), 'err_not_found')
  assert.equal((await req('/manage/one/customers', other.staff)).status, 403)
})

test('people who are forgotten, and games open to anyone, are not in the list', async () => {
  const club = await liveVenue(db, 'gone'), { staff, venue, court } = club, lina = await person(db, 'Lina')
  await B.book(db, lina, { court_id: court.id, date: tomorrow(), start_min: 1080, minutes: 60, source: 'web' })
  await B.book(db, { guest: true, name: 'Rami Guest', phone: '0791110077', lang: 'en' }, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web', channel: 'link' })
  assert.equal((await K.customers(db, staff, venue)).list.length, 2)
  await deleteAccount(db, lina)
  await db.all(`update bookings set during=tstzrange(now() - interval '402 days', now() - interval '401 days') where customer_name='Rami Guest'`)
  await forgetOld(db)
  await add(club, past(1), 1080, 'Open game')
  assert.equal((await K.customers(db, staff, venue)).list.length, 0)
})

test('the pages show it in both languages, and a late game opens the evening before', async () => {
  const club = await liveVenue(db, 'pages'), { staff } = club, late = await add(club, past(3), 1440, '<b>Omar</b>', '0791110002')
  const list = await (await req('/manage/pages/customers?q=0791110002', staff)).text()
  assert.match(list, /&lt;b&gt;Omar&lt;\/b&gt;/)
  assert.match(list, new RegExp(`/manage/pages/customers/${late}"`))
  const one = await (await req(`/manage/pages/customers/${late}`, staff)).text()
  assert.match(one, new RegExp(`/manage/pages/bookings/${late}"`))
  assert.match(one, /https:\/\/wa\.me\/962791110002/)
  assert.match(await (await req('/manage/pages/customers', staff, undefined, 'ar')).text(), /العملاء/)
  assert.equal((await req('/manage/pages/customers/999999', staff)).status, 404)
})

test('it says who is regular, who stopped coming and who is new, and what to write to them', async () => {
  const club = await liveVenue(db, 'habits'), { staff, venue, court } = club, stranger = await person(db)
  for (const n of [7, 14, 21, 28, 35]) await add(club, past(n), 1080, 'Rana', '0791110011')
  for (const n of [40, 47, 54]) await add(club, past(n), 1500, 'Hani', '0791110012')
  const f = await add(club, past(2), 1200, 'Farah', '0791110013')
  await db.all(`update bookings set paid_minor=price_minor, status='completed' where court_id=$1 and customer_name <> 'Farah'`, [court.id])
  const by = async (show: K.Show) => (await K.customers(db, staff, venue, { show })).list
  assert.deepEqual([(await by('regular')).map((p) => p.name), (await by('gone')).map((p) => p.name), (await by('fresh')).map((p) => p.name)], [['Rana'], ['Hani'], ['Farah']])
  const g = await K.groups(db, staff, venue)
  assert.deepEqual([g.all, g.regular, g.regular_idle, g.gone, g.fresh, g.owe, g.regular_spent < g.spent], [3, 1, 1, 1, 1, 1, true])
  assert.deepEqual((await by('idle')).map((p) => p.name), ['Rana'])
  const front = await (await req('/manage/habits/customers', staff)).text()
  assert.match(front, /show=idle[^]*regular has nothing booked/); assert.doesNotMatch(front, /booked and did not come/)
  assert.equal(await code(K.groups(db, stranger, venue)), 'err_not_staff')
  const rana = (await by('regular'))[0]!, hani = (await by('gone'))[0]!
  assert.deepEqual([rana.every, rana.start_min, rana.weekday, rana.court_id], [7, 1080, new Date(past(7)).getUTCDay(), court.id])
  // One in the morning belongs to the evening before.
  assert.deepEqual([hani.start_min, hani.weekday], [1500, new Date(past(40)).getUTCDay()])
  // Their usual time is offered only while it is free.
  const free = (await K.usualFree(db, venue, rana))!
  assert.deepEqual([free.start_min, new Date(free.date).getUTCDay()], [1080, rana.weekday])
  await add(club, free.date, 1080, 'Somebody')
  assert.notEqual((await K.usualFree(db, venue, rana))?.date, free.date)
  // The message opens in WhatsApp and is written down. It is never sent from here.
  const say = async (ref: number, what: string, u = staff) => await req(`/manage/habits/customers/${ref}/message`, u, { what })
  const text = decodeURIComponent((await say(hani.ref, 'invite')).headers.get('location')!)
  assert.match(text, /^https:\/\/wa\.me\/962791110012\?text=.*not seen you.*\/b\/habits/)
  assert.ok((await by('gone'))[0]!.wrote)
  assert.match(decodeURIComponent((await say(f, 'owe')).headers.get('location')!), /outstanding at .*JOD.30/)
  assert.ok((await B.getBooking(db, f))!.pay_asked_at)
  for (const r of [await say(hani.ref, 'owe'), await say(f, 'thanks', stranger), await say(f, 'spam')]) assert.doesNotMatch(r.headers.get('location') ?? '', /wa\.me/)
  assert.equal((await history(db, staff, [venue.id])).list.filter((h) => h.action === 'customer_messaged').length, 2)
  // Booking for them fills in who they are, and the number stays out of the address.
  const page = await (await req(`/manage/habits?for=${rana.ref}&add=1`, staff)).text()
  assert.match(page, /name="phone"[^>]*value="\+962791110011"/)
  assert.doesNotMatch(await (await req('/manage/habits/customers', staff)).text(), /href="[^"]*(customers|for=)[^"]*962791110011/)
})

test('offers go only to people with a number who did not say no, and a number joins every booking of a name', async () => {
  const club = await liveVenue(db, 'offers'), { staff, venue } = club, stranger = await person(db)
  const a = await add(club, past(9), 1080, 'Rana', '0791110021'), b = await add(club, past(8), 1080, 'Nour'), c = await add(club, past(6), 1080, 'nour')
  const page = await (await req('/manage/offers/offers?about=tomorrow', staff)).text()
  assert.match(page, new RegExp(`name="to" value="${a}"`)); assert.doesNotMatch(page, new RegExp(`name="to" value="${c}"`))
  assert.match(page, /free tomorrow at[^]*\/b\/offers/)
  const send = async (ref: number, u = staff) => (await req('/manage/offers/offers', u, { to: String(ref), text: 'Free tonight' })).headers.get('location') ?? ''
  assert.match(decodeURIComponent(await send(a)), /wa\.me\/962791110021\?text=Hello Rana,\nFree tonight/)
  assert.doesNotMatch(await send(c), /wa\.me/); assert.doesNotMatch(await send(a, stranger), /wa\.me/)
  await req(`/manage/offers/customers/${c}/phone`, staff, { phone: '0791110022' })
  assert.deepEqual((await db.all(`select customer_phone p from bookings where id = any($1::bigint[])`, [[b, c]])).map((r) => r.p), ['+962791110022', '+962791110022'])
  await K.setQuiet(db, staff, venue, a, true)
  assert.doesNotMatch(await send(a), /wa\.me/); assert.equal((await K.customer(db, staff, venue, a)).person.quiet, true)
  assert.match(decodeURIComponent((await req(`/manage/offers/customers/${a}/message`, staff, { what: 'owe' })).headers.get('location')!), /outstanding at /)
  assert.equal(await code(K.setQuiet(db, stranger, venue, a, false)), 'err_not_staff')
  // The switch next to a venue's name comes back to the page it was pressed on, and nowhere else.
  assert.match((await req('/manage/offers/live', staff, { on: '0', back: '/manage/offers/customers' })).headers.get('location')!, /^\/manage\/offers\/customers/)
  assert.match((await req('/manage/offers/live', staff, { on: '1', back: '//evil.example' })).headers.get('location')!, /^\/manage\/offers\/setup/)
  const home = await (await req('/manage/offers?view=week', staff)).text()
  assert.match(home, /class="agenda"/)
  assert.equal((await req('/manage/offers?date=nonsense', staff)).status, 200)
})

test('an offer goes to the people who were ticked, one after the other', async () => {
  const club = await liveVenue(db, 'pickers'), other = await liveVenue(db, 'elsewhere'), { staff, venue } = club
  const a = await add(club, past(9), 1080, 'Rana', '0791110031'), b = await add(club, past(8), 1080, 'Hani', '0791110032'), no = await add(club, past(7), 1080, 'Quiet', '0791110033'), bare = await add(club, past(6), 1080, 'Nour'), alien = await add(other, past(5), 1080, 'Alien', '0791110034')
  await K.setQuiet(db, staff, venue, no, true)
  const names = async (refs: number[]) => (await K.picked(db, staff, venue, refs)).map((p) => p.name)
  assert.deepEqual(await names([b, no, bare, alien, a, 999_999, b]), ['Hani', 'Rana'])
  assert.equal(await code(K.picked(db, other.staff, venue, [a])), 'err_not_staff')
  // The form starts with the group most worth telling. Who cannot get offers is not in it.
  {
    const html = await (await req(`/manage/pickers/offers`, staff)).text(), box = (ref: number) => html.match(new RegExp(`<input type="checkbox" name="to" value="${ref}"[^>]*>`))?.[0]
    assert.ok(box(a) && box(b) && !box(no) && !box(bare)); assert.match(box(a)!, /checked/); assert.match(html, /data-who[^>]*>New</)
    assert.match(await (await req('/manage/pickers/customers', staff)).text(), /href="\/manage\/pickers\/offers"/)
    // Somebody chosen by hand comes alone.
    const back = await (await req(`/manage/pickers/offers?to=${b}`, staff)).text(); assert.match(back, new RegExp(`name="to" value="${b}" checked`)); assert.doesNotMatch(back, new RegExp(`name="to" value="${a}" checked`))
  }
  assert.match(await (await req('/manage/pickers/offers?show=fresh', staff)).text(), new RegExp(`name="to" value="${a}" checked`))
  const start = async (pairs: string[][], u = staff) => (await app.request(`${BASE}/manage/pickers/offers/send`, { method: 'POST', body: new URLSearchParams([['about', 'own'], ['text_own', 'Free tonight'], ['text_today', 'Not this'], ...pairs]), headers: { origin: BASE, cookie: `session=${await startSession(db, u.id)}; lang=en` } })).headers.get('location') ?? ''
  // The address is asked for by hand: only this venue's people who may get offers come through, by tick or by group.
  const url = await start([['to', String(b)], ['to', String(no)], ['to', String(alien)], ['to', String(bare)], ['to', String(a)]]), q = new URL(url, BASE).searchParams
  assert.deepEqual([q.get('to'), q.get('text')], [`${b}.${a}`, 'Free tonight'])
  assert.deepEqual(new URL(await start([['group', 'all']]), BASE).searchParams.get('to')!.split('.').map(Number).sort((m, n) => m - n), [a, b])
  assert.doesNotMatch(await start([['to', String(no)], ['to', String(alien)]]), /offers\/send/); assert.doesNotMatch(await start([['to', String(a)]], other.staff), /offers\/send/)
  const see = async (u: string) => (await (await req(u, staff)).text()).replace(/<\/?bdi>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const forged = await see(`/manage/pickers/offers/send?to=${no}.${alien}.${a}&since=1&text=Hi`)
  assert.match(forged, /Rana, 1 of 1/); assert.doesNotMatch(forged, /Quiet|Alien/)
  assert.equal((await req(`/manage/pickers/offers/send?to=${a}&text=Hi`, other.staff)).status, 403)
  // Looking at the page sends nothing and writes nothing down.
  assert.match(await see(url), /Hani, 1 of 2/); assert.match(await see(url), /Hani, 1 of 2/)
  await req('/manage/pickers/offers', staff, { to: String(b), text: 'Free tonight' })
  // Opened: the same address moves on, also when that person books in between.
  assert.match(await see(url), /Rana, 2 of 2/)
  await add(club, tomorrow(), 1080, 'Hani', '0791110032'); await add(club, tomorrow(), 1200, 'Rana', '0791110031')
  assert.match(await see(url), /Rana, 2 of 2[^]*Hani Opened/)
  assert.match(await see(`${url}&skip=${a}`), /Everybody is done Opened in WhatsApp: 1. Skipped: 1./)
  assert.match(await see(`${url}&skip=${a}&now=${a}`), /Rana, 2 of 2/)
  // Somebody who says no in the middle drops out.
  await K.setQuiet(db, staff, venue, a, true)
  assert.doesNotMatch(await see(url), /Rana/)
})

test('one calendar for every venue of an owner, that books and filters like the one of a single venue', async () => {
  const a = await liveVenue(db, 'north'), b = await liveVenue(db, 'south'), alien = await liveVenue(db, 'alien'), { staff } = a, day = tomorrow()
  await db.all(`insert into venue_staff (venue_id, user_id) values ($1,$2)`, [b.venue.id, staff.id])
  await add(a, day, 1080, 'Northern'); await add(b, day, 1080, 'Southern')
  const at = async (q: string) => (await req(`/manage?date=${day}${q}`, staff)).text(), color = (html: string, name: string) => html.match(new RegExp(`<a[^>]*title="${name}[^>]*--c:(#\\w+)`))?.[1]
  const home = await at('')
  assert.ok(color(home, 'Northern') && color(home, 'Southern') && color(home, 'Northern') !== color(home, 'Southern'))
  // The same court has the same colour on the venue's own page.
  assert.equal(color(await (await req(`/manage/south?date=${day}`, staff)).text(), 'Southern'), color(home, 'Southern'))
  assert.match(home, new RegExp(`<optgroup label="Club south"><option value="${b.court.id}"`))
  for (const view of ['day', 'week', 'list']) { const html = await at(`&view=${view}&courts=${b.court.id}`), cal = html.slice(html.indexOf('id="calendar"'), html.indexOf('id="add"')); assert.ok(cal.includes('Southern') && !cal.includes('Northern'), view) }
  assert.match(await at('&view=month'), /class="month"/)
  // Under the calendar each venue is one link with its courts, which light up with a booking. Its settings and prices are on its own page.
  const cards = home.slice(home.indexOf('data-live="courts"'), home.indexOf('</main>'))
  assert.match(cards, /href="\/manage\/south\?date=/); assert.match(cards, new RegExp(`data-c="${b.court.id}" class="vcourt `)); assert.doesNotMatch(cards, /class="note"|\/setup"|JOD/)
  // On a phone the filter is one button that says what is shown.
  const pick = async (q: string) => (await at(q)).match(/popovertarget="courts">([^]*?)<\/button>/)![1]!
  assert.match(await pick(''), /All courts/); assert.match(await pick(`&courts=${b.court.id}`), /Club south/)
  // A new venue still says what is left to do before it can take bookings.
  await db.all(`update venues set status='listed' where id=$1`, [b.venue.id])
  assert.match(await at(''), /href="\/manage\/south\/setup#live"/)
  await db.all(`update venues set status='live' where id=$1`, [b.venue.id])
  // The court says which venue a new booking is for. Somebody else's court is refused.
  const book = (court: number) => req('/manage/add', staff, { court: String(court), date: day, time: '20:00', minutes: '60', name: 'Joint' })
  await book(b.court.id); await book(alien.court.id)
  assert.deepEqual((await db.all(`select court_id from bookings where customer_name='Joint'`)).map((r) => r.court_id), [b.court.id])
})

test('a court added from the map keeps the places changed there, and the panel of a court has its free times', async () => {
  const a = await liveVenue(db, 'mapping'), { staff, court } = a
  await req('/manage/mapping/courts', staff, { back: 'map', name: 'Second', sport: 'padel', open: '09:00', close: '23:00', price: '20', [`c${court.id}`]: '3,4,8,5' })
  const [first, second] = await db.all(`select map_x, map_y, map_w, map_h from courts where venue_id=$1 order by id`, [a.venue.id])
  assert.deepEqual([Object.values(first!), second!.map_x], [[3, 4, 8, 5], null])
  await add(a, tomorrow(), 1110, 'Halfway')
  const page = await (await req(`/manage/mapping?date=${tomorrow()}`, staff)).text(), panel = page.slice(page.indexOf(`id="court-${court.id}"`)).split('</form>')[0]!
  assert.match(panel, /<b>Halfway<\/b>/)
  // 18:30 to 19:30 is taken, so there are 30 minutes from 18:00 and the next full time is 19:30.
  assert.match(panel, /data-m="1080" data-n="30"/); assert.match(panel, /data-m="1170" data-n="60"/); assert.doesNotMatch(panel, /data-m="1140"/)
  assert.match(panel, /value="open" checked/)
})

test('the cash count covers every cash payment once, and can be taken back', async () => {
  const club = await liveVenue(db, 'till'), { staff, venue } = club, stranger = await person(db)
  const a = await add(club, past(2), 1080, 'Sami'), b = await add(club, past(2), 1200, 'Dana')
  await B.addPayment(db, staff, a, 20_000, 'cash'); await B.addPayment(db, staff, a, -5_000, 'cash'); await B.addPayment(db, staff, b, 29_000, 'cliq')
  let r = await K.cash(db, staff, venue)
  assert.deepEqual([r.taken, r.rows.length, r.float], [15_000, 2, 0])
  assert.equal(await code(K.cash(db, stranger, venue)), 'err_not_staff')
  assert.equal(await code(K.countCash(db, stranger, venue, { counted: 1, seen: 15_000 })), 'err_not_staff')
  assert.equal(await code(K.countCash(db, staff, venue, { counted: -1, seen: 15_000 })), 'err_money')
  assert.equal((await K.countCash(db, staff, venue, { counted: 22_000, seen: 15_000, float: 10_000, out: 2_000, note: 'Water' })).difference, -1_000)
  r = await K.cash(db, staff, venue)
  assert.deepEqual([r.taken, r.rows.length, r.float, r.counts[0]!.difference, r.counts[0]!.who, r.counts[0]!.note], [0, 0, 22_000, -1_000, 'Staff', 'Water'])
  // Cash that came in while counting has to be looked at first.
  await B.addPayment(db, staff, b, 1_000, 'cash')
  assert.equal(await code(K.countCash(db, staff, venue, { counted: 0, seen: 0 })), 'err_cash_moved')
  const second = await K.countCash(db, staff, venue, { counted: 11_000, seen: 1_000, float: 10_000 })
  assert.equal(second.difference, 0)
  // Only the latest goes back, and even the first one's cash is still there the next day.
  const first = r.counts[0]!.id
  assert.equal(await code(K.undoCount(db, staff, venue, first)), 'err_status')
  assert.equal(await code(K.undoCount(db, stranger, venue, second.id)), 'err_not_staff')
  await K.undoCount(db, staff, venue, second.id); await K.undoCount(db, staff, venue, first)
  r = await K.cash(db, staff, venue, new Date(Date.now() + 2 * 86_400_000))
  assert.deepEqual([r.taken, r.rows.length, r.counts.length], [16_000, 3, 0])
  const log = (await history(db, staff, [venue.id], { group: 'money' })).list.map((e) => e.action)
  assert.deepEqual(log.slice(0, 2), ['cash_count_off', 'cash_count_off'])
  // Two people press Save together: one count.
  const both = await Promise.all([1, 2].map(() => code(K.countCash(db, staff, venue, { counted: 16_000, seen: 16_000 }))))
  assert.deepEqual(both.sort(), ['err_cash_moved', 'ok'])
})

test('counting on the page, and asking an assistant', async () => {
  const club = await liveVenue(db, 'desk'), { staff } = club, a = await add(club, past(1), 1080, 'Sami', '0791110003')
  await B.addPayment(db, staff, a, 30_000, 'cash')
  assert.match(await (await req('/manage/desk/cash', staff)).text(), /JOD.?30/)
  assert.equal((await req('/manage/desk/cash', staff, { counted: '25', seen: '30000' })).status, 303)
  const page = await (await req('/manage/desk/cash', staff)).text()
  assert.match(page, /JOD.?5 short/)
  assert.match(await (await req('/manage/history', staff)).text(), /Cash count[\s\S]*JOD.?5 short/)
  const T = tools(db, BASE), run = async (name: string, args: object) => (T.find((k: any) => k.name === name) as any).run(args, staff)
  assert.equal((await run('venue_customers', { venue: 'desk', search: 'sami' })).customers[0].phone, '+962791110003')
  assert.equal((await run('venue_cash', { venue: 'desk' })).counts[0].difference, -5)
})

test('counting is one amount: the first count sets the start, the next is compared with it, and cash somebody took out is said afterwards', async () => {
  const club = await liveVenue(db, 'onecount'), { staff, venue } = club, a = await add(club, past(1), 1080, 'Sami'), last = async () => (await K.cash(db, staff, venue)).counts[0]!, page = async () => (await (await req('/manage/onecount/cash', staff)).text()).replace(/\u00a0/g, ' ')
  assert.match(await page(), /first count/); await B.addPayment(db, staff, a, 5_000, 'cash')
  assert.match(await page(), /There should be at least JOD 5,/)
  // Less than what came in is missing, also the first time.
  const low = await K.countCash(db, staff, venue, { counted: 3_000, seen: 5_000 }); assert.deepEqual([low.difference, low.first], [-2_000, true]); await K.undoCount(db, staff, venue, low.id)
  const first = await K.countCash(db, staff, venue, { counted: 25_000, seen: 5_000 }); assert.deepEqual([first.difference, first.first, (await last()).float_minor], [0, true, 20_000])
  await B.addPayment(db, staff, a, 10_000, 'cash'); assert.match(await page(), /There should be JOD 35\./)
  const next = await K.countCash(db, staff, venue, { counted: 10_000, seen: 10_000 }); assert.deepEqual([next.difference, next.first], [-25_000, false])
  // The drawer was emptied overnight. What is missing already stands in the field.
  assert.match(await page(), /name="out"[^>]*value="25"/)
  assert.equal(await code(K.tookOut(db, staff, venue, first.id, 1)), 'err_status'); assert.equal(await code(K.tookOut(db, staff, venue, next.id, -1)), 'err_money'); assert.equal(await code(K.tookOut(db, await person(db), venue, next.id, 1)), 'err_not_staff')
  assert.equal((await K.tookOut(db, staff, venue, next.id, 25_000, 'To the bank')).difference, 0); assert.deepEqual([(await last()).out_minor, (await last()).note], [25_000, 'To the bank'])
  assert.match(await page(), /JOD 25 taken out, To the bank/); assert.match((await (await req('/manage/history', staff)).text()).replace(/\u00a0/g, ' '), /JOD 25 taken out/)
})

test('Home asks for a cash count only once cash came in after the last one', async () => {
  const club = await liveVenue(db, 'again'), { staff, venue } = club, a = await add(club, past(1), 1080, 'Sami'), asks = async () => /in the drawer/.test(await (await req('/manage/home', staff)).text())
  assert.equal(await asks(), false)
  await B.addPayment(db, staff, a, 20_000, 'cash'); assert.equal(await asks(), true)
  await K.countCash(db, staff, venue, { counted: 40_000, seen: 20_000, float: 20_000 }); assert.equal(await asks(), false, 'the opening float alone is nothing to count')
  await B.addPayment(db, staff, a, 5_000, 'cash'); assert.match(await (await req('/manage/home', staff)).text(), /JOD.?45 expected in the drawer/)
})

test('customers of all venues: the same number or account is one person, and currencies stay apart', async () => {
  const a = await liveVenue(db, 'alla'), b = await liveVenue(db, 'allb'), c = await liveVenue(db, 'allc'), { staff } = a, lina = await person(db, 'Lina Two')
  for (const v of [b, c]) await db.all(`insert into venue_staff values ($1,$2)`, [v.venue.id, staff.id])
  await db.all(`with c as (insert into cities (slug,name_en,name_ar,country,tz,currency,dial) values ('riyadh','Riyadh','الرياض','SA','Asia/Riyadh','SAR','966') returning id) update venues set city_id=(select id from c) where slug='allc'`)
  const venues = await Promise.all(['alla', 'allb', 'allc'].map((s) => getVenue(db, s))), at = (i: number) => ({ ...[a, b, c][i]!, staff, venue: venues[i]! })
  const one = await add(at(0), past(3), 1080, 'Zaid', '0791119001'); await B.addPayment(db, staff, one, 10_000, 'cash')
  await add(at(1), past(9), 1080, 'Zaid K', '0791119001'); const far = await add(at(2), past(20), 1080, 'Zaid', '+962791119001')
  // The same name without a number is not the same person.
  await add(at(0), past(4), 1200, 'Ahmad'); const other = await add(at(1), past(4), 1200, 'Ahmad')
  // An account that changed its number.
  await B.book(db, lina, { court_id: a.court.id, date: tomorrow(), start_min: 1080, minutes: 60, source: 'web' })
  await db.all(`update bookings set customer_phone='+962791119099' where user_id=$1`, [lina.id])
  await B.book(db, lina, { court_id: b.court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  const r = await K.everywhere(db, staff, venues), zaid = r.list.find((p) => p.name === 'Zaid')!
  assert.equal(r.groups.all, 4); assert.equal(r.list.filter((p) => p.name === 'Ahmad').length, 2); assert.equal(r.list.find((p) => p.name === 'Lina Two')!.at.length, 2)
  assert.deepEqual([zaid.visits, zaid.at.length, [...zaid.owed].map(([k]) => k).sort(), [...zaid.spent]], [3, 3, ['JOD', 'SAR'], [['JOD', 10_000]]])
  assert.deepEqual([r.groups.owed.size, r.groups.owe], [2, 3])
  assert.deepEqual((await K.everywhere(db, staff, venues, { q: '0791119001' })).list.map((p) => p.name), ['Zaid']); assert.equal((await K.everywhere(db, staff, venues, { show: 'missed' })).list.length, 0)
  // Each of them alone says the same as the page of that venue.
  const single = await K.everywhere(db, staff, [venues[0]!]), page = await K.customers(db, staff, venues[0]!)
  for (const p of page.list) { const same = single.list.find((s) => s.ref === p.ref)!; assert.deepEqual([same.state, same.every, same.visits, same.last_visit], [p.state, p.every, p.visits, p.last_visit]) }
  // A regular here who holds a booking at another of these venues has something booked, on both pages.
  const here = at(1), nora = '0791119005', idle = async () => [(await K.groups(db, staff, here.venue)).regular_idle, (await K.customers(db, staff, here.venue, { show: 'idle' })).list.length, (await K.everywhere(db, staff, venues)).groups.regular_idle]
  for (const n of [2, 9, 16, 23]) await add(here, past(n), 1320, 'Nora', nora)
  assert.deepEqual(await idle(), [1, 1, 1])
  await add(at(0), tomorrow(), 1320, 'Nora', nora); assert.deepEqual(await idle(), [0, 0, 0])
  assert.equal(await code(K.everywhere(db, lina, venues)), 'err_not_staff'); assert.equal(await code(K.somebody(db, staff, [venues[0]!], other)), 'err_not_found')
  const html = await (await req('/manage/customers?show=owe', staff)).text()
  assert.match(html, /Outstanding: 4 of 5/); assert.match(html, /class="chips whopick"[^]*?href="\/manage\/customers"[^]*?aria-current="true">Outstanding/); assert.match(await (await req('/manage/customers?show=gone', staff)).text(), /They used to come/); assert.match(html, /From which venue\?/); assert.match(html, /aria-current="true"[^>]*><b class="num">4/)
  for (const s of ['alla', 'allb', 'allc']) assert.match(html, new RegExp(`action="/manage/${s}/customers/\\d+/message"`))
  assert.match(await (await req(`/manage/customers/${far}`, staff)).text(), /Where they play/)
  assert.equal((await req(`/manage/customers/${other}`, staff)).headers.get('location'), `/manage/allb/customers/${other}`)
  assert.equal((await req('/manage/customers?show=owe', (await liveVenue(db, 'lone')).staff)).headers.get('location'), '/manage/lone/customers?show=owe')
})
