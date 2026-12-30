/** The people who book at one venue, found by their number, and the cash count at the end of the day. */
import type { Db, Q } from '../db.ts'
import { AppError, addDays, at, clip, localMin, normalPhone, today, weekday, type User } from './base.ts'
import { DURATIONS, availability, type Booking } from './bookings.ts'
import { CHEAPER, history, record, type Entry } from './history.ts'
import type { Sums } from './owner.ts'
import { dayOf } from './rules.ts'
import { courts, requireStaff, type Venue } from './venues.ts'

/** Where somebody stands with the venue. Worked out from what they booked, never typed in. */
export type State = 'regular' | 'gone' | 'fresh' | 'some'
export interface Customer {
  /** Their latest booking here. Pages use it as the address, so no number ends up in a link. */
  ref: number
  name: string; phone: string | null
  /** Every name this number has booked under. A guest's number is not checked, so it can be more than one person. */
  names: string[]
  visits: number; coming: number; missed: number
  /** Still to pay for games that are over, and how many games that is. */
  owed: number; owed_n: number; paid: number; /** Paid for games of the last 90 days. */ spent: number; last: Date
  first_visit: Date | null; last_visit: Date | null; /** The next booking they hold. */ next: Date | null; /** They hold a booking at another venue of the same manager. */ elsewhere: boolean
  state: State; /** Days between visits, on average. */ every: number | null
  /** The weekday, time and court they come back to, once they have come back to it. A late game counts to its evening. */
  weekday: number | null; start_min: number | null; minutes: number | null; court_id: number | null; court: string | null
  /** When the venue last opened a message to them from this page. */ wrote: Date | null; /** Asked not to get offers. */ quiet: boolean
}
/** `idle` is the regulars with nothing booked. */
export const SHOW = ['regular', 'idle', 'gone', 'fresh', 'owe', 'missed'] as const
export type Show = (typeof SHOW)[number]
/** The groups asked for, or nothing for everybody. */
const some = (s?: Show | Show[]) => { const all = [s ?? []].flat(); return all.length ? all : undefined }
/** The groups in an address, as "owe,gone". */
export const readShow = (s?: string) => some(SHOW.filter((k) => (s ?? '').split(',').includes(k)))

