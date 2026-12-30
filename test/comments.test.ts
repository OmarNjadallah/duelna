import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as B from '../src/core/bookings.ts'
import { practiceTax } from '../src/core/einvoice.ts'
import * as F from '../src/core/feedback.ts'
import { closeEnded } from '../src/core/testers.ts'
import { addDays, today } from '../src/core/base.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { WALK } from '../src/web/commentbar.tsx'
import { seedDemo } from '../src/seed.ts'
import { adminCookie, freshDb, person } from './helpers.ts'
import type { Config } from '../src/web/app.tsx'

const BASE = 'http://localhost:3000', JSON_ONLY = { accept: 'application/json' }
let db: Db, dev: ReturnType<typeof buildApp>
const site = (o: Partial<Config>) => buildApp({ db, env: 'dev', signIn: 'demo', samples: true, baseUrl: BASE, adminPhones: [], tax: practiceTax, ...o })
before(async () => { db = await freshDb(); await seedDemo(db); dev = site({}) })
after(() => db.close())
const req = (app: typeof dev, path: string, form?: Record<string, string>, headers: Record<string, string> = {}) => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { origin: BASE, ...headers } })
const list = async (page = '') => (await (await req(dev, `/comments.json${page && `?page=${page}`}`)).json()).comments

test('a comment stays with its page and its spot, gets an answer, and can be opened again', async () => {
  const huda = (await db.one(`select id from users where phone='+962790000002'`))!, cookie = `session=${await startSession(db, huda.id)}`
  const form = { page: '/manage/prices?day=2', spot: '#x > p:nth-of-type(1)', label: 'Prices', x: '0.25', y: '7', width: '1200', note: 'What is <b>peak</b>?' }
  const made = await (await req(dev, '/comments', form, { ...JSON_ONLY, cookie })).json()
  assert.deepEqual([made.page, made.spot, made.label, made.x, made.y, made.width, made.name], ['/manage/prices', '#x > p:nth-of-type(1)', 'Prices', 0.25, 0.5, 1200, 'Huda (sample)'])
  assert.equal((await list('/manage/prices')).length, 1)
  assert.equal((await list('/manage')).length, 0)
  assert.match(await (await req(dev, '/comments')).text(), /What is &lt;b&gt;peak/)
  await req(dev, `/comments/${made.id}`, { do: 'edit', note: 'What is peak time?' }, JSON_ONLY)
  assert.equal((await list())[0].note, 'What is peak time?')
  assert.equal((await req(dev, `/comments/${made.id}`, { do: 'edit', note: ' ' }, JSON_ONLY)).status, 400)
  await req(dev, `/comments/${made.id}`, { do: 'answer', answer: 'Peak is now called Busy hours.' }, JSON_ONLY)
  assert.deepEqual((await list()).map((c: { done: boolean; answer: string }) => [c.done, c.answer]), [[true, 'Peak is now called Busy hours.']])
  await req(dev, `/comments/${made.id}`, { do: 'reopen' })
  assert.equal((await list())[0].done, false)
  // It is not mixed with what people send from the site.
  assert.equal(await F.waiting(db), 0)
  await req(dev, `/comments/${made.id}`, { do: 'delete' })
  assert.equal((await list()).length, 0)
  assert.equal((await req(dev, '/comments', { ...form, note: ' ' }, JSON_ONLY)).status, 400)
  assert.equal((await req(dev, '/comments', { ...form, page: '//evil.example' }, JSON_ONLY)).status, 400)
  assert.equal((await req(dev, '/comments', form, { origin: 'https://evil.example' })).status, 403)
})

test('the walk opens every page in order', async () => {
  const huda = (await db.one(`select id from users where phone='+962790000002'`))!, cookie = `session=${await startSession(db, huda.id)}`
  for (const [i, [key, page]] of WALK.entries()) {
    const r = await req(dev, `/walk/${i + 1}`, undefined, { cookie })
    assert.equal(r.headers.get('location'), page)
    const p = await req(dev, page, undefined, { cookie: `${cookie}; walk=${i + 1}` })
    assert.equal(p.status, 200, key)
    assert.match(await p.text(), new RegExp(`Page ${i + 1} of ${WALK.length}`))
  }
  assert.equal((await req(dev, `/walk/${WALK.length + 1}`)).status, 404)
})

