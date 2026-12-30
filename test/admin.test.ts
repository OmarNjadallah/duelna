/** The dashboard of whoever runs the site. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { addDays, at, sha256, today, type User } from '../src/core/base.ts'
import * as A from '../src/core/account.ts'
import * as C from '../src/core/comments.ts'
import * as K from '../src/core/costs.ts'
import * as O from '../src/core/outreach.ts'
import { running } from '../src/core/running.ts'
import * as U from '../src/core/users.ts'
import * as W from '../src/core/weekly.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { TZ, adminCookie, code, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'https://play.example', PAGES = ['', '/outreach', '/people', '/weekly', '/stats', '/map', '/feedback', '/costs']
let db: Db, app: ReturnType<typeof buildApp>, boss: User, cookie: string, other: string, staff: User
before(async () => {
  db = await freshDb(); app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
  boss = await person(db, 'Boss', { is_admin: true }); ({ staff } = await liveVenue(db, 'club')); cookie = await adminCookie(db, boss); other = `session=${await U.startSession(db, staff.id)}`
})
after(() => db.close())
const req = (path: string, o: { cookie?: string; form?: Record<string, string>; body?: FormData } = {}) => app.request(BASE + path, { method: o.form || o.body ? 'POST' : 'GET', body: o.body ?? (o.form && new URLSearchParams(o.form)), headers: { ...(o.cookie && { cookie: o.cookie }), ...((o.form || o.body) && { origin: BASE }) } })
const file = (data: unknown) => { const f = new FormData(); f.set('file', new File([typeof data === 'string' ? data : JSON.stringify(data)], 'lists.json')); return f }
const place = (id: string, more: object = {}) => ({ id, city: 'amman', tier: 'A', n: 1, name: `Place ${id}`, phones: ['+962790000001'], who: 'Rana', role: 'Owner', how: 'Visit', slugs: [], ...more })

test('nobody but an admin sees or changes anything here', async () => {
  const posts = ['/load', '/outreach', '/outreach/1', '/outreach/1/remove', '/invites', '/invites/1/stop', '/people/1/link', '/people/1/sign-out', '/weekly/club', '/weekly/club/unsend', '/weekly/club/lang', '/weekly/club/off', '/costs/paid', '/costs/paid/1', '/costs/subs', '/costs/subs/1', '/costs/planned', '/costs/paid/1/remove', '/feedback/said/1', '/claims/1', '/gender/1', '/reports/1']
  for (const p of [...PAGES, '/lists.json']) assert.match((await req(`/admin${p}`, { cookie: other })).headers.get('location')!, /^\/admin\/login/, p)
  // A refused press goes back with the reason, the same as for a page that does not exist, or for something only admins may do.
  for (const p of posts) { const r = await app.request(`${BASE}/admin${p}`, { method: 'POST', body: new URLSearchParams({ stage: 'no' }), headers: { cookie: other, origin: BASE, accept: 'application/json' } }); assert.ok([401, 403, 404].includes(r.status), `${p} ${r.status}`); assert.match(await r.text(), /err_(sign_in|not_found|forbidden)/, p) }
  for (const p of [...PAGES, '/lists.json']) { const r = await req(`/admin${p}`); assert.ok(r.status !== 200 || !(await r.text()).includes('Venues contacted'), p) }
  for (const p of [() => O.totals(db, staff), () => O.dump(db, staff), () => O.load(db, staff, []), () => K.costs(db, staff), () => K.dump(db, staff), () => W.readers(db, staff, false)]) assert.equal(await code(p()), 'err_forbidden')
})

test('every page opens in both languages, empty and full', async () => {
  const open = async () => { for (const lang of ['en', 'ar']) for (const p of PAGES) { const r = await req(`/admin${p}`, { cookie: `${cookie}; lang=${lang}` }), text = await r.text(); assert.equal(r.status, 200, p); assert.doesNotMatch(text, /undefined|NaN|\[object/, `${p} ${lang}`); assert.doesNotMatch(text, />(ad|or|pp|st|wk|ct|cst|ff|city)_\w+</, `a word is missing on ${p} ${lang}`) } }
  await open()
  assert.equal((await req('/admin/load', { cookie, body: file({ outreach: [place('x', { note: '<script>alert(1)</script>', web: 'javascript:alert(1)' }), place('y', { who: '', slugs: ['club'] })], costs: { subs: [{ key: 's', what: 'Host', price_minor: 500, currency: 'USD', every: 'month', status: 'paying', started_on: today(TZ), category: 'hosting' }], paid: [], planned: [{ key: 'p', what: 'Lawyer', amount_minor: null, currency: 'JOD' }] } }) })).status, 303)
  await open()
  const page = await (await req('/admin/outreach', { cookie })).text()
  assert.ok(!page.includes('<script>alert') && !page.includes('javascript:alert'), 'what a file says is only text')
})

test('loading a list again keeps what was written, and all of it can move to another copy', async () => {
  const [r] = (await O.contacts(db, boss, { city: 'amman', q: 'Place x' }, 10)).list
  assert.equal((await req(`/admin/outreach/${r!.id}`, { cookie, form: { stage: 'interested', note: 'Likes it', next_on: today(TZ), back: 'https://bad.example' } })).headers.get('location')?.startsWith('/admin/outreach'), true)
  await O.load(db, boss, [place('x', { name: 'New name' })])
  const [now] = (await O.contacts(db, boss, { city: 'amman', due: true }, 10)).list
  assert.deepEqual([now!.facts.name, now!.stage, (await O.steps(db, boss, [now!.id])).get(now!.id)!.map((s) => s.note)], ['New name', 'interested', ['Likes it']])
  assert.equal((await O.contacts(db, boss, { city: 'amman', q: 'Place y' }, 10)).list[0]!.on_site, true)
  const lists = await (await req('/admin/lists.json', { cookie })).json() as any, two = await freshDbTwo()
  try {
    const b2 = await person(two, 'Boss', { is_admin: true })
    await O.load(two, b2, lists.outreach); await K.load(two, b2, lists.costs)
    assert.deepEqual(JSON.parse(JSON.stringify({ outreach: await O.dump(two, b2), costs: await K.dump(two, b2) })), lists)
  } finally { await two.close() }
  await O.step(db, boss, now!.id, { stage: 'no', next_on: today(TZ) })
  assert.deepEqual([(await O.totals(db, boss))[0]!.due, (await O.totals(db, boss))[0]!.by.no], [0, 1])
  for (const bad of ['not json', '[]', { outreach: [{ name: 'no key' }] }, { costs: { paid: [{ key: 'a', what: 'b' }] } }]) assert.ok(!/ad_loaded|Loaded/.test(decodeURIComponent((await req('/admin/load', { cookie, body: file(bad) })).headers.get('location') ?? '')))
})
/** A second copy of the site. On a real Postgres there is only one, so it is always the built-in one. */
const freshDbTwo = async () => { const { openDb } = await import('../src/db.ts'); return openDb({}) }

