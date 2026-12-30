import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { deleteAccount } from '../src/core/account.ts'
import * as N from '../src/core/alerts.ts'
import { at, sha256 } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as M from '../src/core/messages.ts'
import { runReminders, type Sender } from '../src/core/reminders.ts'
import * as R from '../src/core/regulars.ts'
import { startSession } from '../src/core/users.ts'
import * as V from '../src/core/venues.ts'
import { handIn, subscribe, whatsapp, type Account } from '../src/core/whatsapp.ts'
import { buildApp } from '../src/server.ts'
import { readSettings } from '../src/settings.ts'
import { closed } from '../environments/cloudflare/closed.ts'
import { letters, placeName, safeName, templates } from '../src/web/messages.tsx'
import { remindText } from '../src/web/link.tsx'
import { TZ, adminCookie, code, freshDb, liveVenue as newVenue, person, tomorrow } from './helpers.ts'

const BASE = 'https://p.example', D = tomorrow(), write = letters(BASE), LIMITS = { month: 1000 }
const account: Account = { token: 'T', phoneId: '111', accountId: '222', appSecret: 'S', verify: 'V', month: 1000 }
let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())
/** Its manager has proven their number, without which the venue's news stays in the app. */
const liveVenue: typeof newVenue = async (...a) => { const c = await newVenue(...a); await db.all(`update users set phone_checked_at=now() where id=$1`, [c.staff.id]); return c }
type Club = Awaited<ReturnType<typeof liveVenue>>
let n = 0
const guest = (name = 'Omar', lang = 'en') => ({ guest: true as const, name, phone: `+96279${String(++n).padStart(7, '0')}`, lang })
const ask = (c: Club, by: any, start_min = 1200, more = {}) => B.book(db, by, { court_id: c.court.id, date: D, start_min, minutes: 60, source: 'web', ...more })
const box = (answer: () => M.Sent = () => ({ ok: true, id: `w${++n}` })) => { const sent: { to: string; l: M.Letter; id: number }[] = []; return { sent, post: { live: true, send: async (to: string, l: M.Letter, id: number) => { sent.push({ to, l, id }); return answer() } } as M.Post } }
/** Everything that is queued goes out now, for one venue at a time, so the tests stay out of each other's way. */
const run = async (c: Club, post: M.Post | undefined, limits = LIMITS) => { await db.all(`update messages set send_after=now() - interval '1 second' where state='queued' and venue_id=$1`, [c.venue.id]); await M.sendMessages(db, post, write, limits) }
const said = (s: { l: M.Letter }[]) => s.map((k) => k.l.template.replace(/^booking_|_v\d+$/g, '')).sort()
const states = async (c: Club) => (await db.all(`select event, state, reason from messages where venue_id=$1 order by id`, [c.venue.id])).map((r) => [r.event, r.state, ...(r.state === 'joined' ? [] : [r.reason])].filter(Boolean).join(' '))
const tell = async (id: number) => (await B.getBooking(db, id))!.tell

test('a booking tells both sides, in their own language and with a page to open', async () => {
  const c = await liveVenue(db, 'wa1'), { sent, post } = box(), who = guest('سامي', 'ar'), b = await (async () => { await db.all(`update venues set guest_auto=true where id=$1`, [c.venue.id]); return ask(c, who) })()
  await M.sendMessages(db, post, write, LIMITS); assert.deepEqual(said(sent), ['booked'], 'who booked hears it at once, and the venue a few seconds later')
  await run(c, post); await run(c, post)
  assert.deepEqual(said(sent), ['booked', 'v_booked'])
  const [mine, theirs] = [sent.find((s) => s.to === who.phone)!, sent.find((s) => s.to === c.staff.phone)!]
  assert.match(mine.l.body, /^مرحباً سامي، تأكد حجزك في Club wa1/); assert.equal(`/${mine.l.path}`, B.pageOf(b)); assert.doesNotMatch(mine.l.body, new RegExp(b.guest_token!), 'the private link stays private')
  assert.match(theirs.l.body, /^New booking at Club wa1: سامي/); assert.equal(theirs.l.path, `manage/wa1/bookings/${b.id}`)
  await B.cancelGuest(db, b.guest_token!); sent.length = 0; await run(c, post)
  assert.deepEqual(said(sent), ['own_off', 'v_freed'])
})

