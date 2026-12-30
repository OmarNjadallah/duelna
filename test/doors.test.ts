import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { FRAMES, onPicture } from '../src/web/front-map.ts'
import { EXTRA, TONGUES } from '../src/web/i18n-front.ts'
import { startSession } from '../src/core/users.ts'
import { alike, getVenue, isStaff, saveSettings } from '../src/core/venues.ts'
import { addressOf, countTry } from '../src/core/visitors.ts'
import { requestCode, useCode } from '../src/core/users.ts'
import { book } from '../src/core/bookings.ts'
import { addDays, today } from '../src/core/base.ts'
import { draftOf, drawn, importDrafts, siteOfVenue } from '../src/core/drafts.ts'
import { EACH, forgetRequests } from '../src/core/requests.ts'
import { invite } from '../src/core/managers.ts'
import { openAsks } from '../src/core/asks.ts'
import { hideNumbers } from '../src/mcp.ts'
import { buildApp } from '../src/server.ts'
import { adminCookie, amman, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'http://localhost:3000'
let db: Db
before(async () => {
  db = await freshDb(); await liveVenue(db, 'joined')
  const city = (await amman(db)).id, add = (slug: string, access: string, phone = '+96265000001', more = '') => db.all(`insert into venues (slug,name_en,name_ar,area,city_id,phones,sports,public_booking,sources) values ($1,$2,'ملعب ' || $1,'Khalda',$3,$4,'{padel}',$5,'{https://example.com/x}')${more}`, [slug, `Corner ${slug}`, city, phone ? [phone] : [], access])
  await add('calls', 'yes'); await add('maybe', 'likely'); await add('members', 'members'); await add('silent', 'yes', '')
})
const site = (over = {}) => buildApp({ db, env: 'test', signIn: 'invite', samples: false, players: false, baseUrl: BASE, adminPhones: [], visitorHeader: 'x-visitor-address', ...over })
const see = (path: string, cookie = '', app = site()) => app.request(BASE + path, { headers: { cookie } })
const text = async (path: string, cookie = '') => { const r = await see(path, cookie); assert.equal(r.status, 200, path); return r.text() }
const to = async (path: string, cookie = '') => (await see(path, cookie)).headers.get('location')
const send = (path: string, body: Record<string, string>, from = '1.1.1.1', cookie = '') => site().request(BASE + path, { method: 'POST', body: new URLSearchParams(body), headers: { origin: BASE, cookie, 'x-visitor-address': from } })
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!)

test('nobody meets a closed door: the front page and everything it leads to opens without an account, in both languages', async () => {
  for (const lang of ['en', 'ar']) {
    const cookie = `lang=${lang}`, front = await text('/', cookie), all = links(front)
    for (const way of ['/venues', '/for-venues', '/mine', '/login']) assert.ok(all.some((l) => l.split('?')[0] === way), way)
    for (const path of ['/venues?sport=padel', '/venues?q=corner', '/for-venues', '/for-venues?q=corner', '/for-venues?q=nothing', '/for-venues/add', '/for-venues/claim/calls', '/for-venues/sent', '/login', '/login/sent', '/mine', '/venues', '/venues/calls', '/b/joined']) {
      const html = await text(path, cookie)
      assert.doesNotMatch(html, />[a-z]+_[a-z_0-9]+</, `${path} has a word without a text`)
      assert.doesNotMatch(html, /\/games|\/ranks|\/teams/, path)
    }
  }
  assert.equal(await to('/courts'), '/venues'); assert.equal(await to('/courts/amman/padel'), '/venues?sport=padel'); assert.equal(await to('/games'), '/'); assert.equal(await to('/venues/nowhere'), '/venues'); assert.equal(await to('/venues/joined'), '/b/joined')
  assert.equal((await see('/courts/nowhere')).status, 404); assert.equal((await see('/courts/amman/chess')).status, 404)
  assert.equal(await to('/me'), '/login?next=%2Fme')
})

/** What the list beside the map shows: venues to book, and places to call with what opens under their name. */
const shown = async (path: string, cookie = '') => { const html = await text(path, cookie); return { html, on: [...html.matchAll(/<li data-id="([\w-]+)"( hidden)?/g)].filter((m) => !m[2]).map((m) => m[1]!) } }

test('the courts of a city are all on the map page: the ones to book first, then the ones to call, and nobody who takes members only', async () => {
  const padel = await shown('/venues?sport=padel'); assert.deepEqual(padel.on, ['joined', 'calls', 'maybe']); assert.match(padel.html, /<title>Padel courts in Amman/); assert.match(padel.html, /rel="canonical" href="[^"]*\/venues\?sport=padel"/)
  // The number opens under the name, without another page.
  assert.match(padel.html, /data-id="calls"[\s\S]*?Calling is switched off[\s\S]*?\/for-venues\/claim\/calls/); assert.doesNotMatch(padel.html, /href="\/(venues\/calls|b\/calls|courts)/)
  // Another sport is one press away, so the others wait on the page.
  const tennis = await shown('/venues?sport=tennis'); assert.deepEqual(tennis.on, []); assert.match(tennis.html, /data-id="calls" hidden/)
  assert.deepEqual((await shown('/venues?q=calls')).on, ['calls'])
  const map = JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(await text('/venues'))![1]!)
  assert.deepEqual([map.venues, map.calls].map((l) => l.map((v: { id: string }) => v.id)), [['joined'], ['calls', 'maybe']]); assert.ok(!('phone' in map.calls[0]))
})