/** Names that stand for nobody: people who asked to be forgotten, and games the venue opens for anyone to join. */
export const NOBODY = `('Deleted player','-','Open game','No name')`
/** The number says who it is. Without one, all we have is the name. Nothing here is ever tied to an account. */
export const WHO = `coalesce(b.customer_phone, 'name:' || lower(trim(b.customer_name)))`
/** Five hours are taken off the clock, so a game at one in the morning belongs to the evening before. $2 is the venue's time zone. Whoever plays at another venue of this manager has something booked, so nobody asks them back. */
/** Of what was paid for a booking, the part that was money. A game from a package was paid for when that was sold. */
const MONEY = `b.paid_minor - coalesce((select p.amount_minor from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=b.id and x.undone_at is null),0)`
/** What a number paid for packages and memberships. */
const AHEAD = (since = '') => `coalesce((select sum(m.amount_minor) from pass_payments m join passes s on s.id=m.pass_id where s.venue_id=$1 and s.phone=p.phone${since}),0)`
const PEOPLE = (user: User) => `with b as (select b.*, ${MONEY} money, c.name court, ${WHO} who, lower(b.during) s, upper(b.during) <= now() ended, (lower(b.during) at time zone $2) - interval '5 hours' lt, b.status in ('confirmed','completed') and upper(b.during) <= now() came
    from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and trim(b.customer_name) <> '' and b.customer_name not in ${NOBODY}),
  p as (select who, max(id) ref, (array_agg(customer_name order by id desc))[1] name, max(customer_phone) phone, array_agg(distinct customer_name) names,
      count(*) filter (where came)::int visits, count(*) filter (where status in ('pending','confirmed') and not ended)::int coming, count(*) filter (where status='no_show')::int missed,
      coalesce(sum(greatest(price_minor - paid_minor, 0)) filter (where came), 0)::int owed, count(*) filter (where came and price_minor > paid_minor)::int owed_n,
      coalesce(sum(money), 0)::int paid, coalesce(sum(money) filter (where s > now() - interval '90 days' and s <= now()), 0)::int spent, max(s) last,
      min(s) filter (where came) first_visit, max(s) filter (where came) last_visit, min(s) filter (where status in ('pending','confirmed') and not ended) next,
      count(*) filter (where came and s > now() - interval '60 days')::int recent, array_agg(distinct user_id) filter (where user_id is not null) uids
    from b group by who),
  h as (select who, dow, start_min, (array_agg(court_id order by id desc))[1] court_id, (array_agg(court order by id desc))[1] court, (array_agg(mins order by id desc))[1] minutes, row_number() over (partition by who order by count(*) desc, max(s) desc) best, count(*) n, sum(count(*)) over (partition by who) of_all
    from (select *, extract(dow from lt)::int dow, (extract(hour from lt)*60 + extract(minute from lt))::int + 300 start_min, (extract(epoch from upper(during)-lower(during))/60)::int mins from b where came and s > now() - interval '180 days') g group by who, dow, start_min),
  w as (select b.who, max(h.at) wrote from history h join b on b.id=h.booking_id where h.venue_id=$1 and h.action='customer_messaged' group by b.who),
  q as (select p.who, p.ref, p.name, p.phone, p.names, p.visits, p.coming, p.missed, p.owed, p.owed_n, (p.paid + ${AHEAD()})::int paid, (p.spent + ${AHEAD(` and m.created_at > now() - interval '90 days'`)})::int spent, p.last, p.first_visit, p.last_visit, p.next, p.recent, p.uids, case when visits > 1 then greatest(1, round(extract(epoch from last_visit-first_visit)/86400/(visits-1)))::int end every, h.dow weekday, h.start_min, h.minutes, h.court_id, h.court, w.wrote, exists (select 1 from no_offers n where n.venue_id=$1 and n.phone=p.phone) quiet,
      exists (select 1 from bookings o join courts oc on oc.id=o.court_id join venue_staff s on s.venue_id=oc.venue_id and s.user_id=${Number(user.id) || 0} where oc.venue_id<>$1 and o.kind='booking' and o.status in ('pending','confirmed') and upper(o.during) > now() and (o.customer_phone=p.phone or o.user_id = any(p.uids))) elsewhere
    from p left join h on h.who=p.who and h.best=1 and h.n > 1 and h.n * 3 >= h.of_all left join w on w.who=p.who),
  people as (select q.*, case
      when visits >= 3 and next is null and last_visit < now() - make_interval(days => greatest(14, 2 * every)) and last_visit > now() - interval '180 days' then 'gone'
      when recent >= 4 then 'regular'
      when visits <= 2 and missed = 0 and coalesce(first_visit, next) > now() - interval '21 days' then 'fresh'
      else 'some' end state from q)`

export const western = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
/** People write the same Arabic name with and without a hamza, so both sides are made plain first. */
const FROM = 'أإآةى', TO = 'اااهي'
export const plain = (s: string) => [...s.toLowerCase()].map((c) => { const i = FROM.indexOf(c); return i < 0 ? c : TO[i]! }).join('')

export async function customers(db: Db, user: User, venue: Venue, f: { q?: string; /** One group, or everybody who is in any of several. */ show?: Show | Show[]; limit?: number; /** Whoever asks may not see numbers. Then only the last 3 digits count, which they are shown anyway: with more, a number could be guessed piece by piece. */ hidden?: boolean } = {}) {
  await requireStaff(db, user, venue.id)
  const q = western(clip(f.q, 60)), limit = f.limit ?? 50
  const show = some(f.show), alone = show?.length === 1 ? show[0]! : null
  // Only something that looks like a number is looked for in the numbers.
  const typed = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '') : '', digits = f.hidden ? typed.slice(-3) : typed.replace(/^0+/, '')
  // Somebody may have typed a number as a name.
  const names = f.hidden ? `regexp_replace(array_to_string(names, ' '), '[+][0-9]{9,15}', '', 'g')` : `array_to_string(names, ' ')`
  const match = `($3='' or strpos(translate(lower(${names}), '${FROM}', '${TO}'), $3) > 0 or ($4 <> '' and ${f.hidden ? 'right(phone, length($4)) = $4' : 'strpos(phone, $4) > 0'}))`
  const list = await db.all<Customer & { found: number }>(
    `${PEOPLE(user)} select *, count(*) over ()::int found from people where ${match} and ($5::text[] is null or ('owe'=any($5) and owed > 0) or ('missed'=any($5) and missed > 0) or ('idle'=any($5) and state='regular' and next is null and not elsewhere) or state=any($5))
      order by case when $7='owe' then owed when $7='missed' then missed end desc nulls last, case when $7='fresh' then coalesce(first_visit, next) end desc nulls last, spent desc, last desc limit $6`,
    [venue.id, venue.tz, plain(q), digits, show ?? null, limit + 1, alone])
  return { list: list.slice(0, limit).map(tidy), more: list.length > limit, /** How many there are, also the ones past the limit. */ found: list[0]?.found ?? 0 }
}
/** The people an offer was ticked for, in the order they were asked for. Whoever booked somewhere else, has no number or wants no offers is left out.
 *  `asked` is the booking they were ticked by, because `ref` moves on when they book again. */