test('accepted, declined, moved and cancelled by the venue; what went out needs nobody to send it', async () => {
  const c = await liveVenue(db, 'wa2', false), { sent, post } = box(), yes = await ask(c, guest()), no = await ask(c, guest(), 1260)
  await run(c, post); assert.deepEqual(said(sent.splice(0)), ['v_request', 'v_request'])
  await B.updateByVenue(db, c.staff, yes.id, 'confirm'); await B.updateByVenue(db, c.staff, no.id, 'decline')
  assert.deepEqual([await tell(yes.id), await tell(no.id)], ['yes', 'no'], 'until it is out, the venue can send it')
  await run(c, post)
  assert.deepEqual([said(sent.splice(0)), await tell(yes.id), await tell(no.id)], [['booked', 'no'], null, null])
  // Dragged twice: one message, with the last time.
  for (const start_min of [1080, 1140]) await B.moveBooking(db, c.staff, yes.id, { court_id: c.court.id, date: D, start_min, minutes: 60 })
  await run(c, post); assert.equal(sent.length, 1); assert.match(sent[0]!.l.body, /The new time is .*7:00.* You can see or cancel your booking below/); assert.equal(`/${sent[0]!.l.path}`, B.pageOf(yes)); sent.length = 0
  // Longer, so it costs more: both prices, once each.
  await B.moveBooking(db, c.staff, yes.id, { court_id: c.court.id, date: D, start_min: 1200, minutes: 90 }); await run(c, post)
  assert.match(sent[0]!.l.body, /It now costs JOD.\d+ instead of JOD.\d+\./); assert.equal(sent[0]!.l.body.match(/JOD/g)!.length, 2); sent.length = 0
  await B.updateByVenue(db, c.staff, yes.id, 'cancel'); await run(c, post)
  assert.deepEqual(said(sent), ['off']); assert.equal(sent[0]!.l.path, 'b/wa2')
})

test('a request nobody answered: both sides hear it, in the app too, and only once', async () => {
  const c = await liveVenue(db, 'wa3', false), { sent, post } = box(), sara = await person(db, 'Sara'), b = await ask(c, sara), g = await ask(c, guest(), 1260)
  await run(c, post); sent.length = 0
  await db.all(`update bookings set expires_at=now() - interval '1 minute' where id in ($1,$2)`, [b.id, g.id])
  await Promise.all([M.tellLate(db), M.tellLate(db)]); await M.tellLate(db)
  assert.deepEqual((await N.listAlerts(db, sara)).map((a) => a.kind), ['book_late'])
  assert.deepEqual((await N.listAlerts(db, c.staff)).map((a) => a.kind).filter((k) => k === 'ran_out').length, 2)
  assert.equal(await tell(g.id), 'no'); await run(c, post)
  assert.deepEqual(said(sent), ['late', 'late', 'v_late', 'v_late']); assert.equal(await tell(g.id), null)
})

test('people with alerts on their phone get those, and STOP is respected until START', async () => {
  const c = await liveVenue(db, 'wa4'), { sent, post } = box(), lina = await person(db, 'Lina'), who = await person(db, 'Quiet')
  for (const u of [lina, c.staff]) await db.all(`insert into push_devices (endpoint,user_id,p256dh,auth) values ($1,$2,'a','b')`, [`https://push.example/${u.id}`, u.id])
  await M.wrote(db, who.phone.slice(1), ' إيقاف '); await M.wrote(db, lina.phone.slice(1), 'please stop calling')
  await ask(c, lina); await ask(c, who, 1260); await run(c, post)
  assert.equal(sent.length, 0)
  assert.deepEqual((await states(c)).sort(), ['booked dropped has_alerts', 'booked dropped stopped', 'v_booked dropped has_alerts', 'v_booked dropped has_alerts'])
  // Another manager can get the news instead, and nobody who isn't one.
  const desk = await person(db, 'Desk'); await db.all(`update users set phone_checked_at=now() where id=$1`, [desk.id]); assert.equal(await code(M.setNews(db, c.staff, c.venue, { on: true, to: desk.id })), 'err_not_found')
  await db.all(`insert into venue_staff values ($1,$2)`, [c.venue.id, desk.id]); await M.setNews(db, c.staff, c.venue, { on: true, to: desk.id }); await M.wrote(db, who.phone.slice(1), 'START')
  await ask(c, who, 1080); await run(c, post)
  assert.deepEqual(sent.map((s) => s.to).sort(), [desk.phone, who.phone].sort())
  assert.equal(await code(M.setNews(db, who, c.venue, { on: false })), 'err_not_staff')
  await db.all(`delete from venue_staff where user_id=$1`, [desk.id]); sent.length = 0; await db.all(`delete from push_devices where user_id=$1`, [c.staff.id]); await ask(c, await person(db), 1320); await run(c, post); assert.ok(sent.some((s) => s.to === c.staff.phone) && sent.every((s) => s.to !== desk.phone), 'whoever left hears nothing more')
  await M.setNews(db, c.staff, c.venue, { on: false }); sent.length = 0; await ask(c, who, 1140); await run(c, post); assert.deepEqual(said(sent), ['booked'])
})