test('the app is called Duelna, on its pages and on the Home Screen', async () => {
  const page = await (await req(dev, '/')).text(), app = await (await req(dev, '/app.webmanifest')).json()
  assert.match(page, /<title>[^<]*Duelna/)
  assert.deepEqual([app.name, app.short_name], ['Duelna', 'Duelna'])
})

test('each tester comments under their own name, and only the report has everybody', async () => {
  const start = async (name: string, role: string) => { const r = await req(dev, '/test', { name, role }); assert.equal(r.status, 303); return r.headers.getSetCookie().filter((c) => /^(tester|session)=[^;]/.test(c)).map((c) => c.split(';')[0]).join('; ') }
  const say = async (cookie: string, page: string, note: string) => (await req(dev, '/comments', { page, note, spot: 'h1', label: 'x' }, { ...JSON_ONLY, cookie })).json()
  const mine = await (await req(dev, '/comments', { page: '/manage', note: 'From the owner' }, JSON_ONLY)).json()
  const lina = await start('Lina', 'venue'), sam = await start('Sam', 'customer')
  assert.match(lina, /session=/)
  const a = await say(lina, '/manage/prices', 'Where do I <i>save</i>?')
  await say(sam, '/manage/prices', 'Too many buttons'); await say(sam, '/r/secret-token', 'Did it book?')
  assert.equal(a.tester, 'Lina')
  // One tester neither sees nor changes what another said, nor what the owner said, and has no report.
  const seen = (await (await req(dev, '/comments.json', undefined, { cookie: sam })).json()).comments
  assert.deepEqual(seen.map((c: { tester: string }) => c.tester), ['Sam', 'Sam'])
  for (const id of [a.id, mine.id]) assert.equal((await req(dev, `/comments/${id}`, { do: 'delete' }, { ...JSON_ONLY, cookie: sam })).status, 404)
  for (const p of ['/test/report', '/test/report.txt', '/test/report.json']) assert.equal((await req(dev, p, undefined, { cookie: sam })).status, 404)
  // The tasks come first, without a question. How they went is asked at the end, before the last two.
  const first = await (await req(dev, '/test/tasks?start=1', undefined, { cookie: lina })).text(); assert.doesNotMatch(first, /I got stuck|<main[\s\S]*type="radio"[\s\S]*<\/main>/)
  assert.match(await (await req(dev, '/test/end', undefined, { cookie: lina })).text(), /How did it go\?[\s\S]*I got stuck/)
  // Booking is not one of Lina's tasks.
  assert.equal((await req(dev, '/test/tasks', { accept: 'done', move: 'stuck', book: 'done' }, { cookie: lina })).headers.get('location'), '/test/end?last=1')
  assert.match(await (await req(dev, '/test/end?last=1', undefined, { cookie: lina })).text(), /Two last questions/)
  await req(dev, '/test/end', { ease: '4', stops: 'Nothing' }, { cookie: lina })
  assert.equal((await req(dev, '/test/tasks', undefined, { cookie: lina })).headers.get('location'), '/test')
  await req(dev, '/test/report', { text: 'Fix the save button first.' })
  const r = await (await req(dev, '/test/report.json')).json()
  assert.deepEqual([r.testers.length, r.notes, r.ease, r.shared.map((p: { page: string; people: string[] }) => [p.page, p.people])], [2, 3, 4, [['/manage/prices', ['Lina', 'Sam']]]])
  assert.deepEqual(r.tasks, [{ role: 'venue', task: 'accept', tried: 1, done: 1, stuck: [], seen: [] }, { role: 'venue', task: 'move', tried: 1, done: 0, stuck: ['Lina'], seen: [] }])
  const page = await (await req(dev, '/test/report')).text(), text = await (await req(dev, '/test/report.txt')).text()
  assert.ok(page.includes('Where do I &lt;i&gt;save') && page.includes('Fix the save button first.') && !page.includes('secret-token') && !page.includes('From the owner'))
  assert.ok(text.includes('- Sam: "Too many buttons"') && !text.includes('secret-token'))
  assert.doesNotMatch(await (await req(dev, '/comments')).text(), /Too many buttons/)
  await req(dev, `/test/people/${r.testers[1].id}`, {})
  assert.equal((await (await req(dev, '/test/report.json')).json()).notes, 1)
})