export async function picked(db: Db, user: User, venue: Venue, refs: number[]) {
  await requireStaff(db, user, venue.id)
  const list = await db.all<Customer & { asked: number }>(
    `${PEOPLE(user)}, k as (select who, min(array_position($3::bigint[], id::bigint)) pos from b where id = any($3::bigint[]) group by who)
      select people.*, ($3::bigint[])[k.pos] asked from people join k using (who) where phone is not null and not quiet order by k.pos`, [venue.id, venue.tz, refs])
  return list.map((p) => ({ ...tidy(p), asked: Number(p.asked) }))
}
/** The database's own clock, which is the one that says when a message was opened. */
export const clock = async (db: Db) => Math.floor((await db.one<{ ms: number }>(`select (extract(epoch from now()) * 1000)::float8 ms`))!.ms)
const tidy = ({ who: _, recent: __, uids: ___, found: ____, ...p }: Customer & { found?: number; who?: string; recent?: number; uids?: unknown }): Customer => p
export interface Groups {
  /** Regulars with nothing booked. */ regular_idle: number; fresh_spent: number
  all: number; spent: number; regular: number; regular_spent: number; gone: number; fresh: number; owe: number; owed: number; missed: number
}
/** How many people stand where, over everybody the venue has had. */
export async function groups(db: Db, user: User, venue: Venue): Promise<Groups> {
  await requireStaff(db, user, venue.id)
  const n = (w: string) => `count(*) filter (where ${w})::int`
  return (await db.one<Groups>(`${PEOPLE(user)} select count(*)::int "all", coalesce(sum(spent),0)::int spent, ${n(`state='regular'`)} regular, coalesce(sum(spent) filter (where state='regular'),0)::int regular_spent, ${n(`state='gone'`)} gone, ${n(`state='fresh'`)} fresh, ${n('owed > 0')} owe, coalesce(sum(owed),0)::int owed, ${n('missed > 0')} missed,
    ${n(`state='regular' and next is null and not elsewhere`)} regular_idle, coalesce(sum(spent) filter (where state='fresh'),0)::int fresh_spent from people`, [venue.id, venue.tz]))!
}

/** Visits and what was paid for them, in equal stretches of seven days that end now, oldest first. A new venue starts at its first visit. */
export async function weeks(db: Db, user: User, venue: Venue, n = 8) {
  await requireStaff(db, user, venue.id)
  const rows = await db.all<{ ago: number; visits: number; paid: number }>(`${PEOPLE(user)} select least($3::int, floor(extract(epoch from now() - s) / 604800))::int as ago, count(*)::int visits, coalesce(sum(money),0)::int paid from b where came group by 1`, [venue.id, venue.tz, n])
  const first = Math.min(n, Math.max(0, ...rows.map((r) => r.ago + 1)))
  return Array.from({ length: first }, (_, k) => { const ago = first - 1 - k, r = rows.find((r) => r.ago === ago); return { ago, visits: r?.visits ?? 0, paid: r?.paid ?? 0 } })
}

// ---- Several venues of one owner ----