test('the venue\'s news goes only to a manager who has proven their number', async () => {
  const c = await liveVenue(db, 'wa3p'), { sent, post } = box(), typed = await person(db, 'Typed'), staff = () => sent.splice(0).filter((s) => s.l.template.startsWith('booking_v_')).map((s) => s.to)
  await db.all(`insert into venue_staff values ($1,$2)`, [c.venue.id, typed.id]); await db.all(`update users set phone_checked_at=case when id=$1 then null else now() end where id in ($1,$2)`, [typed.id, c.staff.id]); await db.all(`update venues set wa_user=$2 where id=$1`, [c.venue.id, typed.id])
  await ask(c, guest()); await run(c, post); assert.deepEqual(staff(), [c.staff.phone], 'the one who has, although the other was chosen')
  await db.all(`update users set phone_checked_at=null where id=$1`, [c.staff.id])
  await ask(c, guest(), 1260); await run(c, post); assert.deepEqual(staff(), []); assert.ok((await states(c)).some((s) => /^v_\w+ dropped unproven$/.test(s)))
  await db.all(`update users set phone='+962790000099', phone_checked_at=now() where id=$1`, [c.staff.id]); await db.all(`update venues set is_sample=true where id=$1`, [c.venue.id])
  await ask(c, guest(), 1320); await run(c, post); assert.deepEqual(staff(), [], 'a made-up number of a sample venue')
})

test('courts booked in one go and a weekly group make one message, and a slip of the venue makes none', async () => {
  const c = await liveVenue(db, 'wa5'), { sent, post } = box(), u = await person(db, 'Two')
  await V.saveCourt(db, c.staff, c.venue.id, { name: 'Court 2', sport: 'padel', open: '16:00', close: '01:00', price: '20' })
  const two = (await V.courts(db, c.venue.id)).find((k) => k.name === 'Court 2')!
  await ask(c, u, 1200, { also: [{ court_id: two.id, start_min: 1200 }] }); await run(c, post)
  assert.deepEqual(said(sent), ['booked', 'v_booked']); assert.match(sent.find((s) => s.to === u.phone)!.l.body, /Court 1, Court 2/); sent.length = 0
  await B.addByVenue(db, c.staff, c.venue, { court_id: two.id, date: D, start_min: 1080, minutes: 60, name: 'Group', phone: '0791110001', weeks: 4 })
  const first = (await db.one(`select id from bookings where customer_name='Group' order by lower(during) limit 1`))!.id
  await B.updateByVenue(db, c.staff, first, 'cancel'); await run(c, post); assert.equal(sent.length, 0, 'typed in and taken out again')
  await db.all(`update bookings set created_at=now() - interval '1 day' where customer_name='Group'`)
  const g = (await R.regulars(db, c.staff, c.venue)).find((r) => r.name === 'Group')!, k = g.coming[0]!
  for (const m of g.coming) await B.moveBooking(db, c.staff, m.id, { court_id: two.id, date: m.day, start_min: 1140, minutes: 60 }, new Date(), true)
  await run(c, post); assert.deepEqual(said(sent), ['weekly_moved']); assert.equal(sent[0]!.l.path, undefined); sent.length = 0
  await B.updateByVenue(db, c.staff, k.id, 'cancel_series'); await run(c, post); assert.deepEqual(said(sent), ['weekly_off'])
})