test("the front page shows the city's map with today's places on it, and a press opens the map or the venue", async () => {
  const f = FRAMES.amman!, at = { lng: f.lng, lat: f.lat }, was = await db.all<{ slug: string; lat: number | null; lng: number | null }>(`select slug, lat, lng from venues where slug in ('joined','calls','maybe')`)
  assert.deepEqual(onPicture('amman', at), [50, 50]); assert.equal(onPicture('amman', { lng: 46.7, lat: 24.7 }), undefined); assert.equal(onPicture('nowhere', at), undefined); assert.equal(onPicture('amman', {}), undefined)
  // North is up and east is right.
  const [left, top] = onPicture('amman', { lng: f.lng + .05, lat: f.lat + .05 })!; assert.ok(left > 50 && top < 50)
  const put = (slug: string, lat: number | null, lng: number | null) => db.all(`update venues set lat=$2, lng=$3 where slug=$1`, [slug, lat, lng])
  await put('joined', at.lat, at.lng); await put('calls', at.lat + .05, at.lng + .05); await put('maybe', 24.7, 46.7)
  const map = (html: string) => /<div class="fd-map"[\s\S]*?<\/details><\/div>/.exec(html)![0], html = map(await text('/'))
  assert.match(html, /<a class="fd-all" href="\/venues" tabindex="-1" aria-hidden="true">/); assert.match(html, /<a class="vspot live named" href="\/b\/joined"[^>]*style="left:50%;top:50%/); assert.match(html, /© OpenStreetMap/)
  // A venue to call is a quiet dot, one in another city isn't there at all, and public courts stay hidden where players are.
  assert.doesNotMatch(html, /\/b\/calls|\/venues\/calls/); assert.equal(/class="dots" d="([^"]*)"/.exec(html)![1]!.match(/M/g)!.length, 1); assert.match(html, /class="dots open" d=""/)
  for (const [cookie, file] of [['lang=en; look=light', 'en-light'], ['lang=ar; look=dark', 'ar-dark'], ['tongue=ur; look=light', 'ar-light'], ['tongue=zh; look=dark', 'en-dark']] as const) for (const [, src] of map(await text('/', cookie)).matchAll(/(?:src|srcset)="([^"]+)"/g)) { assert.match(src!, new RegExp(`^/map-amman-${file}(-small)?\\.webp$`)); assert.equal((await see(src!)).headers.get('content-type'), 'image/webp', src) }
  for (const v of was) await put(v.slug, v.lat, v.lng)
})

test('the front page speaks the language a browser asks for, says where it leads, and gives way to a choice made elsewhere', async () => {
  const front = (over: Record<string, string> = {}, path = '/') => site().request(BASE + path, { headers: over }), of = (html: string) => /<html lang="(\w+)" dir="(\w+)"/.exec(html)!.slice(1, 3).join(' ')
  const keys = Object.keys(EXTRA.es).sort()
  for (const [l, words] of Object.entries(EXTRA)) assert.deepEqual([Object.keys(words).sort(), Object.values(words).filter((w) => !w.trim())], [keys, []], l)
  assert.equal(TONGUES.length, Object.keys(EXTRA).length + 2)
  // Each of the three lines fits on one line at the size they all share, so the page keeps its height in every language.
  for (const [l, words] of Object.entries(EXTRA)) for (const line of [words.fr_1, words.fr_2, words.fr_3]) assert.ok([...line!].length <= 19, `${l}: ${line}`)
  for (const [l] of TONGUES) {
    const html = await (await front({}, `/?lang=${l}`)).text()
    assert.equal(of(html), `${l} ${['ar', 'ur'].includes(l) ? 'rtl' : 'ltr'}`); assert.doesNotMatch(html, />[a-z]+_[a-z_0-9]+</, l)
    for (const [k, name] of TONGUES) assert.ok(html.includes(`>${name}</a>`) && html.includes(`hreflang="${k}"`), `${l} offers ${k}`)
    // Whoever reads a language the next pages don't speak is told before the press.
    assert.equal(l in EXTRA, html.includes(EXTRA[l as keyof typeof EXTRA]?.fr_next ?? 'The next pages'), l)
  }
  for (const [header, lang] of [['es-MX,es;q=0.9,en;q=0.8', 'es ltr'], ['de-DE,de;q=0.9', 'en ltr'], ['de,ur;q=0.5,en;q=0.4', 'ur rtl'], ['ar-JO', 'ar rtl'], ['en;q=0.2, fr;q=0.9', 'fr ltr'], ['', 'en ltr'], [';;q=x,,', 'en ltr']]) assert.equal(of(await (await front({ 'accept-language': header! })).text()), lang, header)
  // The pages behind it come in the better of their two languages, and a language chosen there counts here too.
  assert.equal(of(await (await front({ 'accept-language': 'fr,ar;q=0.8,en;q=0.5' }, '/for-venues')).text()), 'ar rtl')
  assert.match((await front({}, '/?lang=es')).headers.get('set-cookie')!, /tongue=es/); assert.match((await front({ cookie: 'tongue=es' }, '/for-venues?lang=ar')).headers.get('set-cookie')!, /tongue=;/)
  assert.equal(of(await text('/', 'tongue=es; lang=en')), 'es ltr'); assert.equal(of(await text('/', 'tongue=xx')), 'en ltr')
})

