/** The week of one venue in a few numbers, for the email an admin sends its owner. The app never sends it: an admin reads it, sends it from their own mail, and says so. */
import type { Db } from '../db.ts'
import { AppError, addDays, at, clip, isDate, isMail, today, type User } from './base.ts'
import { only } from './outreach.ts'
import type { Venue } from './venues.ts'

export interface Week {
  /** Its first day. */ from: string; to: string
  games: number; before: number; minutes: number; /** Booked by the customers themselves. */ online: number; money: number; money_before: number
  /** Games of this week that are not marked as paid. */ owed: number; owed_n: number; missed: number; /** Requests nobody answered in time. */ ran_out: number; /** People who had never been here. */ fresh: number
  /** Games on each day, from the first. */ days: number[]; /** Already booked for the week after. */ next: number
}
/** The first day of the last week that is over, in a country whose week begins on `start` (0 is Sunday). */
export const lastWeek = (tz: string, start: number, now = new Date()) => { const d = today(tz, now), day = new Date(d).getUTCDay(); return addDays(d, -((day - start + 7) % 7) - 7) }

export async function week(db: Db, admin: User, v: Venue, from: string): Promise<Week> {
  only(admin)
  if (!isDate(from)) throw new AppError('err_date')
  const [was, a, b, after] = [-7, 0, 7, 14].map((n) => at(addDays(from, n), 0, v.tz)) as [Date, Date, Date, Date], OF = `from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking'`, CAME = `b.status in ('confirmed','completed')`, IN = `lower(b.during) >= $2 and lower(b.during) < $3`
  const n = (await db.one(`select count(*) filter (where ${CAME})::int games, coalesce(sum(extract(epoch from upper(b.during) - lower(b.during)) / 60) filter (where ${CAME}),0)::int minutes, count(*) filter (where ${CAME} and b.source in ('web','assistant'))::int online,
      count(*) filter (where b.status='no_show')::int missed, count(*) filter (where b.status='expired')::int ran_out,
      coalesce(sum(b.price_minor - b.paid_minor) filter (where ${CAME} and b.price_minor > b.paid_minor),0)::int owed, count(*) filter (where ${CAME} and b.price_minor > b.paid_minor)::int owed_n ${OF} and ${IN}`, [v.id, a, b]))!
  const count = async (x: Date, y: Date) => (await db.one(`select count(*)::int n ${OF} and ${CAME} and ${IN}`, [v.id, x, y]))!.n as number
  const money = async (x: Date, y: Date) => (await db.one(`select coalesce(sum(p.amount_minor),0)::int n from money_in p where p.venue_id=$1 and p.created_at >= $2 and p.created_at < $3`, [v.id, x, y]))!.n as number
  // Only a number says who somebody is. Two people can share a name.
  const fresh = (await db.one(`select count(*)::int n from (select b.customer_phone, min(lower(b.during)) first ${OF} and ${CAME} and b.customer_phone is not null group by 1) x where first >= $2 and first < $3`, [v.id, a, b]))!.n as number
  const by = await db.all<{ day: string; n: number }>(`select to_char(lower(b.during) at time zone $4, 'YYYY-MM-DD') as day, count(*)::int n ${OF} and ${CAME} and ${IN} group by 1`, [v.id, a, b, v.tz])
  return { ...(n as Pick<Week, 'games' | 'minutes' | 'online' | 'missed' | 'ran_out' | 'owed' | 'owed_n'>), from, to: addDays(from, 6), before: await count(was, a), money: await money(a, b), money_before: await money(was, a), fresh, days: Array.from({ length: 7 }, (_, i) => by.find((r) => r.day === addDays(from, i))?.n ?? 0), next: await count(b, after) }
}

export interface Reader { /** Nobody has checked this address yet: it is the public one of the venue. */ hint: string | null; email: string; lang: string; off: boolean; owner: string | null }
/** The venues somebody runs here, and where their email goes. */
export async function readers(db: Db, admin: User, samples: boolean) {
  only(admin)
  return db.all<Venue & Reader>(`select v.*, v.tax_percent::float8 tax_percent, null::bigint logo, c.tz, c.currency, c.dial, c.country, v.email hint, coalesce(w.email,'') email, coalesce(w.lang, u.lang, 'en') lang, coalesce(w.off, false) off, u.name as owner
    from venues v join cities c on c.id=v.city_id left join weekly_to w on w.venue_id=v.id
    join lateral (select u.name, u.lang from venue_staff s join users u on u.id=s.user_id where s.venue_id=v.id order by not exists (select 1 from testers t where t.user_id=u.id) desc, u.id limit 1) u on true
    where v.status <> 'hidden' and v.is_sample=$1 and v.demo_until is null order by v.name_en`, [samples]) as Promise<(Venue & Reader & { country: string })[]>
}
export interface Sent { venue_id: number; at: Date; email: string; body: string }
export const sent = (db: Db, week: string) => db.all<Sent>(`select venue_id, at, email, body from weekly_sent where week=$1`, [week])
const mail = (s?: string) => { const e = clip(s, 160); if (!isMail(e)) throw new AppError('err_email'); return e }
const venueOf = async (db: Db, slug: string) => { const v = await db.one<{ id: number }>(`select id from venues where slug=$1 and exists (select 1 from venue_staff where venue_id=venues.id)`, [slug]); if (!v) throw new AppError('err_not_found', 404); return v.id }
export async function setReader(db: Db, admin: User, slug: string, f: { email?: string; lang?: string; off?: boolean }) {
  only(admin)
  await db.all(`insert into weekly_to (venue_id, email, lang, off) values ($1,coalesce($2,''),coalesce($3,'en'),coalesce($4,false)) on conflict (venue_id) do update set email=coalesce($2, weekly_to.email), lang=coalesce($3, weekly_to.lang), off=coalesce($4, weekly_to.off)`,
    [await venueOf(db, slug), f.email === undefined ? null : mail(f.email), f.lang === undefined ? null : f.lang === 'ar' ? 'ar' : 'en', f.off ?? null])
}
/** An admin sent it from their own mail. The words are kept as they went out. */
export async function markSent(db: Db, admin: User, slug: string, f: { week?: string; email?: string; body?: string; lang?: string }) {
  only(admin)
  const body = clip(f.body, 8000), email = mail(f.email), id = await venueOf(db, slug)
  if (!isDate(f.week) || !body) throw new AppError('err_input')
  await setReader(db, admin, slug, { email, lang: f.lang })
  await db.all(`insert into weekly_sent (venue_id, week, email, body) values ($1,$2,$3,$4) on conflict (venue_id, week) do update set at=now(), email=excluded.email, body=excluded.body`, [id, f.week, email, body])
}
export async function unsend(db: Db, admin: User, slug: string, week: string) {
  only(admin)
  if (!isDate(week)) throw new AppError('err_date')
  await db.all(`delete from weekly_sent where venue_id=$1 and week=$2`, [await venueOf(db, slug), week])
}
