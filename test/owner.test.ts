import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as B from '../src/core/bookings.ts'
import * as F from '../src/core/feedback.ts'
import * as H from '../src/core/history.ts'
import * as O from '../src/core/owner.ts'
import * as P from '../src/core/prices.ts'
import * as V from '../src/core/venues.ts'
import * as A from '../src/core/accounts.ts'
import { deleteAccount } from '../src/core/account.ts'
import { listAlerts } from '../src/core/alerts.ts'
import { tools } from '../src/mcp.ts'
import { importVenues } from '../src/import.ts'
import { fmtSpan, translator } from '../src/web/i18n.ts'
import { describe as words } from '../src/web/owner.tsx'
import { dayLine, sayDays } from '../src/web/prices.tsx'
import { addDays, weekday } from '../src/core/base.ts'
import * as R from '../src/core/rules.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const at = (db: any, user: any, court: any, start_min: number, seen_minor?: number) => B.book(db, user, { court_id: court.id, date: tomorrow(), start_min, minutes: 60, source: 'web', seen_minor })

test('new prices leave bookings alone, and one day can cost less', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), lina = await person(db, 'Lina'), day = tomorrow()
  const before = await at(db, lina, court, 1080)
  assert.equal(before.price_minor, 30_000)
  assert.equal(await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 25_000, peak_price_minor: 35_000 }]), 1)
  assert.equal((await B.getBooking(db, before.id))!.price_minor, 30_000)
  assert.equal(await code(at(db, lina, court, 1140, 30_000)), 'err_price_moved')
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 10_000, peak_price_minor: 15_000 }], day)
  const free = (await B.availability(db, venue, day))[0]!.slots.find((s) => s.start_min === 1140)!
  assert.deepEqual([free.price_minor, free.usual_minor], [15_000, 35_000])
  assert.equal((await at(db, lina, court, 1140, 15_000)).price_minor, 15_000)
  const next = (await B.availability(db, venue, addDays(day, 1)))[0]!.slots.find((s) => s.start_min === 1140)!
  assert.deepEqual([next.price_minor, next.usual_minor], [35_000, undefined])
  // Phone bookings use the day's price too.
  const { booked } = await B.addByVenue(db, staff, venue, { court_id: court.id, date: day, start_min: 1200, minutes: 60, name: 'Sami' })
  assert.equal(booked.length, 1)
  assert.equal((await B.daySheet(db, staff, venue, day)).bookings.find((b) => b.customer_name === 'Sami')!.price_minor, 15_000)
  await P.endPrices(db, staff, venue, day)
  assert.equal((await P.ownPrices(db, venue)).lines.length, 0)
  assert.equal(await code(P.setPrices(db, lina, venue, [{ court_id: court.id, price_minor: 0 }])), 'err_not_staff')
  assert.equal(await code(P.setPrices(db, staff, venue, [{ court_id: 999, price_minor: 1 }])), 'err_not_found')
  assert.equal(await code(P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 1 }], addDays(day, -2))), 'err_date')
  await db.close()
})

test('a price change can be taken back once, and only while it still stands', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db)
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 2_000, peak_price_minor: 3_000 }])
  const batch = (await P.lastChange(db, venue))!.batch
  await P.undoPrices(db, staff, venue, batch)
  const now = (await V.courts(db, venue.id))[0]!
  assert.deepEqual([now.price_minor, now.peak_price_minor], [20_000, 30_000])
  assert.equal(await P.lastChange(db, venue), null)
  assert.equal(await code(P.undoPrices(db, staff, venue, batch)), 'err_undo')
  await db.close()
})