/** One person at one or more venues. Money stays apart for each currency. */
export interface Everywhere extends Pick<Customer, 'ref' | 'name' | 'phone' | 'names' | 'visits' | 'coming' | 'missed' | 'first_visit' | 'last_visit' | 'next' | 'elsewhere' | 'state' | 'every' | 'wrote'> {
  /** Where they play, the venue they come to most first. */ at: { venue: Venue; p: Customer }[]
  spent: Sums; owed: Sums
}
type Raw = Customer & { recent: number; uids: number[] | null }
/** The same as `sum` in owner.ts, which can't be loaded from here: it needs this file first. */
const sum = (list: { currency: string; n: number }[]) => { const out: Sums = new Map(); for (const { currency, n } of list) out.set(currency, (out.get(currency) ?? 0) + n); return out }
const early = (l: (Date | null)[]) => l.reduce<Date | null>((a, b) => (!a || (b && b < a) ? b : a), null), late = (l: (Date | null)[]) => l.reduce<Date | null>((a, b) => (!a || (b && b > a) ? b : a), null)
/** Puts the lines of several venues together: the same phone number or the same account is one person. A name alone is not, because two venues can each have an Ahmad. */
function together(rows: { venue: Venue; p: Raw }[], now: Date): Everywhere[] {
  const group = new Map<string, { venue: Venue; p: Raw }[]>()
  for (const [i, r] of rows.entries()) {
    const keys = [...(r.p.phone ? [`p${r.p.phone}`] : []), ...(r.p.uids ?? []).map((u) => `u${u}`)]
    if (!keys.length) keys.push(`n${i}`)
    // Somebody can be known by the number here and by the account there, and this line ties both.
    const all = [...new Set([...keys.flatMap((k) => group.get(k) ?? []), r])]
    for (const m of all) for (const k of [...(m.p.phone ? [`p${m.p.phone}`] : []), ...(m.p.uids ?? []).map((u) => `u${u}`)]) group.set(k, all)
    for (const k of keys) group.set(k, all)
  }
  return [...new Set(group.values())].map((list) => {
    const at = [...list].sort((a, b) => b.p.visits - a.p.visits || +b.p.last - +a.p.last), one = [...list].sort((a, b) => b.p.ref - a.p.ref)[0]!.p, add = (f: (p: Raw) => number) => list.reduce((n, r) => n + f(r.p), 0), money = (f: (p: Raw) => number) => sum(list.filter((r) => f(r.p)).map((r) => ({ currency: r.venue.currency, n: f(r.p) })))
    const visits = add((p) => p.visits), missed = add((p) => p.missed), first = early(list.map((r) => r.p.first_visit)), last = late(list.map((r) => r.p.last_visit)), next = early(list.map((r) => r.p.next)), ago = (d: Date) => (+now - +d) / 864e5
    const every = visits > 1 ? Math.max(1, Math.round((+last! - +first!) / 864e5 / (visits - 1))) : null, since = first ?? next
    // The same steps as in PEOPLE, over all venues: a regular of one who now plays at the other has not gone.
    const state: State = visits >= 3 && !next && ago(last!) > Math.max(14, 2 * every!) && ago(last!) < 180 ? 'gone' : add((p) => p.recent) >= 4 ? 'regular' : visits <= 2 && !missed && since && ago(since) < 21 ? 'fresh' : 'some'
    return { ref: one.ref, name: one.name, phone: one.phone ?? list.find((r) => r.p.phone)?.p.phone ?? null, names: [...new Set(list.flatMap((r) => r.p.names))], visits, coming: add((p) => p.coming), missed, first_visit: first, last_visit: last, next, elsewhere: list.some((r) => r.p.elsewhere), state, every, wrote: late(list.map((r) => r.p.wrote)), at: at.map(({ venue, p }) => ({ venue, p: tidy(p) })), spent: money((p) => p.spent), owed: money((p) => p.owed) }
  })
}
const people = async (db: Db, user: User, venues: Venue[], now = new Date()) => {
  for (const v of venues) await requireStaff(db, user, v.id)
  return together((await Promise.all(venues.map(async (venue) => (await db.all<Raw>(`${PEOPLE(user)} select * from people`, [venue.id, venue.tz])).map((p) => ({ venue, p }))))).flat(), now)
}
/** A regular with nothing booked, at any venue of this manager. */
export const idle = (p: Pick<Customer, 'state' | 'next' | 'elsewhere'>) => p.state === 'regular' && !p.next && !p.elsewhere
const shows = (p: Everywhere, k: Show) => k === 'owe' ? p.owed.size > 0 : k === 'missed' ? p.missed > 0 : k === 'idle' ? idle(p) : p.state === k
export type AllGroups = Omit<Groups, 'spent' | 'regular_spent' | 'fresh_spent' | 'owed'> & Record<'spent' | 'regular_spent' | 'fresh_spent' | 'owed', Sums>
/** Everybody who books at any of these venues, each person once, and how many stand where. */
export async function everywhere(db: Db, user: User, venues: Venue[], f: { q?: string; show?: Show | Show[]; limit?: number } = {}) {
  const show = some(f.show), alone = show?.length === 1 ? show[0] : undefined
  const all = await people(db, user, venues), q = plain(western(clip(f.q, 60))), digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '').replace(/^0+/, '') : '', limit = f.limit ?? 50
  const worth = (s: Sums) => [...s.values()].reduce((n, m) => n + m, 0), alike = new Set(venues.map((v) => v.currency)).size === 1
  // Amounts of two currencies can't be held against each other, so then the one who comes most is first.
  const rank = (p: Everywhere) => alone === 'missed' ? p.missed : !alike ? p.visits : worth(alone === 'owe' ? p.owed : p.spent)
  const list = all.filter((p) => (!show || show.some((k) => shows(p, k))) && (!q || plain(p.names.join(' ')).includes(q) || (digits && p.phone?.includes(digits))))
    .sort((a, b) => (alone === 'fresh' ? +(b.first_visit ?? b.next ?? 0) - +(a.first_visit ?? a.next ?? 0) : 0) || rank(b) - rank(a) || b.ref - a.ref)
  const n = (k: Show) => all.filter((p) => shows(p, k)).length, money = (l: Everywhere[], k: 'spent' | 'owed') => sum(l.flatMap((p) => [...p[k]].map(([currency, n]) => ({ currency, n }))))
  const groups: AllGroups = { all: all.length, spent: money(all, 'spent'), regular: n('regular'), regular_spent: money(all.filter((p) => p.state === 'regular'), 'spent'), gone: n('gone'), fresh: n('fresh'), fresh_spent: money(all.filter((p) => p.state === 'fresh'), 'spent'), owe: n('owe'), owed: money(all, 'owed'), missed: n('missed'), regular_idle: n('idle') }
  return { list: list.slice(0, limit), more: list.length > limit, found: list.length, groups }
}
/** One of them, found by any booking they made at one of these venues. */
export async function somebody(db: Db, user: User, venues: Venue[], ref: number) {
  const b = await db.one<{ venue_id: number }>(`select c.venue_id from bookings b join courts c on c.id=b.court_id where b.id=$1 and c.venue_id = any($2::bigint[])`, [ref, venues.map((v) => v.id)]), venue = b && venues.find((v) => v.id === b.venue_id)
  if (!venue) throw new AppError('err_not_found', 404)
  const { person } = await customer(db, user, venue, ref), p = (await people(db, user, venues)).find((p) => p.at.some((a) => a.venue.id === venue.id && a.p.ref === person.ref))
  if (!p) throw new AppError('err_not_found', 404)
  return p
}