test('costs: only real payments add up, and a bill is due until it is written down', async () => {
  const s = { every: 'month', status: 'paying', started_on: '2026-01-31' } as const
  assert.deepEqual([K.monthsOn('2026-01-31', 1), K.dueOf(s, null, '2026-02-01'), K.dueOf(s, '2026-01-31', '2026-02-27'), K.dueOf(s, '2026-01-31', '2026-02-28'), K.dueOf(s, '2026-02-25', '2026-03-30'), K.dueOf({ ...s, status: 'stopped' }, null, '2026-05-01')], ['2026-02-28', '2026-01-31', null, '2026-02-28', null, null])
  const was = await K.costs(db, boss), sub = was.subs.find((x) => x.what === 'Host')!
  assert.deepEqual([was.spent, was.due.length, was.monthly, was.open], [0, 1, 500, 1], 'a subscription alone is no payment')
  await K.savePayment(db, boss, { what: 'Host', amount: '5', currency: 'USD', paid_on: today(TZ), category: 'hosting', subscription: String(sub.id) })
  await K.savePayment(db, boss, { what: 'Stamp', amount: '7.09', currency: 'JOD', paid_on: today(TZ), category: 'legal', checked: '1' })
  const k = await K.costs(db, boss)
  assert.deepEqual([k.spent, k.checked, k.due.length], [1500, 1000, 0])
  await K.checkPayment(db, boss, k.paid.find((p) => p.what === 'Host')!.id, '5.80')
  assert.deepEqual([(await K.costs(db, boss)).spent, (await K.costs(db, boss)).checked], [1580, 1580])
  assert.equal(await code(K.savePayment(db, boss, { what: 'Later', amount: '5', currency: 'USD', paid_on: addDays(today(TZ), 1), category: 'hosting' })), 'err_date')
  assert.equal(await code(K.removeCost(db, boss, 'users', 1)), 'err_not_found')
})

