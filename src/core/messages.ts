/**
 * Booking news on WhatsApp, sent by itself. A row is written in the same transaction as the change, and goes out a few
 * seconds later, so a wrong press can be taken back and courts booked in one go make one message.
 * Whatever does not go out stays with the venue as a message ready to send, as it was before.
 */
import type { Db, Q } from '../db.ts'
import { AppError, sha256, type User } from './base.ts'
import { tellBooking } from './alerts.ts'
import { dearerThan, expire, getBooking, type Booking } from './bookings.ts'
import { record } from './history.ts'
import { tellBack } from './pools.ts'
import { requireStaff, type Venue } from './venues.ts'

/** What each side can hear, and how the booking has to stand for it to still be true. */
export const EVENTS = {
  booked: ['customer', ['confirmed']], no: ['customer', ['declined']], late: ['customer', ['expired']], off: ['customer', ['cancelled']], own_off: ['customer', ['cancelled']], moved: ['customer', ['confirmed']],
  weekly_off: ['customer', ['cancelled']], weekly_moved: ['customer', ['confirmed']], remind: ['customer', ['confirmed']],
  v_request: ['venue', ['pending']], v_booked: ['venue', ['confirmed']], v_freed: ['venue', ['cancelled']], v_changed: ['venue', ['pending', 'confirmed']], v_late: ['venue', ['expired']],
} as const
export type Event = keyof typeof EVENTS
/** The message the venue sends by hand when this one did not go out. */
const BY_HAND: Partial<Record<Event, string>> = { booked: 'yes', no: 'no', late: 'no', off: 'off', moved: 'moved' }

/** One message, ready for WhatsApp: an approved text by name, what goes into it, and the page its button opens. */
export interface Letter { template: string; lang: string; params: string[]; /** Without the site's address and the first stroke. */ path?: string; /** The whole text, as the person reads it. */ body: string }
export type Write = (event: Event, b: Booking, all: Booking[], lang?: string | null, /** What they cost before the venue moved them to where they cost more. */ was?: number) => Letter
export type Sent = { ok: true; id: string } | { ok: false; /** Nothing went out, and it may work in a minute. */ again?: boolean; reason: string }
export interface Post { live: boolean; send: (to: string, l: Letter, /** Our number for it, which comes back with every word about it. */ id: number) => Promise<Sent>; /** Outside production only these numbers get anything. */ only?: string[] }
/** Writes down what would have been sent. Nothing leaves. */
export const practicePost: Post = { live: false, send: async () => ({ ok: false, reason: 'practice' }) }
export interface Limits { /** Messages a month for all venues together. */ month: number }
/** What one venue can send in a month: well above the 400 or so of a venue with 300 bookings. Also never more than this part of the whole, so a busy one leaves room for the others. */
const VENUE_MONTH = 1000, SHARE = 0.3
/** Nobody gets more than this in a day, whatever is typed into a form with their number. A manager of a busy venue hears about many bookings. */
const A_DAY = { customer: 10, venue: 50 }
const WAIT = 20, WAIT_MOVED = 60, TRIES = 3

/** Puts news in the queue. News about the same booking that has not left yet is out of date. */
export async function queue(q: Q, bookingId: number, event: Event, bundle?: string, /** Who booked waits for it with the phone in their hand, and nobody else pressed anything that could be taken back. */ atOnce = false) {
  const dest = EVENTS[event][0], wait = atOnce ? 0 : event.endsWith('moved') || event === 'v_changed' ? WAIT_MOVED : WAIT
  const old = await q.all<{ event: Event }>(`update messages set state='dropped', reason='newer' where booking_id=$1 and dest=$2 and state='queued' returning event`, [bookingId, dest])
  // A booking that came and went before the venue heard of it is no news.
  if (event === 'v_freed' && old.some((o) => o.event === 'v_request' || o.event === 'v_booked')) return
  // A new booking that was changed at once is still a new booking, and the message says how it is by then.
  const say = event === 'v_changed' ? old.find((o) => o.event === 'v_request' || o.event === 'v_booked')?.event ?? event : event === 'moved' && old.some((o) => o.event === 'booked') ? 'booked' : event
  // What a venue typed in and took out again a moment later was a mistake, and the customer knows nothing of it.
  await q.all(`insert into messages (event, dest, venue_id, booking_id, bundle, send_after) select $2, $3, c.venue_id, b.id, coalesce($4, b.party, 'b' || b.id), now() + make_interval(secs => $5)
    from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id where b.id=$1 and b.kind='booking' and v.demo_until is null and not ($3='customer' and b.source='venue' and b.created_at > now() - interval '10 minutes')`, [bookingId, say, dest, bundle ?? null, wait])
}