test('a period has its own prices, meets other days in plain order, and is taken back exactly', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), D = tomorrow(), on = (n: number) => addDays(D, n), id = court.id
  const cost = async (n: number) => { const c = (await P.onDay(db, [court], on(n)))[0]!; return [c.price_minor, c.peak_price_minor] }, lines = async () => (await P.ownPrices(db, venue)).lines.map((l) => [l.from, l.to, l.courts[0]!.price, l.courts[0]!.peak])
  // A Friday-like day with its own evening price keeps it when only the daytime changes.
  await R.addRule(db, staff, venue, { weekdays: [weekday(on(2))], price: '20', peak_price: '44' })
  await P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 15_000 }], on(1), on(4))
  assert.deepEqual([await cost(0), await cost(1), await cost(2), await cost(4), await cost(5)], [[20_000, 30_000], [15_000, 30_000], [15_000, 44_000], [15_000, 30_000], [20_000, 30_000]])
  assert.deepEqual(await lines(), [[on(1), on(4), 15_000, null]])
  const [span] = await P.onSpan(db, [court], on(1), on(4))
  assert.deepEqual([span!.price_minor, span!.peak_price_minor, span!.uneven, span!.usual!.price_minor], [15_000, 30_000, true, 20_000])
  // One day inside it: saved last, so it counts, and the period shows again under it.
  await P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 9_000 }], on(3))
  assert.deepEqual([await cost(3), await cost(4), (await P.ownPrices(db, venue)).shared], [[9_000, 30_000], [15_000, 30_000], true])
  await P.endPrices(db, staff, venue, on(3))
  assert.deepEqual(await cost(3), [15_000, 30_000])
  await P.undoPrices(db, staff, venue, (await P.lastChange(db, venue))!.batch)
  assert.deepEqual(await cost(3), [9_000, 30_000])
  // A later period over all of it takes the hidden lines away, and undo brings them back as they were.
  await P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 12_000 }], D, on(6))
  assert.deepEqual([await lines(), await cost(3)], [[[D, on(6), 12_000, null]], [12_000, 30_000]])
  await P.undoPrices(db, staff, venue, (await P.lastChange(db, venue))!.batch)
  assert.deepEqual([(await lines()).length, await cost(1), await cost(3), await cost(6)], [2, [15_000, 30_000], [9_000, 30_000], [20_000, 30_000]])
  assert.equal(await P.lastChange(db, venue), null)
  await P.endPrices(db, staff, venue, on(3)); await P.endPrices(db, staff, venue, on(1), on(4))
  assert.deepEqual([await lines(), await cost(2)], [[], [20_000, 44_000]])
  // Back to the normal price by hand leaves no line behind.
  await P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 9_000 }], D)
  await P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 20_000 }], D)
  assert.deepEqual(await lines(), [])
  assert.equal(await code(P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 1 }], on(3), on(1))), 'err_date')
  assert.equal(await code(P.setPrices(db, staff, venue, [{ court_id: id, price_minor: 1 }], addDays(D, -3), on(1))), 'err_date')
  assert.equal(await code(P.endPrices(db, staff, venue, on(3))), 'err_not_found')
  assert.equal(await code(P.endPrices(db, await person(db), venue, on(3))), 'err_not_staff')
  await db.close()
})

test('the prices page sets a period and ends it in one press', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] }), cookie = `session=${await startSession(db, staff.id)}`, from = tomorrow(), to = addDays(from, 5)
  const get = async (path: string, lang = 'en') => (await app.request(`https://p.example${path}`, { headers: { cookie: `${cookie}; lang=${lang}` } })).text()
  const post = (path: string, f: Record<string, string>) => app.request(`https://p.example${path}`, { method: 'POST', body: new URLSearchParams(f), headers: { origin: 'https://p.example', cookie } })
  const r = await post('/manage/prices', { from, to, period: '1', [`p${court.id}`]: '20', [`p${court.id}_was`]: '20', [`e${court.id}`]: '25', [`e${court.id}_was`]: '30' })
  assert.equal(r.status, 303)
  assert.match(r.headers.get('location')!, new RegExp(`from=${from}&to=${to}`))
  assert.deepEqual((await P.ownPrices(db, venue)).lines.map((l) => [l.from, l.to, l.courts[0]!.price, l.courts[0]!.peak]), [[from, to, null, 25_000]])
  for (const lang of ['en', 'ar']) { const page = await get(`/manage/prices?from=${from}&to=${to}`, lang); assert.equal(page.match(/end-prices/g)!.length, 1); assert.match(page, /name="from"/) }
  assert.match(await get('/manage/prices?when=always'), /end-prices/)
  assert.match(await get('/manage/history?show=prices'), /price for a period/)
  assert.equal((await post('/manage/end-prices', { from, to, back: 'https://evil.example' })).headers.get('location')!.startsWith('/manage/prices'), true)
  assert.doesNotMatch(await get('/manage/prices'), /end-prices/)
  // Without a day nothing is changed.
  await post('/manage/prices', { [`p${court.id}`]: '1' })
  assert.equal((await V.courts(db, venue.id))[0]!.price_minor, 20_000)
  await db.close()
})

