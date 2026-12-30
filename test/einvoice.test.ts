import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Db } from '../src/db.ts'
import { addByVenue, addPayment, lowerPrice, updateByVenue } from '../src/core/bookings.ts'
import * as E from '../src/core/einvoice.ts'
import * as J from '../src/core/jofotara.ts'
import type { Venue } from '../src/core/venues.ts'
import type { User } from '../src/core/base.ts'
import { startSession } from '../src/core/users.ts'
import { deleteAccount } from '../src/core/account.ts'
import { readSettings } from '../src/settings.ts'
import { buildApp } from '../src/server.ts'
import { code, freshDb, liveVenue, person } from './helpers.ts'

let db: Db
before(async () => { db = await freshDb() })
after(() => db.close())

/** A tax department that says what the test tells it to, and remembers what it was sent. */
function office(...answers: J.Answer[]) {
  const sent: { xml: string; keys: J.Keys }[] = []
  const send: J.Send = async (xml, keys) => { sent.push({ xml, keys }); return answers.shift() ?? { is: 'accepted', qr: `QR${sent.length}`, raw: {} } }
  return { tax: { live: true, send, key: randomBytes(32) } as E.Tax, sent }
}
const DETAILS = { taxpayer: 'sales', tax_number: '12345678', legal_name: 'Club & Sons', income_source: '991', rate: '16', client_id: 'client-1', secret: 'top-secret' }
let slot = 0
async function played(v: Venue, staff: User, court: number, o: { paid?: number; price?: number; name?: string } = {}) {
  const start = 960 + (slot++ % 9) * 60, day = new Date(Date.now() + Math.floor(slot / 9) * 86_400_000 + 86_400_000).toISOString().slice(0, 10)
  await addByVenue(db, staff, v, { court_id: court, date: day, start_min: start, minutes: 60, name: o.name ?? 'Sami', price_minor: o.price ?? 60_000 } as any)
  const id = (await db.one(`select max(id) id from bookings`))!.id as number
  if (o.paid) await addPayment(db, staff, id, o.paid, 'cash')
  return id
}
const docs = (booking: number) => db.all(`select kind, status, total_minor, type_name, attempts, uuid, number, xml, error, buyer_name from einvoices where booking_id=$1 order by id`, [booking])
const brief = async (booking: number) => (await docs(booking)).map((d) => `${d.kind} ${d.total_minor / 1000} ${d.status}`)
const later = () => db.all(`update payments set created_at=created_at - interval '1 hour'`).then(() => db.all(`update einvoice_accounts set started_at=started_at - interval '2 hours'`))
const value = (xml: string, tag: string) => new RegExp(`<cbc:${tag}[^>]*>([^<]*)<`).exec(xml)?.[1]

test('the invoice says what the tax guide asks for', () => {
  const seller: J.Seller = { taxpayer: 'sales', tax_number: '123', legal_name: 'A & B <x>', income_source: '9' }
  const doc: J.Doc = { kind: 'invoice', number: 'D1-000001', uuid: '00000000-0000-4000-8000-000000000001', counter: 1, issue_date: '2026-12-23', type_name: '012', item: 'Court', total_minor: 25_000, tax_rate: 16, buyer_name: null, buyer_tax_number: null }
  const sale = J.invoiceXml(seller, doc)
  assert.match(sale.split('\n')[1]!, /^<Invoice [^>]*>$/)
  assert.match(sale, /A &amp; B &lt;x&gt;/)
  assert.deepEqual(['TaxExclusiveAmount', 'TaxAmount', 'TaxInclusiveAmount', 'PayableAmount'].map((k) => value(sale, k)), ['21.551724', '3.448276', '25.000000', '25.000000'])
  const income = J.invoiceXml({ ...seller, taxpayer: 'income' }, { ...doc, type_name: '011', tax_rate: 0 })
  assert.ok(!income.includes('TaxTotal'))
  assert.equal(value(income, 'TaxExclusiveAmount'), '25.000000')
  const back = J.invoiceXml(seller, { ...doc, kind: 'return', number: 'D1-000002', reason: 'x', original: { number: 'D1-000001', uuid: doc.uuid, total_minor: 25_000 } })
  assert.match(back, />381</); assert.match(back, /<cbc:DocumentDescription>25.000000</); assert.match(back, /<cbc:InstructionNote>x</)
  // Version 1.5 of the guide: a return with sales tax has one tax amount for the whole document and details only on its line.
  const totals = back.slice(0, back.indexOf('<cac:InvoiceLine>'))
  assert.match(totals, /<cac:TaxTotal><cbc:TaxAmount currencyID="JO">3.448276<\/cbc:TaxAmount><\/cac:TaxTotal>/)
  assert.ok(!back.includes('PrepaidAmount') && !back.includes('<cbc:Note>'))
  assert.match(back, /<cac:TaxSubtotal><cbc:TaxableAmount/); assert.match(back, /<cbc:BaseQuantity unitCode="C62">1</)
  for (const rate of J.RATES) for (const total of [1, 999, 11_250, 33_333, 9_999_999]) { const s = J.split(total, rate); assert.equal(s.net + s.tax, total * 1000); assert.ok(Math.abs(s.tax - (s.net * rate) / 100) < 2) }
})