/** Requests that ran out: both sides hear it in the app, and on WhatsApp. */
export async function tellLate(db: Db) {
  await expire(db)
  await db.tx(async (q) => {
    const late = await q.all<{ id: number; pool_id: number | null; fresh: boolean }>(`update bookings set late_told=true where id in (select id from bookings where status='expired' and not late_told order by id limit 100 for update skip locked) returning id, pool_id, expires_at > now() - interval '12 hours' fresh`)
    const back = new Set<number>()
    for (const { id, fresh, pool_id } of late) if (fresh) {
      // Friends who did not all pay in time: the venue did nothing wrong, and has only something to do when money reached it.
      if (pool_id) { await tellBooking(q, id, 'player', 'pool_late'); back.add(pool_id); continue }
      await tellBooking(q, id, 'player', 'book_late'); await tellBooking(q, id, 'venue', 'ran_out')
      await toTell(q, id, 'no')
      await queue(q, id, 'late'); await queue(q, id, 'v_late')
    }
    for (const id of back) await tellBack(q, id)
  })
}
/** Whoever booked it themselves and has no alerts on their phone hears nothing by themselves, so the venue gets a message ready to send. */
export const toTell = (q: Q, id: number, news: string) => q.all(`update bookings set tell=$2 where id=$1 and customer_phone is not null and (guest_token is not null or user_id is not null) and lower(during) > now() and not exists (select 1 from push_devices d where d.user_id=bookings.user_id)`, [id, news])

const month = (now: Date) => now.toISOString().slice(0, 7)
/** Counts one message, unless the month is full. The row in the settings makes everybody who sends take turns. */
async function count(q: Q, venueId: number, limit: number, now: Date): Promise<string | undefined> {
  const m = month(now), used = await q.one(`select count(*)::int n from messages where venue_id=$1 and month=$2`, [venueId, m])
  if (used!.n >= Math.min(VENUE_MONTH, Math.max(1, Math.floor(limit * SHARE)))) return 'venue_full'
  if (limit < 1 || !(await q.one(`insert into settings values ($1,'1') on conflict (key) do update set value=(settings.value::int + 1)::text where settings.value::int < $2 returning value`, [`messages:${m}`, limit]))) return 'full'
}
const uncount = (q: Q, m: string | null) => m && q.all(`update settings set value=greatest(0, value::int - 1)::text where key=$1`, [`messages:${m}`])

interface Row { id: number; event: Event; dest: 'customer' | 'venue'; booking_id: number | null; venue_id: number; bundle: string; tries: number }
/** Who hears it, and in which language, or why nobody does. */
async function reader(q: Q, dest: Row['dest'], b: Booking, venueId: number): Promise<{ phone: string; lang: string | null } | { why: string }> {
  const r = dest === 'customer'
    ? await q.one(`select b.customer_phone phone, coalesce(b.guest_lang, (select lang from users where id=b.user_id), (select u.lang from venue_staff s join users u on u.id=s.user_id where s.venue_id=$2 order by u.id limit 1)) lang, exists (select 1 from push_devices where user_id=b.user_id) push from bookings b where b.id=$1`, [b.id, venueId])
    : await q.one(`select u.phone, u.lang, u.proven, v.wa_on, exists (select 1 from push_devices where user_id=u.id) push from venues v left join lateral (select u.id, u.phone, u.lang, u.phone_checked_at is not null and not (v.is_sample and u.phone like '+9627900000%') proven from venue_staff s join users u on u.id=s.user_id where s.venue_id=v.id order by proven desc, u.id=v.wa_user desc nulls last, u.id limit 1) u on true where v.id=$1`, [venueId])
  if (!r?.phone) return { why: 'no_phone' }
  if (dest === 'venue' && !r.wa_on) return { why: 'venue_off' }
  // The news names customers, and a number somebody only typed can belong to a stranger. So can the made-up ones of the sample venues, which seed.ts marks as proven.
  if (dest === 'venue' && !r.proven) return { why: 'unproven' }
  if (r.push) return { why: 'has_alerts' }
  if (await q.one(`select 1 from message_stops where phone_hash=$1 and stopped`, [sha256(r.phone)])) return { why: 'stopped' }
  if ((await q.one(`select count(*)::int n from messages where phone=$1 and dest=$2 and created_at > now() - interval '1 day' and state not in ('queued','dropped','joined')`, [r.phone, dest]))!.n >= A_DAY[dest]) return { why: 'many' }
  return { phone: r.phone, lang: r.lang }
}