test('the prices of all courts are bars over the day, and a court stands under the one it lies on', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] }), session = `session=${await startSession(db, staff.id)}`
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'tennis', open: '16:00', close: '01:00', price: '12.5' })
  await V.saveCourt(db, staff, venue.id, { name: 'Pitch', sport: 'soccer', open: '16:00', close: '01:00', price: '40' })
  const get = (path: string, cookie = '') => app.request(`https://p.example${path}`, { headers: { cookie: `${session}; ${cookie}` } }), of = async (name: string) => (await V.courts(db, venue.id)).find((c) => c.name === name)!, flat = await of('Court 2'), pitch = await of('Pitch')
  assert.deepEqual(await V.splitCourt(db, staff, venue.id, pitch.id), ['Pitch A', 'Pitch B']); assert.equal((await of('Pitch A')).price_minor, 20_000)
  await assert.rejects(V.splitCourt(db, staff, venue.id, pitch.id), /err_halves/); await assert.rejects(V.splitCourt(db, staff, venue.id, flat.id), /err_halves/)
  for (const lang of ['en', 'ar']) {
    const page = await (await get('/manage/prices?when=always&view=list', `lang=${lang}`)).text(), a = await of('Pitch A'), b = await of('Pitch B')
    assert.deepEqual([...page.matchAll(/<input id="([pe]\d+)" name="\1" data-price/g)].map((m) => m[1]).sort(), [`p${court.id}`, `e${court.id}`, ...[flat, pitch, a, b].map((c) => `p${c.id}`)].sort())
    assert.deepEqual([...page.matchAll(/id="price-(\d+)"[^>]* class="kid"/g)].map((m) => Number(m[1])), [a.id, b.id]); assert.equal(page.slice(page.indexOf('data-prices'), page.indexOf('</form>', page.indexOf('data-prices'))).match(/data-save/g)!.length, 1)
  }
  // A lower price keeps the usual one beside it, a higher one gets the arrow.
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 15_000, peak_price_minor: 36_000 }], tomorrow())
  const page = await (await get(`/manage/prices?when=${tomorrow()}`)).text(), part = (n: string) => page.slice(page.indexOf(`for="${n}"`), page.indexOf(`name="${n}_was"`))
  assert.match(part(`p${court.id}`), /data-up="true" hidden|hidden[^>]*data-up|data-up[^>]*hidden/); assert.doesNotMatch(part(`p${court.id}`), /data-was[^>]*hidden/)
  assert.match(part(`e${court.id}`), /data-was[^>]*hidden/); assert.doesNotMatch(part(`e${court.id}`), /data-up[^>]*hidden/)
  await db.close()
})

test('days with their own price are said in words, summed up when courts change alike', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] }), cookie = `session=${await startSession(db, staff.id)}`, day = tomorrow()
  const own = async (lang = 'en') => { const page = await (await app.request('https://p.example/manage/prices', { headers: { cookie: `${cookie}; lang=${lang}` } })).text(); return page.slice(page.indexOf('id="own"')).replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ') }
  await P.setPrices(db, staff, venue, [{ court_id: court.id, price_minor: 22_000 }], day)
  assert.match(await own(), /Tomorrow.*Court 1 costs JOD 22 in the daytime instead of JOD 20\./)
  assert.match(await own('ar'), /غداً.*سعر Court 1/)
  await P.endPrices(db, staff, venue, day)
  for (const [name, price] of [['Court 2', '12'], ['Court 3', '15']]) await V.saveCourt(db, staff, venue.id, { name, sport: 'tennis', open: '09:00', close: '23:00', price })
  const all = await V.courts(db, venue.id)
  await P.setPrices(db, staff, venue, all.map((c) => ({ court_id: c.id, price_minor: c.price_minor - 2_000, peak_price_minor: c.peak_price_minor && c.peak_price_minor - 2_000 })), day, addDays(day, 3))
  assert.match(await own(), /From tomorrow.*All courts cost JOD 2 less than usual\./)
  // Only somebody who runs the venue ends them.
  const stranger = `session=${await startSession(db, (await person(db)).id)}`
  assert.equal((await app.request('https://p.example/manage/end-prices', { method: 'POST', body: new URLSearchParams({ venue: 'club', from: day, to: addDays(day, 3) }), headers: { origin: 'https://p.example', cookie: stranger, 'x-soft': '1' } })).headers.get('location')?.includes('/manage/prices') ?? false, false)
  assert.equal((await P.ownPrices(db, venue)).lines.length, 1)
  await db.close()
})