test('what does not arrive goes back to the venue and is not counted; trouble at WhatsApp is tried again', async () => {
  const c = await liveVenue(db, 'wa6', false), b = await ask(c, guest()), used = () => M.used(db)
  await run(c, box().post); await B.updateByVenue(db, c.staff, b.id, 'confirm')
  const before = await used(), busy = box(() => ({ ok: false, again: true, reason: '130429' }))
  await run(c, busy.post); assert.deepEqual([(await states(c)).at(-1), await used()], ['booked queued 130429', before])
  const { sent, post } = box(); await run(c, post); assert.deepEqual([await tell(b.id), await used()], [null, before + 1])
  await M.heard(db, sent[0]!.id, 'delivered'); await M.heard(db, sent[0]!.id, 'sent'); assert.equal((await states(c)).at(-1), 'booked delivered')
  await B.updateByVenue(db, c.staff, b.id, 'cancel'); sent.length = 0; await run(c, post); assert.equal(await tell(b.id), null)
  await M.heard(db, sent[0]!.id, 'failed', '131026'); await M.heard(db, sent[0]!.id, 'failed', '131026')
  assert.deepEqual([await tell(b.id), await used()], ['off', before + 1])
  // Sent by hand before the queue got to it.
  const d = await ask(c, guest(), 1260); await run(c, post); await B.updateByVenue(db, c.staff, d.id, 'decline'); await B.tellGuest(db, c.staff, d.id); sent.length = 0; await run(c, post); assert.equal(sent.length, 0)
})

test('the month has a limit, one venue has a share of it, and practice sends and counts nothing', async () => {
  const c = await liveVenue(db, 'wa7'), { sent, post } = box(), used = await M.used(db)
  await ask(c, await person(db)); await run(c, post, { month: used + 1 })
  assert.deepEqual([sent.length, await M.used(db)], [1, used + 1])
  const d = await liveVenue(db, 'wa8'); await db.all(`update settings set value='0' where key like 'messages:%'`); sent.length = 0
  for (const s of [1080, 1140, 1200]) await ask(d, await person(db), s)
  await run(d, post, { month: 10 }); assert.equal(sent.length, 3); assert.ok((await states(d)).includes('booked dropped venue_full'))
  const h = await liveVenue(db, 'wa17'), m = new Date().toISOString().slice(0, 7), fill = (k: number) => db.all(`insert into messages (event, dest, venue_id, bundle, state, month, send_after) select 'booked','customer',$1,'y','sent',$2,now() from generate_series(1,$3::int)`, [h.venue.id, m, k])
  await fill(998); sent.length = 0; await ask(h, await person(db), 1080); await run(h, post, { month: 100_000 }); assert.equal(sent.length, 2, 'up to a thousand')
  await ask(h, await person(db), 1140); await run(h, post, { month: 100_000 }); assert.equal(sent.length, 2, 'and no more, however large the whole is')
  const e = await liveVenue(db, 'wa9'), was = await M.used(db); await ask(e, await person(db)); await run(e, M.practicePost)
  assert.deepEqual([await states(e), await M.used(db)], [['v_booked practice', 'booked practice'], was])
  const f = await liveVenue(db, 'wa10', false), q = await ask(f, guest()); await run(f, undefined); await B.updateByVenue(db, f.staff, q.id, 'confirm'); await run(f, M.practicePost)
  assert.equal(await tell(q.id), 'yes', 'practice reaches nobody, so the venue still sends it')
  const g = await liveVenue(db, 'wa11'), some = box(), p = await person(db); await ask(g, p); await run(g, { ...some.post, only: [p.phone] }); assert.deepEqual(some.sent.map((s) => s.to), [p.phone])
})

