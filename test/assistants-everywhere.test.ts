import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'

import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import { practiceTax } from '../src/core/einvoice.ts'
import * as V from '../src/core/venues.ts'
import { tools } from '../src/mcp.ts'
import { CLIENTS, forgetClients } from '../src/oauth.ts'
import { BASE, assistantKit, callback } from './assistant-kit.ts'
import { freshDb, liveVenue, person, tomorrow } from './helpers.ts'

let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], players: false, visitorHeader: 'x-visitor' }) })
after(() => db.close())
const { req, signedIn, letIn, use, setup } = assistantKit(() => db, () => app)

// ---- Every button has an assistant action, or a reason why not ----

/** What the pages can change, and the tool that does the same. A page of a venue is written without /manage/:slug. */
const SAME: Record<string, string> = {
  'customers/:id/phone': 'venue_edit_customer', 'customers/:id/quiet': 'venue_edit_customer', 'customers/:id/message': 'venue_write_to_customer', offers: 'venue_prepare_offer', 'offers/send': 'venue_prepare_offer', cash: 'venue_count_cash', map: 'venue_arrange_map', courts: 'venue_save_court', 'courts/join': 'venue_join_courts', 'courts/:id/apart': 'venue_separate_courts', 'courts/:id/use': 'venue_court_in_service', 'first-courts': 'venue_save_court',
  settings: 'venue_set_rules', '/manage/settings/:what{rules|deposit|period|remind|tax}': 'venue_set_rules', live: 'venue_take_bookings', details: 'venue_describe', calendar: 'venue_connect_calendar', open: 'venue_open_game', people: 'venue_managers', 'people/invites/:id/cancel': 'venue_managers', 'people/:id/remove': 'venue_managers', '/manage/settings/people': 'venue_managers', '/manage/settings/people/cancel': 'venue_managers', '/manage/settings/people/:id/remove': 'venue_managers',
  owed: 'venue_collect', 'owed/undo': 'venue_undo_payment', '/manage/expenses': 'venue_add_expense', 'expenses/back': 'venue_change_expense', 'expenses/:id/repeat': 'venue_change_expense', 'recurring/:id/stop': 'venue_change_expense', 'recurring/:id/back': 'venue_change_expense', 'expenses/:id/remove': 'venue_change_expense', regulars: 'venue_change_regular', 'hour-price': 'venue_set_hour_price', 'hour-price/end': 'venue_end_hour_price',
  'invoices/disconnect': 'venue_invoice', 'invoices/automatic': 'venue_invoice', 'invoices/send': 'venue_invoice', 'invoices/:id/again': 'venue_invoice', '/manage/new': 'venue_add_venue', remind: 'venue_automatic_reminders', 'courts/:id{[0-9]+}/stop': 'venue_court_day', 'courts/:id{[0-9]+}/open': 'venue_court_day', add: 'venue_add_booking', '/manage/add': 'venue_add_booking', 'bookings/:id': 'venue_update_booking', 'bookings/:id/tell': 'venue_write_to_customer', 'bookings/:id/message': 'venue_write_to_customer',
  '/manage/prices': 'venue_set_prices', '/manage/end-prices': 'venue_end_prices', 'undo-prices': 'venue_undo_price_change', upkeep: 'venue_upkeep_task', 'upkeep/:id/:what{done|off}': 'venue_upkeep_done', news: 'venue_whatsapp_news', hours: 'venue_set_hours', 'hours/normal': 'venue_save_court', 'hours/tell': 'venue_period_notice', 'hours/remove': 'venue_remove_hours', 'link-style': 'venue_set_rules', links: 'venue_set_link', found: 'venue_google_steps', 'waiting/:id/offer': 'venue_waiting', 'waiting/:id/off': 'venue_remove_waiting',
  cashiers: 'venue_front_desk_staff', 'cashiers/:id/pin': 'venue_front_desk_staff', 'cashiers/:id/link': 'venue_front_desk_staff', 'cashiers/:id/remove': 'venue_front_desk_staff', 'desk/off': 'venue_front_desk_off', 'desk/disconnect': 'venue_front_desk_off',
  '/desk/add': 'desk_add_booking', '/desk/bookings/:id{[0-9]+}': 'desk_update_booking', '/desk/count': 'desk_count_cash',
  '/book': 'book_court', '/bookings/:id/change': 'change_booking', '/bookings/:id/cancel': 'cancel_booking', '/b/:slug/wait': 'join_waiting_list', '/w/:token/leave': 'leave_waiting_list', '/alerts/read': 'mark_alerts_read', '/me/profile': 'change_my_name', '/venues/:slug/claim': 'claim_venue', '/venues/:slug/report': 'report_venue_mistake', '/ask': 'ask_venue_for_time', '/feedback': 'send_feedback',
}
/** What stays with the person, and why. */
const NOT: [RegExp, string][] = [
  [/^(\/(bookings|r)\/.*\/items|shop)$/, 'new; assistants only see the items of a booking'],
  [/^\/(admin|test|demo|try|comments)(\/|$)/, 'only for the people who run the site, testers and practice'], [/^\/(whatsapp|oauth\/(register|token))$/, 'called by other software'], [/^\/oauth\/authorize$|^\/(manage\/)?assistants?\/|^\/me\/assistants/, 'an assistant can\'t let itself in, give itself more, or say yes to its own question'],
  [/^\/(login|join|logout|me\/(device|delete|sign-out-others))(\/|$)|^\/mine\/forget$/, 'signing in and out, and ending the account'], [/^\/(phone|still|push)(\/|$)/, 'about the device in somebody\'s hand'], [/^\/run\/|^\/me\/job$/, 'taking a job at a venue is the person\'s own answer'],
  [/^\/desk\/(person|lock|leave|open|connect|:token)/, 'who stands at the counter, with a PIN or a link that is a key'], [/^desk$/, 'a link that is a key'], [/^feed$/, 'a private link that is a key'], [/^invoices\/connect$/, 'secret keys, which must not go through a chat'], [/^\/desk\/bookings\/.*\/(message|tell)$/, 'has customers\' numbers in it, which these assistants never see'],
  [/^\/b\/:slug\/lesson$/, 'booking a lesson is new; it goes to assistants once people use the page'],
  [/^\/card$|^packages$|^loyalty(\/|$)|^coaches(\/|$)/, 'selling ahead and paying coaches is new; it goes to assistants once venues use the pages'],
  [/^\/r\/|^\/ask\/:token$/, 'pages behind a private link, for people without an account'], [/^\/for-venues\/ask$/, 'for visitors without an account; claim_venue is for the others'], [/^\/pay\//, 'friends who pay together, practice only'], [/^open\/:id\/stop$|^\/(games|queue|u|players|teams|cups|duels|public)(\/|$)/, 'the players\' side, closed everywhere but on Dev'],
]
test('whatever a page can change, an assistant can too, or it says here why not', () => {
  const names = new Set(tools(db, BASE, true, { tax: practiceTax, messages: true }).map((t) => t.name)), found = new Set<string>()
  for (const f of readdirSync('src/web').filter((n) => /\.tsx?$/.test(n))) for (const [, path] of readFileSync(`src/web/${f}`, 'utf8').matchAll(/app\.(?:post|put|patch|delete)\('([^']+)'/g)) found.add(path!.replace(/^\/manage\/:slug\//, ''))
  assert.ok(found.size > 100, 'the pages are read')
  for (const path of found) {
    const why = NOT.find(([r]) => r.test(path))
    assert.ok(!!SAME[path] !== !!why, `${path}: give it a tool for assistants in SAME, or a reason in NOT`)
    if (SAME[path]) assert.ok(names.has(SAME[path]), `${path}: there is no tool ${SAME[path]}`)
  }
  for (const path of Object.keys(SAME)) assert.ok(found.has(path), `${path} is gone from the pages`)
})

// ---- Front desk staff ----

const atDesk = async (slug: string) => {
  const v = await liveVenue(db, slug), sara = await person(db, 'Sara'), id = await D.addCashier(db, v.staff, v.venue, { name: 'Sara', phone: '0791112299' })
  await db.all(`update cashiers set user_id=$2 where id=$1`, [id, sara.id])
  return { ...v, sara, id, cookie: await signedIn(sara), owner: await signedIn(v.staff) }
}
test('front desk: closed until a manager opens it, then only what the desk may do', async () => {
  const v = await atDesk('counter')
  await assert.rejects(letIn(v.cookie), 'no way in while it is off')
  for (const lang of ['en', 'ar']) assert.doesNotMatch(await (await req('/manage/counter/setup?open=assistant', `${v.owner}; lang=${lang}`)).text(), />\s*[a-z]+_[a-z0-9_]+\s*</, 'a word without a translation')
  await req('/manage/assistants/desk', v.owner, { venue: 'counter', on: '1' })
  await req('/manage/assistants/desk', v.cookie, { venue: 'counter', on: '0' }); assert.equal((await V.getVenue(db, 'counter')).desk_assistants, true, 'only a manager turns it on or off')
  // Asking for customers' numbers doesn't help.
  const a = await use(await letIn(v.cookie, { level: 'run', phones: '1' }))
  assert.ok(a.names.every((n) => n.startsWith('desk_') || ['check_requests', 'cancel_request', 'report_missing_feature', 'venue_add_venue'].includes(n)), a.names.join())
  const b = await a.call('desk_add_booking', { court_id: v.court.id, date: tomorrow(), start: '19:00', minutes: 60, customer: 'Rami', phone: '0791234567' })
  assert.equal(b.has_a_number, true)
  const day = await a.call('desk_day', { date: tomorrow() }); assert.equal(day.bookings[0].customer, 'Rami'); assert.ok(!JSON.stringify(day).includes('1234567'))
  assert.equal((await a.call('desk_find', { name: 'Ram' })).bookings.length, 1)
  assert.deepEqual((await a.call('desk_find', { name: '1234567' })).bookings, [], 'a hidden number can\'t be searched for')
  const paid = await a.call('desk_take_payment', { booking_id: b.booking_id, amount: 5, paid_by: 'cash' }); assert.equal(paid.paid, 5)
  assert.ok((await a.call('desk_take_payment', { booking_id: b.booking_id, amount: 5, paid_by: 'cash' })).already_done)
  assert.equal((await a.call('desk_split', { booking_id: b.booking_id, people: 2 })).still_to_pay, 2)
  assert.equal((await a.call('desk_update_booking', { booking_id: b.booking_id, action: 'undo' })).paid, 0)
  assert.equal((await a.call('desk_change_booking', { booking_id: b.booking_id, customer: 'Rami K' })).customer, 'Rami K')
  assert.equal((await B.getBooking(db, b.booking_id))!.customer_phone, '+962791234567', 'the number stays when only the name changes')
  assert.match((await a.call('desk_change_booking', { booking_id: b.booking_id, start: '20:00' })).starts, /20:00/)
  const gift = await a.call('desk_change_booking', { booking_id: b.booking_id, price: 0 }); assert.ok(gift.nothing_changed_yet && /free/.test(gift.note))
  assert.equal((await a.call('desk_change_booking', { booking_id: b.booking_id, price: 0, free: true })).price, 0)
  const cash = await a.call('desk_cash'), n = await a.call('desk_count_cash', { do: 'count', counted: 0, cash_from_bookings: cash.cash_from_bookings }); assert.ok(n.saved)
  assert.ok((await a.call('desk_count_cash', { do: 'undo', count_id: n.last_count })).undone)
  assert.match((await db.one(`select data->>'device' d from history where venue_id=$1 and via='desk' and action='added'`, [v.venue.id]))!.d, /Sara, AI/)
  // Another venue, and the owner's side, stay closed.
  const other = await setup('elsewhere'); await other.call('venue_add_booking', { venue: 'elsewhere', court_id: other.court.id, date: tomorrow(), start: '19:00', minutes: 60, customer: 'X' })
  const theirs = (await db.one(`select id from bookings where court_id=$1`, [other.court.id]))!.id
  assert.ok((await a.call('desk_update_booking', { booking_id: theirs, action: 'cancel' })).error); assert.ok((await a.call('desk_day', { venue: 'elsewhere' })).error)
  // It ends with the switch, and with the job.
  await req('/manage/assistants/desk', v.owner, { venue: 'counter', on: '0' })
  await assert.rejects(a.call('desk_day').then((r: any) => { if (r.error) throw r }))
  await D.letAssistants(db, v.staff, v.venue, true); assert.ok((await a.call('desk_day')).venue)
  await D.removeCashier(db, v.staff, v.venue, v.id); await assert.rejects(a.call('desk_day').then((r: any) => { if (r.error) throw r }))
})

test('front desk: big steps wait for the yes of that person, on a page of their own', async () => {
  const v = await atDesk('counter2'); await D.letAssistants(db, v.staff, v.venue, true)
  const a = await use(await letIn(v.cookie)), add = (start: string) => a.call('desk_add_booking', { court_id: v.court.id, date: tomorrow(), start, minutes: 60, customer: 'Rami' })
  const b = await add('19:00'), c = await add('21:00')
  const q = await a.call('desk_update_booking', { booking_id: b.booking_id, action: 'cancel' }); assert.ok(q.waiting_for_a_yes); assert.match(q.say_yes_here, /\/assistant#ask\d+$/)
  const m = await a.call('desk_change_booking', { booking_id: c.booking_id, start: '22:00' }); assert.ok(m.waiting_for_a_yes, JSON.stringify(m))
  for (const lang of ['en', 'ar']) { const page = await (await req('/assistant', `${v.cookie}; lang=${lang}`)).text(); assert.match(page, /Rami/); assert.match(page, /mcp\/venue/); assert.doesNotMatch(page, /undefined|NaN|>(as|ae|at|f)_\w+</) }
  await req(`/assistant/asks/${q.request_id}`, v.owner, { yes: '1' })
  assert.equal((await B.getBooking(db, b.booking_id))!.status, 'confirmed', 'nobody else answers')
  await req(`/assistant/asks/${q.request_id}`, v.cookie, { yes: '1' }); await req(`/assistant/asks/${m.request_id}`, v.cookie, { yes: '1' })
  assert.equal((await B.getBooking(db, b.booking_id))!.status, 'cancelled')
  assert.equal(+(await B.getBooking(db, c.booking_id))!.starts - +(await B.getBooking(db, b.booking_id))!.starts, 3 * 3_600_000)
  // After the job ended, a yes no longer does anything.
  const late = await a.call('desk_update_booking', { booking_id: c.booking_id, action: 'cancel' }); await D.removeCashier(db, v.staff, v.venue, v.id)
  await req(`/assistant/asks/${late.request_id}`, v.cookie, { yes: '1' }); assert.equal((await B.getBooking(db, c.booking_id))!.status, 'confirmed')
})

// ---- Customers ----

test('customers: only their own tools, several courts, a link, the waiting list, their name', async () => {
  const v = await liveVenue(db, 'padelhouse'), rami = await person(db, 'Rami'), cookie = await signedIn(rami), a = await use(await letIn(cookie, {}, `${BASE}/mcp`), '/mcp')
  assert.deepEqual(a.names.filter((n) => /^(venue|desk|my_venues)_/.test(n)), ['venue_add_venue'], 'nothing about running a venue in the way')
  await V.saveCourt(db, v.staff, v.venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '26' })
  const two = (await V.courts(db, v.venue.id)).find((c) => c.name === 'Court 2')!.id, at = { date: tomorrow(), start: '16:00', minutes: 60 }
  const link = await a.call('get_booking_link', { venue: 'padelhouse', court_id: two, ...at }); assert.equal(link.price, 26)
  assert.match(await (await req(link.link.replace(BASE, ''), '')).text(), /Court 2/)
  assert.ok((await a.call('book_court', { court_id: v.court.id, price: 20, also: [{ court_id: two, price: 25 }], ...at })).error, 'another price than they agreed to')
  const both = await a.call('book_court', { court_id: v.court.id, price: 20, also: [{ court_id: two, price: 26 }], ...at }); assert.equal(both.bookings.length, 2)
  assert.ok((await a.call('get_booking_link', { venue: 'padelhouse', court_id: two, ...at })).error, 'taken now')
  const sami = await person(db, 'Sami'), s = await use(await letIn(await signedIn(sami), {}, `${BASE}/mcp`), '/mcp')
  const w = await s.call('join_waiting_list', { venue: 'padelhouse', court_id: two, ...at }); assert.equal((await req(w.page.replace(BASE, ''), '')).status, 200)
  // Somebody who typed Sami's number into their own account doesn't get Sami's place, here or on the page.
  assert.match((await s.call('join_waiting_list', { venue: 'padelhouse', court_id: two, ...at })).error, /already/i)
  const again = await req('/b/padelhouse/wait', await signedIn(sami), { court: String(two), date: at.date, start: String(16 * 60), minutes: '60' }); assert.doesNotMatch(again.headers.get('location') ?? '', /\/w\//)
  assert.ok((await s.call('my_waiting_list')).note); await db.all(`update users set phone_checked_at=now() where id=$1`, [sami.id])
  assert.equal((await s.call('my_waiting_list')).waiting_for[0].waiting, w.waiting)
  assert.ok((await s.call('leave_waiting_list', { waiting: w.waiting })).left); assert.equal((await s.call('my_waiting_list')).waiting_for.length, 0)
  await a.call('change_my_name', { name: 'Rami Khaled' }); assert.equal((await db.one(`select name from users where id=$1`, [rami.id]))!.name, 'Rami Khaled')
  assert.ok((await a.call('mark_alerts_read')).done)
  assert.ok((await a.call('claim_venue', { venue: 'padelhouse', note: 'I manage it' })).sent); assert.ok((await V.staffVenues(db, rami)).length === 0)
  for (let i = 0; i < 6; i++) assert.ok((await a.call('report_venue_mistake', { venue: 'padelhouse', what: 'Closed' })).sent)
  assert.ok((await a.call('report_venue_mistake', { venue: 'padelhouse', what: 'Closed' })).error)
})

test('asking a venue that has not joined: a message to send, and no real number outside the public site', async () => {
  const v = await liveVenue(db, 'notjoined'); await db.all(`delete from venue_staff where venue_id=$1`, [v.venue.id]); await db.all(`update venues set status='listed', public_booking='yes', whatsapp='+962791230000', details_by_venue=false, added_by=null where id=$1`, [v.venue.id])
  const cookie = await signedIn(await person(db, 'Rami')), key = await letIn(cookie, {}, `${BASE}/mcp`), ask = { venue: 'notjoined', sport: 'padel', date: tomorrow(), start: '19:00' }
  const r = await (await use(key, '/mcp')).call('ask_venue_for_time', ask); assert.ok(r.nothing_sent_yet, JSON.stringify(r)); assert.match(r.open_and_send, /^https:\/\/wa\.me\/\?text=/)
})

test('the page for customers: the address and an honest list, in both languages, signed in or not', async () => {
  for (const lang of ['en', 'ar']) { const r = await req('/assistant', `lang=${lang}`), page = await r.text(); assert.equal(r.status, 200); assert.ok(page.includes(`${BASE}/mcp"`)); assert.doesNotMatch(page, /undefined|>\s*[a-z]+_[a-z0-9_]+\s*</); assert.match(page, /Gemini/) }
  const cookie = await signedIn(await person(db, 'Rami')); await letIn(cookie, {}, `${BASE}/mcp`)
  assert.match(await (await req('/me', cookie)).text(), /href="\/assistant"/)
  const id = /\/me\/assistants\/(\d+)\/disconnect/.exec(await (await req('/assistant', cookie)).text())![1]
  await req(`/me/assistants/${id}/disconnect`, cookie, { back: '1' }); assert.doesNotMatch(await (await req('/assistant', cookie)).text(), /\/disconnect"/)
  const off = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], players: false, assistants: false })
  assert.equal((await off.request(`${BASE}/assistant`)).status, 404); assert.doesNotMatch(await (await off.request(`${BASE}/me`, { headers: { cookie } })).text(), /href="\/assistant"/)
})

test('connections nobody uses: limited for each visitor, and cleared away', async () => {
  const make = (visitor: string) => app.request(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-visitor': visitor }, body: JSON.stringify({ client_name: 'Flood', redirect_uris: [callback] }) })
  for (let i = 0; i < CLIENTS.hourly; i++) assert.equal((await make('9.9.9.9')).status, 201)
  assert.equal((await make('9.9.9.9')).status, 429); assert.equal((await make('8.8.8.8')).status, 201, 'others go on')
  const used = (await db.one(`select count(distinct client_id)::int n from oauth_grants`))!.n; assert.ok(used > 0)
  await db.all(`update oauth_clients set created_at=now() - interval '40 days'`); await make('7.7.7.7'); await forgetClients(db)
  assert.equal((await db.one(`select count(*)::int n from oauth_clients`))!.n, used + 1)
})
