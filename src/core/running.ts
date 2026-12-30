/** How the whole site is doing, for whoever runs it: venues, their bookings and where those come from. */
import type { Db } from '../db.ts'
import { AppError, addDays, today, type User } from './base.ts'
import { only } from './outreach.ts'

export interface VenueLine { id: number; slug: string; name_en: string; name_ar: string | null; live: boolean; now: number; before: number; online: number; /** The last time somebody of the venue did something here. */ seen: Date | null; courts: number }
export interface Running {
  /** Only made-up venues so far, so the numbers are theirs. */ samples: boolean; joined: number
  /** A customer booked there by themselves in the last 14 days, and the venue took it. */ taking: number; played: number
  /** Bookings made in the time, by how they came in. */ made: { online: number; venue: number; assistant: number }; before: number; channels: { channel: string; n: number }[]
  /** Games on the courts in each of the last 12 weeks, oldest first. The last one is not over. */ weeks: { from: string; n: number }[]; venues: VenueLine[]
}
/** Whether a real venue has joined. Until then the pages show the made-up ones and say so. */
export const real = async (db: Db) => !!(await db.one(`select 1 from venues v where not is_sample and status <> 'hidden' and exists (select 1 from venue_staff where venue_id=v.id)`))
export async function running(db: Db, admin: User, days: number, samples: boolean, now = today('Asia/Amman')): Promise<Running> {
  only(admin)
  if (!Number.isInteger(days) || days < 1) throw new AppError('err_input')
  const OF = `from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id where b.kind='booking' and v.is_sample=$1 and v.demo_until is null`, KEPT = `b.status in ('pending','confirmed','completed','no_show')`, start = addDays(now, -new Date(now).getUTCDay())
  const venues = await db.all<VenueLine>(`select v.id, v.slug, v.name_en, v.name_ar, v.status='live' live, (select count(*)::int from courts where venue_id=v.id and active) courts, coalesce(n.now,0) as now, coalesce(n.before,0) as before, coalesce(n.online,0) online,
      (select max(at) from history h where h.venue_id=v.id and h.via in ('site','desk','assistant') and exists (select 1 from venue_staff s where s.venue_id=v.id and s.user_id=h.user_id)) seen
    from venues v left join (select c.venue_id, count(*) filter (where b.created_at > now() - make_interval(days => $2))::int as now, count(*) filter (where b.created_at <= now() - make_interval(days => $2))::int as before,
        count(*) filter (where b.created_at > now() - make_interval(days => $2) and b.source in ('web','assistant'))::int online ${OF} and ${KEPT} and b.created_at > now() - make_interval(days => 2 * $2) group by 1) n on n.venue_id=v.id
    where v.is_sample=$1 and v.demo_until is null and v.status <> 'hidden' and exists (select 1 from venue_staff where venue_id=v.id) order by 7 desc, v.name_en`, [samples, days])
  const made = (await db.one(`select count(*) filter (where b.source='web')::int online, count(*) filter (where b.source in ('venue','calendar'))::int venue, count(*) filter (where b.source='assistant')::int assistant ${OF} and ${KEPT} and b.created_at > now() - make_interval(days => $2)`, [samples, days])) as Running['made']
  return {
    samples, joined: venues.length, made, venues, before: venues.reduce((n, v) => n + v.before, 0),
    taking: (await db.one(`select count(distinct v.id)::int n ${OF} and b.status in ('confirmed','completed') and b.source in ('web','assistant') and b.created_at > now() - interval '14 days'`, [samples]))!.n,
    played: (await db.one(`select count(*)::int n from results r join matches m on m.id=r.match_id where r.status='confirmed' and m.is_sample=$1`, [samples]))!.n,
    channels: await db.all(`select b.channel, count(*)::int n ${OF} and ${KEPT} and b.channel is not null and b.created_at > now() - make_interval(days => $2) group by 1 order by 2 desc, 1`, [samples, days]),
    weeks: await db.all(`select to_char(d, 'YYYY-MM-DD') as from, (select count(*)::int ${OF} and b.status in ('confirmed','completed') and lower(b.during) <= now() and (lower(b.during) at time zone 'Asia/Amman')::date >= d::date and (lower(b.during) at time zone 'Asia/Amman')::date < d::date + 7) n
      from generate_series($2::date - 77, $2::date, interval '7 days') d order by d`, [samples, start]),
  }
}