test('days are said the way people say them', () => {
  const x = { t: translator('en'), lang: 'en' as const }, T = '2026-12-10', say = (a: string, b?: string) => Object.values(sayDays(x, T, a, b)).join(', ')
  assert.deepEqual([say(T), say('2026-12-11'), say('2026-12-13'), say('2026-12-18'), say('2026-12-28'), say('2027-01-20'), say('2027-03-05')],
    ['Today, Thursday 10 December', 'Tomorrow, Friday 11 December', 'This Sunday, 13 December', 'Next week, Friday 18 December', 'Later this month, Monday 28 December', 'In January, Wednesday 20 January 2027', 'Next year, Friday 5 March 2027'])
  assert.deepEqual([say('2026-12-08', '2026-12-14'), say(T, '2026-12-12'), say('2026-12-28', '2027-01-03')], ['Now, 8 to 14 December', 'From today, 10 to 12 December', 'Later this month, 28 December to 3 January 2027'])
})

test('one booking can be made cheaper or free, never dearer', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), lina = await person(db, 'Lina'), other = await person(db, 'Other')
  const b = await at(db, lina, court, 1080), m = (await db.one(`insert into matches (kind,sport,host_id,booking_id,starts_at,minutes,spots,share_minor,city_id) values ('players','padel',$1,$2,$3,60,4,7500,$4) returning id`, [lina.id, b.id, b.starts, lina.city_id]))!
  assert.equal(await code(B.lowerPrice(db, other, b.id, 0)), 'err_not_staff')
  assert.equal(await code(B.lowerPrice(db, staff, b.id, 40_000)), 'err_price_up')
  await B.updateByVenue(db, staff, b.id, 'paid', { minor: 30_000, by: 'cash' })
  await B.lowerPrice(db, staff, b.id, 10_000)
  let now = (await B.getBooking(db, b.id))!
  assert.deepEqual([now.price_minor, now.first_price_minor], [10_000, 30_000])
  assert.equal((await db.one(`select share_minor from matches where id=$1`, [m.id]))!.share_minor, 2_500)
  assert.equal(await code(B.lowerPrice(db, staff, b.id, 20_000)), 'err_price_up')
  // The court still costs what it did.
  assert.equal((await V.courts(db, venue.id))[0]!.peak_price_minor, 30_000)
  assert.equal((await at(db, other, court, 1200)).price_minor, 30_000)
  await B.lowerPrice(db, staff, b.id, 0)
  now = (await B.getBooking(db, b.id))!
  assert.deepEqual([now.price_minor, now.first_price_minor], [0, 30_000])
  assert.equal((await A.month(db, staff, venue, tomorrow().slice(0, 7))).given, 30_000)
  const told = await listAlerts(db, lina)
  assert.deepEqual(told.map((a) => a.kind), ['book_free', 'book_less'])
  assert.deepEqual([told[1]!.vars.from, told[1]!.vars.to, told[1]!.vars.cur], [30_000, 10_000, 'JOD'])
  assert.equal(await code(B.lowerPrice(db, staff, b.id, 0)), 'err_status')
  await db.close()
})

test('the history names who did it, and cannot be rewritten', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db, 'club', false), lina = await person(db, 'Lina')
  const b = await at(db, lina, court, 1080)
  await B.updateByVenue(db, staff, b.id, 'confirm')
  await B.lowerPrice(db, { ...staff, via: 'assistant' }, b.id, 10_000)
  await B.updateByVenue(db, staff, b.id, 'paid', { minor: 10_000, by: 'cliq' })
  const { list } = await H.history(db, staff, [venue.id], { booking: b.id })
  assert.deepEqual(list.map((e) => [e.action, e.who, e.via]), [['paid', 'Staff', 'site'], ['booking_price', 'Staff', 'assistant'], ['accepted', 'Staff', 'site'], ['asked', 'Lina', 'site']])
  const x = { t: translator('en'), lang: 'en', comma: ', ' } as any
  assert.deepEqual(words(x, list[1]!).rows.map((r) => [r.from.replace(/\s/g, ' '), r.to.replace(/\s/g, ' ')]), [['JOD 30', 'JOD 10']])
  assert.match(await code(db.all(`update history set data='{}' where id=$1`, [list[0]!.id])), /cannot be changed/)
  assert.match(await code(db.all(`update history set user_id=$2 where id=$1`, [list[0]!.id, lina.id])), /cannot be changed/)
  assert.match(await code(db.all(`delete from history`)), /cannot be changed/)
  assert.equal(await code(H.history(db, lina, [venue.id])), 'err_not_staff')
  // A failed change leaves nothing behind.
  assert.equal(await code(B.updateByVenue(db, staff, b.id, 'confirm')), 'err_status')
  assert.equal((await H.history(db, staff, [venue.id], { booking: b.id })).list.length, 4)
  assert.deepEqual((await H.history(db, staff, [venue.id], { group: 'money' })).list.map((e) => e.action), ['paid'])
  await deleteAccount(db, lina)
  assert.equal((await H.history(db, staff, [venue.id], { booking: b.id })).list.at(-1)!.who, 'Deleted player')
  await db.close()
})