test('the weekly email has the numbers of that week, waits for an admin, and is never sent by the app', async () => {
  const { id } = (await db.one(`select id from venues where slug='club'`))!, court = (await db.one(`select id from courts where venue_id=$1`, [id]))!.id, from = W.lastWeek(TZ, 6)
  assert.deepEqual([new Date(from).getUTCDay(), addDays(from, 6) < today(TZ), addDays(from, 14) > today(TZ)], [6, true, true])
  const put = (day: number, status: string, source: string, paid: number, phone: string) => db.one(`insert into bookings (court_id, during, kind, status, source, price_minor, paid_minor, customer_name, customer_phone) values ($1, tstzrange($2,$3), 'booking', $4, $5, 20000, $6, 'Zed', $7) returning id`, [court, at(addDays(from, day), 1080, TZ), at(addDays(from, day), 1140, TZ), status, source, paid, phone])
  await put(-3, 'completed', 'venue', 20000, '+962791111111'); await put(0, 'completed', 'web', 20000, '+962791111111'); await put(6, 'completed', 'venue', 5000, '+962792222222'); await put(2, 'no_show', 'venue', 0, '+962793333333'); await put(3, 'cancelled', 'web', 0, '+962794444444'); await put(7, 'confirmed', 'web', 0, '+962791111111')
  const v = (await W.readers(db, boss, false)).find((r) => r.slug === 'club')!, w = await W.week(db, boss, v, from)
  assert.deepEqual([w.games, w.before, w.minutes, w.online, w.owed, w.owed_n, w.missed, w.fresh, w.next, w.days], [2, 1, 120, 1, 15000, 1, 1, 1, 1, [1, 0, 0, 0, 0, 0, 1]])
  assert.match(await (await req('/admin', { cookie })).text(), /href="\/admin\/weekly"[^>]*>Open/)
  const page = await (await req('/admin/weekly', { cookie })).text()
  assert.match(page, /Hello Staff,/); assert.match(page, /JOD 15 from this week is not marked as paid/); assert.match(page, /href="mailto:\?subject=/)
  await req('/admin/weekly/club/lang', { cookie, form: { lang: 'ar' } })
  assert.match(await (await req('/admin/weekly', { cookie })).text(), /<textarea[^>]*lang="ar"[^>]*>[^<]*[\u0600-\u06ff]/)
  assert.equal(await code(W.markSent(db, boss, 'club', { week: from, email: 'a@b.co?bcc=c@d.co', body: 'x' })), 'err_email')
  await req('/admin/weekly/club', { cookie, form: { week: from, email: 'owner@club.example', subject: 'Your week', body: 'My own words', lang: 'en' } })
  const sent = await W.sent(db, from)
  assert.deepEqual([sent.length, sent[0]!.email, sent[0]!.body], [1, 'owner@club.example', 'Your week\n\nMy own words'])
  assert.doesNotMatch(await (await req('/admin', { cookie })).text(), /href="\/admin\/weekly"[^>]*>Open/)
})

test('a made-up venue is never counted with the real ones', async () => {
  await liveVenue(db, 'made-up'); await db.all(`update venues set is_sample=true where slug='made-up'`)
  const [r, s] = [await running(db, boss, 30, false), await running(db, boss, 30, true)]
  assert.deepEqual([r.venues.map((v) => v.slug), s.venues.map((v) => v.slug)], [['club'], ['made-up']])
  assert.deepEqual((await W.readers(db, boss, false)).map((v) => v.slug), ['club'])
})

test('what a tester says waits on the feedback page until an admin deals with it', async () => {
  const dev = buildApp({ db, env: 'test', signIn: 'invite', samples: true, baseUrl: BASE, adminPhones: [] }), get = async (path: string, form?: Record<string, string>) => dev.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie, ...(form && { origin: BASE }) } })
  const t = (await db.one(`insert into testers (name, role, key_hash, started_at) values ('Tala','customer','k',now()) returning id`))!.id
  await db.all(`insert into feedback (kind, note, page, tester_id) values ('comment','Where is <b>the price</b>?', '/venues', $1)`, [t])
  const page = await (await get('/admin/feedback')).text()
  assert.doesNotMatch(page, />(ct|cst|ff|ts|tk|pp)_\w+</, 'a word is missing')
  assert.match(page, /Where is &lt;b&gt;the price/); assert.match(await (await get('/admin')).text(), /show=testers/)
  await get(`/admin/feedback/said/${(await C.comments(db)).find((m) => m.tester_id === t)!.id}`, {})
  assert.doesNotMatch(await (await get('/admin/feedback')).text(), /the price/)
  // The three tabs are one page: the same menu, title and tabs, wherever you press.
  await db.all(`insert into feedback (kind, note, page) values ('comment','My own words', '/venues')`)
  for (const show of ['testers', 'site', 'own']) {
    const html = await (await get(`/admin/feedback?show=${show}`)).text()
    assert.match(html, /<h1>Testers and feedback<\/h1>/, show); assert.match(html, new RegExp(`show=${show}" aria-current="true"`)); assert.equal(html.match(/href="\/admin\/feedback\?show=(testers|site|own)"/g)!.length >= 3, true, show)
    assert.equal(/My own words/.test(html), show === 'own', show); assert.doesNotMatch(html, /<main[^>]*narrow/)
  }
  assert.equal((await get('/comments')).headers.get('location'), '/admin/feedback?show=own')
})

