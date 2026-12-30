import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import * as A from '../src/core/accounts.ts'
import { deleteAccount } from '../src/core/account.ts'
import { sha256, today, weekday } from '../src/core/base.ts'
import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import { setHourPrice } from '../src/core/empty.ts'
import * as L from '../src/core/loyalty.ts'
import * as P from '../src/core/passes.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person, tomorrow, TZ } from './helpers.ts'

const db = await freshDb(), at = await liveVenue(db), { staff, venue, court } = at, other = await liveVenue(db, 'other'), T = today(TZ), PIN = '246810'
const BASE = 'https://play.example', make = (env: 'test' | 'dev') => buildApp({ db, env, wallets: env === 'dev' ? 'practice' : undefined, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] }), app = make('test'), dev = make('dev')
const req = (path: string, cookie?: string, form?: Record<string, string>, on = app) => on.request(BASE + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form), headers: { ...(cookie && { cookie }), ...(form && { origin: BASE }) } })
const text = async (path: string, cookie?: string, on = app) => { const r = await req(path, cookie, undefined, on); assert.equal(r.status, 200, path); return r.text() }
after(() => db.close())
let slot = 0
/** Games that were played: each an hour in the past, straight into the table. Their times have microseconds, which a Date would cut off. */
const played = async (phone: string, n: number, o: { price?: number; status?: string; coach?: number; court?: number } = {}) => { const ids: number[] = []; for (let i = 0; i < n; i++) ids.push((await db.one(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,coach_id) values ($1,tstzrange(date_trunc('hour', now()) + interval '7 microseconds' - interval '100 days' + $2 * interval '1 hour', date_trunc('hour', now()) + interval '7 microseconds' - interval '100 days' + ($2 + 1) * interval '1 hour'),'booking',$3,'venue','Guest',$4,$5,$6) returning id`, [o.court ?? court.id, slot++, o.status ?? 'completed', phone, o.price ?? 20_000, o.coach ?? null]))!.id); return ids }
/** A card given long ago, so the games above count. */
const card = async (phone: string, name = 'Rami') => { const c = await L.giveCard(db, staff, venue, { phone, name }); await db.all(`update loyalty_cards set after_at='2000-01-01' where id=$1`, [c.id]); return c.id }
const of = async (phone: string) => (await L.cardOf(db, venue.id, phone))!

test('nobody gets a card before the venue has one, and only its own people set it up', async () => {
  assert.equal(await code(L.giveCard(db, staff, venue, { phone: '0791000001', name: 'Rami' })), 'err_loyalty_off')
  assert.equal(await code(L.saveRule(db, other.staff, venue, { goal: 5, minutes: 90 })), 'err_not_staff')
  await L.saveRule(db, staff, venue, { goal: 5, minutes: 90, look: 'green' })
  assert.equal(await code(L.giveCard(db, other.staff, venue, { phone: '0791000001', name: 'Rami' })), 'err_not_staff')
})
test('played games fill the card; a lesson, a missed game, a free one and another venue do not', async () => {
  const p = '+962791000001', trainer = (await db.one(`insert into coaches (venue_id,name,price_minor,pay_percent,token) values ($1,'Coach',10000,50,'coachtokencoachtokencoachtoken') returning id`, [venue.id]))!.id
  await card(p)
  await played(p, 2); await played(p, 1, { coach: trainer }); await played(p, 1, { status: 'no_show' }); await played(p, 1, { status: 'cancelled' }); await played(p, 1, { price: 0 }); await played(p, 3, { court: other.court.id })
  // A game that is still to come does not count.
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 960, minutes: 60, name: 'Rami', phone: p })
  const c = await of(p); assert.equal(c.played, 2); assert.equal(c.need, 2); assert.equal(c.free.length, 0)
})
test('a full card gives one free game, once, and the next round starts empty', async () => {
  const p = '+962791000001'
  await played(p, 2)
  await Promise.all([of(p), of(p), L.giveFree(db)])
  const c = await of(p); assert.equal(c.free.length, 1); assert.equal(c.played, 0); assert.equal(c.free[0]!.left, 1)
  assert.equal((await db.one(`select count(*)::int n from passes where gift and phone=$1`, [p]))!.n, 1)
  // It is no sale: no income, and it does not stand among the packages.
  assert.equal((await P.holders(db, staff, venue)).live.length, 0)
  assert.equal((await A.month(db, staff, venue, T.slice(0, 7))).income, 0)
})
test('the free game pays for a court, comes back when that is called off, and does not fill the card itself', async () => {
  const p = '+962791000001', id = (await db.one(`select id from bookings where customer_phone=$1 and lower(during) > now()`, [p]))!.id, get = async () => (await B.getBooking(db, id))!
  const offer = await P.offers(db, await get()); assert.equal(offer.pack!.gift, true)
  await P.usePass(db, staff, id, offer.pack!.id)
  assert.equal((await get()).paid_minor, (await get()).price_minor); assert.equal((await of(p)).free.length, 0)
  assert.equal((await A.month(db, staff, venue, T.slice(0, 7))).income, 0)
  await db.all(`update bookings set during=tstzrange(now() - interval '3 hours', now() - interval '2 hours'), status='completed' where id=$1`, [id])
  assert.equal((await of(p)).played, 0)
  await db.all(`update bookings set during=tstzrange(now() + interval '30 hours', now() + interval '31 hours'), status='confirmed' where id=$1`, [id])
  await B.updateByVenue(db, staff, id, 'cancel')
  assert.equal((await of(p)).free.length, 1)
})
test('a shorter way counts at once, a longer one from the next round', async () => {
  const p = '+962791000002'; await card(p, 'Sami'); await played(p, 2)
  await L.saveRule(db, staff, venue, { goal: 10, minutes: 90, look: 'green' }); assert.equal((await of(p)).need, 2)
  await L.saveRule(db, staff, venue, { goal: 3, minutes: 90, look: 'green' }); assert.equal((await of(p)).free.length, 1)
  await L.saveRule(db, staff, venue, { goal: 5, minutes: 90, look: 'green' }); assert.equal((await of(p)).goal, 3)
  await played(p, 2); const c = await of(p); assert.equal(c.free.length, 2); assert.equal(c.goal, 5)
})
test('a new card says nothing about games from before that day', async () => {
  const p = '+962791000003'; await played(p, 3)
  await L.giveCard(db, staff, venue, { phone: p, name: 'Dana' }); assert.equal((await of(p)).played, 0)
})
test('stopping gives no new cards and keeps the old ones going', async () => {
  await L.stopRule(db, staff, venue)
  assert.equal(await code(L.giveCard(db, staff, venue, { phone: '0791000009', name: 'New' })), 'err_loyalty_off')
  await played('+962791000001', 1); assert.equal((await of('+962791000001')).played, 1)
  await L.saveRule(db, staff, venue, { goal: 5, minutes: 90, look: 'green' })
})
test('the owner sets it up on the packages page and hands a card to a customer', async () => {
  const cookie = `session=${await startSession(db, staff.id)}`
  assert.match(await text('/manage/club/customers?packs=1', cookie), /id="loyalty"/)
  await req('/manage/club/loyalty', cookie, { goal: '8', minutes: '60', look: 'plum' })
  assert.deepEqual(await L.ruleOf(db, venue.id), { venue_id: venue.id, goal: 8, minutes: 60, look: 'plum', on: true })
  // A manager of another venue changes nothing here.
  await req('/manage/club/loyalty', `session=${await startSession(db, other.staff.id)}`, { goal: '3', minutes: '60' }); assert.equal((await L.ruleOf(db, venue.id))!.goal, 8)
  await req('/manage/club/loyalty', cookie, { goal: '5', minutes: '90', look: 'green' })
})
test('the page of a card needs its address, stays private, and shows wallets only where they are practised', async () => {
  const c = await of('+962791000001'), r = await req(`/card/${c.token}`), page = await r.text()
  assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('x-robots-tag')!, /noindex/)
  assert.match(page, /class="lypass/); assert.ok(!page.includes('Rami') && !page.includes('791000001')); assert.doesNotMatch(page, /Apple Wallet/)
  assert.equal((await req(`/card/${c.token}/wallet`)).status, 404)
  assert.match(await text(`/card/${c.token}`, undefined, dev), /Add to Apple Wallet/); await text(`/card/${c.token}/wallet?in=google`, undefined, dev)
  assert.equal((await req(`/card/${'x'.repeat(32)}`)).status, 404); assert.equal((await req(`/card/${c.code}`)).status, 404)
})
test('the front desk gives a card, scans it, and another desk or a stranger learns nothing', async () => {
  const desk = async (v: typeof at) => `desk=${await D.connectDesk(db, await D.makeDeskLink(db, v.staff, v.venue, PIN), PIN, 'Counter')}`, mine = await desk(at), theirs = await desk(other), date = tomorrow()
  await req('/desk/add', mine, { court: String(court.id), date, time: '20:00', minutes: '60', name: 'Huda', phone: '0791000005' })
  const id = (await db.one(`select id from bookings where customer_name='Huda'`))!.id
  assert.match(await text(`/desk/bookings/${id}`, mine), /Give a loyalty card/)
  await req(`/desk/bookings/${id}`, mine, { action: 'loyalty', date, stay: '1' })
  const c = await of('+962791000005'); assert.match(await text(`/desk/bookings/${id}`, mine), /Send on WhatsApp/)
  assert.equal((await req(`/desk/c/${c.code}`, mine)).headers.get('location'), `/desk?card=${c.code}`)
  assert.equal((await req(`/desk?q=${encodeURIComponent(`${BASE}/desk/c/${c.code}`)}`, mine)).headers.get('location'), `/desk?card=${c.code}`)
  // The page brings the script that reads a card with the camera.
  assert.match(await text('/desk', mine), /src="\/scan\.js"/); await text('/scan.js')
  assert.match(await text(`/desk?card=${c.code}`, mine), /class="ly-seen"[^]*Huda/)
  await L.saveRule(db, other.staff, other.venue, { goal: 5, minutes: 90 })
  assert.doesNotMatch(await text(`/desk?card=${c.code}`, theirs), /Huda/)
  const stranger = await text(`/desk/c/${c.code}`); assert.match(stranger, /front desk of/); assert.doesNotMatch(stranger, /Huda|791000005/)
})
test('a customer takes a card only with a number that is proven, and it goes with the account', async () => {
  const lina = await person(db, 'Lina'), cookie = `session=${await startSession(db, lina.id)}`
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 1320, minutes: 60, name: 'Lina', phone: lina.phone })
  await db.all(`update users set phone_checked_at=null where id=$1`, [lina.id])
  const to = async (who?: string) => (await req('/card', who, { venue: 'club' })).headers.get('location') ?? ''
  assert.doesNotMatch(await to(cookie), /^\/card\//); assert.doesNotMatch(await text('/me', cookie), /Get the loyalty card/)
  assert.doesNotMatch(await to(), /^\/card\//); assert.equal(await of(lina.phone), undefined)
  await db.all(`update users set phone_checked_at=now() where id=$1`, [lina.id])
  assert.match(await text('/me', cookie), /Get the loyalty card/)
  assert.match(await to(cookie), /^\/card\/[\w-]{32}$/)
  assert.match(await text('/me', cookie), /class="ly-mine"/)
  await deleteAccount(db, lina)
  assert.equal(await L.cardOf(db, venue.id, lina.phone), undefined)
})
test('somebody with a package and a free game uses the free one first', async () => {
  const p = '+962791000001', ten = await P.savePlan(db, staff, venue, { kind: 'package', name: 'Ten games', price_minor: 180_000, games: 10, minutes: 60, months: 1 })
  await P.sell(db, staff, venue, { plan: ten, name: 'Rami', phone: p, method: 'cash' })
  const { ids } = await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 1080, minutes: 60, name: 'Rami', phone: p })
  assert.equal((await P.offers(db, (await B.getBooking(db, ids[0]!))!)).pack!.gift, true)
  assert.equal((await of(p)).packs.length, 1)
})

test('the card knows the last visit, but nothing from before the day it was made', async () => {
  const p = '+962791000021', c = await L.giveCard(db, staff, venue, { phone: p, name: 'Omar' })
  assert.equal(c.last, undefined)
  await played(p, 1)
  await db.all(`update loyalty_cards set created_at=now() + interval '400 days' where id=$1`, [c.id])
  assert.equal((await of(p)).last, undefined)
  await db.all(`update loyalty_cards set created_at=now() - interval '400 days' where id=$1`, [c.id])
  const last = (await of(p)).last!
  assert.equal(+last.on, +(await db.one<{ s: Date }>(`select max(lower(during)) s from bookings where customer_phone=$1 and upper(during) <= now()`, [p]))!.s)
  assert.match(await text(`/card/${c.token}`), /Last visit/)
})
test('a lower price on a free hour stands on the card, unless they asked for no offers', async () => {
  const c = await of('+962791000021'), full = (await db.one<{ price_minor: number }>(`select price_minor from courts where id=$1`, [court.id]))!.price_minor, day = tomorrow()
  assert.equal(await L.offerFor(db, venue, c), undefined)
  await setHourPrice(db, staff, venue, { courts: [court.id], weekday: weekday(day), from: '16:00', to: '18:00', price_minor: Math.round(full * .75) })
  const o = (await L.offerFor(db, venue, c))!; assert.equal(o.day, day); assert.equal(o.percent, 25)
  assert.match(await text(`/card/${c.token}`), /25% off/)
  await db.all(`insert into no_offers (venue_id, phone) values ($1,$2)`, [venue.id, c.phone])
  assert.equal(await L.offerFor(db, venue, c), undefined)
})
test('My bookings shows the card to a browser that proved the number, and to nobody else', async () => {
  await db.all(`insert into known_phones (secret_hash, name, phone, expires_at) values ($1,'Omar','+962791000021', now() + interval '1 day')`, [sha256('a-proof')])
  assert.match(await text('/mine', 'known=a-proof'), /class="ly-mine"/); assert.doesNotMatch(await text('/mine'), /class="ly-mine"/)
})
test('the walk through the card is only on Dev and only with a sample venue', async () => {
  assert.equal((await req('/card/tour')).status, 404); assert.equal((await req('/card/tour', undefined, undefined, dev)).status, 404)
  await db.all(`update venues set is_sample=true where id=$1`, [other.venue.id])
  assert.match(await text('/card/tour', undefined, dev), /data-tour/); assert.equal((await req('/card/tour')).status, 404)
  await db.all(`update venues set is_sample=false where id=$1`, [other.venue.id])
})