export type Visit = Pick<Booking, 'id' | 'starts' | 'ends' | 'status' | 'price_minor' | 'paid_minor' | 'note' | 'customer_note' | 'series_id' | 'court'> & { day: string }
/** Whoever made this booking, and everything they booked here. */
export async function customer(db: Db, user: User, venue: Venue, ref: number) {
  await requireStaff(db, user, venue.id)
  const who = (await db.one(`select ${WHO} who from bookings b join courts c on c.id=b.court_id where b.id=$2 and c.venue_id=$1 and b.kind='booking'`, [venue.id, ref]))?.who
  const person = who && (await db.one<Customer>(`${PEOPLE(user)} select * from people where who=$3`, [venue.id, venue.tz, who]))
  if (!person) throw new AppError('err_not_found', 404)
  const rows = await db.all<Visit & { court_id: number }>(
    `select b.id, lower(b.during) starts, upper(b.during) ends, b.status, b.price_minor, b.paid_minor, b.note, b.customer_note, b.series_id, c.name court, b.court_id
       from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and ${WHO}=$2 order by lower(b.during) desc limit 100`, [venue.id, who])
  const days = await dayOf(db, await courts(db, venue.id, true), rows, venue.tz)
  return { person: tidy(person), visits: rows.map(({ court_id: _, ...b }, i): Visit => ({ ...b, day: days[i]! })) }
}

