import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addDays, at as instant, localDate, localTime } from '../src/core/base.ts'
import { tools } from '../src/mcp.ts'
import * as B from '../src/core/bookings.ts'
import * as V from '../src/core/venues.ts'
import { history } from '../src/core/history.ts'
import { startSession, verifyCode } from '../src/core/users.ts'
import { forgetOld } from '../src/core/usage.ts'
import { buildApp } from '../src/server.ts'
import { times } from '../src/web/book.tsx'
import { amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example'
let db: Db, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }) })
after(() => db.close())
const req = (path: string, form?: Record<string, string>, cookie = '') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, cookie } })
const guest = (phone: string, name = 'Rami Guest'): B.Guest => ({ guest: true, name, phone, lang: 'ar' })
const slot = (court: number, start_min: number) => ({ court_id: court, date: tomorrow(), start_min, minutes: 60, source: 'web' as const, channel: 'instagram' as const })

test('a customer books from the link with a name and a number, and the venue answers', async () => {
  const { staff, court } = await liveVenue(db, 'linked'), boss = `session=${await startSession(db, staff.id)}`
  const page = await (await req(`/b/linked?from=instagram&date=${tomorrow()}&start=1080`)).text()
  for (const [k, value] of Object.entries({ venue: 'linked', date: tomorrow(), start: '1080', minutes: '60', from: 'instagram' })) assert.ok(page.includes(`name="${k}" value="${value}"`), k)
  assert.doesNotMatch(page, /class="nav"/)
  const form = { venue: 'linked', court: String(court.id), date: tomorrow(), start: '1080', minutes: '60', from: 'instagram', [`seen${court.id}`]: '30000', name: 'Rami Guest', phone: '0791112233' }
  const wrong = await req('/book', { ...form, phone: '12' })
  assert.equal(wrong.status, 400)
  assert.match(await wrong.text(), /value="Rami Guest"/)
  const r = await req('/book', form), mine = r.headers.get('location')!, here = /mine=[^;]+/.exec(r.headers.get('set-cookie')!)![0]
  assert.match(mine, /^\/r\/\d+\/[0-9a-f]{64}$/)
  const own = await req(mine, undefined, here)
  assert.match(await own.text(), /Booking request sent/)
  assert.deepEqual([own.headers.get('x-robots-tag'), own.headers.get('cache-control')], ['noindex', 'no-store'])
  assert.equal((await req('/r/not-a-real-token')).status, 404)
  const b = (await B.getBooking(db, Number(mine.split('/')[2])))!
  assert.deepEqual([b.status, b.user_id, b.channel, b.customer_phone, b.price_minor], ['pending', null, 'instagram', '+962791112233', 30000])
  assert.match(await (await req('/alerts', undefined, boss)).text(), /Waiting for your answer[^]*Rami Guest<\/b> <span>wants to book/)
  // Accepting it leaves a message to send, once.
  await req(`/manage/linked/bookings/${b.id}`, { action: 'confirm', date: tomorrow() }, boss)
  assert.match(await (await req('/manage/home', undefined, boss)).text(), /Tell them on WhatsApp/)
  const other = `session=${await startSession(db, (await person(db, 'Nosy')).id)}`
  assert.equal((await req(`/manage/linked/bookings/${b.id}/tell`, {}, other)).headers.get('location')?.startsWith('https://wa.me'), false)
  const wa = (await req(`/manage/linked/bookings/${b.id}/tell`, {}, boss)).headers.get('location')!
  assert.match(wa, /^https:\/\/wa\.me\/962791112233\?text=/)
  assert.ok(decodeURIComponent(wa).includes(`${BASE}${mine}`))
  assert.doesNotMatch(await (await req('/manage/home', undefined, boss)).text(), /Tell them on WhatsApp/)
  assert.match(await (await req(`${mine}/booking.ics`)).text(), /BEGIN:VEVENT/)
  assert.match(await (await req('/manage/linked/setup', undefined, boss)).text(), /<li><span>Instagram<\/span><b class="num">1/)
  // The way onto the map: six steps, only the first one that is left open, and the link for Google.
  const path = /<ol class="path"[\s\S]*?id="found-reviews"[\s\S]*?<\/details>/.exec(await (await req('/manage/linked/setup', undefined, boss)).text())![0]
  assert.deepEqual([path.match(/<details name="found" open=""/g)?.length, path.match(/<details name="found"/g)?.length], [1, 6]); assert.ok(path.includes(`${BASE}/b/linked?from=google`))
  // A friend who gets the address sees the booking, without the note and without a way to cancel it.
  const friend = await (await req(mine)).text(); assert.match(friend, /You(&#39;|')re playing/); assert.ok(!friend.includes('Rami') && !/JOD/.test(friend)); assert.ok(!friend.includes(b.guest_token!) && !friend.includes(`${mine}/cancel`))
  for (const [path, who] of [[`${mine}/cancel`, ''], [`${mine}/cancel`, other], [`${mine}/mine`, ''], [`/r/${b.guest_token}/cancel`, '']] as const) await req(path, {}, who)
  assert.equal((await B.getBooking(db, b.id))!.status, 'confirmed')
  // The customer sends the private link only to themselves.
  const theirs = await (await req(mine, undefined, here)).text(); assert.ok(theirs.includes(`${mine}/cancel`)); assert.equal(theirs.split(b.guest_token!).length, 2)
  await req(`${mine}/cancel`, {}, here)
  assert.equal((await B.getBooking(db, b.id))!.status, 'cancelled')
  const log = (await history(db, staff, [b.venue_id], { booking: b.id })).list
  assert.deepEqual(log.map((e) => [e.action, e.via]), [['player_cancelled', 'guest'], ['accepted', 'site'], ['asked', 'guest']])
})

test('customers get a short mark for each court, which stays when others are switched off', () => {
  const c = (id: number, name: string, parts: number[] = []) => ({ id, name, parts }), of = (l: ReturnType<typeof c>[]) => l.map((k) => V.marks(l).get(k.id)!.mark).join(' ')
  assert.equal(of([c(1, 'Pitch A'), c(2, 'Pitch B')]), 'A B'); assert.equal(of([c(1, 'Padel 1'), c(2, 'Padel 2'), c(3, 'Tennis')]), '1 2 A')
  // Names that say nothing to a customer, and a court whose letter is taken by a name.
  assert.equal(of([c(1, 'FB_BIG', [2, 3, 4]), c(2, 'FB_N'), c(3, 'FB_S_1'), c(4, 'FB_S_2'), c(5, 'Hall A')]), 'B–D B C D A'); assert.equal(of([c(1, 'X_1'), c(2, 'X_2'), c(3, 'X', [1, 2])]), 'A B A+B')
  // The same letter twice helps nobody.
  assert.equal(of([c(1, 'Pitch A'), c(2, 'Court A')]), 'B C')
  assert.equal(new Set(of(Array.from({ length: 60 }, (_, i) => c(i + 1, `N_${i}`))).split(' ')).size, 60)
})

test('a venue can answer until shortly before the game, and never has to while it is closed', () => {
  const t = (d: number, h: number, m = 0) => new Date(Date.UTC(2027, 0, d, h, m)), by = (now: Date, start: Date, lead = 120) => { const d = B.answerBy(now, start, lead, [1, 2, 3].map((n) => [t(n, 8), t(n, 24)] as const)); return `${d.getUTCDate()} ${d.toISOString().slice(11, 16)}` }
  // Asked at 5 in the morning for the evening, and two days ahead.
  assert.equal(by(t(1, 5), t(1, 20)), '1 18:00'); assert.equal(by(t(1, 12), t(3, 20)), '3 18:00'); assert.equal(by(t(1, 12), t(3, 20), 180), '3 17:00')
  // An early game: the evening before. Asked in the night, an hour after opening, or the start when that comes first.
  assert.equal(by(t(1, 18), t(2, 9)), '2 00:00'); assert.equal(by(t(2, 5), t(2, 10)), '2 09:00'); assert.equal(by(t(2, 5), t(2, 8)), '2 08:00'); assert.equal(by(t(1, 23, 40), t(2, 9)), '2 08:40')
  // Close to the game there is still an hour, and never more than until the start.
  assert.equal(by(t(1, 17), t(1, 19)), '1 18:00'); assert.equal(by(t(1, 18, 30), t(1, 19)), '1 19:00')
  assert.equal(+B.answerBy(t(1, 5), t(1, 9), 120, []), +t(1, 9))
})

test('a customer leaves a note while booking, which the venue sees and keeps apart from its own', async () => {
  const { staff, court, venue } = await liveVenue(db, 'noted'), boss = `session=${await startSession(db, staff.id)}`, text = 'Birthday <b>party</b>, one more parking spot'
  assert.match(await (await req(`/b/noted?date=${tomorrow()}&start=1080`)).text(), /name="note"/)
  const form = { venue: 'noted', court: String(court.id), date: tomorrow(), start: '1080', minutes: '60', [`seen${court.id}`]: '30000', name: 'Rami Guest', phone: '0791112244', note: text }
  assert.match(await (await req('/book', { ...form, phone: '12' })).text(), /value="Birthday &lt;b&gt;party/)
  const mine = (await req('/book', form)).headers.get('location')!, b = (await B.getBooking(db, Number(mine.split('/')[2])))!
  assert.deepEqual([b.customer_note, b.note], [text, '']); assert.equal(localTime(b.expires_at!, 'Asia/Amman'), '17:00')
  // The note is for the customer and the venue. A friend with the address doesn't read it.
  assert.doesNotMatch(await (await req(mine)).text(), /Birthday/)
  assert.match(await (await req(mine, undefined, `mine=${b.guest_token}`)).text(), /<span dir="auto">Your note: Birthday &lt;b&gt;/)
  for (const page of ['/manage/home', `/manage/noted/bookings/${b.id}`]) assert.match(await (await req(page, undefined, boss)).text(), /Note from the customer: <\/span>Birthday &lt;b&gt;party/, page)
  const staffNote = 'Owes us 5'; await db.all(`update bookings set note=$2 where id=$1`, [b.id, staffNote]); assert.ok(!(await (await req(mine, undefined, `mine=${b.guest_token}`)).text()).includes(staffNote))
  assert.equal(venue.slug, 'noted')
})

test('link bookings are confirmed at once only if the venue says so', async () => {
  const { staff, venue, court } = await liveVenue(db, 'quick')
  assert.equal((await B.book(db, guest('0791110001'), slot(court.id, 960))).status, 'pending')
  assert.equal(await code(V.setGuestAuto(db, await person(db), venue, true)), 'err_not_staff')
  await V.setGuestAuto(db, staff, venue, true)
  assert.equal((await B.book(db, guest('0791110002'), slot(court.id, 1020))).status, 'confirmed')
  const user = await person(db, 'Member')
  assert.equal(await code(B.book(db, user, slot(court.id, 1020))), 'err_taken')
  assert.equal((await B.book(db, user, slot(court.id, 1080))).guest_token, null)
})

test('one number and one hour have a limit', async () => {
  const { court } = await liveVenue(db, 'busy')
  for (const m of [960, 1020, 1080]) await B.book(db, guest('0791110009'), slot(court.id, m))
  assert.equal(await code(B.book(db, guest('+962 79 111 0009'), slot(court.id, 1140))), 'err_guest_many')
  await db.all(`insert into bookings (court_id, during, status, source, guest_token) select $1, tstzrange(now() + (i + 100) * interval '1 day', now() + (i + 100) * interval '1 day' + interval '1 hour'), 'declined', 'web', 't' || i from generate_series(1, 17) i`, [court.id])
  assert.equal(await code(B.book(db, guest('0791110010'), slot(court.id, 1140))), 'err_guest_busy')
})

test('one time shows once, with the cheapest free court', async () => {
  const { staff, venue } = await liveVenue(db, 'many')
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '17:00', close: '23:00', price: '15' })
  const list = times(await B.availability(db, venue, tomorrow(), 60)), t = (m: number) => list.find((s) => s.min === m)!
  assert.deepEqual([t(960).price, t(960).more, t(1080).price, t(1080).more], [20000, false, 15000, true])
  assert.equal(new Set(list.map((s) => s.min)).size, list.length)
})

test('the page says which days are full and when one court is left', async () => {
  const { staff, venue } = await liveVenue(db, 'filling')
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '17:00', close: '18:00', price: '20' })
  const one = (await B.openDays(db, venue, [tomorrow()], 60)).get(tomorrow())!
  assert.deepEqual(times(one).filter((s) => s.free === 2).map((s) => s.min), [1020])
  const html = await (await req(`/b/filling?date=${tomorrow()}`)).text()
  assert.ok(html.includes('Last court') && html.includes(', after midnight'))
  await db.all(`insert into bookings (court_id, during, kind, status, source) select id, tstzrange($2::date - interval '12 hours', $2::date + interval '2 days'), 'block', 'confirmed', 'venue' from courts where venue_id=$1`, [venue.id, tomorrow()])
  const full = (await B.openDays(db, venue, [tomorrow()], 60)).get(tomorrow())!
  assert.ok(full.every((k) => k.taken.length && !k.slots.length))
  assert.match(await (await req(`/b/filling?date=${tomorrow()}`)).text(), /<small>Full<\/small>/)
})