test('whoever books finds the map and their bookings at the top of every page, and has one page about themselves', async () => {
  const own = `session=${await startSession(db, (await person(db, 'Rana')).id)}`, runs = `session=${await startSession(db, (await db.one(`select user_id id from venue_staff s join venues v on v.id=s.venue_id where v.slug='joined'`))!.id)}`
  for (const path of ['/mine', '/venues', '/for-venues', '/login']) { const html = await text(path); assert.match(html, /class="tomap" href="\/venues"/, path); assert.match(html, /class="tool" href="\/mine"/, path) }
  // The front page is itself the way to the map, with one way to each place.
  const front = await text('/'), ways = [...front.replace(/<a class="fd-all"[^>]*>/, '').matchAll(/<a (?!class="small told")[^>]*href="([^"]+)"/g)].map((m) => m[1]!).filter((h) => !/look=|lang=/.test(h)); assert.deepEqual(ways.filter((h, i) => ways.indexOf(h) !== i), []); assert.match(front, /class="tool" href="\/mine"/);
  // The page for venues has one way to sign in, at the top.
  const venues = await text('/for-venues'); assert.equal(venues.match(/href="\/login/g)!.length, 1); assert.match(venues, /<picture>[\s\S]*src="\/film-en-wide-still\.webp" data-film="\/film-en-wide\.webp"/)
  const me = await text('/me', own); assert.match(me, /class="tomap"/); assert.match(me, /name="name" value="Rana"/); assert.match(me, /action="\/me\/delete"/); assert.match(me, /href="\/for-venues"/); assert.doesNotMatch(me, /href="\/manage\/new"/)
  assert.equal(await to('/me/profile', own), '/me')
  // A link for another device is only of use where nobody signs in with a code.
  assert.match(me, /\/me\/device/); assert.doesNotMatch(await (await see('/me', own, site({ signIn: 'code', sendCode: async () => {} }))).text(), /\/me\/device/)
  assert.doesNotMatch(await text('/b/joined'), /class="tomap"/); assert.doesNotMatch(await text('/manage/home', runs), /class="tomap"/); assert.equal((await see('/venues', runs)).status, 200)
})

test('a request to a venue that hasn\'t joined is a link the person sends from their own WhatsApp, to its real number only on the public site', async () => {
  const city = await amman(db); for (const [slug, phones, wa, site2] of [['mobile', ['+96265000002', '+962791234567'], null, null], ['listed', ['+96265000003'], '+962 78 111 2222', null], ['ownsite', ['+962791234568'], null, 'https://courts.example/book']] as const) await db.all(`insert into venues (slug,name_en,name_ar,area,city_id,phones,whatsapp,booking_url,sports,public_booking,sources) values ($1,'Corner ' || $1,'ملعب','Khalda',$2,$3,$4,$5,'{padel}','yes','{}')`, [slug, city.id, phones, wa, site2])
  const day = addDays(today(city.tz), 2), ask = async (on: ReturnType<typeof site>, more: Record<string, string> = {}, cookie = '') => { const r = await on.request(BASE + '/ask', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded', cookie, accept: 'application/json' }, body: new URLSearchParams({ venue: 'mobile', sport: 'padel', day, start: '1140', long: '90', name: 'Sara <b>', ...more }) }); return { r, j: await r.json() as { text: string; to: string; page: string; error?: string }, mine: (r.headers.get('set-cookie') ?? '').split(';')[0]! } }
  for (const env of ['test', 'dev'] as const) { const html = await (await see('/venues', '', site({ env }))).text(); assert.doesNotMatch(html, /wa\.me\/\d|courts\.example/); assert.match(html, /This is a trial: WhatsApp/); assert.match(html, /disabled=""[^>]*>[\s\S]{0,400}own site/); const { j } = await ask(site({ env })); assert.match(j.to, /^https:\/\/wa\.me\/\?text=/) }
  const live = site({ env: 'production' }), html = await (await see('/venues', '', live)).text(); assert.match(html, /href="https:\/\/courts\.example\/book"/); assert.doesNotMatch(html, /This is a trial|data-ask="ownsite"/)
  const { r, j, mine } = await ask(live); assert.equal(r.status, 200); assert.match(j.to, /^https:\/\/wa\.me\/962791234567\?text=/); assert.match((await ask(live, { venue: 'listed' })).j.to, /wa\.me\/962781112222/)
  // The message is a greeting and the link. The time is behind it.
  assert.match(j.text, /Corner mobile.*\/ask\/[0-9a-f]{24}$/); assert.doesNotMatch(j.text, /Sara|booked|confirm/i)
  // What nobody can be asked: a landline alone, a venue that is here, a sport it hasn't, a time that is over or too far away.
  for (const more of [{ venue: 'calls' }, { venue: 'joined' }, { sport: 'tennis' }, { day: addDays(day, -5) }, { day: addDays(day, 30) }, { start: '1141' }, { long: '600' }] as Record<string, string>[]) { const no = await ask(site(), more); assert.ok(no.r.status >= 400 && no.j.error && !no.j.to, JSON.stringify(more)) }

  const at = j.page, page = async (cookie = '') => { const got = await see(at, cookie, live); return { got, html: await got.text() } }, venue = await page()
  assert.match(venue.got.headers.get('x-robots-tag')!, /noindex/); assert.match(venue.got.headers.get('cache-control')!, /no-store/); assert.match(venue.html, /Sara &lt;b&gt;/); assert.match(venue.html, /value="yes"/)
  // The preview in a chat has the time in it, and nobody's name.
  assert.match(/og:title" content="([^"]*)/.exec(venue.html)![1]!, /Padel.*7:00/); assert.doesNotMatch(/<head>[\s\S]*<\/head>/.exec(venue.html)![0], /Sara/)
  // It leads to the page for joining, and nowhere into a venue.
  assert.match(venue.html, /\/for-venues\/claim\/mobile/); assert.match(venue.html, /You keep your bookings/); assert.doesNotMatch(venue.html, /\/manage|79 ?123|791234567/)
  // Whoever asked waits, and has no buttons to answer. Opening it answered nothing.
  const wait = await page(mine); assert.match(wait.html, /No answer yet/); assert.doesNotMatch(wait.html, /value="yes"/)
  const answer = (body: Record<string, string>, origin = BASE) => live.request(BASE + at, { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
  assert.equal((await answer({ answer: 'yes' }, 'https://evil.example')).status, 403); await answer({ answer: 'maybe' }); assert.match((await page(mine)).html, /No answer yet/)
  await answer({ answer: 'yes', note: '<i>25 JOD' }); const said = (await page(mine)).html
  assert.match(said, /Answered: free/); assert.match(said, /&lt;i&gt;25 JOD/); assert.match(said, /Nothing is booked/); assert.match((await page()).html, /Answered: free[\s\S]*Change the answer/)
  await answer({ answer: 'no' }); assert.match((await page(mine)).html, /Answered: taken/)
  assert.deepEqual(await db.one(`select (select count(*)::int from venue_staff s join venues v on v.id=s.venue_id where v.slug='mobile') staff, (select status from venues where slug='mobile') status`), { staff: 0, status: 'listed' })
  // Once the time is over nobody can answer, and a week later it is gone.
  await db.all(`update court_requests set starts=now() - interval '2 hours', ends=now() - interval '1 hour'`); await answer({ answer: 'yes' }); assert.match((await page()).html, /This time has passed/); assert.equal((await db.one(`select answer from court_requests where token=$1`, [at.slice(5)]))!.answer, 'no')
  await db.all(`update court_requests set starts=now() - interval '9 days', ends=now() - interval '8 days'`); await forgetRequests(db); assert.equal((await see(at, '', live)).status, 404)
  await db.all(`delete from venues where slug in ('mobile','listed','ownsite')`)
})

test('the courts of a venue that hasn\'t joined are drawn from what is known, and say that nobody there confirmed them', async () => {
  const none = { layout: null, booking: null }, row = { ...none, id: 'calls', draft: 'count', more: true, courts: [{ sport: 'football', count: 2 }, { sport: 'padel', count: 3 }, { sport: 'football', count: 9, shares_ground: true }, { sport: 'chess', count: 4 }, { sport: 'tennis', count: null }] }
  assert.deepEqual(draftOf(row), { courts: [{ sport: 'soccer', count: 2 }, { sport: 'padel', count: 3 }], more: true })
  // Whether they are indoor or outdoor is kept where a source says it.
  assert.deepEqual(draftOf({ ...row, courts: [{ sport: 'padel', count: 2, setting: 'indoor' }, { sport: 'padel', count: 1, setting: null }] })!.covers, ['indoor'])
  const boxes = drawn(draftOf(row)!); assert.equal(boxes.length, 5); assert.equal(new Set(boxes.map((b) => `${b.x},${b.y}`)).size, 5)
  assert.equal(draftOf({ ...none, draft: 'none', courts: [] }), undefined); assert.deepEqual(draftOf({ draft: 'none', courts: [], layout: null, booking: { url: 'https://a.example/', sure: true } }), { courts: [], booking: 'https://a.example/' })
  assert.equal(draftOf({ draft: 'none', courts: [], booking: { url: 'javascript:alert(1)' } }), undefined); assert.equal(draftOf({ draft: 'none', courts: [], booking: { url: 'https://a.example/', sure: false } }), undefined)
  // Real places: the middle of each court in metres from the north-west corner.
  const lies = draftOf({ ...none, draft: 'layout', courts: [{ sport: 'tennis', count: 2 }], layout: { origin: { lat: 32, lng: 35.9 }, courts: [{ sport: 'tennis', x_m: 12, y_m: 6, length_m: 24, width_m: 10, angle_deg: 0 }, { sport: 'tennis', x_m: 40, y_m: 12, length_m: 24, width_m: 10, angle_deg: 90 }] } })!
  assert.deepEqual(lies.boxes!.map((b) => [b.x, b.w > b.h]), [[1, true], [15, false]]); assert.ok(lies.at!.lat < 32 && lies.at!.lng > 35.9)
  // Side by side and all at a slant: turned straight, they don't run into each other.
  const slant = draftOf({ ...none, draft: 'layout', courts: [{ sport: 'tennis', count: 2 }], layout: { courts: [0, 1].map((n) => ({ sport: 'tennis', x_m: 20 - n * 8, y_m: 20 + n * 8, length_m: 24, width_m: 10, angle_deg: 45 - 1 + n })) } })!.boxes!, [one, two] = [...slant].sort((a, b) => a.x + a.y - b.x - b.y) as [typeof slant[0], typeof slant[0]]; assert.ok(one.x + one.w <= two.x + .05 || one.y + one.h <= two.y + .05)
  assert.equal(siteOfVenue({ draft: null, booking_url: 'http://not a web page' }), undefined); assert.equal(siteOfVenue({ draft: null, booking_url: 'https://e.ammancity.gov.jo/x' }), undefined)
  assert.equal(await importDrafts(db, [row, { ...row, id: 'joined' }]), 1)
  const html = await text('/venues'), calls = JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(html)![1]!).calls; assert.equal(calls.find((v: { id: string }) => v.id === 'calls').draft.length, 5); assert.match(html, /The venue has not confirmed it/)
  await db.all(`update venues set draft=null`)
})

test('a venue\'s own pages elsewhere are on the map and on its booking page, and a venue without any shows none', async () => {
  const links = async (path: string) => JSON.parse(/id="venues-data">([\s\S]*?)<\/script>/.exec(await text(path))![1]!).venues[0].links as { name: string; url: string }[]
  assert.deepEqual(await links('/venues'), []); assert.doesNotMatch(await text('/venues'), /class="elsewhere"/)
  await db.all(`update venues set instagram='courts.jo', website='javascript:alert(1)' where slug in ('joined','calls')`)
  for (const path of ['/venues', '/b/joined']) assert.deepEqual((await links(path)).map((l) => [l.name, l.url]), [['Instagram', 'https://www.instagram.com/courts.jo/']], path)
  const html = await text('/venues'); assert.match(html, /class="elsewhere"><a [^>]*href="https:\/\/www\.instagram\.com\/courts\.jo\/"[^>]*aria-label="Instagram"/); assert.doesNotMatch(html, /javascript:/)
  await db.all(`update venues set instagram=null, website=null where slug in ('joined','calls')`)
})

test('a venue that hasn\'t joined has a phone number, and nothing that looks like it can be booked here', async () => {
  const html = await text('/venues/calls'), r = await see('/venues/calls')
  // Only the real site rings a real venue.
  assert.match(html, /Calling is switched off/); assert.doesNotMatch(html, /tel:/); const live = site({ env: 'production' })
  for (const path of ['/venues/calls', '/venues?sport=padel']) assert.match(await (await live.request(BASE + path)).text(), /href="tel:\+96265000001"/, path)
  assert.doesNotMatch(html, /href="\/(book|b\/calls)|partner|Free today|data-day/i); assert.match(r.headers.get('x-robots-tag')!, /noindex/)
  assert.doesNotMatch(html, /Call to check before/); assert.match(await text('/venues/maybe'), /Call to check before/)
  // Somebody who is signed in sees the same, also when they run another venue or look after the site.
  for (const who of [await person(db), await person(db, 'Boss', { is_admin: true })]) assert.match(await text('/venues/calls', `session=${await startSession(db, who.id)}`), /Calling is switched off/)
})

test('asking gives nothing until an admin says yes, and then only to the number that asked', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE)
  const r = await send('/for-venues/ask', { kind: 'claim', venue: 'calls', name: 'Sami', phone: '0791112223' }, '2.2.2.2')
  assert.equal(r.headers.get('location'), '/for-venues/sent'); assert.equal(await to('/b/calls'), '/venues/calls')
  await send('/for-venues/ask', { kind: 'claim', venue: 'calls', name: 'Sami', phone: '0791112223' }, '2.2.2.2')
  const asks = await db.all(`select id, kind from venue_asks where done_at is null`); assert.equal(asks.length, 1)
  const page = await text('/admin', cookie); assert.match(page, /tel:\+96265000001/); assert.match(page, /tel:\+962791112223/)
  // Only an admin answers.
  const other = `session=${await startSession(db, (await person(db)).id)}`
  await send(`/admin/asks/${asks[0]!.id}`, { approve: '1' }, '2.2.2.2', other); assert.equal((await db.one(`select count(*)::int n from manager_invites`))!.n, 0)
  const said = await (await send(`/admin/asks/${asks[0]!.id}`, { approve: '1' }, '2.2.2.2', cookie)).text(), link = /\/run\/[\w-]+/.exec(said)![0]
  assert.match(said, /\/admin\/asks\/\d+\/sent/)
  assert.equal((await db.one(`select count(*)::int n from venue_staff s join venues v on v.id=s.venue_id where v.slug='calls'`))!.n, 0)
  const open = (phone: string) => send(`${link}/new`, { name: 'Sami', phone, agree: '1' }, '2.2.2.2')
  await open('0799999999'); assert.equal((await db.one(`select count(*)::int n from users where phone='+962799999999'`))!.n, 0)
  await open('0791112223')
  const sami = await db.one(`select * from users where phone='+962791112223'`); assert.ok(sami && await isStaff(db, sami as never, (await getVenue(db, 'calls')).id))
  // Now somebody runs it, so nobody else can ask for it here.
  assert.match(await text('/for-venues/claim/calls'), /already here/); assert.equal((await send('/for-venues/ask', { kind: 'claim', venue: 'calls', name: 'Thief', phone: '0791112224' }, '2.2.2.3')).headers.get('location'), '/for-venues/claim/calls')
  await db.all(`delete from venue_staff where user_id=$1`, [sami!.id])
})

test('an account whose number was never proven gets the venue only when the link is opened, and everybody else is out by then', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE), holder = await person(db, 'Stranger'), stranger = `session=${await startSession(db, holder.id)}`
  await send('/for-venues/ask', { kind: 'claim', venue: 'maybe', name: 'Lina', phone: holder.phone }, '2.2.2.9')
  const page = await text('/admin', cookie); assert.match(page, /Stranger/); assert.match(page, /nobody proved/)
  const { id } = (await db.one(`select id from venue_asks where phone=$1`, [holder.phone]))!, said = await (await send(`/admin/asks/${id}`, { approve: '1' }, '', cookie)).text(), link = /\/join\/[\w-]+/.exec(said)![0]
  assert.notEqual((await see('/manage/maybe', stranger)).status, 200); assert.equal((await db.one(`select count(*)::int n from venue_staff where user_id=$1`, [holder.id]))!.n, 0)
  // Until the owner opens it, people looking for a court still find its number, and the link knows who was called.
  assert.match(await text('/venues'), /Maybe/i); const door = await text(link); assert.match(door, /is ready for you/); assert.match(door, /Lina/); assert.doesNotMatch(door, /Stranger/)
  const session = (await send(link, {})).headers.get('set-cookie')!.match(/session=[^;]+/)![0]
  assert.equal((await see('/manage/maybe', session)).status, 200); assert.equal((await db.one(`select name from users where id=$1`, [holder.id]))!.name, 'Lina'); assert.match(await text('/venues'), /Maybe/i); assert.match(await text('/for-venues/claim/maybe'), /already here/); assert.notEqual((await see('/manage/maybe', stranger)).status, 200); assert.equal(await to('/me', stranger), '/login?next=%2Fme')
  // Whoever asks for it now is not let in by a press: somebody runs it.
  await db.all(`insert into venue_asks (kind, venue_id, name, phone) select 'claim', id, 'Second', '+962791112288' from venues where slug='maybe'`)
  const second = (await db.one(`select id from venue_asks where name='Second'`))!; assert.match(await text('/admin', cookie), /runs this venue already/)
  await send(`/admin/asks/${second.id}`, { approve: '1' }, '', cookie); assert.equal(await db.one(`select 1 from manager_invites where phone='+962791112288'`), undefined)
  await send(`/admin/asks/${second.id}`, { approve: '0' }, '', cookie); await db.all(`delete from venue_staff where user_id=$1`, [holder.id])
})

test('a stranger who takes the number between two links is out once the owner opens theirs', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE), phone = '+962791113399', press = async (kind: string) => (/\/(?:join|run)\/[\w-]+/.exec(await (await send(`/admin/asks/${(await db.one(`select id from venue_asks where phone=$1 and kind=$2 and done_at is null`, [phone, kind]))!.id}`, { approve: '1' }, '', cookie)).text()))![0]
  await send('/for-venues/ask', { kind: 'claim', venue: 'maybe', name: 'Lina', phone }, '2.2.3.1'); const run = await press('claim'); assert.match(run, /^\/run/)
  const holder = await person(db, 'Stranger'); await db.all(`update users set phone=$2 where id=$1`, [holder.id, phone]); const stranger = `session=${await startSession(db, holder.id)}`
  await send('/login/link', { phone }, '2.2.3.2')
  // Somebody who only wants their link is not somebody with a venue.
  const board = await text('/admin', cookie), part = (k: string) => board.split(`id="${k}"`)[1]?.split('</section>')[0] ?? ''
  assert.match(board, /waiting for a link to sign in/); assert.ok(part('links').includes(phone)); assert.doesNotMatch(part('asks'), /Wants a link/)
  const link = await press('link')
  // Their own new link doesn't take the owner's away.
  await send('/me/device', {}, '', stranger); assert.match(await text(link), /signed out/)
  const owner = (await send(link, {})).headers.get('set-cookie')!.match(/session=[^;]+/)![0]; assert.equal(await to('/me', stranger), '/login?next=%2Fme')
  assert.ok(!(await openAsks(db, admin, await amman(db))).some((a) => a.phone === phone && a.kind === 'link'))
  await send(run, {}, '', owner); assert.equal((await see('/manage/maybe', owner)).status, 200); assert.notEqual((await see('/manage/maybe', stranger)).status, 200)
  await db.all(`delete from venue_staff where user_id=$1`, [holder.id])
})

test('a proven number gets the venue in its account at once, and its other devices stay', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE), lina = await person(db, 'Lina'), here = `session=${await startSession(db, lina.id)}`
  await db.all(`update users set phone_checked_at=now() where id=$1`, [lina.id])
  await send('/for-venues/ask', { kind: 'claim', venue: 'maybe', name: 'Lina', phone: lina.phone }, '2.2.2.10')
  await send(`/admin/asks/${(await db.one(`select id from venue_asks where phone=$1`, [lina.phone]))!.id}`, { approve: '1' }, '', cookie)
  assert.equal((await see('/manage/maybe', here)).status, 200); await db.all(`delete from venue_staff where user_id=$1`, [lina.id])
})

test('a venue that is not on the list is added only when the admin approves', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE)
  await send('/for-venues/ask', { kind: 'add', venue_name: 'City Five', sport: 'soccer', place: 'Khalda', name: 'Rana', phone: '0791112225' }, '3.3.3.3')
  assert.equal(await db.one(`select 1 from venues where name_en='City Five'`), undefined)
  const { id } = (await db.one(`select id from venue_asks where kind='add'`))!, said = await (await send(`/admin/asks/${id}`, { approve: '1' }, '', cookie)).text()
  assert.match(said, /\/run\//); const v = (await db.one(`select slug, status from venues where name_en='City Five'`))!; assert.equal(v.status, 'listed')
  // Pressing twice adds it once.
  await send(`/admin/asks/${id}`, { approve: '1' }, '', cookie); assert.equal((await db.one(`select count(*)::int n from venues where name_en='City Five'`))!.n, 1)
  for (const wrong of [{ kind: 'add', venue_name: '', sport: 'soccer' }, { kind: 'add', venue_name: 'X Y', sport: 'chess' }, { kind: 'link' }, { kind: 'claim', venue: 'nowhere' }]) await send('/for-venues/ask', { name: 'Rana', phone: '0791112226', ...wrong } as never, '3.3.3.4')
  assert.equal(await db.one(`select 1 from venue_asks where phone='+962791112226'`), undefined)
})

