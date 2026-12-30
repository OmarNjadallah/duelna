/** Proving a number by writing to us on WhatsApp: who gets in with it, who doesn't, and whose account it is. */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import * as A from '../src/core/account.ts'
import * as B from '../src/core/bookings.ts'
import * as M from '../src/core/matches.ts'
import * as P from '../src/core/proofs.ts'
import * as U from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { learnNumber, receive, type Account } from '../src/core/whatsapp.ts'
import { buildApp } from '../src/server.ts'
import { replies } from '../src/web/proof.tsx'
import { adminCookie, code, freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example', account: Account = { token: 'T', phoneId: '111', accountId: '222', appSecret: 'S', verify: 'V', month: 1000 }
let db: Db, app: ReturnType<typeof buildApp>
const make = (more = {}) => buildApp({ db, env: 'production', signIn: 'invite', samples: false, players: false, baseUrl: BASE, adminPhones: [], whatsapp: account, messages: { live: true, month: 1000 }, ...more })
before(async () => { db = await freshDb(); app = make(); await P.setNumber(db, '111', '+1 555-000'); await P.setHeard(db, '111'); await P.setSwitch(db, 'signIn', true) })
after(() => db.close())

/** A browser: it keeps its cookies. */
function browser(site = app) {
  const jar = new Map<string, string>()
  const go = async (path: string, form?: Record<string, string>, headers: Record<string, string> = {}) => {
    const r = await site.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(form && { origin: BASE }), ...headers } })
    for (const s of r.headers.getSetCookie()) { const [k, v] = s.split(';')[0]!.split(/=(.*)/s) as [string, string]; if (/max-age=0/i.test(s)) jar.delete(k); else jar.set(k, v) }
    return { status: r.status, to: r.headers.get('location') ?? '', text: await r.text() }
  }
  const user = async () => { const s = jar.get('session'); return s ? U.sessionUser(db, s) : undefined }
  return { jar, go, user }
}
let n = 0
/** WhatsApp brings a message, and what we answered comes back. */
async function write(from: string | undefined, text: string, o: { a?: Account; at?: Date; id?: string; fetch?: typeof fetch; hidden?: string } = {}) {
  const out: any[] = [], f = (async (_: string, i: RequestInit) => { out.push(JSON.parse(String(i.body))); return Response.json({ messages: [{ id: 'x' }] }) }) as unknown as typeof fetch
  await receive(db, o.a ?? account, JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '111' }, messages: [{ type: 'text', id: o.id ?? `w${++n}`, from, from_user_id: o.hidden, timestamp: String(Math.floor(+(o.at ?? new Date()) / 1000)), text: { body: text } }] } }] }] }), replies(BASE), o.fetch ?? f)
  const url = out[0]?.interactive?.action.parameters.url as string | undefined
  return { out, link: url?.slice(BASE.length) }
}
const message = (html: string) => decodeURIComponent(/https:\/\/wa\.me\/1555000\?text=([^"&]+)/.exec(html)![1]!)
const digits = (html: string) => /class="code num" dir="ltr">(\d{6})</.exec(html)![1]!

test('on a phone: send, tap the link, and you are in, back where you were', async () => {
  const b = browser(), page = await b.go('/login?next=/venues'), text = message(page.text)
  assert.match(text, /^Sign in to .*: D\w{3}-\w{4}$/)
  const { link, out } = await write('962791000001', text)
  assert.equal(out[0].to, '962791000001')
  // The chat shows a preview of the link by opening it. That uses nothing up and signs nobody in.
  assert.equal((await browser().go(link!)).status, 200)
  const got = await b.go(link!)
  assert.equal(got.to, '/me/profile?next=%2Fvenues', 'somebody new gives their name first')
  assert.equal((await b.user())!.phone, '+962791000001')
  assert.ok(await U.isChecked(db, (await b.user())!.id))
  assert.equal((await b.go(link!)).status, 410, 'it works once')
})

test('on a computer: the phone shows a code, and only the computer it began on can use it', async () => {
  const desk = browser(), phone = browser(), other = browser()
  const text = message((await desk.go('/login/whatsapp?next=/venues')).text), { link } = await write('962791000002', text), c = digits((await phone.go(link!)).text)
  await other.go('/login/whatsapp'); assert.equal((await other.go('/login/whatsapp', { code: c, next: '/' })).status, 400); assert.equal(await other.user(), undefined)
  assert.equal(await phone.user(), undefined, 'looking signs nobody in')
  await desk.go('/login/whatsapp', { code: c, next: '/venues' }); assert.equal((await desk.user())!.phone, '+962791000002')
  assert.equal((await phone.go(link!)).status, 410, 'the code used the link up')
})

test('a message somebody was talked into sending lets nobody in: the one who asked for it gets nothing back', async () => {
  const thief = browser(), victim = browser(), text = message((await thief.go('/login')).text), { link } = await write('962791000003', text)
  // The thief's page has the word, and that is all it has.
  for (const path of ['/login', '/login/whatsapp', '/me']) await thief.go(path)
  assert.equal(await thief.user(), undefined)
  const c = digits((await victim.go(link!)).text), wrong = c === '000000' ? '000001' : '000000'
  for (let i = 0; i < 5; i++) assert.equal((await thief.go('/login/whatsapp', { code: wrong, next: '/' })).status, 400)
  assert.equal((await thief.go('/login/whatsapp', { code: c, next: '/' })).status, 400, 'after five guesses the right one is refused too')
  assert.equal(await thief.user(), undefined)
})

test('what is answered: once for each message, not late, not for a word of another kind, and never without the switch', async () => {
  const text = message((await browser().go('/login')).text)
  assert.ok((await write('962791000004', text, { id: 'same' })).link); assert.equal((await write('962791000004', text, { id: 'same' })).out.length, 0)
  assert.equal((await write('962791000004', text, { at: new Date(Date.now() - 11 * 60_000) })).out.length, 0)
  assert.equal((await write('962791000004', 'hello there')).out.length, 0)
  assert.equal((await write('962791000004', text.replace(': D', ': B'))).out.length, 0, 'bookings are switched off')
  assert.equal((await write('962791000004', text, { a: { ...account, only: ['+962790000000'] } })).out.length, 0)
  for (let i = 0; i < 4; i++) await write('962791000004', text)
  assert.equal((await write('962791000004', text)).out.length, 0, 'five in an hour')
  const hidden = await write(undefined, text, { hidden: 'JO.1' }); assert.equal(hidden.out[0].recipient, 'JO.1'); assert.match(hidden.out[0].text.body, /hides your number/)
  assert.match((await write('962791000005', 'تسجيل الدخول: ' + text.split(': ')[1])).out[0].interactive.body.text, /اضغط/)
  await P.setSwitch(db, 'signIn', false)
  assert.equal((await write('962791000006', text)).out.length, 0)
  const page = (await browser().go('/login')).text; assert.doesNotMatch(page, /Continue with WhatsApp/); assert.match(page, /Send me my link/)
  assert.equal((await browser().go('/login/whatsapp')).to, '/login?next=%2F')
  await P.setSwitch(db, 'signIn', true)
})

test('an account nobody proved: the question shows nothing of it, and yes and no do what they say', async () => {
  for (const yours of [true, false]) {
    const phone = `+96279100001${yours ? 1 : 2}`, c = await liveVenue(db, `whose${yours}`)
    const first = await A.useInvite(db, await A.createInvite(db, 'new', {}), { phone, name: 'Secret Name', agree: '1', lang: 'en', cityId: 1, dial: '962' }), old = (await U.sessionUser(db, first))!
    const booked = await B.book(db, old, { court_id: c.court.id, date: tomorrow(), start_min: 1080, minutes: 60, source: 'web' })
    const b = browser(), { link } = await write(phone.slice(1), message((await b.go('/login?next=/me')).text)), at = await b.go(link!)
    assert.equal(at.to, '/login/yours?next=%2Fme'); assert.equal(await b.user(), undefined); assert.equal(await U.sessionUser(db, first), undefined)
    const seen = [await b.go(at.to), await b.go('/me'), await b.go(`/bookings/${booked.id}`), await b.go('/'), await b.go('/venues')]
    for (const s of seen) assert.doesNotMatch(s.text, /Secret Name/)
    assert.match(seen[0]!.text, /already an account with this number/)
    await b.go('/login/yours', { yours: yours ? '1' : '0', next: '/me' })
    const now = (await b.user())!, row = (await db.one(`select phone from users where id=$1`, [old.id]))!, kept = (await db.one(`select user_id, customer_phone, status from bookings where id=$1`, [booked.id]))!
    assert.equal(now.phone, phone); assert.equal(kept.user_id, old.id); assert.equal(kept.customer_phone, phone); assert.notEqual(kept.status, 'cancelled')
    if (yours) { assert.equal(now.id, old.id); assert.equal(now.name, 'Secret Name') } else {
      assert.notEqual(now.id, old.id); assert.equal(now.name, ''); assert.equal(row.phone, `deleted-${old.id}`)
      assert.doesNotMatch((await b.go(`/bookings/${booked.id}`)).text, /Secret Name/); assert.equal((await B.myBookings(db, now)).length, 0)
    }
    assert.equal((await b.go('/login/yours', { yours: '0' })).to, '/login', 'it is asked once')
    // From now on the number is proven, and nobody is asked again.
    const again = browser(), next = await write(phone.slice(1), message((await again.go('/login')).text)); await again.go(next.link!); assert.equal((await again.user())!.id, now.id)
  }
})

test('a manager nobody proved: a yes says where the venue is, and the admin gives it back with one press', async () => {
  const c = await liveVenue(db, 'huda-club'), boss = await person(db, 'Giver', { is_admin: true }), phone = '+962791000061', names = async () => (await V.unrunVenues(db)).map((v) => v.slug)
  await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [c.staff.id, phone])
  const admin = browser(); admin.jar.set('__Host-admin', (await adminCookie(db, boss)).split('=')[1]!)
  assert.ok(await V.unprovenManagers(db) > 0); assert.match((await admin.go('/admin/messages')).text, /Managers who have not confirmed their number/)
  const b = browser(), { link } = await write(phone.slice(1), message((await b.go('/login?as=play')).text)), at = await b.go(link!)
  assert.doesNotMatch((await b.go(at.to)).text, /huda-club/, 'the question names no venue'); assert.ok((await names()).includes('huda-club')); assert.match((await admin.go('/admin')).text, /Venues without a manager/)
  assert.match((await b.go('/login/yours', { yours: '1' })).to, /^\/login\/venue$|^\/me\/profile\?next=%2Flogin%2Fvenue$/)
  assert.match((await b.go('/login/venue')).text, /on its way back/); assert.equal(await V.isStaff(db, await b.user(), c.venue.id), false)
  assert.match((await admin.go('/admin')).text, /ran this venue. The number is confirmed only now/)
  await admin.go(`/admin/claims/${(await V.pendingClaims(db)).find((k) => k.slug === 'huda-club')!.id}`, { approve: '1' })
  assert.equal(await V.isStaff(db, await b.user(), c.venue.id), true); assert.ok(!(await names()).includes('huda-club')); assert.equal((await b.go('/login/venue')).to, '/')
})

test('signing out leaves nothing behind that proves a number, so the next person at a shared screen gets nowhere', async () => {
  const b = browser(), old = await person(db, 'Before'), phone = '+962791000062'; await db.all(`update users set phone=$2 where id=$1`, [old.id, phone])
  const { link } = await write(phone.slice(1), message((await b.go('/login')).text)); assert.match((await b.go(link!)).to, /^\/login\/yours/); assert.ok(b.jar.has('whose')); await b.go('/login'); assert.ok(b.jar.has('wa'))
  await b.go('/logout', {}); for (const k of ['whose', 'wa', 'wa_D', 'wa_B', 'bk_note']) assert.ok(!b.jar.has(k), k)
  assert.equal((await b.go('/login/yours')).to, '/login')
})

test('strangers can use up the answers of a day, and people who proved their number before still get in', async () => {
  const old = await person(db, 'Regular')
  await db.all(`update users set phone='+962791000071', phone_checked_at=now() - interval '3 days' where id=$1`, [old.id])
  assert.equal(await P.nearFull(db), undefined)
  await db.all(`insert into visitor_tries (kind, visitor) select 'proof', 'all' from generate_series(1, 600)`)
  assert.ok((await P.nearFull(db))!.n >= 600)
  assert.equal((await write('962791000072', message((await browser().go('/login')).text))).out.length, 0)
  const b = browser(), { link } = await write('962791000071', message((await b.go('/login')).text))
  // Switched off, a link that is already out does nothing. Switched on again it works.
  await P.setSwitch(db, 'signIn', false); assert.equal((await b.go(link!)).status, 410); assert.equal((await b.go(link!, {})).status, 410)
  await P.setSwitch(db, 'signIn', true); await b.go(link!); assert.equal((await b.user())!.id, old.id)
  await db.all(`delete from visitor_tries where visitor='all'`)
})

test('a yes ends every session of the account, also one begun after the question', async () => {
  const old = await person(db, 'Late'), phone = '+962791000073'; await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [old.id, phone])
  const r = await U.enterProven(db, phone, { lang: 'en' }), late = await U.startSession(db, old.id), now = await U.sayWhose(db, r.ask!, true, { lang: 'en' })
  assert.equal(await U.sessionUser(db, late), undefined); assert.equal((await U.sessionUser(db, now.token))!.id, old.id)
})

test('the switch for managers lets them confirm their own number, and signs nobody in', async () => {
  await P.setSwitch(db, 'signIn', false); await P.setSwitch(db, 'managers', true)
  const c = await liveVenue(db, 'early-club'), phone = '+962791000081'; await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [c.staff.id, phone])
  assert.doesNotMatch((await browser().go('/login')).text, /Continue with WhatsApp/); assert.match((await browser().go('/login/whatsapp')).to, /^\/login\?/)
  const b = browser(); b.jar.set('session', await U.startSession(db, c.staff.id)); assert.match((await b.go('/manage/home')).text, /Confirm your number/)
  const text = message((await b.go('/login/whatsapp?next=/manage/home')).text)
  assert.equal((await write('962791000082', text)).out.length, 0, 'nobody else gets an answer')
  // Their phone, where nobody is signed in, only shows the code.
  const { link } = await write(phone.slice(1), text), mobile = browser(), shown = await mobile.go(link!); assert.doesNotMatch(shown.text, /Sign in on this device/)
  assert.equal((await mobile.go(link!, {})).status, 410); assert.equal(await mobile.user(), undefined)
  // Signed out in between, the browser it began in gets no further either.
  const gone = browser(); for (const [k, v] of b.jar) if (k !== 'session') gone.jar.set(k, v); await gone.go(link!); assert.equal(await gone.user(), undefined)
  assert.equal((await b.go('/login/whatsapp', { code: digits(shown.text), next: '/manage/home' })).to, '/manage/home')
  assert.ok(await U.isChecked(db, c.staff.id)); assert.equal(await V.isStaff(db, await b.user(), c.venue.id), true); assert.doesNotMatch((await b.go('/manage/home')).text, /Confirm your number/)
  await P.setSwitch(db, 'managers', false); await P.setSwitch(db, 'signIn', true)
})