test('only a clear yes with a QR code counts as accepted', () => {
  const say = (status: number, body: unknown) => J.readAnswer(status, typeof body === 'string' ? body : JSON.stringify(body)).is
  assert.equal(say(200, { EINV_STATUS: 'SUBMITTED', EINV_QR: 'q' }), 'accepted')
  assert.equal(say(200, { EINV_STATUS: 'ALREADY_SUBMITTED', EINV_QR: 'q' }), 'accepted')
  assert.equal(say(200, { EINV_STATUS: 'NOT_SUBMITTED' }), 'refused')
  assert.equal(say(200, { EINV_STATUS: 'SUBMITTED' }), 'later')
  assert.equal(say(200, '<html>'), 'later')
  assert.equal(say(400, {}), 'refused'); assert.equal(say(403, ''), 'keys'); assert.equal(say(500, ''), 'later'); assert.equal(say(504, ''), 'later')
  const r = J.readAnswer(400, JSON.stringify({ EINV_RESULTS: { ERRORS: [{ EINV_CODE: 'X1', EINV_MESSAGE: 'Bad name' }] } }))
  assert.equal(r.is === 'refused' && r.detail, 'X1: Bad name')
})

test('the request carries the keys and the document, and a lost connection is not a no', async () => {
  let seen: any
  const ok = J.send((async (url: string, o: any) => { seen = { url, o }; return new Response(JSON.stringify({ EINV_STATUS: 'SUBMITTED', EINV_QR: 'q' })) }) as any)
  assert.equal((await ok('<x>ملعب</x>', { client_id: 'c', secret: 's' })).is, 'accepted')
  assert.equal(seen.url, J.ADDRESS); assert.equal(seen.o.headers['Client-Id'], 'c'); assert.equal(seen.o.headers['Secret-Key'], 's')
  assert.equal(Buffer.from(JSON.parse(seen.o.body).invoice, 'base64').toString('utf8'), '<x>ملعب</x>')
  assert.equal((await J.send((async () => { throw new TypeError('fetch failed') }) as any)('<x/>', { client_id: 'c', secret: 's' })).is, 'later')
})

test('one by hand first, then paid bookings invoice themselves and follow the price', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxone'), { tax, sent } = office()
  assert.equal(await code(E.setAutomatic(db, staff, venue, true)), 'err_tax_first')
  await E.connect(db, tax, staff, venue, DETAILS)
  assert.equal(await code(E.setAutomatic(db, staff, venue, true)), 'err_tax_first')
  const a = await played(venue, staff, court.id, { paid: 60_000 })
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'accepted')
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'nothing')
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.keys, { client_id: 'client-1', secret: 'top-secret' })
  assert.ok(!sent[0]!.xml.includes('Sami'), 'a name is not sent when nobody asked for it')
  await E.setAutomatic(db, staff, venue, true)

  const b = await played(venue, staff, court.id, { paid: 60_000 }), unpaid = await played(venue, staff, court.id, { paid: 20_000 })
  await E.runInvoices(db, tax)
  assert.deepEqual(await brief(b), [], 'a payment rests for a while first')
  await later(); await E.runInvoices(db, tax)
  assert.deepEqual(await brief(b), ['invoice 60 accepted'])
  assert.deepEqual(await brief(unpaid), [])

  // Sixty became ten, because she liked them.
  await lowerPrice(db, staff, b, 10_000); await E.runInvoices(db, tax)
  assert.deepEqual(await brief(b), ['invoice 60 accepted', 'return 60 accepted', 'invoice 10 accepted'])
  const [first, back] = await docs(b)
  assert.ok(back!.xml.includes(first!.uuid) && back!.xml.includes(first!.number))
  await lowerPrice(db, staff, b, 0); await E.runInvoices(db, tax); await E.runInvoices(db, tax)
  assert.deepEqual((await brief(b)).slice(3), ['return 10 accepted'], 'free means no new invoice')

  // Cancelled with the money given back.
  await updateByVenue(db, staff, a, 'cancel'); await E.runInvoices(db, tax)
  assert.deepEqual(await brief(a), ['invoice 60 accepted'], 'the venue still has the money')
  await addPayment(db, staff, a, -60_000, 'cash'); await later(); await E.runInvoices(db, tax); await E.runInvoices(db, tax)
  assert.deepEqual(await brief(a), ['invoice 60 accepted', 'return 60 accepted'])
  const all = await db.all(`select counter from einvoices where venue_id=$1 order by id`, [venue.id])
  assert.deepEqual(all.map((r) => r.counter), all.map((_, i) => i + 1), 'no gaps in the numbers')
})

