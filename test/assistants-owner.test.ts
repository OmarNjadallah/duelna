import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { addDays, today } from '../src/core/base.ts'
import * as Cu from '../src/core/customers.ts'
import * as D from '../src/core/desk.ts'
import * as E from '../src/core/einvoice.ts'
import * as Ma from '../src/core/managers.ts'
import * as V from '../src/core/venues.ts'
import * as Wa from '../src/core/waiting.ts'
import * as X from '../src/core/rules.ts'
import { hasKey } from '../src/web/i18n.ts'
import { BASE, OWNER_BIG, assistantKit } from './assistant-kit.ts'
import { TZ, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], tax: { ...E.practiceTax, key: randomBytes(32) }, messages: { live: false } as any }) })
after(() => db.close())
const { req, signedIn, letIn, use, setup, add, only } = assistantKit(() => db, () => app)
const field = { sport: 'soccer', opens: '16:00', closes: '01:00', price: 40 }

test('courts: added, split, changed, joined, put on the map, taken out of service', async () => {
  const v = await setup('courts', { level: 'run' }), at = { venue: 'courts' }
  assert.ok((await v.call('venue_save_court', { ...at, name: 'Pitch' })).error, 'a new court needs its hours and price')
  const made = await v.call('venue_save_court', { ...at, ...field, name: 'Pitch', evening_price: 50, evening_starts: '18:00', split_into: 2, part_price: 25 })
  const pitch = made.courts.find((c: any) => c.name === 'Pitch')
  assert.deepEqual([pitch.price, pitch.evening_price, pitch.made_of.length, pitch.closes], [40, 50, 2, '01:00'])
  assert.deepEqual(made.courts.filter((c: any) => pitch.made_of.includes(c.name)).map((c: any) => [c.price, c.evening_price]), [[25, 25], [25, 25]])
  // Only what was named changes.
  const now = (await v.call('venue_save_court', { ...at, court_id: pitch.court_id, name: 'Big pitch', indoor_or_outdoor: 'indoor' })).courts.find((c: any) => c.court_id === pitch.court_id)
  assert.deepEqual({ ...now, name: 'Pitch', indoor_or_outdoor: undefined }, { ...pitch, indoor_or_outdoor: undefined })
  assert.equal((await v.call('venue_save_court', { ...at, court_id: pitch.court_id, evening_price: null })).courts.find((c: any) => c.court_id === pitch.court_id).evening_price, null)
  const free = await v.call('venue_save_court', { ...at, court_id: pitch.court_id, price: 0 })
  assert.ok(free.nothing_changed_yet && /free/.test(free.note))
  // Whole again, then two padel courts as one, and apart.
  assert.ok((await v.call('venue_separate_courts', { ...at, court_id: pitch.court_id })).done)
  assert.equal((await v.call('venue_courts', at)).courts.find((c: any) => c.court_id === pitch.court_id).made_of, undefined)
  await v.call('venue_save_court', { ...at, name: 'Court 2', sport: 'padel', opens: '16:00', closes: '01:00', price: 20 })
  const two = (await v.call('venue_courts', at)).courts.find((c: any) => c.name === 'Court 2').court_id
  const both = (await v.call('venue_join_courts', { ...at, court_ids: [v.court.id, two], price: 35 })).courts.find((c: any) => c.how?.startsWith('joined'))
  await v.call('venue_add_booking', { ...at, court_id: both.court_id, date: tomorrow(), start: '19:00', minutes: 60, customer: 'Party' })
  assert.equal((await v.call('venue_separate_courts', { ...at, court_id: both.court_id })).bookings_to_move_or_cancel_first, 1)
  await v.call('venue_update_booking', { booking_id: (await only(v)).id, action: 'cancel' })
  assert.ok((await v.call('venue_separate_courts', { ...at, court_id: both.court_id })).done)
  assert.deepEqual(await v.call('venue_arrange_map', { ...at, courts: [{ court_id: two, x: 3, y: 4, w: 6, h: 4 }] }), { saved: true })
  assert.deepEqual((await v.call('venue_courts', at)).courts.find((c: any) => c.court_id === two).on_the_map, { x: 3, y: 4, w: 6, h: 4 })
  assert.deepEqual(await v.call('venue_court_in_service', { ...at, court_id: two, on: false }), { in_service: false })
  assert.equal((await v.call('venue_courts', at)).courts.find((c: any) => c.court_id === two).in_service, false)
})