test('a question that ran out hands the venues on to the next one, and nobody can write the site\'s own reason', async () => {
  const c = await liveVenue(db, 'twice'), phone = '+962791000091'; await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [c.staff.id, phone])
  await U.enterProven(db, phone, { lang: 'en' }); await db.all(`update whose set expires_at=now() - interval '3 days' where user_id=$1`, [c.staff.id]); await P.forgetProofs(db)
  const again = await U.enterProven(db, phone, { lang: 'en' }), now = await U.sayWhose(db, again.ask!, true, { lang: 'en' }); assert.equal(now.waits, true)
  assert.deepEqual((await V.pendingClaims(db)).filter((k) => k.slug === 'twice').map((k) => k.ran), [true]); assert.equal((await db.all(`select 1 from whose where user_id=$1`, [c.staff.id])).length, 0)
  const liar = await person(db, 'Liar'); await V.claimVenue(db, liar, c.venue.id, 'ran-it-before'); assert.deepEqual((await V.pendingClaims(db)).filter((k) => k.slug === 'twice').map((k) => k.ran), [true, false])
})

test('an admin nobody proved keeps the site: the number is refused from outside and confirmed while signed in as admin', async () => {
  await db.all(`delete from admin_keys`); const boss = await person(db, 'Runner', { is_admin: true }), phone = '+962791000095', is = async () => (await db.one(`select is_admin from users where id=$1`, [boss.id]))!.is_admin; await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [boss.id, phone])
  const out = browser(), a = await write(phone.slice(1), message((await out.go('/login')).text)); assert.equal((await out.go(a.link!)).status, 403); assert.equal(await out.user(), undefined); assert.equal(await is(), true)
  await P.setSwitch(db, 'signIn', false); await P.setSwitch(db, 'managers', true)
  const b = browser(); b.jar.set('__Host-admin', (await adminCookie(db, boss)).split('=')[1]!); assert.match((await b.go('/admin/messages')).text, /Your own number is not confirmed yet/)
  const got = await write(phone.slice(1), message((await b.go('/login/whatsapp?next=/admin/messages')).text)), shown = await browser().go(got.link!); assert.doesNotMatch(shown.text, /Sign in on this device/)
  assert.equal((await b.go('/login/whatsapp', { code: digits(shown.text), next: '/admin/messages' })).to, '/admin/messages')
  assert.ok(await U.isChecked(db, boss.id)); assert.equal(await is(), true); assert.doesNotMatch((await b.go('/admin/messages')).text, /Your own number is not confirmed yet/)
  await P.setSwitch(db, 'managers', false); await P.setSwitch(db, 'signIn', true)
})