test('"Send me my link" says the same for a number we know and one we don\'t', async () => {
  const known = await person(db, 'Huda'), admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE)
  const answers = await Promise.all([known.phone, '0791234999'].map(async (phone, i) => { const r = await send('/login/link', { phone }, `4.4.4.${i}`); return [r.status, r.headers.get('location'), r.headers.get('set-cookie')] }))
  assert.deepEqual(answers[0], answers[1])
  const asks = await db.all<{ id: number; phone: string }>(`select id, phone from venue_asks where kind='link' and done_at is null order by phone=$1 desc`, [known.phone])
  const said = await (await send(`/admin/asks/${asks[0]!.id}`, { approve: '1' }, '', cookie)).text(); assert.match(said, /\/join\/[\w-]+/)
  // Somebody new who wants to play: nothing is made before the admin says so, and then the link opens an account of theirs with no venue in it.
  assert.equal(await db.one(`select 1 from users where phone='+962791234999'`), undefined)
  const made = async (more = {}) => /\/join\/[\w-]+/.exec(await (await send(`/admin/asks/${asks[1]!.id}`, { approve: '1', ...more }, '', cookie)).text())![0]
  // Making it again ends the one before, so one request opens one account.
  const first = await made(), link = await made({ again: '1' }); assert.notEqual(first, link); assert.equal((await see(first)).status, 404); assert.match(await text(link), /value="\+962791234999" readonly/)
  // It opens an account with the number that asked, and no other.
  const other = await send(link, { name: 'Else', phone: '0791234997', agree: '1' }); assert.equal(other.status, 400); assert.match(await other.text(), /another phone number/); assert.equal(await db.one(`select 1 from users where phone='+962791234997'`), undefined)
  assert.equal(await db.one(`select 1 from users where phone='+962791234999'`), undefined)
  const joined = await send(link, { name: 'Nour', phone: '0791234999', agree: '1' }); assert.equal(joined.headers.get('location'), '/me')
  const nour = joined.headers.getSetCookie().find((k) => k.startsWith('session='))!.split(';')[0]!; assert.match(await text('/me', nour), /value="Nour"/); assert.doesNotMatch(await text('/venues', nour), /id="roles"/)
  await send(link, { name: 'Else', phone: '0791234998', agree: '1' }); assert.equal(await db.one(`select 1 from users where phone='+962791234998'`), undefined)
})