/** The next two weeks' first free evening at their usual weekday, time and court, or on another court of the same kind. */
export async function usualFree(db: Db, venue: Venue, p: Customer, now = new Date()) {
  if (p.weekday === null || p.start_min === null || venue.status !== 'live') return null
  const minutes = DURATIONS.filter((n) => n <= (p.minutes ?? 60)).at(-1) ?? DURATIONS[0]!, T = today(venue.tz, now), list = await courts(db, venue.id), sport = list.find((c) => c.id === p.court_id)?.sport
  if (!sport) return null
  for (let n = 0; n < 14; n++) {
    const date = addDays(T, n)
    if (weekday(date) !== p.weekday || at(date, p.start_min, venue.tz) <= now) continue
    const free = (await availability(db, venue, date, minutes, sport, now)).filter((a) => a.slots.some((s) => s.start_min === p.start_min)), hit = free.find((a) => a.court.id === p.court_id) ?? free[0]
    if (hit) return { date, start_min: p.start_min, minutes, court_id: hit.court.id, court: hit.court.name, at: at(date, p.start_min, venue.tz) }
  }
  return null
}
export const WRITE = ['invite', 'thanks', 'owe', 'offer'] as const
export type Write = (typeof WRITE)[number]
/** The one thing worth saying to somebody now. Money first, then an empty diary. Regulars who come at all hours are left alone. */
export const nextStep = (p: Customer): Write | null => p.owed > 0 ? 'owe' : p.next || p.elsewhere || p.quiet ? null : p.state === 'fresh' ? 'thanks' : p.visits && (p.state !== 'regular' || p.weekday !== null) ? 'invite' : null
/** What the message needs. The venue presses send in WhatsApp, and the history says that it was opened. */
export async function writeTo(db: Db, user: User, venue: Venue, ref: number, what: Write) {
  const { person, visits } = await customer(db, user, venue, ref)
  if (what === 'owe' ? !person.owed : person.quiet || (what === 'offer' ? !person.phone : !person.visits)) throw new AppError('err_status', 409)
  const lang = (await db.one(`select coalesce(b.guest_lang, u.lang) lang from bookings b left join users u on u.id=b.user_id where b.id=$1`, [person.ref]))?.lang as string | undefined
  await db.tx(async (q) => {
    if (what === 'owe') await q.all(`update bookings set pay_asked_at=now() where id = any($1::bigint[])`, [visits.filter((b) => ['confirmed', 'completed'].includes(b.status) && b.ends <= new Date() && b.price_minor > b.paid_minor).map((b) => b.id)])
    await record(q, venue.id, user, 'customer_messaged', { booking: person.ref, about: what })
  })
  return { person, lang, usual: what === 'invite' ? await usualFree(db, venue, person) : null }
}

/** Whether this number gets offers. Asking for money that is due is something else. */
export async function setQuiet(db: Db, user: User, venue: Venue, ref: number, quiet: boolean) {
  const { person } = await customer(db, user, venue, ref)
  if (!person.phone) throw new AppError('err_phone')
  await db.all(quiet ? `insert into no_offers (venue_id, phone) values ($1,$2) on conflict do nothing` : `delete from no_offers where venue_id=$1 and phone=$2`, [venue.id, person.phone])
}
/** Gives a customer known only by name their number, on every booking the venue made for that name. */
export async function addNumber(db: Db, user: User, venue: Venue, ref: number, raw: string) {
  const { person } = await customer(db, user, venue, ref)
  if (person.phone) throw new AppError('err_status', 409)
  const phone = normalPhone(raw, venue.dial)
  await db.tx(async (q) => {
    await q.all(`update bookings b set customer_phone=$3 from courts c where c.id=b.court_id and c.venue_id=$1 and b.kind='booking' and b.customer_phone is null and b.user_id is null and lower(trim(b.customer_name)) = (select lower(trim(customer_name)) from bookings where id=$2)`, [venue.id, ref, phone])
    await record(q, venue.id, user, 'phone_added', { booking: ref })
  })
}
/** Times that are free on a day, a few for each court, with what one hour costs. Afternoon and evening come first. */
export async function freeTimes(db: Db, venue: Venue, date: string, now = new Date()) {
  const out: { court: string; times: Date[]; price: number; /** The dearest of these times. */ top: number }[] = []
  if (venue.status !== 'live') return out
  for (const { court, slots } of await availability(db, venue, date, 60, undefined, now)) {
    const late = slots.filter((s) => s.start_min >= 960), pick: typeof slots = []
    for (const s of late.length ? late : slots) if (pick.length < 3 && (!pick.length || s.start_min >= pick.at(-1)!.start_min + 60)) pick.push(s)
    if (pick.length) out.push({ court: court.name, times: pick.map((s) => at(date, s.start_min, venue.tz)), price: Math.min(...pick.map((s) => s.price_minor)), top: Math.max(...pick.map((s) => s.price_minor)) })
  }
  return out
}

// ---- Counting the cash ----

