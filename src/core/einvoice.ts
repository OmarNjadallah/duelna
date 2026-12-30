/**
 * Tax invoices for a venue's bookings. The booking decides what the invoice should say, and this keeps the two the same:
 * a paid booking gets an invoice, and when its price changes or its money goes back, the invoice is returned and replaced.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { Db, Q, Row } from '../db.ts'
import { AppError, clip, localTime, secret, today, type User } from './base.ts'
import { record } from './history.ts'
import * as J from './jofotara.ts'
import { requireStaff, type Venue } from './venues.ts'

/** How this copy of the site sends. Without one, tax invoices are switched off. */
export interface Tax { live: boolean; send: J.Send; /** 32 bytes that seal the venues' secret keys. */ key?: Buffer }
export const practiceTax: Tax = { live: false, send: J.practice }

export interface Account extends J.Seller { venue_id: number; client_id: string | null; secret_sealed: string | null; connected: boolean; automatic: boolean; started_at: Date; last_number: number; problem: string | null }
export interface Invoice {
  id: number; venue_id: number; booking_id: number | null; kind: 'invoice' | 'return'; original_id: number | null; number: string; counter: number; uuid: string; type_name: string; issue_date: string
  item: string; reason: string | null; total_minor: number; tax_rate: number; buyer_name: string | null; buyer_tax_number: string | null; next_buyer: Buyer | null; xml: string
  status: 'waiting' | 'accepted' | 'refused' | 'dropped'; attempts: number; next_try_at: Date; error: string | null; error_detail: string | null; qr: string | null; accepted_at: Date | null; token: string; created_at: Date
}
export interface Buyer { name: string | null; tax_number: string | null }
const COLUMNS = `e.id, e.venue_id, e.booking_id, e.kind, e.original_id, e.number, e.counter, e.uuid, e.type_name, e.issue_date::text issue_date, e.item, e.reason, e.total_minor, e.tax_rate, e.buyer_name, e.buyer_tax_number,
  e.next_buyer, e.xml, e.status, e.attempts, e.next_try_at, e.error, e.error_detail, e.qr, e.accepted_at, e.token, e.created_at`

/** JoFotara is Jordan's, so the pages show up only for venues there. */
export const canInvoice = (tax: Tax | undefined, v: Pick<Venue, 'currency'>) => !!tax && v.currency === 'JOD'

// ---- Keys ----
export function seal(key: Buffer, venueId: number, text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(String(venueId)))
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}
/** Works only for the venue the secret was sealed for, so a row copied to another venue opens nothing. */
export function unseal(key: Buffer, venueId: number, sealed: string) {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)).setAAD(Buffer.from(String(venueId)))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