test('a court on the map narrows the times, and a time shows which courts are free', async () => {
  const { staff, venue, court } = await liveVenue(db, 'mapped')
  await V.saveCourt(db, staff, venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '23:00', price: '20' })
  await B.book(db, guest('0791110077'), slot(court.id, 1080))
  const at = async (q: string) => (await req(`/b/mapped?date=${tomorrow()}&${q}`)).text(), other = (await V.courts(db, venue.id)).find((k) => k.id !== court.id)!
  // Court 1 is taken at six, so that time leads to another court, and pressing six greys out court 1.
  assert.match(await at(`court=${court.id}`), /class="away" href="[^"]*start=1080[^"]*"><b class="num">6:00/)
  const six = await at('start=1080&step=2')
  assert.match(six, /class="vcourt shut"[^>]*href="[^"]*court=\d+(?![^"]*start)[^"]*"/)
  assert.ok(six.includes(`court=${other.id}&amp;start=1080`) && (await at('start=1080')).includes('Your name and number'))
  // Somebody who picked a court isn't asked for it again.
  assert.doesNotMatch(await (await req(`/book?venue=mapped&court=${other.id}&date=${tomorrow()}&start=1200&minutes=60&pick=1`)).text(), /type="radio"/)
  // Three hours is fine, five is not.
  assert.equal((await B.book(db, guest('0791110078'), { ...slot(other.id, 1200), minutes: 180 })).price_minor, 60000)
  assert.equal(await code(B.book(db, guest('0791110079'), { ...slot(court.id, 1200), minutes: 300 })), 'err_duration')
})