test('every kind of change has words in both languages', () => {
  for (const lang of ['en', 'ar'] as const) for (const a of Object.values(H.GROUPS).flat()) assert.notEqual(translator(lang)(`h_${a}`), `h_${a}`)
})

test('an owner sees all their venues added up', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), city = await amman(db), lina = await person(db, 'Lina')
  const { slug, known } = await V.addVenue(db, staff, city, { name_en: 'Second Club', about: 'By the park', lat: '31.95', lng: '35.9', sport: 'soccer' })
  assert.equal(known, true)
  assert.deepEqual((await V.staffVenues(db, staff)).map((v) => v.name_en), ['Club club', 'Second Club'])
  const second = await V.getVenue(db, slug)
  assert.equal(second.about, 'By the park')
  await V.saveDetails(db, staff, second, { ...second, name_ar: undefined, whatsapp: undefined, about: 'New grass', phone: '0791234567' } as any)
  assert.equal((await V.getVenue(db, slug)).phones[0], '+962791234567')
  assert.equal(await code(V.saveDetails(db, staff, second, { name_en: 'X' })), 'err_venue_name')
  assert.equal(await code(V.saveDetails(db, staff, second, { name_en: 'Second', lat: '400', lng: '1' })), 'err_spot')
  // Two bookings from yesterday, one brought by us.
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000)
  for (const [who, src] of [[lina.id, 'web'], [null, 'venue']] as const) await db.all(`insert into bookings (court_id,during,status,source,user_id,customer_name,price_minor) values ($1,tstzrange($2,$3),'confirmed',$4,$5,'x',20000)`, [court.id, ago(src === 'web' ? 30 : 32), ago(src === 'web' ? 29 : 31), src, who])
  const g = await O.glance(db, staff, venue)
  assert.deepEqual([g.week.minutes, g.week.app_minutes, g.week.app_money, g.week.untouched, g.unpaid.n, g.unpaid.minor], [120, 60, 20_000, 1, 2, 40_000])
  assert.deepEqual([...O.sum([{ currency: 'JOD', n: 1 }, { currency: 'SAR', n: 5 }, { currency: 'JOD', n: 2 }])], [['JOD', 3], ['SAR', 5]])
  // A new import does not undo what the venue corrected.
  await importVenues(db, [{ id: slug, name: 'Old name' }])
  assert.equal((await V.getVenue(db, slug)).name_en, 'Second Club')
  await db.close()
})

test('a stranger\'s new venue stays hidden until it is checked', async () => {
  const db = await freshDb(), city = await amman(db), someone = await person(db, 'New owner'), admin = await person(db, 'Admin', { is_admin: true })
  const { slug, known } = await V.addVenue(db, someone, city, { name_en: 'ملعب الحي', sport: 'soccer' })
  assert.equal(known, false)
  assert.equal(await code(V.getVenue(db, slug)), 'err_not_found')
  assert.equal((await V.staffVenues(db, someone)).length, 0)
  await V.decideClaim(db, admin, (await V.pendingClaims(db))[0]!.id, true)
  assert.equal((await V.staffVenues(db, someone))[0]!.slug, slug)
  assert.equal((await V.getVenue(db, slug)).status, 'listed')
  await db.close()
})