test('a reminder goes the same way, and back to the venue when it can not', async () => {
  const c = await liveVenue(db, 'wa12'), { sent, post } = box(), T = at(D, 1081, TZ); await V.setReminders(db, c.staff, c.venue, { on: true, hours: 2 }); await db.all(`update settings set value='0' where key like 'messages:%'`)
  const b = await ask(c, await person(db, 'Rami')), s = (month: number): Sender => ({ live: true, send: async (_t, _x, a) => ({ ok: await M.sendReminder(db, post, write, { month }, a.b, a.lang) }) })
  await db.all(`update bookings set created_at=now() - interval '2 days' where id=$1`, [b.id])
  await runReminders(db, s(1000), remindText(BASE), T); await runReminders(db, s(1000), remindText(BASE), T)
  assert.deepEqual([said(sent), (await B.getBooking(db, b.id))!.reminded_how], [['remind'], 'message'])
  await M.heard(db, sent[0]!.id, 'failed', '131026', T); assert.equal((await B.toRemind(db, c.staff, c.venue, T)).length, 1)
  const d = await ask(c, await person(db), 1260), T2 = at(D, 1141, TZ); await db.all(`update bookings set created_at=now() - interval '2 days' where id=$1`, [d.id])
  await runReminders(db, s(0), remindText(BASE), T2); assert.equal(sent.length, 1); assert.equal((await B.getBooking(db, d.id))!.reminded_at, null)
})

test('a name can not carry a link, a number or an advert, and leaving takes everything along', async () => {
  assert.equal(safeName('Win now www.bad.example http://x.co 0791234567'), 'Win now'); assert.equal(safeName('محمد  بن\nعلي'), 'محمد بن علي'); assert.equal(safeName("O'Neil Jr."), "O'Neil Jr."); assert.equal(safeName('bad.com'), ''); assert.ok(safeName('a b '.repeat(40)).length <= 30)
  for (const s of ['evil.\u2060com', 'evil.\u200bcom', 'evil .com', 'evil\u3002com', 'evil.(com', 'x4.co', 'e\u00advil.com']) assert.doesNotMatch(safeName(s), /\.\S/, s)
  assert.equal(safeName('Sami 079 000 1111'), 'Sami'); assert.equal(safeName('Sami ٠٧٩ ٠٠٠ ١١١١'), 'Sami'); assert.equal(safeName('Team 2'), 'Team 2')
  assert.equal(placeName('Win at evil\u3002com'), 'Win at evil com')
  assert.equal(placeName('Win at http://evil.example/x call 0790000000'), 'Win at call'); assert.equal(placeName('Win at evil.\u200bexample/x +962 (79) 000-0000'), 'Win at evil example/x'); assert.equal(placeName('100 Sports Club (St. George) & Sons 5/7'), '100 Sports Club (St. George) & Sons 5/7')
  const c = await liveVenue(db, 'wa13'), u = await person(db, 'Gone'), { post } = box(); await ask(c, u); await run(c, post); await M.wrote(db, u.phone, 'STOP'); await deleteAccount(db, u)
  const again = box(); await ask(c, { guest: true, name: 'Back', phone: u.phone, lang: 'en' }, 1320); await run(c, again.post); assert.ok(again.sent.every((s) => s.to !== u.phone), 'a STOP outlives the account')
  assert.equal((await db.one(`select count(*)::int n from messages where phone=$1 or body like '%Gone%'`, [u.phone]))!.n, 0)
})

test('the last word counts, whatever order it comes in, and a manager gets no more than fifty a day', async () => {
  const p = '+962790008888', T = Date.now() - 100_000, at = (s: number) => new Date(T + s * 1000), stopped = async () => (await db.one(`select stopped from message_stops where phone_hash=$1`, [sha256(p)]))?.stopped
  for (const w of ['stop the booking', 'cancel my booking', 'الغاء الحجز', 'please', '']) await M.wrote(db, p, w, at(0))
  assert.equal(await stopped(), undefined)
  await M.wrote(db, p, 'START', at(1)); await M.wrote(db, p, 'STOP please!', at(2)); await M.wrote(db, p, 'START', at(1)); assert.equal(await stopped(), true)
  await M.wrote(db, p, 'start', at(3)); await M.wrote(db, p, 'STOP', at(2)); assert.equal(await stopped(), false)
  await M.wrote(db, p, 'من فضلك أوقف الرسائل', at(4)); assert.equal(await stopped(), true)
  const c = await liveVenue(db, 'wa16'), { post } = box(); await db.all(`insert into messages (event, dest, venue_id, bundle, state, phone, send_after) select 'v_booked','venue',$1,'x','sent',$2,now() from generate_series(1,50)`, [c.venue.id, c.staff.phone])
  await ask(c, guest()); await run(c, post); assert.ok((await states(c)).includes('v_request dropped many'))
})