test('names of guests go after 400 days', async () => {
  const { court } = await liveVenue(db, 'old'), b = await B.book(db, guest('0791110020'), slot(court.id, 960))
  await db.all(`update bookings set during=tstzrange(now() - interval '401 days', now() - interval '401 days' + interval '1 hour') where id=$1`, [b.id])
  await forgetOld(db)
  const now = (await B.getBooking(db, b.id))!
  assert.deepEqual([now.customer_phone, now.guest_token, now.customer_name], [null, null, '-'])
})

test('search engines find venues that joined, in both languages, and nothing private', async () => {
  await db.all(`insert into venues (slug,name_en,city_id) select 'stranger','Stranger </script>',min(id) from cities`)
  await db.all(`insert into venues (slug,name_en,city_id,status,is_sample) select 'made-up','Made up',min(id),'live',true from cities`)
  const map = await (await req('/sitemap.xml')).text()
  assert.ok(map.includes(`${BASE}/venues/linked?lang=ar`) && !map.includes('stranger') && !map.includes('made-up'))
  assert.match(await (await req('/robots.txt')).text(), /Sitemap: https:\/\/p\.example\/sitemap\.xml/)
  const robots = async (p: string) => (await req(p)).headers.get('x-robots-tag')
  assert.deepEqual([await robots('/venues/linked'), await robots('/b/linked'), await robots('/venues')], [null, null, null])
  for (const p of ['/venues/stranger', '/venues/made-up', '/teams', '/players', '/book?venue=linked', '/venues?q=x']) assert.equal(await robots(p), 'noindex', p)
  const ar = await (await req('/venues/linked?lang=ar')).text()
  assert.match(ar, /<html lang="ar"/)
  assert.ok(ar.includes(`<link rel="canonical" href="${BASE}/venues/linked?lang=ar"`) && ar.includes('hreflang="x-default"'))
  assert.ok((await (await req('/b/linked')).text()).includes(`<link rel="canonical" href="${BASE}/venues/linked"`))
  const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(ar)![1]!)
  assert.deepEqual([data['@type'], data.openingHoursSpecification[0].opens, data.openingHoursSpecification[0].closes, data.potentialAction.target.urlTemplate], ['SportsActivityLocation', '16:00', '01:00', `${BASE}/b/linked?from=google`])
  assert.equal((await req('/b/stranger')).headers.get('location'), '/venues/stranger')
  assert.equal((await req('/venues/linked/preview-ar.png')).headers.get('content-type'), 'image/png')
  const trial = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
  assert.match((await trial.request(`${BASE}/venues/linked`)).headers.get('x-robots-tag')!, /noindex/)
  assert.equal((await trial.request(`${BASE}/sitemap.xml`)).status, 404)
})