test('one visitor can only ask so often, and others are not held up by it', async () => {
  const n = async () => (await db.one(`select count(*)::int n from venue_asks where kind='link'`))!.n as number, before = await n()
  for (let i = 0; i < 9; i++) await send('/login/link', { phone: `07955500${10 + i}` }, '5.5.5.5')
  assert.equal(await n(), before + 4)
  await send('/login/link', { phone: '0795550099' }, '5.5.5.6'); assert.equal(await n(), before + 5)
  // What is kept is a code, and nobody can read an address from it.
  assert.equal(await db.one(`select 1 from visitor_tries where visitor like '%5.5%'`), undefined)
  // Many at once don't get past each other.
  const many = await Promise.all(Array.from({ length: 12 }, () => code(countTry(db, 'ask', '6.6.6.6')))); assert.equal(many.filter((k) => k === 'ok').length, 4)
  assert.equal(await code(countTry(db, 'ask', undefined)), 'ok')
  // A home has a whole block of the long addresses.
  assert.equal(addressOf('2001:db8:0:1::5'), addressOf('2001:0DB8::1:9:9:9:9')); assert.notEqual(addressOf('2001:db8:0:1::5'), addressOf('2001:db8:0:2::5')); assert.equal(addressOf('::ffff:1.2.3.4'), '1.2.3.4')
})