test('on the test site a tester comes in with their own link, and only an admin reads the report', async () => {
  const app = site({ env: 'test', signIn: 'invite' }), admin = await person(db, 'Omar', { is_admin: true }), boss = await adminCookie(db, admin, BASE)
  const jar = (r: Response) => r.headers.getSetCookie().filter((c) => /^(tester|session)=[^;]/.test(c)).map((c) => c.split(';')[0]).join('; ')
  const invite = async (name: string, role: string) => /\/test\/join\/[\w-]+/.exec(await (await req(app, '/test', { name, role }, { cookie: boss })).text())![0]
  // Nobody makes a link, or gets in, without being asked.
  for (const path of ['/test/report.json', '/comments.json', '/test/join/nothing']) assert.equal((await req(app, path)).status, 404)
  for (const path of ['/test', '/test/report', '/comments']) assert.match((await req(app, path)).headers.get('location')!, /^\/admin\/login/)
  assert.notEqual((await req(app, '/test', { name: 'Eve', role: 'venue' }, JSON_ONLY)).status, 200)
  assert.equal((await req(app, '/demo/as', { who: 'venue' }, JSON_ONLY)).status, 404)
  const link = await invite('Ali', 'venue'), people = async () => (await (await req(app, '/test/report.json', undefined, { cookie: boss })).json()).testers.map((p: { name: string }) => p.name)
  // A preview by a chat app starts nothing, and the admin is not signed out by trying the link.
  assert.match(await (await req(app, link)).text(), /Hi Ali/)
  assert.equal((await req(app, link, {}, { ...JSON_ONLY, cookie: boss })).status, 403)
  assert.ok(!(await people()).includes('Ali'))
  assert.match(await (await req(app, '/test', undefined, { cookie: boss })).text(), /Not started yet/)
  const ali = jar(await req(app, link, {}))
  assert.match(ali, /tester=.*session=|session=.*tester=/)
  assert.ok((await people()).includes('Ali'))
  // Their evening has somebody who still pays and somebody who never came, whatever the made-up bookings have become.
  const waiting = await db.all<{ name: string; ago: number }>(`select distinct b.customer_name name, (now() at time zone 'Asia/Amman')::date - (lower(b.during) at time zone 'Asia/Amman')::date ago from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id where v.slug='sample-racket-club' and b.status='confirmed' and b.paid_minor=0 and b.created_at = lower(b.during) - interval '1 day' order by 2`)
  assert.deepEqual(waiting.map((b) => [b.name, b.ago]), [['Sami (sample)', 0], ['Tareq (sample)', 1]])
  const page = await (await req(app, '/manage/sample-racket-club', undefined, { cookie: ali })).text()
  assert.match(page, /comments\.js/)
  const said = await (await req(app, '/comments', { page: '/manage', note: 'Where is today?' }, { ...JSON_ONLY, cookie: ali })).json()
  assert.equal(said.tester, 'Ali')
  for (const path of ['/test/report', '/test/report.json', '/test/report.txt', '/admin']) assert.notEqual((await req(app, path, undefined, { cookie: ali })).status, 200)
  // It is an account of their own: signing out or leaving touches nobody else, and it is no admin.
  const user = (await db.one(`select u.id, u.is_admin from testers t join users u on u.id=t.user_id where t.name='Ali'`))!
  assert.equal(user.is_admin, false)
  // The same link works again on another phone, until they are finished.
  assert.equal((await req(app, link, {})).status, 303)
  const sam = jar(await req(app, await invite('Sam', 'customer'), {}))
  assert.doesNotMatch(sam, /session=/)
  assert.equal((await req(app, '/b/sample-racket-club', undefined, { cookie: sam })).status, 200)
  // Another device that is in with the same account is out at the end as well.
  const second = `session=${await startSession(db, user.id)}`
  assert.equal((await req(app, '/manage', undefined, { cookie: second })).status, 200)
  await req(app, '/test/end', { ease: '5' }, { cookie: ali })
  assert.equal((await req(app, '/manage', undefined, { cookie: second })).status, 303)
  assert.equal((await req(app, '/test/end')).status, 200)
  assert.equal((await req(app, link)).status, 404)
  assert.equal((await req(app, '/comments', { page: '/', note: 'x' }, { ...JSON_ONLY, cookie: ali })).status, 404)
  assert.equal((await req(app, '/manage', undefined, { cookie: ali })).status, 303)
  // An old link is closed, and a deleted tester leaves no account behind.
  const old = await invite('Old', 'venue'), stays = jar(await req(app, old, {}))
  await closeEnded(db)
  assert.equal((await req(app, '/manage', undefined, { cookie: stays })).status, 200)
  await db.all(`update testers set at = now() - interval '15 days' where name='Old'`)
  assert.equal((await req(app, old)).status, 404)
  await closeEnded(db)
  assert.equal((await req(app, '/manage', undefined, { cookie: stays })).status, 303)
  const { id } = (await db.one(`select id from testers where name='Ali'`))!
  await req(app, `/test/people/${id}`, {}, { cookie: boss })
  assert.ok(!(await people()).includes('Ali'))
  assert.equal((await db.one(`select name from users where id=$1`, [user.id]))!.name, 'Deleted player')
  assert.equal(await db.one(`select 1 from venue_staff where user_id=$1`, [user.id]), undefined)
})