test('a venue that confirms at once still hears about each booking', async () => {
  const { staff, court, venue } = await liveVenue(db, 'instant')
  await db.all(`update venues set auto_confirm=true, guest_auto=true where id=$1`, [venue.id])
  const b = await B.book(db, guest('+962791112299', 'Quick Guest'), slot(court.id, 1080))
  assert.equal(b.status, 'confirmed')
  assert.match(await (await req('/alerts', undefined, `session=${await startSession(db, staff.id)}`)).text(), /Quick Guest<\/b> <span>booked/)
})

test('the booking page goes step by step, from the address alone', async () => {
  await liveVenue(db, 'steps')
  const page = async (q: string) => (await req(`/b/steps?${q}`)).text(), step = (html: string) => Number(/data-steps="(\d)"/.exec(html)![1]), d = `date=${tomorrow()}`
  const first = await page('')
  assert.equal(step(first), 1); assert.ok(!first.includes('id="bk-2"') && !first.includes('aria-current="date"'))
  const second = await page(d)
  assert.equal(step(second), 2); assert.ok(second.includes('class="bk-fold"') && !second.includes('name="phone"'))
  const third = await page(`${d}&start=1080`)
  assert.equal(step(third), 3); assert.equal(third.match(/class="bk-fold"/g)!.length, 2); assert.match(third, /name="phone" type="tel"/)
  // Going back to a step keeps what was chosen. A time that is gone, or a day that is over, opens its step again.
  const back = await page(`${d}&start=1080&step=1`)
  assert.equal(step(back), 1); assert.ok(back.includes('aria-current="date"') && back.includes('Continue'))
  assert.deepEqual([step(await page(`${d}&start=1085`)), step(await page('date=2020-01-01&start=1080')), step(await page('week=99'))], [2, 1, 1])
  // A number that is wrong comes back on the same page, with the name still there.
  const wrong = await req('/book', { venue: 'steps', page: '1', pick: '1', court: /name="court" value="(\d+)"/.exec(third)![1]!, date: tomorrow(), start: '1080', minutes: '60', from: 'link', name: 'Rami Guest', phone: '12' }), html = await wrong.text()
  assert.deepEqual([wrong.status, step(html), html.includes('value="Rami Guest"')], [400, 3, true])
})