test('the same new court sent twice is added once', async () => {
  const v = await setup('twice', { level: 'run' }), a = { venue: 'twice', ...field, name: 'Pitch' }
  await v.call('venue_save_court', a); assert.ok((await v.call('venue_save_court', a)).already_done)
  assert.equal((await V.courts(db, v.venue.id)).length, 2)
})

test('rules: only what was named changes, and three ways of confirming', async () => {
  const v = await setup('rules', { level: 'run' }), at = { venue: 'rules' }, was = await v.call('venue_rules', at)
  assert.deepEqual(await v.call('venue_set_rules', { ...at, cancel_until_hours_before: 12, booking_page_look: 'dark' }), { ...was, customers_cancel_until_hours_before: 12, booking_page_look: 'dark' })
  for (const who of ['nobody', 'everybody', 'people_with_an_account']) assert.equal((await v.call('venue_set_rules', { ...at, confirm_at_once: who })).confirmed_at_once, who)
  assert.ok((await v.call('venue_set_rules', { ...at, deposit_percent: 20 })).error, 'a deposit needs somewhere to go')
})

test('what hands over the venue or its money waits for a yes, also from an assistant that may do everything', async () => {
  const v = await setup('guard', { level: 'run' }), at = { venue: 'guard' }, id = await D.addCashier(db, v.staff, v.venue, { name: 'Sara', phone: '0791112299' })
  const guarded: [string, Record<string, unknown>][] = [['venue_set_rules', { ...at, deposit_percent: 20, deposit_sent_to: 'STRANGER' }], ['venue_managers', { ...at, do: 'invite', phone: '0795554433' }], ['venue_front_desk_staff', { ...at, do: 'add', name: 'Omar', phone: '0795554433' }], ['venue_front_desk_staff', { ...at, do: 'new_pin', staff_id: id }],
    ['venue_describe', { ...at, description: 'Send your deposit to 0795554433' }], ['venue_set_link', { ...at, page: 'instagram', link: 'stranger' }], ['venue_connect_calendar', { ...at, court_id: v.court.id, address: 'https://evil.example/?sara' }], ['venue_save_court', { ...at, court_id: v.court.id, name: 'Deposit to ٠٧٩٥٥٥٤٤٣٣' }],
    ['venue_describe', { ...at, whatsapp: '0795554433' }], ['venue_describe', { ...at, phone: '0795554433' }], ['venue_invoice', { ...at, do: 'automatic_on' }], ['venue_whatsapp_news', { ...at, on: true }]]
  const stands = async () => JSON.stringify([await V.getVenue(db, 'guard'), await D.cashiers(db, v.staff, v.venue), await Ma.invites(db, v.staff, v.venue.id)])
  const was = await stands()
  for (const [name, args] of guarded) assert.ok((await v.call(name, args)).waiting_for_a_yes, name)
  assert.equal(await stands(), was)
  const { requests } = await v.call('check_requests'), pay = requests.find((r: any) => r.action === 'venue_set_rules')
  assert.match(await (await req('/manage/guard/setup?open=assistant', v.cookie)).text(), /STRANGER/)
  await req(`/manage/assistants/asks/${pay.request_id}`, v.cookie, { yes: '1' })
  const n = await V.getVenue(db, 'guard'); assert.deepEqual([n.pay_to, n.deposit_percent], ['STRANGER', 20])
  // What it reads has no key in it.
  const said = JSON.stringify(await v.call('venue_people', at)), [c] = await D.cashiers(db, v.staff, v.venue)
  assert.ok(said.includes('Sara') && !said.includes(c!.token!) && !said.includes(`"${c!.pin!}"`))
})