test('a lost answer sends the very same document again', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxlost'), lost: J.Answer = { is: 'later', why: 'no_answer', detail: 'TimeoutError' }, { tax, sent } = office(lost, lost)
  await E.connect(db, tax, staff, venue, DETAILS)
  const a = await played(venue, staff, court.id, { paid: 60_000 })
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'later')
  await lowerPrice(db, staff, a, 30_000)
  await E.runInvoices(db, tax); assert.equal(sent.length, 1, 'not before its time')
  for (let i = 0; i < 2; i++) { await db.all(`update einvoices set next_try_at=now() where booking_id=$1 and status='waiting'`, [a]); await E.runInvoices(db, tax) }
  assert.equal(sent.length, 3)
  assert.equal(new Set(sent.map((s) => s.xml)).size, 1)
  assert.deepEqual(await brief(a), ['invoice 60 accepted'])
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'accepted')
  assert.deepEqual(await brief(a), ['invoice 60 accepted', 'return 60 accepted', 'invoice 30 accepted'])
})

test('a refused invoice says why, and goes again under the same number once fixed', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxno'), { tax, sent } = office({ is: 'refused', why: 'refused', detail: 'X: wrong name' })
  await E.connect(db, tax, staff, venue, DETAILS)
  const a = await played(venue, staff, court.id, { paid: 60_000 })
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'refused')
  assert.equal((await db.all(`select 1 from alerts where user_id=$1 and kind='tax'`, [staff.id])).length, 1)
  await E.connect(db, tax, staff, venue, { ...DETAILS, legal_name: 'Right Name', secret: '' })
  const id = (await E.overview(db, staff, venue)).invoices[0]!.id
  assert.equal(await E.tryAgain(db, tax, staff, venue, id), 'accepted')
  assert.equal(value(sent[1]!.xml, 'ID'), value(sent[0]!.xml, 'ID'))
  assert.ok(sent[1]!.xml.includes('Right Name')); assert.equal(sent[1]!.keys.secret, 'top-secret', 'an empty field keeps the saved key')
  // One that is refused for a booking that then becomes free is let go.
  const { tax: t2 } = office({ is: 'refused', why: 'refused', detail: '' }), b = await played(venue, staff, court.id, { paid: 60_000 })
  await E.invoiceBooking(db, { ...t2, key: tax.key }, staff, venue, b); await lowerPrice(db, staff, b, 0)
  const open = (await E.overview(db, staff, venue)).invoices.find((e) => e.status === 'refused')!
  await E.tryAgain(db, tax, staff, venue, open.id)
  assert.deepEqual(await brief(b), ['invoice 60 dropped'])
})

test('wrong keys stop everything until they are fixed', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxkeys'), { tax, sent } = office({ is: 'keys', why: 'keys', detail: 'HTTP 403' })
  await E.connect(db, tax, staff, venue, DETAILS)
  const a = await played(venue, staff, court.id, { paid: 60_000 }), b = await played(venue, staff, court.id, { paid: 60_000 })
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'keys')
  await E.invoiceBooking(db, tax, staff, venue, b); await db.all(`update einvoices set next_try_at=now() where venue_id=$1`, [venue.id]); await E.runInvoices(db, tax)
  assert.equal(sent.length, 1)
  await E.connect(db, tax, staff, venue, { ...DETAILS, secret: 'new-secret' }); await E.runInvoices(db, tax)
  assert.deepEqual([await brief(a), await brief(b)], [['invoice 60 accepted'], ['invoice 60 accepted']])
})