test('an admin who is also signed in to another ordinary account confirms the admin\'s number and keeps the rights', async () => {
  const other = await person(db, 'Second boss', { is_admin: true }), rights = async (id: number) => (await db.one(`select is_admin from users where id=$1`, [id]))!.is_admin
  await db.all(`insert into admin_keys (user_id, password_hash, app_secret) values ($1,'x','x') on conflict do nothing`, [other.id])
  for (const [n, way, only] of [['96', 'press', true], ['97', 'press', false], ['98', 'code', true]] as const) {
    await P.setSwitch(db, 'signIn', !only); await P.setSwitch(db, 'managers', only)
    const boss = await person(db, 'Two hats', { is_admin: true }), plain = await person(db, 'Plain hat'), phone = `+9627910000${n}`; await db.all(`update users set phone=$2, phone_checked_at=null where id=$1`, [boss.id, phone])
    const b = browser(); b.jar.set('__Host-admin', (await adminCookie(db, boss)).split('=')[1]!); b.jar.set('session', await U.startSession(db, plain.id))
    const { link } = await write(phone.slice(1), message((await b.go('/login/whatsapp?next=/admin/messages')).text))
    if (way === 'press') { assert.match((await b.go(link!)).text, /Plain hat.* is signed in here/); assert.equal((await b.go(link!, {})).status, 303) }
    else assert.equal((await b.go('/login/whatsapp', { code: digits((await browser().go(link!)).text), next: '/admin/messages' })).to, '/admin/messages')
    assert.ok(await U.isChecked(db, boss.id)); assert.equal(await rights(boss.id), true, n)
  }
  await P.setSwitch(db, 'managers', false); await P.setSwitch(db, 'signIn', true)
})