test('a new person on the test site adds a venue and carries on at once, and in production is told that it is checked', async () => {
  const db = await freshDb(), base = 'http://localhost:3000', city = await amman(db)
  const site = (env: 'test' | 'production') => buildApp({ db, env, signIn: 'invite', samples: false, players: false, baseUrl: base, adminPhones: [] })
  const add = async (env: 'test' | 'production', name: string) => {
    const user = await person(db, name), cookie = `session=${await startSession(db, user.id)}`, app = site(env), body = new FormData()
    for (const [k, v] of Object.entries({ name_en: `${name} Club`, n_padel: '2', p_padel: '20', open: '09:00', close: '00:00', live: '1' })) body.append(k, v)
    const r = await app.request(`${base}/manage/new`, { method: 'POST', body, headers: { cookie, origin: base } }), to = r.headers.get('location')!;
    return { to, page: await (await app.request(new URL(to.split('#')[0]!, base), { headers: { cookie } })).text(), desk: await (await app.request(`${base}/${env === 'test' ? 'manage' : ''}`, { headers: { cookie } })).text() }
  }
  const here = await add('test', 'Rana'), there = await add('production', 'Sami')
  assert.match(here.to, /^\/manage\/rana-club-\w+\/setup/); assert.match(here.page, /Rana Club/)
  assert.equal(there.to.split('?')[0], '/manage'); assert.match(there.desk, /We are checking Sami Club/); assert.doesNotMatch(there.desk, /No venue yet/)
  // One that was already waiting opens when the test site starts.
  const early = await person(db, 'Early'); await V.addVenue(db, early, city, { name_en: 'Early Club', sport: 'padel' })
  await V.openAdded(db)
  assert.deepEqual((await V.staffVenues(db, early)).map((v) => [v.name_en, v.status]), [['Early Club', 'listed']])
  assert.equal((await V.pendingClaims(db)).length, 0)
  await db.close()
})

test('feedback lands in one place, without private links', async () => {
  const db = await freshDb(), lina = await person(db, 'Lina'), admin = await person(db, 'Admin', { is_admin: true })
  await F.sendFeedback(db, lina, { kind: 'bug', note: 'The button does nothing', page: '/games/3?x=secret', device: F.device('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1'), lang: 'ar' })
  await F.sendFeedback(db, undefined, { kind: 'idea', note: 'Dark mode', page: '/desk/AbCdEf123' })
  assert.equal(await code(F.sendFeedback(db, lina, { kind: 'bug', note: ' ' })), 'err_feedback')
  const list = await F.listFeedback(db, admin)
  assert.deepEqual(list.map((f) => [f.page, f.device, f.name]), [['/desk', '', null], ['/games/3', 'iPhone, Safari', 'Lina']])
  assert.equal(await code((async () => F.listFeedback(db, lina))()), 'err_forbidden')
  await F.settle(db, admin, list[0]!.id, true)
  assert.equal(await F.waiting(db), 1)
  for (let i = 0; i < 19; i++) await F.sendFeedback(db, lina, { kind: 'idea', note: 'again' })
  assert.equal(await code(F.sendFeedback(db, lina, { kind: 'idea', note: 'again' })), 'err_feedback_many')
  await db.close()
})

test('an assistant can do the owner\'s work, and the history says so', async () => {
  const db = await freshDb(), { staff, court } = await liveVenue(db), all = tools(db, 'http://x'), as = { ...staff, via: 'assistant' as const }, city = await amman(db)
  const run = (name: string, a: object = {}) => all.find((t) => t.name === name)!.run(a, as, city) as Promise<any>
  assert.deepEqual(await run('venue_set_prices', { venue: 'club', courts: [{ court_id: court.id, evening_price: 28 }] }), { changed: 1 })
  assert.deepEqual((await run('venue_prices')).venues[0].courts[0], { court_id: court.id, court: 'Court 1', price: 20, evening_price: 28, evening_starts: '18:00' })
  assert.equal((await run('venue_describe', { venue: 'club', description: 'Two minutes from the circle' })).description, 'Two minutes from the circle')
  const b = await at(db, await person(db, 'Lina'), court, 1080)
  assert.equal((await run('venue_lower_booking_price', { booking_id: b.id, price: 0 })).price, 0)
  const { changes } = await run('venue_history', { about: 'prices' })
  assert.equal(changes[0].by, 'Staff (through an assistant)')
  assert.equal(changes[0].changed[0].after, 'Free')
  assert.equal((await run('my_venues_today')).venues[0].name, 'Club club')
  assert.deepEqual(await run('send_feedback', { kind: 'idea', note: 'More courts' }), { sent: true })
  await db.close()
})