test('nothing of it exists for a visitor outside dev, nor for anybody on production', async () => {
  const admin = await adminCookie(db, await person(db, 'Boss', { is_admin: true }), BASE)
  for (const app of [site({ env: 'test', signIn: 'invite' }), site({ env: 'production', signIn: 'invite', samples: false }), site({ signIn: 'invite' })]) {
    for (const path of ['/comments', '/comments.json', '/walk/1', '/test', '/test/report', '/test/report.json']) { const r = await req(app, path); assert.ok(r.status === 404 || r.headers.get('location')?.startsWith('/admin/login'), path) }
    assert.equal((await req(app, '/comments', { page: '/', note: 'hello' }, JSON_ONLY)).status, 404)
    assert.doesNotMatch(await (await req(app, '/')).text(), /comments\.js|cbar/)
  }
  for (const path of ['/comments', '/test', '/test/report.json', '/test/end']) assert.equal((await req(site({ env: 'production', signIn: 'invite', samples: false }), path, undefined, { cookie: admin })).status, 404)
})

test('from the front desk of the demo there is a way back to the other people', async () => {
  const jar = (await req(dev, '/demo/desk', {})).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  assert.match(await (await req(dev, '/desk', undefined, { cookie: jar })).text(), /class="demo stay"[^]*?href="\/login\?switch=1"/)
  assert.doesNotMatch(await (await req(site({ env: 'test', signIn: 'invite' }), '/')).text(), /switch=1/)
})