const accountOf = (q: Q, venueId: number, lock = false) => q.one<Account>(`select * from einvoice_accounts where venue_id=$1${lock ? ' for update' : ''}`, [venueId])
export async function connect(db: Db, tax: Tax, user: User, v: Venue, f: Partial<Record<keyof J.Seller | 'rate' | 'client_id' | 'secret', string>>) {
  await requireStaff(db, user, v.id)
  if (!canInvoice(tax, v)) throw new AppError('err_not_found', 404)
  const s = J.readSeller(f), rate = s.taxpayer === 'sales' ? Number(f.rate) : 0
  if (s.taxpayer === 'sales' && !J.RATES.includes(rate)) throw new AppError('err_tax_rate')
  const client = clip(f.client_id, 200), typed = clip(f.secret, 4000)
  // Real keys have no business on a test site, so they are not even kept there.
  if (tax.live && (/\s/.test(client + typed) || /[^\x21-\x7e]/.test(client + typed))) throw new AppError('err_tax_keys')
  await db.tx(async (q) => {
    const old = await accountOf(q, v.id, true)
    if (tax.live && (!(client || old?.client_id) || !(typed || old?.secret_sealed))) throw new AppError('err_tax_keys')
    const id = tax.live ? client || old!.client_id : null, sealed = tax.live ? (typed ? seal(tax.key!, v.id, typed) : old!.secret_sealed) : null
    await q.all(`insert into einvoice_accounts (venue_id, taxpayer, tax_number, legal_name, income_source, client_id, secret_sealed) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (venue_id) do update set taxpayer=excluded.taxpayer, tax_number=excluded.tax_number, legal_name=excluded.legal_name, income_source=excluded.income_source, client_id=excluded.client_id, secret_sealed=excluded.secret_sealed,
        started_at=case when einvoice_accounts.connected then einvoice_accounts.started_at else now() end, connected=true, problem=null`,
      [v.id, s.taxpayer, s.tax_number, s.legal_name, s.income_source, id, sealed])
    // The accounts page uses the same rate.
    await q.all(`update venues set tax_percent=$2 where id=$1`, [v.id, rate])
    // Invoices held back by wrong details go again with the new ones. The rest stay exactly as they were sent.
    for (const e of await q.all<Invoice>(`select ${COLUMNS} from einvoices e where venue_id=$1 and status='waiting' and error in ('keys','server') for update`, [v.id])) await rebuild(q, (await accountOf(q, v.id))!, e, e.total_minor)
    await record(q, v.id, user, old?.connected ? 'tax_details' : 'tax_on')
  })
}
/** The tax inside the prices is also the tax on the invoices, so a connected venue changes both at once. Without tax it is not registered for sales tax. */
export async function setRate(db: Db, tax: Tax, user: User, v: Venue, percent: string) {
  await requireStaff(db, user, v.id)
  const a = canInvoice(tax, v) ? await accountOf(db, v.id) : undefined, n = Number(percent)
  if (!a?.connected || (n === v.tax_percent && n > 0 === (a.taxpayer === 'sales'))) return
  if (n && !J.RATES.includes(n)) throw new AppError('err_tax_rate')
  await connect(db, tax, user, v, { taxpayer: n ? 'sales' : 'income', rate: String(n), legal_name: a.legal_name, tax_number: a.tax_number, income_source: a.income_source })
}
export async function disconnect(db: Db, user: User, v: Venue) {
  await requireStaff(db, user, v.id)
  await db.tx(async (q) => {
    const a = await q.one(`update einvoice_accounts set connected=false, automatic=false, secret_sealed=null, client_id=null, problem=null where venue_id=$1 and connected returning 1`, [v.id])
    if (a) await record(q, v.id, user, 'tax_off')
  })
}
export async function setAutomatic(db: Db, user: User, v: Venue, on: boolean) {
  await requireStaff(db, user, v.id)
  await db.tx(async (q) => {
    const a = await accountOf(q, v.id, true)
    if (!a?.connected) throw new AppError('err_tax_first', 409)
    // The owner sees one invoice go through before the rest go by themselves.
    if (on && !(await q.one(`select 1 from einvoices where venue_id=$1 and status='accepted' limit 1`, [v.id]))) throw new AppError('err_tax_first', 409)
    if (a.automatic === on) return
    await q.all(`update einvoice_accounts set automatic=$2 where venue_id=$1`, [v.id, on])
    await record(q, v.id, user, on ? 'tax_auto_on' : 'tax_auto_off')
  })
}

// ---- What a booking's invoice should say ----
/** `has` is the amount on its invoice now, and `want` is what it should be. Nothing is owed to the tax department while they match. */
const STATE = `select s.*, case when kind <> 'booking' then 0 when status in ('cancelled','declined','no_show','expired') then least(paid_minor, price_minor)
    -- A game from a package was paid for when that was sold, so the booking has nothing to invoice.
    when from_pass and has = 0 then 0
    when status in ('confirmed','completed') and (has > 0 or paid_minor >= price_minor) then price_minor else has end want
  from (select b.id, b.kind, b.status, /* The court alone. What was added is not on the invoice. */ b.price_minor - b.shop_minor price_minor, b.paid_minor, b.customer_name, lower(b.during) starts, upper(b.during) ends, c.venue_id, c.name court, c.sport,
      exists (select 1 from pass_uses where booking_id=b.id and undone_at is null) from_pass, l.id last_id, l.kind last_kind, l.status last_status, case when l.kind='invoice' and l.status='accepted' then l.total_minor else 0 end has,
      (select max(p.created_at) from payments p where p.booking_id=b.id) last_paid, (select max(p.created_at) from payments p where p.booking_id=b.id and p.amount_minor > 0) last_in
    from bookings b join courts c on c.id=b.court_id left join lateral (select id, kind, status, total_minor from einvoices where booking_id=b.id and status <> 'dropped' order by id desc limit 1) l on true) s`