test('all bars of the prices page lie on one line of time, also past midnight', async () => {
  const court = (open_min: number, close_min: number, peak_from_min: number | null = 1020) => ({ open_min, close_min, peak_from_min, peak_price_minor: peak_from_min === null ? null : 1 })
  const l = dayLine([court(540, 1500), court(930, 1550), court(540, 1380, 1080)])
  assert.deepEqual([l.first, l.last, l.evening, l.at(540), l.at(1560)], [540, 1560, 1020, 0, 100])
  assert.equal(l.ticks.filter((k) => k.edge === 'v').length, 1)
  assert.deepEqual([l.opens, l.closes], [540, 1380])
  // Times that would touch each other are left out.
  for (const [i, k] of l.ticks.entries()) assert.ok(!i || k.min - l.ticks[i - 1]!.min >= 1020 * 0.08)
  // No evening price, an evening outside the hours, and a court that is open all day.
  assert.equal(dayLine([court(600, 720, null), court(600, 720, 1020)]).evening, undefined)
  assert.equal(dayLine([court(0, 1440)]).at(720), 50)
})

test('a court that is closed on that day keeps its price, on its usual hours', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), day = tomorrow()
  await R.addRule(db, staff, venue, { from: day, to: day, closed: true })
  const [c] = await P.onSpan(db, [court], day, day), [longer] = await P.onSpan(db, [court], day, addDays(day, 1))
  assert.deepEqual([c!.shut, c!.open_min, c!.close_min], [true, court.open_min, court.close_min])
  assert.deepEqual([longer!.shut, longer!.close_min], [undefined, court.close_min])
  const app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] }), page = await (await app.request(`https://p.example/manage/prices?when=${day}`, { headers: { cookie: `session=${await startSession(db, staff.id)}` } })).text()
  assert.match(page, /Closed on these days/); assert.match(page, new RegExp(`name="p${court.id}"`))
  await db.close()
})

test('a booking that ends at midnight or later shows two times, never two dates', () => {
  const span = (a: string, b: string, l: 'en' | 'ar') => fmtSpan(new Date(a), new Date(b), l, 'Asia/Amman').replace(/\s/g, ' ')
  assert.equal(span('2026-12-26T20:00Z', '2026-12-26T21:00Z', 'en'), '11:00 PM – 12:00 AM')
  assert.equal(span('2026-12-26T20:00Z', '2026-12-26T21:00Z', 'ar'), '11:00 م – 12:00 ص')
  assert.equal(span('2026-12-26T20:30Z', '2026-12-26T22:30Z', 'en'), '11:30 PM – 1:30 AM')
  assert.equal(span('2026-12-26T17:00Z', '2026-12-26T18:30Z', 'en'), '8:00 – 9:30 PM')
})

test('courts are joined into a big one, and stay when it goes', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), all = () => V.courts(db, venue.id, true), of = async (name: string) => (await all()).find((c) => c.name === name)!, own = { sport: 'soccer', price: '30', peak_price: '40', peak_from: '18:00' }
  await V.saveCourt(db, staff, venue.id, { name: 'East', ...own, open: '10:00', close: '23:00', cover: 'indoor' }); await V.saveCourt(db, staff, venue.id, { name: 'West', ...own, open: '12:00', close: '01:00', cover: 'outdoor' })
  const parts = [(await of('East')).id, (await of('West')).id], join = (input: object) => V.joinCourts(db, staff, venue.id, { parts, price: '55', ...input })
  await assert.rejects(join({ parts: parts.slice(1) }), /err_join/); await assert.rejects(join({ parts: [parts[0], court.id] }), /err_join/); await assert.rejects(V.joinCourts(db, await person(db, 'Stranger'), venue.id, { parts, price: '55' }))
  // It opens when both are open, and says neither indoor nor outdoor.
  await join({ peak_price: '70' }); const big = await of('East + West'); assert.deepEqual([big.open_min, big.close_min, big.price_minor, big.peak_price_minor, big.peak_from_min, big.cover, big.parts], [720, 1380, 55_000, 70_000, 1080, null, parts]); await assert.rejects(join({}), /err_join_twice/)
  assert.deepEqual([V.isJoined(big, await all()), (await all()).filter((c) => c.sport === 'soccer').map((c) => c.name)], [true, ['East + West', 'East', 'West']])
  // The parts of a split court are no joined court, also when it is part of one.
  await V.splitCourt(db, staff, venue.id, parts[0]!); assert.equal(V.isJoined(await of('East'), await all()), false); await assert.rejects(V.apartCourt(db, staff, venue.id, parts[0]!), /err_parts/)
  // Somebody plays on the big one: nothing changes until that is over.
  const { ids } = await B.addByVenue(db, staff, venue, { court_id: big.id, date: tomorrow(), start_min: 1200, minutes: 60, name: 'Sam' })
  await assert.rejects(V.apartCourt(db, await person(db, 'Other'), venue.id, big.id)); assert.equal((await V.apartCourt(db, staff, venue.id, big.id)).n, 1); assert.equal((await of('East + West')).parts.length, 3)
  await B.updateByVenue(db, staff, ids[0]!, 'cancel'); assert.equal((await V.apartCourt(db, staff, venue.id, big.id)).n, 0)
  assert.deepEqual([(await of('East + West')).active, (await of('East + West')).parts, (await of('East')).active, (await of('East')).parts.length, (await of('West')).active], [false, [], true, 2, true])
  await db.close()
})