test('one link leads a tester through every kind of user, and all of it ends with the test', async () => {
  const app = site({ env: 'test', signIn: 'invite' }), boss = await adminCookie(db, await person(db, 'Omar', { is_admin: true }), BASE), jar = new Map<string, string>()
  const go = async (path: string, form?: Record<string, string>) => {
    const r = await req(app, path, form, { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') })
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0]!.split('='); if (v && !/max-age=0/i.test(c)) jar.set(k!, v); else jar.delete(k!) }
    return r
  }
  const main = async (path: string) => (await (await go(path)).text()).split('<main')[1]!
  // The admin gives a name and nothing else.
  const link = /\/test\/join\/[\w-]+/.exec(await (await req(app, '/test', { name: 'Tour' }, { cookie: boss })).text())![0]
  assert.equal((await go(link, {})).headers.get('location'), '/test/tasks?start=1')
  assert.ok(!jar.has('session')); assert.match(await main('/test/tasks'), /Step 1 of 4[\s\S]*action="\/test\/step\/1"/)
  assert.equal((await go('/test/step/1', {})).headers.get('location'), '/'); assert.equal((await go('/')).status, 200)
  assert.match(await main('/test/tasks'), /href="\/test\/tasks\?step=2"/)
  assert.equal((await go('/test/step/2', {})).headers.get('location'), '/b/sample-racket-club'); assert.equal((await go('/manage/home')).status, 303)
  // Nobody has to remember the made-up number: it stands in the form.
  const day = addDays(today('Asia/Amman'), 1), court = (await db.one(`select c.id from courts c join venues v on v.id=c.venue_id where v.slug='sample-racket-club' and c.name='Tennis'`))!.id
  assert.match(await main(`/b/sample-racket-club?court=${court}&date=${day}&start=600&minutes=60`), /value="Tour"[\s\S]*value="0790005\d{3}"/)
  // What they booked is still theirs after the steps of the counter and the manager.
  const booked = await B.book(db, { guest: true, name: 'Tour', phone: '+962790005111', lang: 'en' }, { court_id: court, date: day, start_min: 600, minutes: 60, source: 'web' })
  await go(`/r/${booked.guest_token}`); assert.match(await main('/mine'), /Tennis/)
  // How a task is done names the real buttons, stays closed, and the report knows who opened it. Every task of the tour has it, in both languages.
  const { STEPS } = await import('../src/core/testers.ts'), { hasKey, translator } = await import('../src/web/i18n.ts')
  for (const k of STEPS.flatMap((s) => [...s.tasks])) for (const l of ['en', 'ar'] as const) { const said = translator(l)(`th_${k}`); assert.ok(hasKey(`th_${k}`), k); for (const [, b] of said.matchAll(/\{=(\w+)\}/g)) assert.ok(hasKey(b!), `${k}: ${b}`) }
  const help = await main('/test/tasks'); assert.match(help, /<details data-how="book"><summary>Show me how/); assert.doesNotMatch(help, /\{=|<details[^>]* open/); assert.match(help, /<b>Change booking<\/b>/)
  assert.equal((await go('/test/how', { task: 'book' })).status, 204); assert.notEqual((await go('/test/how', { task: 'nothing' })).status, 204)
  assert.match(await (await req(app, '/test/report', undefined, { cookie: boss })).text(), /Opened Show me how: Tour/)
  // The counter opens without a PIN, under their own name, and is no manager.
  assert.equal((await go('/test/step/3', {})).headers.get('location'), '/desk')
  const counter = await (await go('/desk')).text(); assert.match(counter, /Tour/); assert.match(counter, /Lina \(sample\)/); assert.equal((await go('/manage/home')).status, 303)
  const desk = jar.get('desk')!, place = (await db.one(`select c.id, v.is_sample from testers t join cashiers c on c.id=t.cashier_id join venues v on v.id=c.venue_id where t.name='Tour'`))!
  assert.equal(place.is_sample, true)
  // Coming back is the same place, not a second cashier.
  await go('/test/step/3', {}); assert.equal((await db.one(`select cashier_id from testers where name='Tour'`))!.cashier_id, place.id); assert.notEqual(jar.get('desk'), desk)
  // The phone they used before says where the counter is, and one press brings it back.
  jar.delete('desk'); assert.match(await main('/desk/connect'), /open on another phone[\s\S]*action="\/test\/step\/3"/)
  assert.equal((await go('/test/step/4', {})).headers.get('location'), '/manage/home'); assert.ok(!jar.has('desk')); assert.equal((await go('/manage/home')).status, 200); assert.notEqual((await go('/admin')).status, 200)
  // Back to an earlier step is that person again, and the bar says so.
  await go('/test/step/2', {}); assert.equal((await go('/manage/home')).status, 303); assert.match(await main('/test/tasks'), /Step 2 of 4/); assert.match(await main('/mine'), /Tennis/)
  await go('/test/step/3', {}); const last = `desk=${jar.get('desk')}`
  assert.equal((await req(app, '/desk', undefined, { cookie: last })).status, 200)
  await go('/test/tasks', { look: 'done', cash: 'stuck' }); await go('/test/end', { ease: '4' })
  assert.equal((await req(app, '/desk', undefined, { cookie: last })).status, 303)
  assert.ok((await db.one(`select closed_at from cashiers where id=$1`, [place.id]))!.closed_at)
  const r = await (await req(app, '/test/report.json', undefined, { cookie: boss })).json(); assert.deepEqual(r.tasks.filter((k: { role: string }) => k.role === 'all').map((k: { task: string; done: number }) => [k.task, k.done]), [['look', 1], ['book', 0], ['cash', 0]])
  // Nobody else has these doors: not without a link, not with one for a single kind of user.
  assert.equal((await req(app, '/test/step/4', {}, JSON_ONLY)).status, 404)
  const one = /\/test\/join\/[\w-]+/.exec(await (await req(app, '/test', { name: 'Single', role: 'customer' }, { cookie: boss })).text())![0], single = (await req(app, one, {})).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  assert.equal((await req(app, '/test/step/4', {}, { ...JSON_ONLY, cookie: single })).status, 404)
})