test('one visitor cannot fill the evening of a venue with made-up numbers', async () => {
  const { court, venue } = await liveVenue(db, 'evening'), count = async () => (await db.one(`select count(*)::int n from bookings where court_id=$1 and status in ('pending','confirmed')`, [court.id]))!.n as number
  await saveSettings(db, (await person(db, 'Omar', { is_admin: true })), venue.id, { live: true, auto_confirm: true, hold_minutes: 60, cancel_hours: 6 })
  await db.all(`update venues set guest_auto=true where id=$1`, [venue.id])
  const press = (i: number, from: string) => send('/book', { venue: 'evening', court: String(court.id), date: tomorrow(), start: String(960 + 60 * i), minutes: '60', name: `Guest ${i}`, phone: `07966600${10 + i}`, [`seen${court.id}`]: String(i < 2 ? 20000 : 30000) }, from)
  for (let i = 0; i < 8; i++) await press(i, '7.7.7.7')
  assert.equal(await count(), 6); await press(7, '7.7.7.8'); assert.equal(await count(), 7)
})

test('requests that wait for an answer never hold a whole evening, also when they come from many places', async () => {
  const { court } = await liveVenue(db, 'asked', false), date = tomorrow()
  const got = []; for (let i = 0; i < 9; i++) got.push(await code(book(db, { guest: true, name: `Guest ${i}`, phone: `0797770${100 + i}`, lang: 'en' }, { court_id: court.id, date, start_min: 960 + 60 * i, minutes: 60, source: 'web' })))
  assert.deepEqual([got.filter((k) => k === 'ok').length, got.at(-1)], [5, 'err_guest_wait'])
  // Another day has its own room, and an account isn't held up.
  assert.equal(await code(book(db, { guest: true, name: 'Rana', phone: '0797770200', lang: 'en' }, { court_id: court.id, date: addDays(date, 2), start_min: 1080, minutes: 60, source: 'web' })), 'ok')
  assert.equal(await code(book(db, await person(db), { court_id: court.id, date, start_min: 1440, minutes: 60, source: 'web' })), 'ok')
})

test('of the requests that wait, only two come from one visitor, until the venue answers', async () => {
  const { court } = await liveVenue(db, 'twice', false), date = tomorrow(), n = async () => (await db.one(`select count(*)::int n from bookings where court_id=$1 and status='pending'`, [court.id]))!.n as number
  const press = (i: number, from: string) => send('/book', { venue: 'twice', court: String(court.id), date, start: String(1080 + 60 * i), minutes: '60', name: `Guest ${i}`, phone: `07955500${40 + i}`, [`seen${court.id}`]: '30000' }, from)
  for (let i = 0; i < 4; i++) await press(i, '8.8.8.8'); assert.equal(await n(), 2)
  await press(4, '8.8.8.9'); assert.equal(await n(), 3); await db.all(`update bookings set status='confirmed' where court_id=$1`, [court.id]); await press(5, '8.8.8.8'); assert.equal(await n(), 1)
})