test('midnight at the end of an evening is the next date, everywhere', async () => {
  const { staff, venue, court } = await liveVenue(db, 'midnight'), D = tomorrow(), N = addDays(D, 1), long = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d)), day = (d: string) => long(d).split(' ')[0]!
  const boss = `session=${await startSession(db, staff.id)}`, said = `The night from ${day(D)} to ${day(N)}`
  // Before it is pressed, and in the last step.
  const list = await (await req(`/b/midnight?date=${D}`)).text()
  assert.ok(list.includes(`${long(N)}, after midnight`)); assert.match(list, /start=1440[^>]*><b class="num">12:00\sAM<\/b><small class="day num">/)
  assert.ok((await (await req(`/b/midnight?date=${D}&start=1440`)).text()).includes(`${said}: 12:00\u00a0AM on ${long(N)}`))
  // Who picks the next day is shown the way to it, and the midnight on that day's own list is one night later.
  const next = await (await req(`/b/midnight?date=${N}`)).text()
  assert.ok(next.includes(`at the start of ${long(N)}? That is ${day(D)} night.`) && next.includes(`date=${D}&amp;`) && next.includes(`${long(addDays(N, 1))}, after midnight`))
  // Stored.
  const mine = (await req('/book', { venue: 'midnight', court: String(court.id), date: D, start: '1440', minutes: '60', from: 'link', name: 'Night Owl', phone: '0791115566' })).headers.get('location')!, b = (await B.getBooking(db, Number(mine.split('/')[2])))!
  assert.equal(+b.starts, +instant(N, 0, venue.tz)); assert.deepEqual([localDate(b.starts, venue.tz), localTime(b.starts, venue.tz)], [N, '00:00'])
  // Shown to the customer, in their calendar file, and to the venue.
  const own = await (await req(mine)).text()
  assert.ok(own.includes(long(N)) && own.includes(said) && !own.includes('Tomorrow'))
  await req(`/manage/midnight/bookings/${b.id}`, { action: 'confirm', date: D }, boss)
  assert.ok((await (await req(`${mine}/booking.ics`)).text()).includes(`DTSTART:${b.starts.toISOString().replace(/[-:]|\.\d+/g, '')}`))
  assert.ok((await (await req(`/manage/midnight?date=${D}`, undefined, boss)).text()).includes('Night Owl'))
  // Sent, in the customer's own language, and told to an assistant.
  await db.all(`update bookings set guest_lang='en' where id=$1`, [b.id])
  const wa = decodeURIComponent((await req(`/manage/midnight/bookings/${b.id}/tell`, {}, boss)).headers.get('location')!)
  assert.ok(wa.includes(`${long(N)} 12:00\u00a0AM`), wa)
  const run = async (name: string, a: object) => (await tools(db, BASE).find((k) => k.name === name)!.run(a as never, staff, (await amman(db)))) as any
  const free = (await run('find_free_courts', { date: N, venue: 'midnight', minutes: 60 })).courts[0].free.at(-1)
  assert.deepEqual([free.really_on, free.start], [addDays(N, 1), '24:00'])
  assert.equal((await run('book_court', { court_id: court.id, date: N, start: '24:00', minutes: 60 })).starts, `${addDays(N, 1)} 00:00`)
})

