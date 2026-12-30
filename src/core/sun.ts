/** When the sun rises and sets at a venue, so its booking page is light by day and dark in the evening. */
import { addDays, at, localMin } from './base.ts'

const RAD = Math.PI / 180, DAY = 864e5
/** Where a time zone lies, for a venue whose place on the map nobody knows yet. */
const MIDDLE: Record<string, [lat: number, lng: number]> = { 'Asia/Amman': [31.95, 35.93], 'Asia/Riyadh': [24.71, 46.68], 'Asia/Dubai': [25.2, 55.27] }

/** Sunrise and sunset in minutes after midnight, exact to a few minutes. Where the sun stays up or down all day, 6 AM and 6 PM. */
export function sunOf(date: string, tz: string, lat?: number | null, lng?: number | null): [rise: number, set: number] {
  const place = lat != null && lng != null ? [lat, lng] as const : MIDDLE[tz]
  if (!place) return [360, 1080]
  // The sunrise equation: the sun's place on its yearly way, then how long it stands above the horizon there.
  const n = Math.round((Date.parse(date) - Date.UTC(2000, 0, 1)) / DAY), noon = n - place[1] / 360, m = (357.5291 + 0.98560028 * noon) % 360
  const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD), way = (m + c + 282.9372) % 360
  const high = noon + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * way * RAD), tilt = Math.asin(Math.sin(way * RAD) * Math.sin(23.4397 * RAD))
  const half = (Math.sin(-0.833 * RAD) - Math.sin(place[0] * RAD) * Math.sin(tilt)) / (Math.cos(place[0] * RAD) * Math.cos(tilt))
  if (Math.abs(half) > 1) return [360, 1080]
  const [rise, set] = [-1, 1].map((k) => localMin(new Date(Date.UTC(2000, 0, 1, 12) + (high + (k * Math.acos(half)) / RAD / 360) * DAY), tz)) as [number, number]
  return [rise, set]
}
/** The same for the days somebody can book, the first one first. */
export const sunsOf = (from: string, days: number, tz: string, lat?: number | null, lng?: number | null) => Array.from({ length: days + 1 }, (_, i) => sunOf(addDays(from, i), tz, lat, lng))
/** Is it light at this moment? */
export function isLight(now: Date, date: string, tz: string, lat?: number | null, lng?: number | null) { const [rise, set] = sunOf(date, tz, lat, lng), min = (+now - +at(date, 0, tz)) / 6e4; return min >= rise && min < set }