test('halves that were added go away again, unless somebody plays there', async () => {
  const db = await freshDb(), { staff, venue } = await liveVenue(db), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] }), cookie = `session=${await startSession(db, staff.id)}; lang=en`
  const own = { open: '16:00', close: '01:00', price: '40' }, all = () => V.courts(db, venue.id, true), of = async (name: string) => (await all()).find((c) => c.name === name)!, page = async () => (await app.request('https://p.example/manage/prices?venue=club', { headers: { cookie } })).text()
  await V.saveCourt(db, staff, venue.id, { name: 'Pitch', sport: 'soccer', ...own }); await V.saveCourt(db, staff, venue.id, { name: 'Side', sport: 'soccer', ...own }); const { id } = await of('Pitch')
  await V.splitCourt(db, staff, venue.id, id); await V.splitCourt(db, staff, venue.id, (await of('Pitch A')).id)
  // The smaller ones lie folded under the big one, and a half never offers the half beside it, the whole, or first of all another sport.
  const seen = await page(), form = seen.slice(seen.indexOf(`id="court-${(await of('Pitch A')).id}"`)), ticks = form.slice(form.indexOf('data-sp-main'), form.indexOf('data-sp-else'))
  assert.equal(seen.match(/class="skids"/g)!.length, 2); assert.match(ticks, /Pitch A 1|Pitch A A|Side/); assert.doesNotMatch(ticks, />Pitch B<|>Pitch<|>Court 1</)
  await assert.rejects(V.joinCourt(db, await person(db, 'Stranger'), venue.id, id)); await assert.rejects(V.joinCourt(db, staff, venue.id, (await of('Side')).id), /err_parts/)
  // One quarter back: the whole pitch stays one whole.
  assert.equal((await V.joinCourt(db, staff, venue.id, (await of('Pitch A')).id)).gone.length, 2)
  assert.deepEqual((await of('Pitch')).parts, [(await of('Pitch A')).id, (await of('Pitch B')).id].sort((a, b) => a - b))
  const half = (await of('Pitch A')).id, { ids } = await B.addByVenue(db, staff, venue, { court_id: half, date: tomorrow(), start_min: 1200, minutes: 60, name: 'Sam' })
  assert.equal((await V.joinCourt(db, staff, venue.id, id)).n, 1); assert.equal((await all()).length, 5)
  await B.updateByVenue(db, staff, ids[0]!, 'cancel')
  const save = { id: String(id), name: 'Pitch', sport: 'soccer', ...own, split: '1' }, send = (f: Record<string, string>, parts: number[] = []) => app.request('https://p.example/manage/club/courts', { method: 'POST', body: new URLSearchParams([...Object.entries({ ...save, ...f }), ...parts.map((p) => ['parts', String(p)])]), headers: { origin: 'https://p.example', cookie } })
  const r = await send({ cut: '0' }, (await of('Pitch')).parts); assert.match(r.headers.get('location')!, new RegExp(`court-${id}`))
  // The one that had a booking stays for its history, out of service, and comes back with the next split.
  assert.deepEqual([(await of('Pitch')).parts, (await of('Pitch A')).active, await of('Pitch B')], [[], false, undefined])
  // From the form: four parts at the price that was typed, also for the one that comes back.
  await send({ cut: '4', part_price: '12' }); const four = V.kidsOf(await of('Pitch'), await all())
  assert.deepEqual(four.map((c) => [c.name, c.price_minor, c.active]), ['A', 'B', 'C', 'D'].map((s) => [`Pitch ${s}`, 12_000, true])); assert.equal((await of('Pitch A')).id, half)
  // Saving something else leaves the parts alone.
  await send({ cut: '4', price: '44' }, (await of('Pitch')).parts); assert.deepEqual([(await of('Pitch')).price_minor, (await of('Pitch')).parts.length], [44_000, 4])
  await db.close()
})