test('only an admin can send a large file, and nobody else has it read', async () => {
  const large = JSON.stringify({ outreach: [], pad: 'x'.repeat(400_000) }), send = (who?: string, size = large) => app.request(`${BASE}/admin/load`, { method: 'POST', body: file(size), headers: { origin: BASE, 'content-length': String(size.length + 300), ...(who && { cookie: who }) } })
  assert.deepEqual([(await send()).status, (await send(other)).status, (await send(`session=made-up`)).status], [413, 413, 413])
  assert.equal((await send(cookie)).status, 303)
  assert.equal((await send(cookie, 'x'.repeat(4_100_000))).status, 413)
})

test('an address in a list is one plain address', () => {
  assert.deepEqual(['a@b.co', 'a@b.co?bcc=evil%40x.co', 'a@b.co,c@d.co', 'a@b.co%2Cc@d.co', 'a@b.co&cc=x'].map((email) => O.clean({ email }).email), ['a@b.co', '', '', '', ''])
})

test('a tester at the demo computer never gets to the dashboard', async () => {
  const demo = buildApp({ db, env: 'dev', signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [] }), { testerKey } = await tryIt()
  const get = (path: string, o: { who: string; form?: Record<string, string> }) => demo.request(BASE + path, { method: o.form ? 'POST' : 'GET', body: o.form && new URLSearchParams(o.form), headers: { cookie: o.who, accept: 'text/html', ...(o.form && { origin: BASE }) } }), trying = `tester=${testerKey}`
  for (const p of [...PAGES, '/lists.json']) assert.equal((await get(`/admin${p}`, { who: `session=${await U.startSession(db, boss.id)}; ${trying}` })).status, 404, p)
  assert.doesNotMatch(await (await get('/login?switch=1', { who: trying })).text(), /value="admin"/)
  assert.doesNotMatch((await get('/demo/as', { who: trying, form: { who: 'admin' } })).headers.get('set-cookie') ?? '', /session=/)
  const button = `session=${await U.startSession(db, boss.id)}`
  assert.equal((await get('/admin', { who: button })).status, 200)
})
const tryIt = async () => { const key = 'a-tester-key-for-this-test'; await db.all(`insert into testers (name, role, key_hash, started_at) values ('Nour','customer',$1,now())`, [sha256(key)]); return { testerKey: key } }