export interface Count { id: number; at: Date; since: Date; who: string | null; float_minor: number; taken_minor: number; out_minor: number; counted_minor: number; note: string; /** Nothing was counted before it, so it only says what the drawer holds. */ first: boolean; /** Below zero when cash is missing. */ difference: number }
const COUNT = `select k.id, k.at, k.since, coalesce(u.name, k.counted_by) who, k.float_minor, k.taken_minor, k.out_minor, k.counted_minor, k.note, not exists (select 1 from cash_counts e where e.venue_id=k.venue_id and e.undone_at is null and e.id < k.id) "first",
  k.counted_minor - (k.float_minor + k.taken_minor - k.out_minor) difference from cash_counts k left join users u on u.id=k.user_id where k.venue_id=$1 and k.undone_at is null order by k.id desc`

/** Until six in the morning it is still the evening before, as on the owner's home page. */
const dayStart = (tz: string, now: Date) => at(localMin(now, tz) < 360 ? addDays(today(tz, now), -1) : today(tz, now), 360, tz)
async function waiting(q: Q, venue: Venue, now: Date) {
  // The first count ever, even one taken back, covers its own day. After that, everything not yet counted belongs to the next one.
  const first = await q.one<{ since: Date }>(`select since from cash_counts where venue_id=$1 order by id limit 1`, [venue.id])
  const rows = await q.all<{ payment_id: number | null; pass_payment_id: number | null; amount_minor: number; created_at: Date; customer_name: string }>(
    `select payment_id, pass_payment_id, amount_minor, created_at, customer_name from money_in where venue_id=$1 and method='cash' and cash_count_id is null and created_at >= $2 order by created_at, payment_id, pass_payment_id`, [venue.id, first?.since ?? dayStart(venue.tz, now)])
  return { rows, taken: rows.reduce((n, p) => n + p.amount_minor, 0) }
}
export async function cash(db: Db, user: User, venue: Venue, now = new Date()) {
  await requireStaff(db, user, venue.id)
  const counts = await db.all<Count>(`${COUNT} limit 30`, [venue.id]), { rows, taken } = await waiting(db, venue, now)
  return { counts, rows, taken, since: counts[0]?.at ?? dayStart(venue.tz, now), float: counts[0]?.counted_minor ?? 0, known: counts.length > 0 }
}

export type Cut = Entry & { /** What is recorded for the booking now. */ paid: number; /** A payment of it that the front desk took back. */ back: number }
/** Bookings the front desk cancelled or made cheaper since a manager last counted, for at most a week. A count at the counter doesn't take them out of sight.
 *  One that was typed in there by mistake is left out: gone within ten minutes, and nobody ever paid for it. */
export async function cutAtDesk(db: Db, user: User, venue: Venue, now = new Date()): Promise<Cut[]> {
  if (user.desk) throw new AppError('err_not_staff', 403)
  const rows = await db.all<{ id: number; paid: number; back: number }>(`select h.id, b.paid_minor paid, coalesce((select sum((u.data->>'amount')::bigint) from history u where u.booking_id=b.id and u.via='desk' and u.action='payment_undone'), 0)::int back
      from history h join bookings b on b.id=h.booking_id
      where h.venue_id=$1 and h.via='desk' and h.at > greatest($2::timestamptz - interval '7 days', (select max(at) from cash_counts where venue_id=$1 and user_id is not null and undone_at is null))
        and (${CHEAPER} or (h.action='moved' and h.data->'to' ? 'usual') or (h.action='cancelled' and not (not exists (select 1 from payments p where p.booking_id=b.id)
          and exists (select 1 from history a where a.booking_id=b.id and a.via='desk' and a.action='added' and h.at - a.at < interval '10 minutes'))))
      order by h.id desc limit 100`, [venue.id, now]), of = new Map(rows.map((r) => [r.id, r]))
  return (await history(db, user, [venue.id], { ids: rows.map((r) => r.id), limit: 100 })).list.map((e) => ({ ...e, paid: of.get(e.id)!.paid, back: of.get(e.id)!.back }))
}