test('at half past midnight the evening is still there to book', async () => {
  const { staff, venue } = await liveVenue(db, 'owls'); await V.saveCourt(db, staff, venue.id, { name: 'Late court', sport: 'padel', open: '16:00', close: '03:00', price: '20' }); const D = addDays(tomorrow(), 1)
  mock.timers.enable({ apis: ['Date'], now: +instant(D, 10, 'Asia/Amman') })
  try {
    const eve = addDays(D, -1), html = await (await req('/b/owls')).text(), steps = (s: string) => s.replace(/<script type="application\/json"[\s\S]*?<\/script>/, '')
    // The island begins with the evening that is still going on.
    assert.equal(JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(html)![1]!).today.date, eve)
    assert.match(html, new RegExp(`href="[^"]*date=${eve}[^"]*"[^>]*><b>Tonight</b>`))
    const list = await (await req(`/b/owls?date=${eve}`)).text(), last = await (await req(`/b/owls?date=${eve}&start=1500`)).text()
    assert.ok(/start=1470/.test(list) && !/start=1440/.test(steps(list)))
    assert.match(last, /Tonight, \w+ to \w+: 1:00\sAM on/)
  } finally { mock.timers.reset() }
})

test('a booking from the link is confirmed with a code from the phone, and that code signs nobody in', async () => {
  const { staff, court } = await liveVenue(db, 'coded'), boss = `session=${await startSession(db, staff.id)}`, dev = buildApp({ db, env: 'dev', signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [], checkPhones: true })
  const send = (extra: Record<string, string>, cookie = '') => dev.request(BASE + '/book', { method: 'POST', body: new URLSearchParams({ venue: 'coded', court: String(court.id), date: tomorrow(), start: '1080', minutes: '60', from: 'link', [`seen${court.id}`]: '30000', name: 'Code Guest', phone: '0791112299', ...extra }), headers: { origin: BASE, cookie } })
  const count = async () => (await db.one(`select count(*)::int n from bookings where court_id=$1`, [court.id]))!.n
  // Somebody who runs the venue books here like everybody else.
  assert.match(await (await dev.request(`${BASE}/b/coded?date=${tomorrow()}&start=1080`, { headers: { cookie: boss } })).text(), /name="phone"/)
  const asked = await send({}, boss), page = await asked.text(), digits = page.match(/\b\d{6}\b(?=\.)/)![0]
  assert.equal(asked.status, 200); assert.match(page, /autocomplete="one-time-code"/); assert.equal(await count(), 0)
  assert.equal(await code(verifyCode(db, '+962791112299', digits, 'en')), 'err_code')
  for (const wrong of ['', '12']) assert.equal((await send({ code: wrong })).status, 400)
  assert.match(await (await send({ code: digits, do: 'edit' })).text(), /name="phone"[^>]*value="0791112299"/)
  assert.match((await send({ code: digits }, boss)).headers.get('location')!, /^\/r\//)
  const b = (await db.one(`select user_id, customer_name, customer_phone from bookings where court_id=$1`, [court.id]))!
  assert.deepEqual([b.user_id, b.customer_name, b.customer_phone], [null, 'Code Guest', '+962791112299'])
  assert.equal((await send({ code: digits, start: '1140' })).status, 400, 'a code works once')
  // Leaving the venue out, or naming another one, is no way round the code.
  await liveVenue(db, 'decoy')
  for (const venue of ['', 'decoy', 'nowhere']) await send({ venue, start: '1200' })
  assert.equal(await count(), 1)
})

test('two courts are booked in one go, all or none, and either can be given up alone', async () => {
  const { staff, court, venue } = await liveVenue(db, 'pair'), boss = `session=${await startSession(db, staff.id)}`
  const add = async (name: string) => (await db.one<{ id: number }>(`insert into courts (venue_id, name, sport, price_minor, open_min, close_min) select venue_id, $2, sport, price_minor, open_min, close_min from courts where id=$1 returning id`, [court.id, name]))!.id
  const two = await add('Second'), three = await add('Third'), d = tomorrow()
  // The page carries both courts to the last step, with one price for both.
  const page = await (await req(`/b/pair?date=${d}&court=${court.id}&also=${two}&start=1080`)).text()
  assert.ok(page.includes('data-steps="3"') && page.includes(`name="also" value="${two}-1080"`) && page.includes(' + Second') && /JOD\s50/.test(page))
  assert.ok(page.includes(`name="seen${court.id}"`) && page.includes(`name="seen${two}"`))
  const form = { venue: 'pair', page: '1', pick: '1', court: String(court.id), also: `${two}-1080`, date: d, start: '1080', minutes: '60', from: 'link', name: 'Pair Guest', phone: '0791117788' }
  const went = await req('/book', form), to = went.headers.get('location')!, here = /mine=[^;]+/.exec(went.headers.get('set-cookie')!)![0], a = (await B.getBooking(db, Number(to.split('/')[2])))!, all = await B.partyOf(db, a), b = all.find((k) => k.id !== a.id)!
  assert.deepEqual([a.court_id, all.length, b.court_id, a.beside, b.beside, +a.starts === +b.starts], [court.id, 2, two, ['Second'], [court.name], true])
  // One of the two is taken: nothing is booked, and the page comes back with what they typed.
  const again = await req('/book', { ...form, court: String(three), phone: '0791117799' }), html = await again.text()
  assert.equal(again.status, 400); assert.ok(html.includes('just taken')); assert.equal((await db.one(`select count(*)::int n from bookings where court_id=$1`, [three]))!.n, 0)
  // Times when only one is free are not offered for both.
  assert.ok((await (await req(`/b/pair?date=${d}&court=${three}&also=${two}&start=1080`)).text()).includes('data-steps="2"'))
  // The customer's page shows both, and the venue sees that they belong together.
  const own = await (await req(to, undefined, here)).text()
  assert.ok(/JOD\s50/.test(own) && own.includes('Cancel Second')); assert.ok((await (await req(`/manage/pair/bookings/${a.id}`, undefined, boss)).text()).includes('Together with Second'))
  await req(`${B.pageOf(b)}/cancel`, {}, here)
  const left = await (await req(B.pageOf(b), undefined, here)).text()
  assert.ok(/Booking request sent/.test(left) && /JOD\s30/.test(left) && !left.includes('Cancel Second')); assert.equal((await B.getBooking(db, a.id))!.status, 'pending')
  // Rules: never the same court twice, never another venue's court, never more than four.
  const other = await liveVenue(db, 'pair2'), ask = (...ids: number[]) => code(B.book(db, guest('0791117700'), { ...slot(three, 1200), also: ids.map((id) => ({ court_id: id, start_min: 1200 })) }))
  assert.deepEqual([await ask(three), await ask(other.court.id), await ask(1, 2, 3, 4)], ['err_input', 'err_not_bookable', 'err_input'])
  // A pair counts as one booking towards the limit of three.
  await db.all(`update courts set close_min=1440 where venue_id=$1`, [venue.id])
  for (const m of [1140, 1200, 1260]) await B.book(db, guest('0791117711'), { ...slot(court.id, m), also: [{ court_id: two, start_min: m }] })
  assert.equal(await code(B.book(db, guest('0791117711'), slot(three, 1320))), 'err_guest_many')
})

test('on another device a code to the phone that booked opens the way to cancel', async () => {
  const { court } = await liveVenue(db, 'elsewhere'), b = await B.book(db, guest('0791118899'), slot(court.id, 1080)), to = B.pageOf(b), dev = buildApp({ db, env: 'dev', signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [], checkPhones: true })
  const post = (path: string, form: Record<string, string> = {}, cookie = '') => dev.request(BASE + to + path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: BASE, cookie } })
  const asked = await (await post('/mine')).text(), right = asked.match(/\b\d{6}\b(?=\.)/)![0]; assert.match(asked, /autocomplete="one-time-code"/); assert.ok(!asked.includes(b.guest_token!) && !asked.includes('1118899'))
  const wrong = await post('/mine', { code: right === '111111' ? '222222' : '111111' }); assert.deepEqual([wrong.status, wrong.headers.get('set-cookie')?.includes('mine=') ?? false], [400, false])
  const cookie = /mine=[^;]+/.exec((await post('/mine', { code: right })).headers.get('set-cookie')!)![0]
  await post('/cancel'); assert.equal((await B.getBooking(db, b.id))!.status, 'pending'); await post('/cancel', {}, cookie); assert.equal((await B.getBooking(db, b.id))!.status, 'cancelled')
})