test('money owed needs a name, and a company can have its own name put on', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxowed'), { tax, sent } = office()
  await E.connect(db, tax, staff, venue, { ...DETAILS, taxpayer: 'income' })
  const a = await played(venue, staff, court.id, { name: 'Acme' })
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a), 'nothing')
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, a, { owed: true }), 'accepted')
  assert.match(sent[0]!.xml, /name="021"[\s\S]*Acme/)
  const b = await played(venue, staff, court.id, { paid: 60_000 })
  await E.invoiceBooking(db, tax, staff, venue, b)
  assert.equal(await code(E.invoiceBooking(db, tax, staff, venue, b, { buyer: { name: 'Zed Co', tax_number: 'abc' } })), 'err_tax_buyer')
  assert.equal(await E.invoiceBooking(db, tax, staff, venue, b, { buyer: { name: 'Zed Co', tax_number: '٧٧٧٧٧٧' } }), 'accepted')
  assert.deepEqual((await docs(b)).map((d) => [d.kind, d.buyer_name]), [['invoice', null], ['return', null], ['invoice', 'Zed Co']])
  assert.match(sent.at(-1)!.xml, /schemeID="TN">777777</)
})

test('keys are sealed, and what was accepted cannot be changed', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxsafe'), other = await person(db, 'Other'), { tax } = office()
  await E.connect(db, tax, staff, venue, DETAILS)
  const row = await db.one(`select * from einvoice_accounts where venue_id=$1`, [venue.id])
  assert.ok(!JSON.stringify(row).includes('top-secret'))
  assert.equal(E.unseal(tax.key!, venue.id, row!.secret_sealed), 'top-secret')
  assert.throws(() => E.unseal(tax.key!, venue.id + 1, row!.secret_sealed))
  assert.throws(() => E.unseal(randomBytes(32), venue.id, row!.secret_sealed))
  const a = await played(venue, staff, court.id, { paid: 60_000 }); await E.invoiceBooking(db, tax, staff, venue, a)
  await assert.rejects(db.all(`update einvoices set total_minor=1 where booking_id=$1`, [a]), /cannot be changed/)
  await assert.rejects(db.all(`delete from einvoices where booking_id=$1`, [a]), /cannot be changed/)
  // All handled at once, so none can fail while another is still waited for.
  for (const r of await Promise.all([E.overview(db, other, venue), E.connect(db, tax, other, venue, DETAILS), E.invoiceBooking(db, tax, other, venue, a), E.setAutomatic(db, other, venue, true), E.disconnect(db, other, venue), E.tryAgain(db, tax, other, venue, 1)].map(code))) assert.equal(r, 'err_not_staff')
  const { staff: s2, venue: v2 } = await liveVenue(db, 'taxother'); await E.connect(db, tax, s2, v2, DETAILS)
  assert.equal(await code(E.invoiceBooking(db, tax, s2, v2, a)), 'err_not_found', 'not another venue\'s booking')
  for (const bad of [{ tax_number: 'x' }, { legal_name: '' }, { income_source: '' }, { rate: '14' }, { taxpayer: '' }, { secret: 'a b' }]) assert.match(await code(E.connect(db, tax, staff, venue, { ...DETAILS, ...bad })), /^err_tax/)
  await E.disconnect(db, staff, venue)
  assert.equal((await db.one(`select secret_sealed s from einvoice_accounts where venue_id=$1`, [venue.id]))!.s, null)
  await deleteAccount(db, staff)
})

test('two presses at once make one invoice', async () => {
  const { staff, venue, court } = await liveVenue(db, 'taxtwice'), { tax } = office()
  await E.connect(db, tax, staff, venue, DETAILS)
  const a = await played(venue, staff, court.id, { paid: 60_000 })
  await Promise.all([1, 2, 3].map(() => E.invoiceBooking(db, tax, staff, venue, a)))
  assert.deepEqual(await brief(a), ['invoice 60 accepted'])
})