export interface State { id: number; kind: string; status: string; price_minor: number; paid_minor: number; customer_name: string; starts: Date; ends: Date; venue_id: number; court: string; sport: string; last_id: number | null; last_kind: string | null; last_status: string | null; has: number; want: number; last_paid: Date | null; last_in: Date | null }

const SPORT_AR: Record<string, string> = { padel: 'بادل', soccer: 'كرة قدم', pickleball: 'بيكل بول', tennis: 'تنس', basketball: 'كرة سلة', volleyball: 'كرة طائرة', rugby: 'رغبي', squash: 'سكواش', badminton: 'ريشة طائرة', cricket: 'كريكيت' }
const REASONS = { price: 'تعديل السعر', off: 'إلغاء الحجز', buyer: 'تعديل بيانات المشتري' }
const readBuyer = (b: Buyer): Buyer => {
  const name = clip(b.name, 100).replace(/\s+/g, ' ') || null, tax_number = clip(b.tax_number, 30).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s-]/g, '') || null
  if (tax_number && (!/^\d{5,15}$/.test(tax_number) || !name)) throw new AppError('err_tax_buyer')
  return { name, tax_number }
}

async function write(q: Q, a: Account, v: { id: number; tz: string }, d: Pick<Invoice, 'booking_id' | 'kind' | 'type_name' | 'item' | 'total_minor' | 'tax_rate' | 'buyer_name' | 'buyer_tax_number'> & { reason?: string; original?: Invoice; next_buyer?: Buyer }) {
  const counter = (await q.one(`update einvoice_accounts set last_number=last_number+1 where venue_id=$1 returning last_number n`, [v.id]))!.n as number
  const doc = { ...d, counter, number: `D${v.id}-${String(counter).padStart(6, '0')}`, uuid: randomUUID(), issue_date: today(v.tz) }
  return (await q.one<{ id: number }>(`insert into einvoices (venue_id, booking_id, kind, original_id, number, counter, uuid, type_name, issue_date, item, reason, total_minor, tax_rate, buyer_name, buyer_tax_number, next_buyer, xml, token)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
    [v.id, d.booking_id, d.kind, d.original?.id ?? null, doc.number, counter, doc.uuid, d.type_name, doc.issue_date, d.item, d.reason ?? null, d.total_minor, d.tax_rate, d.buyer_name, d.buyer_tax_number, d.next_buyer ? JSON.stringify(d.next_buyer) : null, J.invoiceXml(a, doc), secret(24)]))!.id
}
/** Writes a document that was never accepted again, with the venue's details of today. It keeps its number and its code, so it can never count twice. */
async function rebuild(q: Q, a: Account, e: Invoice, total: number) {
  const original = e.original_id ? await q.one<Invoice>(`select ${COLUMNS} from einvoices e where id=$1`, [e.original_id]) : undefined
  const v = (await q.one(`select v.tax_percent::float tax_percent, y.tz from venues v join cities y on y.id=v.city_id where v.id=$1`, [e.venue_id]))!
  const type_name = original?.type_name ?? J.typeName(a.taxpayer, e.type_name[1] === '1'), tax_rate = original?.tax_rate ?? (a.taxpayer === 'sales' ? v.tax_percent as number : 0)
  if (type_name[2] === '2' && !J.RATES.includes(tax_rate)) throw new AppError('err_tax_rate')
  const doc = { ...e, type_name, tax_rate, total_minor: total, issue_date: today(v.tz), original }
  await q.all(`update einvoices set type_name=$2, tax_rate=$3, total_minor=$4, issue_date=$5, xml=$6, status='waiting', attempts=0, next_try_at=now(), error=null, error_detail=null where id=$1`, [e.id, type_name, tax_rate, total, doc.issue_date, J.invoiceXml(a, doc)])
}

interface Ask { /** Send an invoice for a booking that is not paid yet. */ owed?: boolean; /** Put this buyer on it, replacing the invoice if there is one. */ buyer?: Buyer }
/** Takes one step towards the right invoice and gives back the document to send. A change takes two: the return first, then the new invoice. */
async function step(q: Q, bookingId: number, by: User | 'system', ask: Ask = {}): Promise<number | undefined> {
  if (!(await q.one(`select 1 from bookings where id=$1 for update`, [bookingId]))) throw new AppError('err_not_found', 404)
  const b = (await q.one<State>(`${STATE} where id=$1`, [bookingId]))!
  if (b.last_status === 'waiting') { if (ask.buyer) throw new AppError('err_tax_busy', 409); return b.last_id! }
  if (b.last_status === 'refused') { if (ask.buyer) throw new AppError('err_tax_busy', 409); return undefined }
  const a = await accountOf(q, b.venue_id, true)
  if (!a?.connected) throw new AppError('err_tax_first', 409)
  const v = (await q.one(`select v.id, v.tax_percent::float tax_percent, y.tz from venues v join cities y on y.id=v.city_id where v.id=$1`, [b.venue_id]))! as { id: number; tax_percent: number; tz: string }
  const last = b.last_id ? await q.one<Invoice>(`select ${COLUMNS} from einvoices e where id=$1`, [b.last_id]) : undefined
  if (b.has > 0 && last) {
    if (b.want === b.has && !ask.buyer) return undefined
    const reason = b.want !== b.has ? (b.want ? REASONS.price : REASONS.off) : REASONS.buyer
    const id = await write(q, a, v, { booking_id: b.id, kind: 'return', type_name: last.type_name, item: last.item, total_minor: last.total_minor, tax_rate: last.tax_rate, buyer_name: last.buyer_name, buyer_tax_number: last.buyer_tax_number, reason, original: last, next_buyer: ask.buyer })
    await record(q, v.id, by, 'invoice_returned', { booking: b.id, court: b.court, amount: last.total_minor })
    return id
  }
  // After a return, the replacement carries on from the invoice it replaces.
  const before = last?.kind === 'return' ? last : undefined, standing = b.kind === 'booking' && ['confirmed', 'completed'].includes(b.status)
  const total = b.want || (standing && (ask.owed || before) ? b.price_minor : 0)
  if (!total) return undefined
  const paid = b.paid_minor >= total, buyer = ask.buyer ?? before?.next_buyer ?? (before ? { name: before.buyer_name, tax_number: before.buyer_tax_number } : { name: null, tax_number: null })
  // A name goes to the tax department only when the rules ask for one or the customer wants it there.
  const name = buyer.name ?? (!paid || total > J.NAME_FROM ? clip(b.customer_name, 100) || null : null)
  if (!name && (!paid || total > J.NAME_FROM)) throw new AppError('err_tax_buyer_name', 409)
  if (a.taxpayer === 'sales' && !J.RATES.includes(v.tax_percent)) throw new AppError('err_tax_rate')
  const item = `حجز ملعب ${SPORT_AR[b.sport] ?? ''} - ${b.court} - ${today(v.tz, b.starts)} ${localTime(b.starts, v.tz)}`
  const id = await write(q, a, v, { booking_id: b.id, kind: 'invoice', type_name: J.typeName(a.taxpayer, paid), item, total_minor: total, tax_rate: a.taxpayer === 'sales' ? v.tax_percent : 0, buyer_name: name, buyer_tax_number: buyer.tax_number })
  await record(q, v.id, by, 'invoiced', { booking: b.id, court: b.court, amount: total })
  return id
}

// ---- Sending ----
/** Minutes until each next try. It keeps trying, four times a day at the end, because a venue still has to send the invoice. */
const WAITS = [1, 5, 15, 60, 180, 360]
/** Sends one document if it is due. It is claimed first, so two copies of the app never send it at the same moment. */
export async function sendOne(db: Db, tax: Tax, id: number, now = false): Promise<J.Answer | undefined> {
  const e = await db.one<Invoice & Account & { id: number }>(`with mine as (update einvoices set attempts=attempts+1, next_try_at=now() + interval '2 minutes' where id = (
        select w.id from einvoices w join einvoice_accounts a on a.venue_id=w.venue_id where w.id=$1 and w.status='waiting' and a.connected and a.problem is null and (w.next_try_at <= now() or ($2 and w.attempts > 0 and w.error is not null)) for update of w skip locked) returning *)
      select mine.id, mine.xml, mine.attempts, mine.venue_id, a.client_id, a.secret_sealed from mine join einvoice_accounts a on a.venue_id=mine.venue_id`, [id, now])
  if (!e) return undefined
  let keys: J.Keys = { client_id: 'practice', secret: 'practice' }, r: J.Answer
  try {
    if (tax.live) keys = { client_id: e.client_id!, secret: unseal(tax.key!, e.venue_id, e.secret_sealed!) }
    r = await tax.send(e.xml, keys)
  } catch (err) { console.error('tax invoice', id, (err as Error).message); r = { is: 'keys', why: 'keys', detail: 'The saved keys could not be read' } }
  await db.tx(async (q) => {
    if (r.is === 'accepted') return q.all(`update einvoices set status='accepted', qr=$2, answer=$3, accepted_at=now(), error=null, error_detail=null where id=$1 and status='waiting'`, [id, r.qr, JSON.stringify(r.raw)])
    await q.all(`update einvoices set status=$2, error=$3, error_detail=$4, next_try_at=now() + make_interval(mins => $5) where id=$1 and status='waiting'`,
      [id, r.is === 'refused' ? 'refused' : 'waiting', r.why, r.detail, WAITS[Math.min(e.attempts, WAITS.length) - 1]])
    const fresh = r.is === 'keys' ? await q.one(`update einvoice_accounts set problem='keys' where venue_id=$1 and problem is null returning 1`, [e.venue_id]) : r.is === 'refused' || e.attempts === WAITS.length
    // Told once, when it is the venue's turn to do something.
    if (fresh) await q.all(`insert into alerts (user_id, kind, vars) select s.user_id, 'tax', jsonb_build_object('who', v.name_en, 'slug', v.slug) from venue_staff s join venues v on v.id=s.venue_id where v.id=$1`, [e.venue_id])
  })
  return r
}
/** Gets a booking's invoice right and sent, as far as that goes now. */
async function finish(db: Db, tax: Tax, bookingId: number, by: User | 'system', ask: Ask = {}) {
  let r: J.Answer | undefined
  // At most a return and its replacement.
  for (let i = 0; i < 2; i++) {
    const id = await db.tx((q) => step(q, bookingId, by, i ? {} : ask))
    if (!id) break
    r = await sendOne(db, tax, id, by !== 'system')
    if (r?.is !== 'accepted') return r?.is ?? 'later'
  }
  return r?.is ?? 'nothing'
}

async function mine(db: Db, tax: Tax, user: User, v: Venue, bookingId: number) {
  await requireStaff(db, user, v.id)
  if (!canInvoice(tax, v) || !(await db.one(`select 1 from bookings b join courts c on c.id=b.court_id where b.id=$1 and c.venue_id=$2`, [bookingId, v.id]))) throw new AppError('err_not_found', 404)
}
export async function invoiceBooking(db: Db, tax: Tax, user: User, v: Venue, bookingId: number, ask: { owed?: boolean; buyer?: Buyer } = {}) {
  await mine(db, tax, user, v, bookingId)
  const buyer = ask.buyer && readBuyer(ask.buyer)
  return finish(db, tax, bookingId, user, { owed: ask.owed, buyer: buyer?.name ? buyer : undefined })
}
/** A refused document goes again after the venue has fixed what was wrong. */
export async function tryAgain(db: Db, tax: Tax, user: User, v: Venue, id: number) {
  await requireStaff(db, user, v.id)
  const booking = await db.tx(async (q) => {
    const e = await q.one<Invoice>(`select ${COLUMNS} from einvoices e where id=$1 and venue_id=$2 for update`, [id, v.id])
    if (!e) throw new AppError('err_not_found', 404)
    const a = await accountOf(q, v.id, true)
    if (!a?.connected) throw new AppError('err_tax_first', 409)
    if (a.problem) throw new AppError('err_tax_fix_keys', 409)
    if (e.status !== 'refused') return e.booking_id
    const b = e.booking_id ? await q.one<State>(`${STATE} where id=$1`, [e.booking_id]) : undefined
    const standing = !!b && ['confirmed', 'completed'].includes(b.status), total = e.kind === 'return' || !b ? e.total_minor : b.want || (standing && (e.type_name[1] === '2' || b.paid_minor >= b.price_minor) ? b.price_minor : 0)
    // The booking was cancelled or made free in the meantime, so there is nothing left to invoice.
    if (!total) await q.all(`update einvoices set status='dropped' where id=$1`, [e.id])
    else await rebuild(q, a, e, total)
    return e.booking_id
  })
  if (!booking) return (await sendOne(db, tax, id, true))?.is ?? 'later'
  return finish(db, tax, booking, user)
}

/** Minutes a payment rests before its invoice goes by itself, so a slip of the finger can be taken back. */
export const REST = 10
/** Runs every minute: writes the invoices that are missing, then sends everything that is due. */
export async function runInvoices(db: Db, tax: Tax) {
  const due = await db.all<{ id: number }>(`select x.id from (${STATE}) x join einvoice_accounts a on a.venue_id=x.venue_id
    where a.connected and a.automatic and a.problem is null and coalesce(x.last_status,'accepted') = 'accepted' and (x.last_id is not null or x.last_in >= a.started_at) and coalesce(x.last_paid, now() - interval '1 day') <= now() - make_interval(mins => $1)
      and (x.want <> x.has or x.last_kind='return' and x.status in ('confirmed','completed') and x.price_minor > 0) order by x.id limit 200`, [REST])
  for (const b of due) await finish(db, tax, b.id, 'system').catch((e) => { if (!(e instanceof AppError)) console.error('tax invoice', e) })
  for (const e of await db.all<{ id: number; booking_id: number | null; kind: string }>(`select e.id, e.booking_id, e.kind from einvoices e join einvoice_accounts a on a.venue_id=e.venue_id where e.status='waiting' and e.next_try_at <= now() and a.connected and a.problem is null order by e.id limit 200`)) {
    const r = await sendOne(db, tax, e.id)
    // The new invoice was held back by its return. It follows at once, whether or not the venue is on automatic.
    if (r?.is === 'accepted' && e.kind === 'return' && e.booking_id) await finish(db, tax, e.booking_id, 'system').catch((x) => { if (!(x instanceof AppError)) console.error('tax invoice', x) })
  }
}

// ---- Pages ----
export async function overview(db: Db, user: User, v: Venue) {
  await requireStaff(db, user, v.id)
  const account = await accountOf(db, v.id)
  if (!account) return { account: undefined, invoices: [] as (Invoice & Row)[], todo: [] as State[], owed: [] as State[], accepted: 0 }
  const invoices = await db.all<Invoice & { customer_name: string | null; starts: Date | null; returned: boolean }>(`select ${COLUMNS}, b.customer_name, lower(b.during) starts, exists (select 1 from einvoices r where r.original_id=e.id and r.status='accepted') returned
    from einvoices e left join bookings b on b.id=e.booking_id where e.venue_id=$1 and e.status <> 'dropped' order by (e.status in ('waiting','refused')) desc, e.id desc limit 60`, [v.id])
  const free = `x.venue_id=$1 and coalesce(x.last_status,'accepted') = 'accepted'`
  const todo = await db.all<State>(`select x.* from (${STATE}) x where ${free} and (x.want <> x.has or x.last_kind='return' and x.status in ('confirmed','completed') and x.price_minor > 0) and (x.last_id is not null or x.last_in > now() - interval '14 days') order by x.last_in desc nulls last limit 30`, [v.id])
  const owed = await db.all<State>(`select x.* from (${STATE}) x where ${free} and x.last_id is null and x.kind='booking' and x.status in ('confirmed','completed') and x.ends < now() and x.ends > now() - interval '30 days' and x.paid_minor < x.price_minor order by x.ends desc limit 30`, [v.id])
  return { account, invoices, todo, owed, accepted: (await db.one(`select count(*)::int n from einvoices where venue_id=$1 and status='accepted'`, [v.id]))!.n as number }
}
/** The page behind an invoice's private link. Whoever has the link can see it, like a paper receipt. */
export async function byToken(db: Db, token: string) {
  const e = await db.one<Invoice & { slug: string; name_en: string; name_ar: string | null; legal_name: string; tax_number: string; original_number: string | null; replaced: boolean }>(`select ${COLUMNS}, v.slug, v.name_en, v.name_ar, a.legal_name, a.tax_number, o.number original_number, exists (select 1 from einvoices r where r.original_id=e.id and r.status='accepted') replaced
    from einvoices e join venues v on v.id=e.venue_id join einvoice_accounts a on a.venue_id=e.venue_id left join einvoices o on o.id=e.original_id where e.token=$1 and e.status='accepted'`, [token])
  if (!e) throw new AppError('err_not_found', 404)
  // What was sent, not today's details, which may have changed since.
  const sent = (tag: string, from: string) => new RegExp(`<cac:AccountingSupplierParty>.*?<cbc:${tag}>(.*?)</cbc:${tag}>`, 's').exec(from)?.[1]?.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  return { ...e, legal_name: sent('RegistrationName', e.xml) ?? e.legal_name, tax_number: sent('CompanyID', e.xml) ?? e.tax_number }
}