test('the texts fit what WhatsApp accepts, and only the missing ones are handed in', async () => {
  const list = templates(BASE), calls: any[] = []
  for (const t of list) {
    assert.match(t.name, /^[a-z0-9_]+$/); assert.ok(t.footer.length <= 60, t.footer); assert.ok(t.body.length <= 1024); assert.ok(!t.button || t.button.text.length <= 25)
    assert.doesNotMatch(t.body, /^\s*\{\{|\}\}[\s.!؟]*$/, `${t.name} ${t.language}`); assert.doesNotMatch(t.body, /(?<!\{)\{\w\}/)
    assert.deepEqual([...t.body.matchAll(/\{\{(\d)\}\}/g)].map((m) => Number(m[1])), t.examples.map((_, i) => i + 1)); assert.ok(t.examples.length > 2 && t.examples.every(Boolean))
  }
  const f = (async (url: string, i: RequestInit) => { calls.push([i.method, url, i.body && JSON.parse(String(i.body))]); return Response.json(i.method === 'GET' ? { data: list.slice(1).map((t) => ({ name: t.name, language: t.language, status: 'APPROVED', category: t === list[1] ? 'MARKETING' : 'UTILITY' })) } : { id: '1', status: 'PENDING' }) }) as typeof fetch
  const s = await handIn(db, account, list, f)
  assert.doesNotMatch(calls[0][1], /limit=/)
  assert.deepEqual([calls.length, s[`${list[0]!.name}/en`], s[`${list[1]!.name}/ar`]], [2, 'PENDING', 'APPROVED, MARKETING']); assert.equal(calls[1][2].category, 'UTILITY'); assert.equal(calls[1][2].components[2].buttons[0].url, `${BASE}/{{1}}`)
  const pages = (async (url: string) => Response.json(url.includes('after=c1') ? { data: list.slice(20).map((t) => ({ name: t.name, language: t.language, status: 'APPROVED' })) } : { data: list.slice(0, 20).map((t) => ({ name: t.name, language: t.language, status: 'APPROVED' })), paging: { next: 'x', cursors: { after: 'c1' } } })) as unknown as typeof fetch
  assert.deepEqual(new Set(Object.values(await handIn(db, account, list, pages))), new Set(['APPROVED']))
  await assert.rejects(handIn(db, account, list, (async () => Response.json({ error: { code: 100, message: 'Invalid parameter', error_subcode: 33, error_user_msg: 'Too many' } }, { status: 400 })) as unknown as typeof fetch), /100 Invalid parameter Too many \(33\)/)
})

test('our app signs itself up for what happens to messages, and says when WhatsApp refuses', async () => {
  const calls: unknown[][] = []
  const f = (async (url: string, i: RequestInit) => { calls.push([i.method!, url.replace(/^.*?v[\d.]+\//, ''), ...(i.body ? [JSON.parse(String(i.body))] : [])]); return Response.json(i.method === 'POST' ? { success: true } : { data: [{ whatsapp_business_api_data: { id: '1', name: 'Duelna' } }] }) }) as typeof fetch
  assert.deepEqual(await subscribe(account, BASE, f), ['Duelna'])
  assert.deepEqual(calls, [['POST', '222/subscribed_apps', { override_callback_uri: `${BASE}/whatsapp`, verify_token: 'V' }], ['GET', '222/subscribed_apps']])
  await assert.rejects(subscribe(account, BASE, (async () => Response.json({ error: { code: 200, message: 'Permissions error' } }, { status: 403 })) as unknown as typeof fetch), /200 Permissions error/)
})

test('what WhatsApp says about a mistake shows no key and no number, and a list that never ends is left', async () => {
  const says = (error: object, a = account) => whatsapp(a, (async () => Response.json({ error }, { status: 400 })) as unknown as typeof fetch).send('+1', { template: 'x', lang: 'en', params: [], body: '' }, 1).then((s) => (s.ok ? '' : s.reason))
  assert.equal(await says({ code: 190, message: 'Malformed access token EAAGm0PX4ZCpsBAKZBfwQ9d8s7f6g5h4j3k2' }), '190 Malformed access token …')
  assert.equal(await says({ code: 190, message: 'Malformed access token odd key' }, { ...account, token: 'odd key' }), '190 Malformed access token …')
  for (const n of ['+962790000001', '+962 79 000 0001', '(079) 000-0001', '٠٧٩ ٠٠٠ ٠٠٠١']) assert.equal(await says({ code: 131026, message: `no ${n} here` }), '131026 no … here', n)
  assert.equal(await says({ code: 131026, error_subcode: 2494010 }), '131026 (2494010)')
  let asked = 0
  const round = (async (url: string, i: RequestInit) => { if (i.method === 'GET' && ++asked > 60) throw new Error('never ends'); return Response.json(i.method === 'GET' ? { data: [], paging: { next: 'x', cursors: { after: 'same' } } } : { id: '1', status: 'PENDING' }) }) as typeof fetch
  await handIn(db, account, templates(BASE).slice(0, 1), round).catch(() => {}); assert.ok(asked <= 2, `the same page ${asked} times`)
  asked = 0; const long = (async () => { if (++asked > 60) throw new Error('never ends'); return Response.json({ data: [], paging: { next: 'x', cursors: { after: `c${asked}` } } }) }) as unknown as typeof fetch
  await assert.rejects(handIn(db, account, templates(BASE).slice(0, 1), long), /more than 20 pages/); assert.equal(asked, 20)
})

test('what we send to WhatsApp, and what we believe of what comes back', async () => {
  let body: any, reply = Response.json({ messages: [{ id: 'wamid.1' }] })
  const w = whatsapp(account, (async (_: string, i: RequestInit) => { body = JSON.parse(String(i.body)); return reply }) as typeof fetch), l = { template: 'x', lang: 'ar', params: ['a'], path: 'b/x', body: '' }
  assert.deepEqual(await w.send('+962790000001', l, 7), { ok: true, id: 'wamid.1' })
  assert.deepEqual([body.to, body.biz_opaque_callback_data, body.template.components[1]], ['962790000001', '7', { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'b/x' }] }])
  reply = Response.json({ error: { code: 131026, message: 'no +962790000001' } }, { status: 400 }); assert.deepEqual(await w.send('+1', l, 7), { ok: false, again: false, reason: '131026 no …' })

  const c = await liveVenue(db, 'wa14'), { sent, post } = box(); await ask(c, await person(db)); await run(c, post)
  const app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], whatsapp: account, messages: { live: true, month: 1000 } }), id = sent[0]!.id
  const raw = (phone: string) => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phone }, statuses: [{ id: 'z', status: 'read', biz_opaque_callback_data: String(id) }], messages: [{ type: 'text', from: '962790009999', text: { body: 'Stop' } }] } }] }] })
  const hook = (b: string, key = 'S') => app.request(`${BASE}/whatsapp`, { method: 'POST', body: b, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', key).update(b).digest('hex')}` } }), state = async () => (await db.one(`select state from messages where id=$1`, [id]))!.state
  assert.deepEqual([(await hook(raw('111'), 'wrong')).status, await state()], [401, 'sent']); assert.deepEqual([(await hook(raw('999'))).status, await state()], [200, 'sent'])
  assert.deepEqual([(await hook(raw('111'))).status, await state()], [200, 'read']); assert.ok(await db.one(`select 1 from message_stops where stopped and phone_hash=$1`, [sha256('+962790009999')]))
  for (const odd of ['null', 'x', '[]', '{"entry":[null,{"changes":[null,{"value":null},{"value":{"metadata":{"phone_number_id":"111"},"statuses":[null,1],"messages":{}}}]}]}']) assert.equal((await hook(odd)).status, 200, odd)
  const greet = async (v: string) => { const r = await app.request(`${BASE}/whatsapp?hub.mode=subscribe&hub.verify_token=${v}&hub.challenge=42`); return [r.status, await r.text()] }
  assert.deepEqual([await greet('V'), (await greet('no'))[0]], [[200, '42'], 403])
  assert.equal(closed(new Request(`${BASE}/whatsapp`, { method: 'POST' })), undefined)
  const off = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }); assert.equal((await off.request(`${BASE}/whatsapp`)).status, 404)
})