/** Sends what is due. Without a way to send, the queue is only emptied. */
export async function sendMessages(db: Db, post: Post | undefined, write: Write, limits: Limits, now = new Date()) {
  // The app stopped in the middle of these. They may have gone out, so they are not sent a second time.
  for (const m of await db.all<Row>(`select * from messages where state='sending' and sent_at < $1::timestamptz - interval '10 minutes'`, [now])) await db.tx((q) => failed(q, m.id, 'unknown', now))
  const due = await db.all<{ bundle: string; event: Event }>(`select bundle, event from messages where state='queued' group by bundle, event, dest having max(send_after) <= $1 order by min(id) limit 100`, [now])
  for (const d of due) await sendOne(db, post, write, limits, d, now)
}
async function sendOne(db: Db, post: Post | undefined, write: Write, limits: Limits, d: { bundle: string; event: Event }, now: Date) {
  const ready = await db.tx(async (q) => {
    const rows = await q.all<Row>(`select * from messages where bundle=$1 and event=$2 and state='queued' order by id for update skip locked`, [d.bundle, d.event])
    if (!rows.length) return
    const drop = (list: Row[], why: string) => q.all(`update messages set state='dropped', reason=$2 where id = any($1::bigint[])`, [list.map((r) => r.id), why])
    if (!post) return void (await drop(rows, 'off'))
    const all: { r: Row; b: Booking }[] = [], ended = /late$/.test(d.event)
    for (const r of rows) {
      const b = r.booking_id ? await getBooking(q, r.booking_id) : undefined
      if (b && (EVENTS[d.event][1] as readonly string[]).includes(b.status) && (ended || b.starts > now)) all.push({ r, b }); else await drop([r], 'old')
    }
    all.sort((a, b) => +a.b.starts - +b.b.starts || a.b.court_id - b.b.court_id)
    const first = all[0]
    if (!first) return
    const { r, b } = first, to = await reader(q, r.dest, b, r.venue_id)
    if ('why' in to) return void (await drop(all.map((k) => k.r), to.why))
    // A weekly group is told by its next game, and courts booked in one go by all of them.
    const before = d.event === 'moved' ? await Promise.all(all.map((k) => dearerThan(q, k.b))) : [], was = before.some(Boolean) ? all.reduce((n, k, i) => n + (before[i] ?? k.b.price_minor), 0) : undefined
    const letter = write(d.event, b, d.event.startsWith('weekly') ? [b] : all.map((k) => k.b), to.lang, was), live = post.live && (!post.only || post.only.includes(to.phone))
    const rest = all.slice(1).map((k) => k.r), keep = () => q.all(`update messages set state='joined', reason=$2 where id = any($1::bigint[])`, [rest.map((k) => k.id), String(r.id)])
    if (!live) { await keep(); await q.all(`update messages set state='practice', phone=$2, body=$3, sent_at=$4 where id=$1`, [r.id, to.phone, letter.body, now]); return void (r.dest === 'customer' && await record(q, r.venue_id, 'system', 'wa_practice', { booking: b.id, court: b.court })) }
    const full = await count(q, r.venue_id, limits.month, now)
    if (full) return void (await drop(all.map((k) => k.r), full))
    await keep()
    await q.all(`update messages set state='sending', phone=$2, body=$3, month=$4, sent_at=$5, tries=tries+1 where id=$1`, [r.id, to.phone, letter.body, month(now), now])
    return { r, b, to: to.phone, letter }
  })
  if (!ready) return
  const { r, b, to, letter } = ready, s = await post!.send(to, letter, r.id).catch((): Sent => ({ ok: false, reason: 'unknown' }))
  await db.tx(async (q) => {
    if (s.ok) {
      await q.all(`update messages set state=case when state='sending' then 'sent' else state end, reason='', wamid=$2 where id=$1`, [r.id, s.id])
      if (r.dest === 'customer') {
        // Nobody has to tell them any more.
        if (BY_HAND[r.event]) await q.all(`update bookings set tell=null, told_at=now() where id in (select booking_id from messages where id=$1 or (state='joined' and reason=$1::text)) and tell=$2`, [r.id, BY_HAND[r.event]])
        await record(q, r.venue_id, 'system', 'wa_sent', { booking: b.id, court: b.court })
      }
    } else if (s.again && r.tries + 1 < TRIES) {
      await uncount(q, month(now))
      await q.all(`update messages set state='queued', reason=$2, month=null, send_after=$3::timestamptz + make_interval(mins => tries) where id=$1`, [r.id, s.reason, now])
      await q.all(`update messages set state='queued', reason='', send_after=$2::timestamptz + interval '1 minute' where state='joined' and reason=$1::text`, [r.id, now])
    } else await failed(q, r.id, s.reason, now)
  })
}
/** It never arrived: it no longer counts, and the venue gets it ready to send. */
async function failed(q: Q, id: number, reason: string, now: Date) {
  const m = await q.one<Row & { month: string | null }>(`select * from messages where id=$1 and state in ('sending','sent') for update`, [id])
  if (!m) return
  await uncount(q, m.month)
  await q.all(`update messages set state='failed', reason=$2, month=null where id=$1`, [id, reason.slice(0, 200)])
  if (m.dest !== 'customer') return
  if (m.event === 'remind') await q.all(`update bookings set reminded_at=null, reminded_how=null, remind_due_at=$2 where id=$1 and status='confirmed' and lower(during) > $2`, [m.booking_id, now])
  // Unless there is newer news by now, or somebody has told them already.
  else if (BY_HAND[m.event]) await q.all(`update bookings b set tell=$2 where id in (select booking_id from messages where id=$1 or (state='joined' and reason=$1::text)) and customer_phone is not null and lower(during) > $4 and status = any($3) and (tell is null or tell=$2)
    and not exists (select 1 from messages n where n.booking_id=b.id and n.dest='customer' and n.id > $1 and n.event <> 'remind' and n.state not in ('dropped','failed'))`, [id, BY_HAND[m.event], EVENTS[m.event][1], now])
  if (m.booking_id) await record(q, m.venue_id, 'system', 'wa_failed', { booking: m.booking_id, court: (await q.one(`select c.name from bookings b join courts c on c.id=b.court_id where b.id=$1`, [m.booking_id]))?.name })
}
/** The venue sent it by hand first. */
export const sentByHand = (q: Q, bookingId: number) => q.all(`update messages set state='dropped', reason='by_hand' where booking_id=$1 and dest='customer' and state='queued'`, [bookingId])