test('filling up somebody\'s number doesn\'t stop that person from asking for their own link', async () => {
  const phone = '+962791112299'; for (let i = 0; i < 6; i++) await send('/for-venues/ask', { kind: 'add', venue_name: `Made up ${i}`, sport: 'padel', place: 'x', name: 'Troll', phone }, `8.8.7.${i}`)
  await send('/login/link', { phone }, '8.8.6.1'); assert.deepEqual(await db.one(`select count(*) filter (where kind='add')::int adds, count(*) filter (where kind='link')::int links from venue_asks where phone=$1`, [phone]), { adds: 4, links: 1 })
})

test('a venue is found by the words of its name, in either script, and an admin sees what a new one looks like', async () => {
  const city = { name_en: 'Amman', name_ar: 'عمّان' } as never, all = ['Padel Up Club', 'Topico Padel Club', 'Dune Padel', 'Cypress Club'].map((n) => ({ name_en: n, name_ar: n === 'Cypress Club' ? 'نادي السرو' : null })), first = (q: string) => alike(all, q, city)[0]?.name_en
  for (const [q, n] of [['Padel Up Club Amman', 'Padel Up Club'], ['بادل اب كلوب عمان', 'Padel Up Club'], ['ديون بادل', 'Dune Padel'], ['paddle up', 'Padel Up Club'], ['cypres', 'Cypress Club'], ['نادي السرو', 'Cypress Club'], ['Zzz Club', undefined]] as const) assert.equal(first(q), n, q)
})

test('an approved request stays until its link is sent, and an area is found by its Arabic name', async () => {
  const admin = await person(db, 'Omar', { is_admin: true }), cookie = await adminCookie(db, admin, BASE), phone = '+962791113377', open = async () => db.one(`select id, venue_id from venue_asks where phone=$1`, [phone])
  await send('/for-venues/ask', { kind: 'add', venue_name: 'Lost Link Arena', sport: 'padel', place: 'Naour', name: 'Rana', phone }, '2.2.4.1')
  const { id } = (await open())!, run = async (f: object) => /\/run\/[\w-]+/.exec(await (await send(`/admin/asks/${id}`, f as Record<string, string>, '', cookie)).text())?.[0], first = await run({ approve: '1' }); assert.ok(first)
  const waits = async () => (await openAsks(db, admin, await amman(db))).some((a) => a.phone === phone && a.approved)
  assert.ok(await waits()); assert.match(await text('/admin', cookie), /not sent yet/); assert.equal(await run({ approve: '1' }), undefined); assert.equal(await run({ approve: '1', again: '1' }), first)
  assert.equal((await db.one(`select count(*)::int n from venues where name_en='Lost Link Arena'`))!.n, 1)
  const wa = await send(`/admin/asks/${id}/sent`, { say: 'Hello' }, '', cookie); assert.match(wa.headers.get('location')!, /^https:\/\/wa\.me\/962791113377\?text=Hello/); assert.ok(!await waits())
  await db.all(`update venues set area='Abdoun' where slug='calls'`); assert.ok((await shown(`/venues?q=${encodeURIComponent('عبدون')}`)).on.includes('calls'))
})

test('an invited manager whose number has an account gets a way to their own link', async () => {
  const { venue, staff } = await liveVenue(db, 'invites'), guest = await person(db, 'Rami'); await invite(db, staff, venue, guest.phone!); const run = `/run/${(await db.one(`select token from manager_invites where phone=$1`, [guest.phone]))!.token}`
  const page = await (await send(`${run}/new`, { name: 'Rami', phone: guest.phone!, agree: '1' }, '7.1.1.1')).text(); assert.match(page, /action="\/login\/link"/); assert.match(page, /has an account already/)
})

test('an assistant that may not see numbers finds none in what people wrote either', () => {
  for (const n of ['0791234567', 'call:0791234567', 'T0791234567', '079/123/4567', '079_123_4567', '079,123,4567', '079 - 123 - 4567', '079-123 4567', '+962 79 123 4567', '(079) 123 4567', '٠٧٩١٢٣٤٥٦٧', '۰۷۹۱۲۳۴۵۶۷', '00962791234567', '791234567', '0791234567:', '966501234567'])
    assert.match(hideNumbers(`Ring ${n} today`), /^Ring (call:|T)?hidden, ends in 567:? today$/, n)
  for (const [n, left] of [['court 2 0791234567', 'court 2 '], ['20 079 1234567', '20 '], ['2, +962791234567', '2, ']] as const) assert.equal(hideNumbers(n), `${left}hidden, ends in 567`)
  for (const s of ['JOD 20.000, 30.000, 40.000, 50.000', '2026-12-26 18:00', '2026-12-26T18:00:00Z', '2026-12-26, 2026-12-27', '2026-12-26 2026-12-27', 'JOD 20.000, 30.000', '16:00-17:00, 18:00', '20, 30, 40, 50, 60', '5 vs 5']) assert.equal(hideNumbers(s), s)
})

test('a code for a booking and one for signing in don\'t disturb each other', async () => {
  const phone = '+962790001234', login = await requestCode(db, phone), booking = await requestCode(db, phone, undefined, 'book')
  assert.equal(await code(useCode(db, phone, booking.code)), 'err_code'); assert.equal(await code(useCode(db, phone, login.code)), 'ok'); assert.equal(await code(useCode(db, phone, booking.code, 'book')), 'ok')
})

test('what a search engine reads: one address for a page, its facts, a picture and the sport by name', async () => {
  const live = site({ env: 'production', baseUrl: BASE }), page = async (p: string) => (await live.request(`${BASE}${p}`)).text(), facts = (h: string) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(h)![1]!), canon = (h: string) => /rel="canonical" href="([^"]*)"/.exec(h)![1]
  // The booking page is the venue's only page, so it names itself, also when somebody came from Instagram or pressed something.
  const b = await page('/b/joined?from=instagram'), f = facts(b); assert.equal(canon(b), `${BASE}/b/joined`); assert.equal(canon(await page('/b/joined?lang=ar')), `${BASE}/b/joined?lang=ar`)
  assert.deepEqual([f['@type'], f.url, f.openingHoursSpecification.length], ['SportsActivityLocation', `${BASE}/b/joined`, 7]); assert.equal(canon(await page('/b/joined?step=2')), `${BASE}/b/joined`)
  const home = await page('/'); assert.equal(canon(home), `${BASE}/`); assert.deepEqual([facts(home)['@type'], facts(home).url], ['WebSite', `${BASE}/`])
  for (const p of ['/', '/venues', '/for-venues']) assert.match(await page(p), /property="og:image" content="[^"]*\/share-en\.png"/, p)
  for (const l of ['en', 'ar']) assert.equal((await live.request(`${BASE}/share-${l}.png`)).headers.get('content-type'), 'image/png'); assert.equal((await live.request(`${BASE}/share-xx.png`)).status, 404)
  const padel = await page('/venues?sport=padel'); assert.match(padel, /<h1 data-where="[^"]+">Padel courts in Amman<\/h1>/); assert.match(padel, /name="description" content="Padel courts in Amman: /); assert.match(await page('/venues?sport=padel&lang=ar'), /<h1[^>]*>ملاعب بادل في /)
  assert.match(await page('/venues'), /<h1>Where do you want to play\?<\/h1>/)
})