test('live takes the word, a full account, and numbers of our own outside production', () => {
  const site = { BASE_URL: BASE, DATABASE_URL: 'postgres://x', CONTACT: 'a@b.co', HOSTED_IN: 'Germany', ADMIN_APP_KEY: Buffer.alloc(32).toString('base64') }, wa = { WHATSAPP: 'live', WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '1', WHATSAPP_ACCOUNT_ID: '2', WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY: 'v' }
  assert.equal(readSettings({}).whatsapp, 'practice'); assert.equal(readSettings({ ...site, APP_ENV: 'test' }).whatsapp, 'practice'); assert.equal(readSettings({ ...site, APP_ENV: 'production' }).whatsapp, 'off')
  assert.equal((readSettings({ ...site, ...wa, APP_ENV: 'production' }).whatsapp as Account).month, 5000)
  const pasted = Object.fromEntries(Object.entries({ ...wa, WHATSAPP_ONLY: '+962790000000' }).map(([k, v]) => [k, ` ${v}\n`]))
  assert.deepEqual(readSettings({ ...site, ...pasted, APP_ENV: 'test' }).whatsapp, { token: 't', phoneId: '1', accountId: '2', appSecret: 's', verify: 'v', only: ['+962790000000'], month: 5000 })
  for (const [e, m] of [[wa, /dev environment/], [{ ...site, ...wa, APP_ENV: 'test' }, /WHATSAPP_ONLY is missing/], [{ ...site, WHATSAPP: 'live', APP_ENV: 'production' }, /WHATSAPP_TOKEN is missing/], [{ ...site, ...wa, WHATSAPP_TOKEN: ' ', APP_ENV: 'production' }, /WHATSAPP_TOKEN is missing/], [{ ...site, WHATSAPP: 'yes', APP_ENV: 'production' }, /can only be "live"/]] as const) assert.throws(() => readSettings(e), m)
})