test('a browser is remembered after the code, for that number only', async () => {
  const { court } = await liveVenue(db, 'known'), dev = buildApp({ db, env: 'dev', signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [], checkPhones: true })
  let hour = 1080
  const send = (extra: Record<string, string>, cookie = '', at = hour) => dev.request(BASE + '/book', { method: 'POST', body: new URLSearchParams({ venue: 'known', court: String(court.id), date: tomorrow(), start: String(at), minutes: '60', from: 'link', [`seen${court.id}`]: '30000', ...extra }), headers: { origin: BASE, cookie } })
  const booked = async (r: Response) => { assert.match(r.headers.get('location') ?? '', /^\/r\//); hour += 60 }, refused = async (r: Response) => assert.equal(r.headers.get('location'), null), asks = async (r: Response) => { const s = await r.text(); assert.match(s, /autocomplete="one-time-code"/); return s.match(/\b\d{6}\b(?=\.)/)![0] }
  const me = { name: 'Known Guest', phone: '0791118801', as: 'guest' }, right = await send({ ...me, code: await asks(await send(me)) }), set = right.headers.get('set-cookie')!, cookie = /known=[^;]+/.exec(set)![0]
  await booked(right); assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Lax/)
  // The page shows only the end of the number, and books without a code.
  const page = await (await dev.request(`${BASE}/b/known?date=${tomorrow()}&start=${hour}&form=1`, { headers: { cookie } })).text()
  assert.match(page, /name="as" value="known"/); assert.match(page, /••• 8801/); assert.doesNotMatch(page, /91118801/)
  await booked(await send({ as: 'known' }, cookie))
  assert.deepEqual((await db.all(`select distinct customer_name, customer_phone from bookings where court_id=$1`, [court.id])), [{ customer_name: 'Known Guest', customer_phone: '+962791118801' }])
  // Another number, no cookie, a made-up cookie or a claim without one: always the code or the form.
  await asks(await send({ ...me, phone: '0791118802' }, cookie)); await refused(await send(me)); await refused(await send(me, 'known=made-up'))
  for (const c of ['', 'known=made-up']) assert.match(await (await send({ as: 'known', name: 'X Y', phone: '0791118801' }, c)).text(), /name="phone"/)
  assert.equal((await db.one(`select count(*)::int n from bookings where court_id=$1`, [court.id]))!.n, 2)
  // It signs nobody in, and it ends: by signing out, by time, or with "Change".
  const row = (await db.one(`select secret_hash, phone, name, expires_at from known_phones where phone='+962791118801'`))!
  await dev.request(BASE + '/logout', { method: 'POST', headers: { origin: BASE, cookie } }); await refused(await send({ as: 'known' }, cookie))
  await db.all(`insert into known_phones (secret_hash, phone, name, expires_at) values ($1,$2,$3,$4)`, [row.secret_hash, row.phone, row.name, row.expires_at])
  assert.notEqual((await dev.request(BASE + '/me', { headers: { cookie } })).status, 200)
  await db.all(`update known_phones set expires_at = now() - interval '1 minute' where phone='+962791118801'`); await refused(await send(me, cookie))
  await db.all(`update known_phones set expires_at = now() + interval '1 day' where phone='+962791118801'`)
  assert.match(await (await send({ as: 'known', do: 'other' }, cookie)).text(), /name="phone"/); await refused(await send(me, cookie))
  assert.equal((await db.one(`select count(*)::int n from bookings where court_id=$1`, [court.id]))!.n, 2)
})

test('the venue chooses the look of its booking page', async () => {
  const { staff, venue } = await liveVenue(db, 'styled'), boss = `session=${await startSession(db, staff.id)}`, nosy = `session=${await startSession(db, (await person(db, 'Nosy')).id)}`, look = async (q = '') => /linkpage (\w+)/.exec(await (await req(`/b/styled${q}`)).text())?.[1]
  assert.deepEqual([await look(), await look('?style=night'), await look('?style=loud')], ['pro', 'night', 'pro'])
  await req('/manage/styled/link-style', { style: 'night' }, nosy); await req('/manage/styled/link-style', { style: 'loud' }, boss); assert.equal(await look(), 'pro')
  await req('/manage/styled/link-style', { style: 'night' }, boss); assert.deepEqual([await look(), await look('?style=pro')], ['night', 'pro'])
  assert.deepEqual((await history(db, staff, [venue.id], {})).list[0]!.data, { changed: [['link_style', 'style_pro', 'style_night']] })
  // The page comes in the light of this moment, so nothing flashes before the script runs.
  assert.match(await (await req('/b/styled')).text(), /<html[^>]* data-sky="(day|night)"/)
  assert.match(await (await req('/manage/styled', undefined, boss)).text(), /data-link="[^"]*"/)
})