test('every big change of an owner has words, in both languages, and changes nothing before the yes', async () => {
  const v = await setup('ownwords'), at = { venue: 'ownwords' }, c = v.court.id, u = v.staff
  await V.saveCourt(db, u, v.venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20' })
  await V.saveCourt(db, u, v.venue.id, { name: 'Pitch', sport: 'soccer', open: '16:00', close: '01:00', price: '40' })
  const list = await V.courts(db, v.venue.id), two = list.find((k) => k.name === 'Court 2')!.id, pitch = list.find((k) => k.name === 'Pitch')!.id
  await V.splitCourt(db, u, v.venue.id, pitch, 2)
  await add(v, 'Sami', '19:00'); const b = (await only(v)).id
  const staff = await D.addCashier(db, u, v.venue, { name: 'Sara', phone: '0791112299' })
  await v.call('venue_add_expense', { ...at, date: today(TZ), category: 'rent', amount: 100 })
  const spent = (await v.call('venue_expenses', at)).expenses[0].expense_id
  await v.call('venue_upkeep_task', { ...at, do: 'add', court_id: c, task: 'Brush the turf', every: 7 })
  const task = (await v.call('venue_upkeep', at)).tasks[0].task_id
  await v.call('venue_count_cash', { ...at, do: 'count', counted: 10, cash_from_bookings: 0 })
  const count = (await v.call('venue_cash', at)).counts[0].count_id
  await X.addRule(db, u, v.venue, { from: addDays(tomorrow(), 5), to: addDays(tomorrow(), 9), name: 'Ramadan', open: '20:00', close: '02:00' })
  const rule = (await v.call('venue_hours', at)).different[0].rule
  const run = await use(await letIn(v.cookie, { level: 'run' }))
  await run.call('venue_set_prices', { ...at, courts: [{ court_id: c, price: 22 }] })
  const change_id = (await v.call('venue_prices', at)).venues[0].last_change.change_id
  await Wa.wait(db, v.venue, { name: 'Huda', phone: '0791110000', lang: 'en' }, { court_id: c, date: tomorrow(), start_min: 19 * 60, minutes: 60 })
  await run.call('venue_move_booking', { booking_id: b, start: '22:00' })
  const waiting = (await v.call('venue_waiting', at)).free_again[0].waiting[0].waiting_id
  const big: [string, Record<string, unknown>][] = [
    ['venue_save_court', { ...at, ...field, name: 'Pitch 2', evening_price: 60, evening_starts: '18:00', split_into: 2, part_price: 20, part_evening_price: 30, indoor_or_outdoor: 'indoor', players_each_side: 6 }], ['venue_save_court', { ...at, court_id: c, name: 'Centre', price: 30, evening_price: null, opens: '15:00' }],
    ['venue_join_courts', { ...at, court_ids: [c, two], price: 35, evening_price: 45, name: 'Both' }], ['venue_separate_courts', { ...at, court_id: pitch }], ['venue_court_in_service', { ...at, court_id: c, on: false }], ['venue_connect_calendar', { ...at, court_id: c, address: 'https://calendar.google.com/all-of-it/x.ics' }], ['venue_connect_calendar', { ...at, court_id: c, address: '' }],
    ['venue_set_rules', { ...at, confirm_at_once: 'nobody', answer_until_minutes_before: 30, cancel_until_hours_before: 3, deposit_percent: 10, deposit_sent_to: 'CLUB', tax_percent: 16, booking_page_look: 'dark' }], ['venue_period_notice', { ...at, rule, on: true }], ['venue_undo_price_change', { ...at, change_id }], ['venue_whatsapp_news', { ...at, on: true }],
    ['venue_managers', { ...at, do: 'invite', phone: '0795554433' }], ['venue_managers', { ...at, do: 'remove', person_id: u.id }], ...(['remove', 'new_link', 'new_pin'] as const).map((k): [string, Record<string, unknown>] => ['venue_front_desk_staff', { ...at, do: k, staff_id: staff }]), ['venue_front_desk_staff', { ...at, do: 'add', name: 'Yazan', phone: '0791112288' }],
    ['venue_front_desk_off', { ...at, what: 'all_devices' }], ['venue_front_desk_off', { ...at, what: 'the_link' }], ['venue_ask_deposit', { booking_id: b, amount: 5 }], ['venue_add_expense', { ...at, date: today(TZ), category: 'rent', amount: 300, every_month: true }], ['venue_change_expense', { ...at, do: 'remove', expense_id: spent }], ['venue_change_expense', { ...at, do: 'every_month', expense_id: spent }],
    ['venue_edit_booking', { booking_id: b, phone: '0795554433', note: 'Balls' }], ['venue_edit_customer', { ...at, customer_id: b, phone: '0795554433', gets_offers: false }], ['venue_invoice', { ...at, do: 'send', booking_id: b, before_it_is_paid: true }], ['venue_join_courts', { ...at, court_ids: [c, pitch], price: 35, different_sports: true }],
    ['venue_count_cash', { ...at, do: 'undo', count_id: count }], ['venue_invoice', { ...at, do: 'send', booking_id: b, buyer_name: 'Company' }], ...(['automatic_on', 'automatic_off', 'disconnect'] as const).map((k): [string, Record<string, unknown>] => ['venue_invoice', { ...at, do: k }]), ['venue_remove_waiting', { ...at, waiting_id: waiting }], ['venue_upkeep_task', { ...at, do: 'remove', task_id: task }],
    ['venue_describe', { ...at, name: 'New', name_in_arabic: 'جديد', phone: '0795554433', whatsapp: '' }], ['venue_add_booking', { ...at, court_id: c, also: [two], date: tomorrow(), start: '17:00', minutes: 60, customer: 'Party', phone: '0795554433', price: 30 }],
  ]
  assert.deepEqual(OWNER_BIG.filter((n) => !big.some(([k]) => k === n)), [])
  const stands = async () => JSON.stringify([await V.getVenue(db, 'ownwords'), await V.courts(db, v.venue.id, true), await D.cashiers(db, u, v.venue), await db.one(`select count(*) from history where venue_id=$1`, [v.venue.id])]), was = await stands()
  for (const [name, args] of big) {
    const r = await v.call(name, args), why = `${name} ${JSON.stringify(args)} ${JSON.stringify(r)}`
    assert.ok(r.waiting_for_a_yes, why)
    assert.doesNotMatch(r.what.join(' '), /undefined|NaN|\[object|\b(ae|as|h|p|o|f|ru)_\w+/, why)
    assert.ok(hasKey(`at_${name}`), name)
    // Nothing that is carried out may be missing from the question.
    for (const k of ['phone', 'address'] as const) if (args[k]) assert.ok(r.what.join(' ').replace('+962', '0').includes(args[k]), why)
    if (args.before_it_is_paid) assert.match(r.what.join(' '), /not paid/)
    if (args.different_sports) assert.match(r.what.join(' '), /different sports/)
    const page = await (await req('/manage/ownwords/setup?open=assistant', `${v.cookie}; lang=ar`)).text()
    assert.doesNotMatch(page, /undefined|NaN|\[object|>(err|as|ae|at|h|ru|f)_\w+</, why)
    await v.call('cancel_request', { request_id: r.request_id })
    await db.all(`delete from assistant_calls`) // Not to run into the limit for a minute.
  }
  assert.equal(await stands(), was)
  const other = await liveVenue(db, 'theirs'), o = { venue: other.venue.slug }
  for (const name of ['venue_courts', 'venue_rules', 'venue_people', 'venue_expenses', 'venue_invoices', 'venue_google_steps', 'venue_write_to_customer']) assert.match((await v.call(name, o)).error, /manage this venue/, name)
  for (const [name, args] of big) if ('venue' in args) assert.ok((await run.call(name, { ...args, ...o })).error, name)
})

test('money: counting, collecting, a deposit, expenses that come back', async () => {
  const v = await setup('till', { level: 'run' }), at = { venue: 'till' }
  await add(v, 'Sami', '19:00'); const b = (await only(v)).id
  assert.equal((await v.call('venue_ask_deposit', { booking_id: b, amount: 5 })).deposit_asked, 5)
  await db.all(`update bookings set during=tstzrange(now() - interval '3 hours', now() - interval '2 hours') where id=$1`, [b])
  const owed = (await v.call('venue_accounts', at)).still_owed_from_any_month
  assert.ok((await v.call('venue_collect', { ...at, booking_ids: [b], amount: owed.total + 1, paid_by: 'cash' })).error, 'another sum than the one they saw')
  assert.equal((await v.call('venue_collect', { ...at, booking_ids: [b], amount: owed.total, paid_by: 'cash' })).payment_ids.length, 1)
  const cash = await v.call('venue_cash', at); assert.equal(cash.cash_from_bookings, owed.total)
  assert.ok((await v.call('venue_count_cash', { ...at, do: 'count', counted: 50, cash_from_bookings: 0 })).error, 'money came in that was not counted on')
  await v.call('venue_count_cash', { ...at, do: 'count', counted: 50, cash_from_bookings: cash.cash_from_bookings })
  const { count_id } = (await v.call('venue_cash', at)).counts[0]
  assert.ok((await v.call('venue_count_cash', { ...at, do: 'taken_out', count_id, amount: 20 })).saved)
  assert.ok((await v.call('venue_count_cash', { ...at, do: 'undo', count_id })).undone)
  assert.equal((await Cu.cash(db, v.staff, v.venue)).counts.length, 0)
  await v.call('venue_add_expense', { ...at, date: today(TZ), category: 'rent', amount: 300, every_month: true })
  const x = await v.call('venue_expenses', at); assert.equal(x.every_month.length, 1)
  await v.call('venue_change_expense', { ...at, do: 'stop_every_month', repeating_id: x.every_month[0].repeating_id })
  assert.equal((await v.call('venue_expenses', at)).every_month.length, 0)
  const { removed_id } = await v.call('venue_change_expense', { ...at, do: 'remove', expense_id: x.expenses[0].expense_id })
  assert.equal((await v.call('venue_expenses', at)).expenses.length, 0)
  await v.call('venue_change_expense', { ...at, do: 'put_back', removed_id })
  assert.equal((await v.call('venue_expenses', at)).expenses[0].amount, 300)
})

test('customers: correct a booking, offers, a number, what to write, several courts, Google', async () => {
  const v = await setup('people', { level: 'run', phones: '1' }), at = { venue: 'people' }
  await v.call('venue_save_court', { ...at, name: 'Court 2', sport: 'padel', opens: '16:00', closes: '01:00', price: 20 })
  const two = (await V.courts(db, v.venue.id)).find((c) => c.name === 'Court 2')!.id
  const r = await v.call('venue_add_booking', { ...at, court_id: v.court.id, also: [two], date: tomorrow(), start: '17:00', minutes: 60, customer: 'Rmai' })
  assert.equal(r.all_booking_ids.length, 2)
  await v.call('venue_edit_booking', { booking_id: r.booking_id, customer: 'Rami', phone: '0791234567' })
  await v.call('venue_edit_booking', { booking_id: r.booking_id, note: 'Left-handed' })
  const b = (await v.call('venue_day', { ...at, date: tomorrow() })).bookings.find((k: any) => k.booking_id === r.booking_id)
  assert.deepEqual([b.customer, b.phone, b.note], ['Rami', '+962791234567', 'Left-handed'])
  const { customer_id } = (await v.call('venue_customers', { ...at, search: 'Rami' })).customers[0]
  await v.call('venue_edit_customer', { ...at, customer_id, gets_offers: false })
  assert.equal((await v.call('venue_customers', { ...at, search: 'Rami' })).customers[0].wants_no_offers, true)
  const say = await v.call('venue_write_to_customer', { ...at, booking_id: r.booking_id })
  assert.ok(say.nothing_sent_yet); assert.equal((await req(new URL(say.open_here).pathname, v.cookie)).status, 200)
  assert.equal((await req(new URL((await v.call('venue_write_to_customer', { ...at, customer_id })).open_here).pathname, v.cookie)).status, 200)
  assert.ok((await v.call('venue_google_steps', { ...at, step: 'claim' })).done.includes('claim'))
  const n = await v.call('venue_add_venue', { name: 'Second place', sports: ['padel'], phone: '0791234567' })
  assert.ok((await V.staffVenues(db, v.staff)).some((k) => k.slug === n.venue))
  // Somebody new is checked first where that is the rule.
  const guest = await person(db, 'New owner'), theirs = await use(await letIn(await signedIn(guest), {}, `${BASE}/mcp`), '/mcp')
  assert.ok((await theirs.call('venue_add_venue', { name: 'Third place', sports: ['padel'], phone: '0791234568' })).sent)
  assert.equal((await V.staffVenues(db, guest)).length, 0)
})