test('search engines hear only of pages that open without an account', async () => {
  const live = site({ env: 'production', baseUrl: BASE }), map = await (await live.request(`${BASE}/sitemap.xml`)).text(), pages = [...new Set([...map.matchAll(/<loc>http:\/\/localhost:3000([^<]*)[?;]lang=ar/g)].map((m) => m[1]!.replace(/&amp$/, '')))]
  assert.ok(pages.includes('/') && pages.includes('/for-venues') && pages.includes('/venues') && pages.includes('/venues?sport=padel') && pages.includes('/b/joined')); assert.ok(!pages.some((p) => p.startsWith('/venues/')))
  for (const p of pages) { const r = await live.request(`${BASE}${p}${p.includes('?') ? '&' : '?'}lang=ar`); assert.equal(r.status, 200, p); assert.equal(r.headers.get('x-robots-tag'), null, p) }
  assert.equal((await live.request(`${BASE}/venues/maybe`)).headers.get('x-robots-tag'), 'noindex')
  // Until somebody lets them in, the public site is closed to them, and the booking link still works.
  const shut = site({ env: 'production', search: false }), link = await shut.request(`${BASE}/b/joined`); assert.equal(link.status, 200); assert.match(link.headers.get('x-robots-tag')!, /noindex/); assert.equal((await shut.request(`${BASE}/sitemap.xml`)).status, 404)
})

test('no two lists of words use the same name for different words', () => {
  const dir = new URL('../src/web/', import.meta.url), seen = new Map<string, string[]>(), twice: string[] = []
  for (const f of readdirSync(dir).filter((k) => /^i18n.*\.ts$/.test(k))) for (const [, key, says] of readFileSync(new URL(f, dir), 'utf8').matchAll(/(?:^|[ ,{])([a-z][a-z0-9_]*): (\[['"`][^\]]*\])/g)) {
    const old = seen.get(key!); if (old && old[1] !== says && old[0] !== f) twice.push(`${key} in ${old[0]} and ${f}`); seen.set(key!, [f, says!])
  }
  assert.deepEqual(twice, [])
})

test('the map knows which places are open now: joined ones by their courts, the others by the hours found for them', async () => {
  const data = async () => JSON.parse(/id="venues-data"[^>]*>(.*?)<\/script>/s.exec(await text('/venues?q='))![1]!) as { venues: { id: string; open: boolean | null }[]; calls: { id: string; open: boolean | null }[] }
  await db.all(`update courts set open_min=0, close_min=1440 where venue_id=(select id from venues where slug='joined')`)
  await db.all(`update venues set hours_note='24 hours' where slug='calls'`)
  let d = await data(); assert.equal(d.venues.find((v) => v.id === 'joined')?.open, true); assert.equal(d.calls.find((v) => v.id === 'calls')?.open, true)
  await db.all(`update courts set active=false where venue_id=(select id from venues where slug='joined')`); await db.all(`update venues set hours_note=null where slug='calls'`)
  await new Promise((ok) => setTimeout(ok, 5100))
  d = await data(); assert.equal(d.venues.find((v) => v.id === 'joined')?.open, false); assert.equal(d.calls.find((v) => v.id === 'calls')?.open, null)
  await db.all(`update courts set active=true where venue_id=(select id from venues where slug='joined')`)
  // The credit of the map is behind a small button, never gone.
  assert.match(await text('/venues'), /<details class="credit">.*openstreetmap\.org\/copyright/s)
})

test('a few visitors cannot use up what a venue gets in a day, and the next person can still ask', async () => {
  const city = await amman(db), day = addDays(today(city.tz), 3), on = site({ env: 'production' })
  for (const slug of ['busy', 'quiet']) await db.all(`insert into venues (slug,name_en,area,city_id,phones,sports,public_booking,sources) values ($1,$1,'Khalda',$2,'{+962791234569}','{padel}','yes','{}')`, [slug, city.id])
  const ask = async (from: string, venue = 'busy') => (await on.request(BASE + '/ask', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded', 'x-visitor-address': from }, body: new URLSearchParams({ venue, sport: 'padel', day, start: '1140', long: '90' }) })).status
  for (const from of ['7.0.0.1', '7.0.0.2']) { const all = []; for (let i = 0; i < 7; i++) all.push(await ask(from)); assert.deepEqual(all, [200, 200, 200, 200, 200, 200, 429]) }
  assert.deepEqual([await ask('7.0.0.3'), await ask('7.0.0.1', 'quiet')], [200, 200])
  // Many visitors together still meet a limit.
  const { id } = (await db.one(`select id from venues where slug='busy'`))!; await db.all(`insert into court_requests (token, venue_id, sport, starts, ends, name) select 'many' || n, $1, 'padel', now() + interval '1 day', now() + interval '25 hours', '' from generate_series(14, $2::int) n`, [id, EACH])
  assert.equal(await ask('7.0.0.4'), 429)
})

test('the bar on top is the same one on every page of somebody who books, and what a page lacks moves nothing after it', async () => {
  // The order from the end of the line: sign in, the language, the look. My bookings isn't on every page, so it stands before them.
  for (const path of ['/', '/login', '/mine', '/venues', '/for-venues', '/privacy', '/b/joined']) {
    const bar = /<header class="top same">[^]*?<\/header>/.exec(await text(path))?.[0]; assert.ok(bar, path)
    const at = ['href="/mine"', 'class="look"', /class="tongues"/.test(bar) ? 'class="tongues"' : 'class="langs"', 'href="/login?next'].map((k) => bar.indexOf(k)).filter((i, n) => n || i >= 0)
    assert.ok(at.every((i, n) => i >= 0 && (!n || i > at[n - 1]!)), `${path}: ${at}`)
  }
})