export type PassGame = Entry & { /** Whose package it was. */ holder: string; /** The booking is under another name. */ other: boolean }
/** Games that the front desk paid from a package since a manager last counted, for at most a week. Whoever types a holder's number can use their games, so it is said whose they were. */
export async function passesAtDesk(db: Db, user: User, venue: Venue, now = new Date()): Promise<PassGame[]> {
  if (user.desk) throw new AppError('err_not_staff', 403)
  const rows = await db.all<{ id: number; holder: string; other: boolean }>(`select max(h.id) id, s.customer_name holder, lower(trim(s.customer_name)) <> lower(trim(b.customer_name)) other
      from history h join bookings b on b.id=h.booking_id join pass_uses x on x.booking_id=b.id and x.undone_at is null join passes s on s.id=x.pass_id
      where h.venue_id=$1 and h.via='desk' and h.action='pass_used' and h.at > greatest($2::timestamptz - interval '7 days', (select max(at) from cash_counts where venue_id=$1 and user_id is not null and undone_at is null))
      group by b.id, s.id order by 1 desc limit 100`, [venue.id, now]), of = new Map(rows.map((r) => [r.id, r]))
  return (await history(db, user, [venue.id], { ids: rows.map((r) => r.id), limit: 100 })).list.map((e) => ({ ...e, holder: of.get(e.id)!.holder, other: of.get(e.id)!.other }))
}

/** What was counted last time is what the drawer began with, unless somebody says otherwise. The first count ever only says what is in it.
 *  `seen` is the cash the person was shown. Money taken while they were counting means they have to look again. */
export async function countCash(db: Db, user: User, venue: Venue, i: { counted: number; seen: number; float?: number; out?: number; note?: string }, now = new Date()) {
  await requireStaff(db, user, venue.id)
  const out = i.out ?? 0
  if (![i.counted, i.float ?? 0, out].every((n) => Number.isInteger(n) && n >= 0) || !Number.isInteger(i.seen)) throw new AppError('err_money')
  return db.tx(async (q) => {
    // One count at a time for a venue.
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const last = await q.one<{ at: Date; counted_minor: number }>(`select at, counted_minor from cash_counts where venue_id=$1 and undone_at is null order by id desc limit 1`, [venue.id]), { rows, taken } = await waiting(q, venue, now)
    if (taken !== i.seen) throw new AppError('err_cash_moved', 409)
    const float = i.float ?? (last ? last.counted_minor : Math.max(0, i.counted + out - taken))
    const id = (await q.one(`insert into cash_counts (venue_id,user_id,since,float_minor,taken_minor,out_minor,counted_minor,note,counted_by,device_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [venue.id, user.desk ? null : user.id, last?.at ?? dayStart(venue.tz, now), float, taken, out, i.counted, clip(i.note, 200), user.desk ? user.name : null, user.desk?.device ?? null]))!.id as number
    await q.all(`update payments set cash_count_id=$1 where id = any($2::bigint[])`, [id, rows.flatMap((p) => p.payment_id ?? [])])
    await q.all(`update pass_payments set cash_count_id=$1 where id = any($2::bigint[])`, [id, rows.flatMap((p) => p.pass_payment_id ?? [])])
    const difference = i.counted - (float + taken - out)
    await record(q, venue.id, user, 'cash_count', { amount: i.counted, difference })
    return { id, difference, first: !last }
  })
}
/** Somebody had taken cash out of the drawer. That is said about the latest count, and stays visible beside it. */
export async function tookOut(db: Db, user: User, venue: Venue, id: number, out: number, note?: string) {
  await requireStaff(db, user, venue.id)
  if (!Number.isInteger(out) || out < 0) throw new AppError('err_money')
  return db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const k = await q.one<{ counted_minor: number; difference: number }>(`update cash_counts set out_minor=$3, note=$4 where id=$2 and id=(select max(id) from cash_counts where venue_id=$1 and undone_at is null)
      returning counted_minor, counted_minor - (float_minor + taken_minor - out_minor) difference`, [venue.id, id, out, clip(note, 200)])
    if (!k) throw new AppError('err_status', 409)
    await record(q, venue.id, user, 'cash_count', { amount: k.counted_minor, difference: k.difference, out })
    return { difference: k.difference, first: false }
  })
}
/** Takes back the latest count, for a slip of the finger. Its cash waits for the next one again. */
export async function undoCount(db: Db, user: User, venue: Venue, id: number) {
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => {
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const k = await q.one(`update cash_counts set undone_at=now() where id=$2 and id=(select max(id) from cash_counts where venue_id=$1 and undone_at is null) returning counted_minor`, [venue.id, id])
    if (!k) throw new AppError('err_status', 409)
    await q.all(`update payments set cash_count_id=null where cash_count_id=$1`, [id])
    await q.all(`update pass_payments set cash_count_id=null where cash_count_id=$1`, [id])
    await record(q, venue.id, user, 'cash_count_off', { amount: k.counted_minor })
  })
}