test('the words of the dashboard never replace words of the other pages', async () => {
  const { ADMIN_WORDS } = await import('../src/web/i18n-admin.ts'), dir = new URL('../src/web/', import.meta.url)
  for (const f of readdirSync(dir).filter((k) => /^i18n.*\.ts$/.test(k) && k !== 'i18n-admin.ts')) for (const [, key, says] of readFileSync(new URL(f, dir), 'utf8').matchAll(/(?:^|[ ,{])([a-z]\w*): \['((?:[^'\\]|\\.)*)'/g)) { const mine = (ADMIN_WORDS as Record<string, readonly string[]>)[key!]; if (mine) assert.equal(mine[0], says!.replace(/\\(.)/g, '$1'), `${key} in ${f}`) }
})

test('an admin who also runs a venue lands on the dashboard, and sees its menu everywhere but on the venue pages', async () => {
  const both = await person(db, 'Both', { is_admin: true }); await db.all(`insert into venue_staff select id, $1 from venues where slug='club'`, [both.id])
  const site = buildApp({ db, env: 'test', signIn: 'invite', samples: true, players: false, baseUrl: BASE, adminPhones: [] }), session = await adminCookie(db, both)
  const get = (path: string, form?: Record<string, string>, who = session) => site.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie: who, ...(form && { origin: BASE }) } })
  assert.equal((await get('/')).headers.get('location'), '/admin')
  const dash = /<nav class="nav seven"/, venue = /<nav class="nav"[^>]*><a href="\/manage/
  for (const p of ['/admin', '/test', '/test/report', '/admin/feedback?show=own', '/admin/people', '/admin/account']) { const text = await (await get(p)).text(); assert.match(text, dash, p); assert.doesNotMatch(text, venue, p); assert.match(text, />Admin</, p) }
  // The venue's side opens with their ordinary account, from the dashboard.
  assert.match(await (await get('/admin')).text(), /action="\/admin\/venue"/); assert.match((await get('/manage/home')).headers.get('location')!, /^\/login/)
  const account = /session=[^;]+/.exec((await get('/admin/venue', {})).headers.get('set-cookie')!)![0]
  const own = await (await get('/manage/home', undefined, `${account}; ${session}`)).text()
  assert.match(own, venue); assert.match(own, /href="\/admin">Back to your dashboard/)
  // The manager's own pages stay as they were.
  const theirs = await (await get('/manage/home', undefined, other)).text()
  assert.match(theirs, venue); assert.doesNotMatch(theirs, /dashboard|>Admin</)
  const made = await (await get('/test', { name: 'Ziad', role: 'venue' })).text()
  assert.match(made, dash); assert.match(made, /\/test\/join\//)
  assert.match(await (await get('/admin')).text(), /Ziad/)
})
