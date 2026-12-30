/**
 * The courts of venues that haven't joined, as public sources tell them: how many of which sport, and where they lie when that is known.
 * The rest is arranged by us, so every drawing of it says that the venue hasn't confirmed it.
 */
import type { Db } from '../db.ts'
import { isSport } from './base.ts'
import { COVERS, layout, MAP_H, MAP_W, type Box, type Court, type Cover, type Venue } from './venues.ts'

export interface Draft { courts: { sport: string; count: number }[]; /** There may be courts we know nothing about. */ more?: boolean; /** Where they lie, in steps of the court map. */ boxes?: (Box & { sport: string })[]; /** The middle of them. */ at?: { lat: number; lng: number }; /** The venue's own page for bookings. */ booking?: string; /** Whether its courts are indoor or outdoor, where a source says so. */ covers?: Cover[] }
/** More than this can't be read on a small drawing. */
const MOST = 24
/** Steps for one metre when a court on the city map has its real size (STEP in public/venue-kit.js is 6.5 metres). */
const LIFE = 1 / 6.5
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : undefined
const list = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]
const web = (v: unknown) => { try { const u = new URL(String(v)); return ['http:', 'https:'].includes(u.protocol) ? u.href : undefined } catch { return undefined } }
const named = (s: unknown) => { const k = String(s ?? '').toLowerCase(); return k === 'football' || k === 'futsal' ? 'soccer' : k }

/** One venue of the researched file, or nothing when it says too little to draw. */
export function draftOf(r: Record<string, unknown>): Draft | undefined {
  const page = r.booking as Record<string, unknown> | null, booking = page?.sure === false ? undefined : web(page?.url), found = new Map<string, number>()
  // Smaller pitches on the ground of a bigger one are the same ground, so they are not drawn again.
  if (r.draft !== 'none') for (const c of list(r.courts)) { const sport = named(c.sport), n = num(c.count); if (isSport(sport) && n && n > 0 && c.shares_ground !== true) found.set(sport, Math.min(MOST, (found.get(sport) ?? 0) + Math.floor(n))) }
  let left = MOST; const courts = [...found].flatMap(([sport, n]) => { const count = Math.min(n, left); left -= count; return count > 0 ? [{ sport, count }] : [] })
  if (!courts.length && !booking) return
  const covers = COVERS.filter((k) => list(r.courts).some((c) => c.setting === k))
  return { courts, ...(covers.length ? { covers } : {}), ...(r.more === true ? { more: true } : {}), ...(r.draft === 'layout' ? placed(r.layout as Record<string, unknown> | null) : {}), ...(booking ? { booking } : {}) }
}
/** Metres from the north-west corner, to the middle of each court, become steps of the court map. A whole place at a slant is turned straight, so that its courts don't run into each other.
 *  Courts lie closer together on the ground than on the drawings of others, so they are drawn larger than life where there is room. */
function placed(layout: Record<string, unknown> | null): Pick<Draft, 'boxes' | 'at'> {
  const courts = list(layout?.courts), origin = layout?.origin as Record<string, unknown> | undefined, [lat, lng] = [num(origin?.lat), num(origin?.lng)]
  // How far most courts lean, between -45 and 45 degrees. Four times the angle makes both sides of a court count alike.
  const lean = courts.map((c) => ((num(c.angle_deg) ?? 0) * Math.PI) / 45), turn = Math.atan2(lean.reduce((n, a) => n + Math.sin(a), 0), lean.reduce((n, a) => n + Math.cos(a), 0)) / 4, sin = Math.sin(turn), cos = Math.cos(turn)
  const all = courts.slice(0, MOST).flatMap((c) => { const sport = named(c.sport), [x, y, l, w] = [c.x_m, c.y_m, c.length_m, c.width_m].map(num), a = ((((num(c.angle_deg) ?? 0) - (turn * 180) / Math.PI) % 180) + 180) % 180, tall = a > 45 && a < 135
    if (!isSport(sport) || x === undefined || y === undefined || !l || !w || l < 0 || w < 0) return []
    const [across, down] = tall ? [w, l] : [l, w]; return [{ sport, x: x * cos + y * sin - across / 2, y: y * cos - x * sin - down / 2, w: across, h: down }] })
  if (!all.length || all.length < courts.length) return {}
  const x0 = Math.min(...all.map((b) => b.x)), y0 = Math.min(...all.map((b) => b.y)), wide = Math.max(...all.map((b) => b.x + b.w)) - x0, high = Math.max(...all.map((b) => b.y + b.h)) - y0
  const k = Math.min(.4, Math.max(LIFE, Math.min((MAP_W - 2) / wide, (MAP_H - 2) / high))), fine = (n: number) => Math.round(n * 100) / 100, mx = x0 + wide / 2, my = y0 + high / 2, [east, south] = [mx * cos - my * sin, mx * sin + my * cos]
  return { boxes: all.map((b) => ({ sport: b.sport, x: fine(1 + (b.x - x0) * k), y: fine(1 + (b.y - y0) * k), w: fine(b.w * k), h: fine(b.h * k) })),
    ...(lat !== undefined && lng !== undefined ? { at: { lat: lat - south / 110570, lng: lng + east / (111320 * Math.cos((lat * Math.PI) / 180)) } } : {}) }
}
/** Where each court is drawn. */
export function drawn(d: Draft): (Box & { sport: string })[] {
  if (d.boxes) return d.boxes
  const made = d.courts.flatMap(({ sport, count }) => Array.from({ length: count }, () => sport)).map((sport, i) => ({ id: i + 1, sport, parts: [], ties: [], map_x: null, map_y: null, map_w: null, map_h: null }) as unknown as Court), at = layout(made)
  return made.map((c) => ({ sport: c.sport, ...at.get(c.id)! }))
}
/** Whoever joined draws their own courts, so theirs are left alone. */
export async function importDrafts(db: Db, rows: Record<string, unknown>[]) {
  let saved = 0
  for (const r of rows) if (await db.one(`update venues set draft=$2 where slug=$1 and status <> 'live' and not is_sample returning id`, [String(r.id ?? ''), JSON.stringify(draftOf(r) ?? null)])) saved++
  return saved
}
/** The city's own places are booked with a national number on the city's site, and not in a chat. */
export const byCity = (v: Pick<Venue, 'booking_url'>) => { const url = web(v.booking_url); return !!url && /(^|\.)ammancity\.gov\.jo$/.test(new URL(url).hostname) }
/** Where such a venue takes bookings itself. The city's pages are about parks and not about a court. */
export const siteOfVenue = (v: Pick<Venue, 'draft' | 'booking_url'>) => v.draft?.booking ?? (byCity(v) ? undefined : web(v.booking_url))