test('the pages: the admin sees every message, a venue who hears it, a customer that it is coming', async () => {
  const c = await liveVenue(db, 'wa15'), boss = await person(db, 'Boss', { is_admin: true }), app = buildApp({ db, env: 'production', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], messages: { live: true, month: 5 } }), get = async (p: string, cookie: string) => (await app.request(BASE + p, { headers: { cookie } })).text(), staff = `session=${await startSession(db, c.staff.id)}`
  await db.all(`insert into settings values ($1,'4') on conflict (key) do update set value='4'`, [`messages:${new Date().toISOString().slice(0, 7)}`])
  const page = await get('/admin/messages', await adminCookie(db, boss)); assert.match(page, /4 of 5/); assert.match(page, /Hello /); assert.match(await get('/admin', await adminCookie(db, boss)), /4 of 5/)
  assert.doesNotMatch(await get('/admin/messages', staff), /WhatsApp messages/)
  assert.match(await get('/manage/wa15/setup?open=news', staff), /Booking news on WhatsApp/); assert.match(await get('/privacy', ''), /Reply STOP/)
  await app.request(`${BASE}/manage/wa15/news`, { method: 'POST', body: new URLSearchParams({ to: String(c.staff.id), on: '1' }), headers: { cookie: staff, origin: BASE } }); assert.equal((await V.getVenue(db, 'wa15')).wa_user, c.staff.id)
})

test('only whoever will get news on WhatsApp is promised it', async () => {
  const c = await liveVenue(db, 'wa19'), on = await person(db, 'Listed'), off = await person(db, 'Other'), page = async (only: string[] | undefined, user?: { id: number }) => {
    const app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], whatsapp: account, messages: { live: true, month: 1000, only } })
    return /sends news about this booking/.test(await (await app.request(`${BASE}/b/${c.venue.slug}?court=${c.court.id}&date=${D}&start=1200&minutes=60`, { headers: user ? { cookie: `session=${await startSession(db, user.id)}` } : {} })).text())
  }
  assert.deepEqual([await page(undefined), await page([on.phone]), await page([on.phone], off), await page([on.phone], on)], [true, false, false, true])
})