/** A reminder is asked for at its own time, and not from the queue. False leaves it to the venue. */
export async function sendReminder(db: Db, post: Post, write: Write, limits: Limits, b: Booking, lang?: string | null, now = new Date()): Promise<boolean> {
  const ready = await db.tx(async (q) => {
    const to = await reader(q, 'customer', b, b.venue_id)
    if ('why' in to || (post.only && !post.only.includes(to.phone)) || await count(q, b.venue_id, limits.month, now)) return
    const letter = write('remind', b, [b], lang ?? to.lang)
    return { to: to.phone, letter, id: (await q.one(`insert into messages (event, dest, venue_id, booking_id, bundle, state, phone, body, month, send_after, sent_at, tries) values ('remind','customer',$1,$2,$3,'sending',$4,$5,$6,$7,$7,1) returning id`, [b.venue_id, b.id, `b${b.id}`, to.phone, letter.body, month(now), now]))!.id as number }
  })
  if (!ready) return false
  const s = await post.send(ready.to, ready.letter, ready.id).catch((): Sent => ({ ok: false, reason: 'unknown' }))
  await db.tx(async (q) => {
    if (s.ok) return void (await q.all(`update messages set state=case when state='sending' then 'sent' else state end, reason='', wamid=$2 where id=$1`, [ready.id, s.id]))
    await q.all(`update messages set state='failed', reason=$2, month=null where id=$1`, [ready.id, s.reason.slice(0, 200)]); await uncount(q, month(now))
  })
  return s.ok
}

