/** Public courts and fields: places anybody can walk onto. Nothing here holds a court for anyone. */
import type { Db, Q } from '../db.ts'
import { AppError, clip, isDate, isSport } from './base.ts'

/** What public sources say. Whatever is missing is not known, and the page then says nothing about it. */
export interface Facts { /** Minutes of the day. `off` is the weekday it is closed, 0 for Sunday. `as_of` is the month of the source. */ hours?: { from: number; to: number; winter?: number; off?: number; as_of?: string }; free?: boolean; /** Families only: always, or on Thursday and Friday. */ families?: 'always' | 'weekend'; book?: { url: string; phone: string } }
export interface PublicCourt { id: number; city_id: number; slug: string; name_en: string; name_ar: string | null; area: string | null; sports: string[]; courts: number; lat: number | null; lng: number | null; surface: string | null; lights: boolean | null; open: 'yes' | 'book' | 'ask'; facts: Facts; venue_slug: string | null; checked_on: string | null; is_sample: boolean
  /** Open games there that still have an empty place, and the next one. */ games: number; next_id: number | null; next_at: Date | null; next_in: number; next_spots: number }

const SELECT = `select p.id, p.city_id, p.slug, p.name_en, p.name_ar, p.area, p.sports, p.courts, p.lat, p.lng, p.surface, p.lights, p.open, p.facts, p.venue_slug, p.checked_on::text checked_on, p.is_sample,
    coalesce(g.n, 0)::int games, g.id next_id, g.starts_at next_at, coalesce(g.taken, 0)::int next_in, coalesce(g.spots, 0)::int next_spots
  from public_courts p left join lateral (select m.id, m.starts_at, m.spots, t.taken, count(*) over () n from matches m, lateral (select m.guests + count(*)::int taken from match_players x where x.match_id=m.id and x.state='in') t
    where m.public_id=p.id and m.status='open' and m.starts_at > now() and t.taken < m.spots order by m.starts_at limit 1) g on true`
/** Those with a game that needs people come first. */
export const publicCourts = (db: Q, cityId: number, sport?: string) =>
  db.all<PublicCourt>(`${SELECT} where p.city_id=$1 and not p.hidden and ($2::text is null or $2 = any(p.sports)) order by g.starts_at nulls last, array_position(array['yes','book','ask'], p.open), p.name_en`, [cityId, sport ?? null])
export async function publicCourt(db: Q, slug: string) {
  const p = await db.one<PublicCourt>(`${SELECT} where p.slug=$1 and not p.hidden`, [slug])
  if (!p) throw new AppError('err_not_found', 404)
  return p
}

const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi ? v : null
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const span = (v: unknown) => { const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(String(v ?? '')); return m && { from: +m[1]! * 60 + +m[2]!, to: +m[3]! * 60 + +m[4]! } }
function factsOf(r: Record<string, any>, book?: Record<string, any>): Facts {
  const h = r.hours ?? {}, all = span(h.daily ?? h.summer), winter = span(h.winter)?.to, off = DAYS.indexOf(h.closed), rules = String(r.family_rules ?? '')
  return { ...(all && { hours: { ...all, ...(winter !== undefined && winter !== all.to && { winter }), ...(off >= 0 && { off }), ...(isDate(h.as_of) && { as_of: h.as_of }) } }), ...(r.fee?.text === 'free' && { free: true }),
    ...(rules && { families: /thursday/i.test(rules) ? 'weekend' as const : 'always' as const }), ...(r.how_to_play === 'book_first' && /^https:/.test(book?.url ?? '') && { book: { url: String(book!.url), phone: clip(book!.phone, 20) } }) }
}
/** Loads the researched list (venues/<city>_public.json). A place where only a map outline says there is a court stays out, and so does one that left the list. */
export async function importPublic(db: Db, file: { places: Record<string, any>[]; city_booking?: Record<string, any> }, city = 'amman') {
  const cityId = (await db.one(`select id from cities where slug=$1`, [city]))!.id, seen: string[] = []
  await db.tx(async (q) => {
    for (const r of file.places) {
      const slug = String(r.id ?? '').replace(/^public-/, ''), courts = (Array.isArray(r.courts) ? r.courts : []).map((c) => ({ sport: c.sport === 'football' ? 'soccer' : c.sport, n: num(c.count, 1, 40) ?? 1 })).filter((c) => isSport(c.sport)), lights = typeof r.lights === 'boolean' ? r.lights : r.lights?.note ? null : r.lights?.has
      if (!['shown', 'likely'].includes(r.status) || !/^[a-z0-9-]{2,80}$/.test(slug) || !r.name || !courts.length) continue
      seen.push(slug)
      await q.all(`insert into public_courts (city_id,slug,name_en,name_ar,area,sports,courts,lat,lng,surface,lights,open,facts,venue_slug,sources,checked_on) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        on conflict (slug) do update set name_en=excluded.name_en, name_ar=excluded.name_ar, area=excluded.area, sports=excluded.sports, courts=excluded.courts, lat=excluded.lat, lng=excluded.lng, surface=excluded.surface, lights=excluded.lights, open=excluded.open, facts=excluded.facts, venue_slug=excluded.venue_slug, sources=excluded.sources, checked_on=excluded.checked_on, hidden=false`,
        [cityId, slug, clip(r.name, 100), clip(r.name_ar, 100) || null, clip(r.area, 60) || null, [...new Set(courts.map((c) => c.sport))], Math.min(40, courts.reduce((n, c) => n + c.n, 0)), num(r.lat, -90, 90), num(r.lng, -180, 180), clip(r.surface, 40) || null, typeof lights === 'boolean' ? lights : null, r.how_to_play === 'book_first' ? 'book' : r.status === 'shown' ? 'yes' : 'ask', JSON.stringify(factsOf(r, file.city_booking)), clip(r.venue_id, 80) || null, (Array.isArray(r.sources) ? r.sources : []).map((s) => clip(s, 300)), isDate(r.checked) ? r.checked : null])
    }
    await q.all(`update public_courts set hidden=true where city_id=$1 and slug <> all($2::text[])`, [cityId, seen])
  })
  return seen.length
}