test('two admins proven from outside at the same moment: one of them keeps the site', async () => {
  for (let i = 0; i < 8; i++) {
    await db.all(`delete from admin_keys`); const two = [await person(db, 'Left', { is_admin: true }), await person(db, 'Right', { is_admin: true })]
    for (const u of two) { await db.all(`update users set phone_checked_at=null where id=$1`, [u.id]); await db.all(`insert into admin_keys (user_id, password_hash, app_secret) values ($1,'x','x')`, [u.id]) }
    await Promise.allSettled(two.map((u) => U.enterProven(db, u.phone, { lang: 'en' })))
    assert.equal((await db.all(`select 1 from users where is_admin and id = any($1::bigint[])`, [two.map((u) => u.id)])).length, 1)
  }
})

test('with a no, the coming games of the old account go on without it', async () => {
  const phone = '+962791000019', old = await person(db, 'Host'), ann = await person(db, 'Ann'); await db.all(`update users set phone=$2 where id=$1`, [old.id, phone])
  const r = await U.enterProven(db, phone, { lang: 'en' })
  const g = (await db.one(`insert into matches (sport, host_id, kind, mode, city_id, starts_at, ends_at, spots) select 'padel', $1, kind, mode, $2, now()+interval '1 day', now()+interval '25 hours', 4 from (values ('open','casual')) v(kind, mode) returning id`, [old.id, ann.city_id]).catch(() => undefined))?.id
  await U.sayWhose(db, r.ask!, false, { lang: 'en' })
  if (g) assert.equal((await M.getMatch(db, g)).match.status, 'cancelled')
  assert.equal(await code(U.sayWhose(db, r.ask!, true, { lang: 'en' })), 'err_whose')
})