// ---- What WhatsApp tells us ----
const ORDER = ['sent', 'delivered', 'read']
/** What became of a message. WhatsApp repeats itself, and not always in order. */
export async function heard(db: Db, id: number, state: string, reason = '', now = new Date()) {
  if (state === 'failed') return void (await db.tx((q) => failed(q, id, reason, now)))
  const n = ORDER.indexOf(state)
  if (n > 0) await db.all(`update messages set state=$2 where id=$1 and state = any($3)`, [id, state, ['sending', ...ORDER.slice(0, n)]])
}
const STOP = /^(stop|unsubscribe|إيقاف|ايقاف|أوقف|اوقف|أوقفوا|اوقفوا|توقف|توقفوا|الغاء|إلغاء)$/, START = /^(start|ابدأ|ابدا|بدء)$/
/** Words that change nothing beside STOP: "stop please", "please stop these messages". "Cancel my booking" is something else. */
const BESIDE = /^(please|pls|now|all|the|these|this|messages?|sending|me|من|فضلك|لو|سمحت|سمحتم|رجاء|رجاءً|الرسائل|رسائل|هذه|إرسال|ارسال)$/
/** One word ends the messages, and one brings them back. Nothing else that people write is read or kept. */
export async function wrote(db: Db, from: string, text: string, /** When they wrote it. An older word never undoes a newer one. */ at = new Date()) {
  const [word, more] = new Set(text.slice(0, 200).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && !BESIDE.test(w))), stop = STOP.test(word ?? '')
  if (more || !word || (!stop && !START.test(word))) return
  await db.all(`insert into message_stops values ($1,$2,least($3::timestamptz, now())) on conflict (phone_hash) do update set stopped=excluded.stopped, said_at=excluded.said_at
    where excluded.said_at > message_stops.said_at or (excluded.said_at = message_stops.said_at and excluded.stopped)`, [sha256(`+${from.replace(/\D/g, '')}`), stop, at])
}

// ---- The venue's own news, and the admin's page ----
export async function setNews(db: Db, user: User, v: Venue, s: { on: boolean; /** One of its managers, so that nobody else's number can be typed in. */ to?: number }) {
  await requireStaff(db, user, v.id)
  const to = s.to ?? null
  await db.tx(async (q) => {
    if (to !== null && !(await q.one(`select 1 from venue_staff where venue_id=$1 and user_id=$2`, [v.id, to]))) throw new AppError('err_not_found', 404)
    const old = (await q.one(`select wa_on, wa_user from venues where id=$1 for update`, [v.id]))!
    if (old.wa_on === s.on && old.wa_user === to) return
    await q.all(`update venues set wa_on=$2, wa_user=$3 where id=$1`, [v.id, s.on, to])
    await record(q, v.id, user, 'settings', { changed: [...(old.wa_on !== s.on ? [['wa_on', old.wa_on, s.on]] : []), ...(old.wa_user !== to ? [['wa_user', !!old.wa_user, !!to]] : [])] })
  })
}
export interface Shown { id: number; event: Event; dest: 'customer' | 'venue'; state: string; reason: string; phone: string | null; body: string; at: Date; name_en: string; name_ar: string | null }
export async function overview(db: Db, admin: User, now = new Date()) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  const list = await db.all<Shown>(`select m.id, m.event, m.dest, m.state, m.reason, m.phone, m.body, coalesce(m.sent_at, m.created_at) at, v.name_en, v.name_ar from messages m join venues v on v.id=m.venue_id where m.state not in ('joined','queued') and not (m.state='dropped' and m.reason in ('newer','old','off')) order by m.id desc limit 100`)
  const n = (await db.one(`select count(*) filter (where state in ('delivered','read'))::int arrived, count(*) filter (where state='failed')::int failed, count(*) filter (where state='practice')::int practice, count(*) filter (where state='dropped' and reason in ('full','venue_full'))::int held from messages where created_at >= date_trunc('month', $1::timestamptz at time zone 'UTC') at time zone 'UTC'`, [now]))!
  return { list, ...n as { arrived: number; failed: number; practice: number; held: number }, used: await used(db, now) }
}
/** Messages of this month that count. */
export const used = async (db: Db, now = new Date()) => Number((await db.one(`select value from settings where key=$1`, [`messages:${month(now)}`]))?.value ?? 0)
/** The number and the words are only needed while somebody may ask about them. */
export const forgetMessages = (db: Db) => db.all(`update messages set phone=null, body='' where created_at < now() - interval '30 days' and (phone is not null or body <> '')`)
