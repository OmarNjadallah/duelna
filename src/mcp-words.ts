import * as z from 'zod'
import type { Grant } from './core/assistants.ts'
import { AppError, localTime, parseTime, type City, type User } from './core/base.ts'
import type { Booking } from './core/bookings.ts'
import { dayOf, ownHours } from './core/rules.ts'
import { courts, type Venue } from './core/venues.ts'
import type { Db, Q } from './db.ts'

/** Weekday names as assistants write them. */
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

/** How a day or period with its own hours is named among the rules, since it has no key of its own. */
export const DAYS_RULE = 'days:'
export async function ownDays(q: Q, venue: Venue, rule: string) {
  if (!rule.startsWith(DAYS_RULE)) return
  const l = (await ownHours(q, venue)).find((k) => `${DAYS_RULE}${k.from}:${k.to}` === rule)
  if (!l) throw new AppError('err_not_found', 404)
  return l
}

/** Where a booking goes when an assistant names only what changes. */
export const movedTo = async (db: Db, b: Booking, a: { court_id?: number; date?: string; start?: string; minutes?: number }) => ({
  court_id: a.court_id ?? b.court_id, date: a.date ?? (await dayOf(db, await courts(db, b.venue_id), [b], b.tz))[0]!, start_min: parseTime(a.start ?? localTime(b.starts, b.tz)), minutes: a.minutes ?? (+b.ends - +b.starts) / 60_000,
})

/** How a file adds its tools to the list in mcp.ts. */
export interface Extra { open?: boolean; reads?: boolean; destroys?: boolean }
export type Add = <S extends z.ZodRawShape>(name: string, title: string, description: string, shape: S, run: (a: z.infer<z.ZodObject<S>>, user: User, city: City, grant?: Grant) => Promise<unknown>, o?: Extra) => void
export const freely = z.boolean().optional().describe('Only for a price of 0, and only after the person clearly said that it should be free')