test('somebody who is signed in confirms their own number without a question, and another number swaps nothing', async () => {
  const u = await person(db, 'Mona'), b = browser(); b.jar.set('session', await U.startSession(db, u.id))
  assert.match((await b.go('/me')).text, /Continue with WhatsApp/)
  const wrong = await write('962791000021', message((await b.go('/me')).text)), page = await b.go(wrong.link!)
  assert.match(page.text, /Mona.* is signed in here/); assert.equal((await b.user())!.id, u.id)
  assert.match((await b.go('/login/whatsapp', { code: digits(page.text), next: '/me' })).text, /another number/); assert.equal((await b.user())!.id, u.id)
  const right = await write(u.phone.slice(1), message((await b.go('/me')).text)); assert.equal((await b.go(right.link!)).to, '/me')
  assert.equal((await b.user())!.id, u.id); assert.ok(await U.isChecked(db, u.id)); assert.doesNotMatch((await b.go('/me')).text, /Continue with WhatsApp/)
})

test('booking without an account: the number is proven once in a browser, with its own switch', async () => {
  const c = await liveVenue(db, 'guests'), b = browser(), count = async () => (await db.one(`select count(*)::int n from bookings where court_id=$1`, [c.court.id]))!.n
  const f = (more = {}) => ({ venue: 'guests', page: '1', pick: '1', sport: 'padel', court: String(c.court.id), date: tomorrow(), start: '1080', minutes: '60', from: 'link', [`seen${c.court.id}`]: '30000', name: 'Guest', phone: '0791000031', note: 'We bring balls', as: 'guest', ...more })
  await P.setSwitch(db, 'guests', true)
  const asked = await b.go('/book', f()), text = message(asked.text); assert.equal(await count(), 0); assert.match(text, /: B\w{3}-\w{4}$/)
  // A word for a booking signs nobody in, on no page.
  const first = await write('962791000031', text), shown = await browser().go(first.link!); assert.match(shown.text, /where you are booking/); assert.doesNotMatch(shown.text, /Sign in on this device/)
  assert.equal((await b.go('/login/whatsapp', { code: digits(shown.text), next: '/' })).status, 400)
  const back = await b.go(first.link!); assert.match(back.to, new RegExp(`^/b/guests\\?sport=padel&court=${c.court.id}&date=${tomorrow()}&start=1080&minutes=60.*&last=1`)); assert.equal(await b.user(), undefined)
  const form = await b.go(`${back.to}&form=1`); assert.match(form.text, /name="as" value="known"/); assert.match(form.text, /We bring balls/)
  assert.match((await b.go('/book', f({ as: 'known', name: '', phone: '' }))).to, /^\/r\//); assert.equal(await count(), 1)
  const row = (await db.one(`select customer_name, customer_phone from bookings where court_id=$1`, [c.court.id]))!; assert.deepEqual([row.customer_name, row.customer_phone], ['Guest', '+962791000031'])
  // Another number than the one they typed is refused, and so is a guess. The code of the right one works.
  const d = browser(), t2 = message((await d.go('/book', f({ start: '1200', phone: '0791000032' }))).text), bad = digits((await browser().go((await write('962791000033', t2)).link!)).text)
  const no = await d.go('/book', f({ start: '1200', phone: '0791000032', code: bad })); assert.equal(no.status, 400); assert.match(no.text, /another number/); assert.match(no.text, /wa\.me/)
  const good = digits((await browser().go((await write('962791000032', t2)).link!)).text); assert.match((await d.go('/book', f({ start: '1200', phone: '0791000032', code: good }))).to, /^\/r\//)
  // On another device whoever booked shows it the same way.
  const e = browser(), page = (await db.one(`select id, guest_token from bookings where customer_phone='+962791000032'`))! as any, url = B.pageOf(page), mine = await e.go(`${url}/mine`, {}), proof = await write('962791000032', message(mine.text)); assert.equal((await e.go(proof.link!)).to, url)
  await e.go(`${url}/mine`, {}); assert.match((await e.go(url)).text, /\/cancel/); assert.doesNotMatch((await browser().go(url)).text, /\/cancel/)
  const stranger = browser(), theirs = await write('962791000034', message((await stranger.go(`${url}/mine`, {})).text)); await stranger.go(theirs.link!); assert.match((await stranger.go(`${url}/mine`, {})).text, /wa\.me/)
  await P.setSwitch(db, 'guests', false)
  assert.match((await browser().go('/book', f({ start: '1320', phone: '0791000035' }))).to, /^\/r\//, 'switched off, nobody is asked')
})

test('the admin turns it on, only once WhatsApp works both ways', async () => {
  const boss = await person(db, 'Boss', { is_admin: true }), b = browser(); b.jar.set('__Host-admin', (await adminCookie(db, boss)).split('=')[1]!)
  await db.all(`delete from settings where key like 'proof_%'`)
  const press = (on: string) => b.go('/admin/messages/proof', { which: 'signIn', on })
  await press('1'); assert.equal((await P.switches(db, '111')).signIn, false)
  assert.equal(await learnNumber(db, account, (async () => Response.json({ display_phone_number: '+1 555-000', id: '111' })) as unknown as typeof fetch), '1555000')
  await assert.rejects(learnNumber(db, account, (async () => Response.json({ error: { code: 100, message: 'Unsupported get request' } }, { status: 400 })) as unknown as typeof fetch), /100 Unsupported/)
  await press('1'); assert.equal((await P.switches(db, '111')).signIn, false, 'nobody has written yet')
  await write('962791000041', 'hello'); await press('1'); assert.equal((await P.switches(db, '111')).signIn, true)
  assert.match((await b.go('/admin/messages')).text, /Turn off/)
  const c = await liveVenue(db, 'notboss'), other = browser(); other.jar.set('session', await U.startSession(db, c.staff.id)); await other.go('/admin/messages/proof', { which: 'signIn', on: '0' }); assert.equal((await P.switches(db, '111')).signIn, true)
  // With another number at WhatsApp, what we knew of the last one says nothing.
  assert.deepEqual([(await P.switches(db, '999')).number, (await P.switches(db, '999')).heard], [undefined, false])
})

test('what comes in is only believed with WhatsApp\'s signature, and the pretend phone is not there online', async () => {
  const text = message((await browser().go('/login')).text), raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '111' }, messages: [{ type: 'text', id: 'forged', from: '962791000051', text: { body: text } }] } }] }] })
  assert.equal((await app.request(`${BASE}/whatsapp`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'wrong').update(raw).digest('hex')}` } })).status, 401)
  assert.equal(await db.one(`select 1 from proofs where wamid='forged'`), undefined)
  assert.equal((await browser().go('/login/practice?text=x')).status, 404)
  const dev = make({ env: 'dev', signIn: 'demo', samples: true, whatsapp: undefined, messages: undefined, waPractice: true }), b = browser(dev), page = await b.go('/login'), to = /\/login\/practice\?text=[^"]+/.exec(page.text)![0].replaceAll('&amp;', '&')
  const shown = await b.go(to), msg = /name="text" value="([^"]+)"/.exec(shown.text)![1]!, answered = await b.go('/login/practice', { text: msg, phone: '0791000052' }); await b.go(/\/login\/whatsapp\/[\w-]{32}/.exec(answered.text)![0]); assert.equal((await b.user())!.phone, '+962791000052')
})