test('real invoices only leave the public site, and only when switched on by name', () => {
  const site = { APP_ENV: 'production', BASE_URL: 'https://play.example', DATABASE_URL: 'postgres://db/x', CONTACT: 'a@play.example', HOSTED_IN: 'Jordan', ADMIN_APP_KEY: randomBytes(32).toString('base64') }, on = { JOFOTARA: 'live', JOFOTARA_KEY: randomBytes(32).toString('base64') }
  assert.equal(readSettings({}).tax, 'practice'); assert.equal(readSettings({ ...site, APP_ENV: 'test' }).tax, 'practice'); assert.equal(readSettings(site).tax, 'off')
  assert.ok(typeof readSettings({ ...site, ...on }).tax === 'object')
  assert.throws(() => readSettings(on), /only works in production/); assert.throws(() => readSettings({ ...site, ...on, APP_ENV: 'test' }), /only works in production/)
  assert.throws(() => readSettings({ ...site, JOFOTARA: 'live' }), /JOFOTARA_KEY/); assert.throws(() => readSettings({ ...site, JOFOTARA: 'yes' }), /can only be/)
})

test('the pages, from connecting to the invoice a customer opens', async () => {
  const BASE = 'http://localhost:3000', app = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [], tax: E.practiceTax })
  const { staff, venue, court } = await liveVenue(db, 'taxweb'), session = `session=${await startSession(db, staff.id)}`
  const req = (path: string, form?: Record<string, string>, lang = 'en') => app.request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie: `${session}; lang=${lang}`, ...(form ? { origin: BASE } : {}) } })
  const url = '/manage/taxweb/invoices', { client_id: _c, secret: _s, ...details } = DETAILS
  const tax = '/manage/taxweb/setup'; assert.ok((await (await req('/manage/money?venue=taxweb')).text()).includes(`${tax}?open=tax#tax`)); assert.equal((await req(url)).headers.get('location'), `${tax}?open=tax`)
  await req('/manage/taxweb/settings', { tax: '16' })
  const start = await (await req(tax)).text()
  assert.match(start, /Practice mode/); assert.ok(!start.includes('name="secret"'), 'real keys are not asked for in practice')
  await req(`${url}/connect`, { ...details, secret: 'real-key' })
  assert.equal((await db.one(`select secret_sealed s from einvoice_accounts where venue_id=$1`, [venue.id]))!.s, null)
  const a = await played(venue, staff, court.id, { paid: 60_000 }), b = await played(venue, staff, court.id, { paid: 60_000 })
  await req(`${url}/send`, { booking: String(a) }); await req(`${url}/send`, { booking: String(a), buyer: '<b>Co</b>', buyer_number: '55555' })
  const waiting = async () => (await (await req(tax)).text()).includes(`name="booking" value="${b}"`)
  assert.equal(await waiting(), true); await req(`${url}/automatic`, { on: '1' }); assert.equal(await waiting(), false, 'automatic takes care of a fresh payment')
  for (const lang of ['en', 'ar']) {
    const html = await (await req(tax, undefined, lang)).text()
    assert.doesNotMatch(html, /undefined|NaN|\[object|>(tx|ti|err|t)_\w+</); assert.ok(!html.includes('<b>Co<'))
  }
  const token = (await db.one(`select token from einvoices where booking_id=$1 order by id desc limit 1`, [a]))!.token
  const open = await app.request(`${BASE}/invoice/${token}`), html = await open.text()
  assert.equal(open.status, 200); assert.match(open.headers.get('x-robots-tag')!, /noindex/); assert.match(html, /<svg/); assert.match(html, /not a real invoice/); assert.match(html, /JOD\s51\.72/); assert.match(html, /Club &amp; Sons/)
  assert.equal((await app.request(`${BASE}/invoice/nope`)).status, 404)
  assert.equal((await app.request(`${BASE}${tax}`)).status, 303)
  // One number for both: the tax in the prices is the tax on the invoices.
  const kept = async () => { const r = (await db.one(`select a.taxpayer, v.tax_percent::float8 p from einvoice_accounts a join venues v on v.id=a.venue_id where v.id=$1`, [venue.id]))!; return [r.taxpayer, r.p] }
  assert.deepEqual(await kept(), ['sales', 16]); await req('/manage/taxweb/settings', { tax: '0' }); assert.deepEqual(await kept(), ['income', 0])
  await req('/manage/taxweb/settings', { tax: '13' }); assert.deepEqual(await kept(), ['income', 0], 'a rate the tax department does not know changes nothing')
  const off = buildApp({ db, signIn: 'invite', samples: false, baseUrl: BASE, adminPhones: [] })
  assert.equal((await off.request(`${BASE}/invoice/${token}`)).status, 404, 'switched off, nothing shows')
})
