/** Getting a venue found on Google: which steps there are, and which are done. */
import type { Db } from '../db.ts'
import { AppError, type User } from './base.ts'
import { linksOf } from './links.ts'
import { requireStaff, type Venue } from './venues.ts'

export const FOUND = ['page', 'claim', 'profile', 'button', 'pages', 'reviews'] as const
export type FoundStep = (typeof FOUND)[number]
/** What is missing on the venue's own page here. The first step is done when nothing is. */
export const missingOf = (v: Venue, courts: number) => ([[!courts, 'court'], [v.lat === null, 'spot'], [!v.phones[0], 'phone'], [!v.about, 'about'], [!v.logo, 'logo'], [courts > 0 && v.status !== 'live', 'live']] as const).filter(([no]) => no).map(([, k]) => k)
/** The steps that are done: seen by us, or ticked by the venue. `came` is how many bookings Google brought. */
export const doneOf = (v: Venue, courts: number, came: number): FoundStep[] => FOUND.filter((k) => k === 'page' ? !missingOf(v, courts).length : v.found_done.includes(k) || (k === 'button' && came > 0))
/** The step to go on with after one was ticked: the next one nobody ticked, or the same one when that was the last. */
export const nextStep = (v: Venue, after: unknown): FoundStep => { const i = FOUND.indexOf(after as FoundStep); return [...FOUND.slice(i + 1), ...FOUND.slice(1, i + 1)].find((k) => k !== 'page' && !v.found_done.includes(k)) ?? FOUND[i]! }
/** The addresses to give Google as the venue's social profiles. */
export const profilesOf = (v: Venue) => linksOf(v).filter((l) => ['instagram', 'facebook', 'tiktok'].includes(l.kind))

export async function saveStep(db: Db, user: User, v: Venue, step: unknown, on: boolean) {
  await requireStaff(db, user, v.id)
  // The first step ticks itself.
  if (step === 'page' || !FOUND.includes(step as FoundStep)) throw new AppError('err_input')
  await db.all(`update venues set found_done = case when $3 then array_append(array_remove(found_done, $2::text), $2::text) else array_remove(found_done, $2::text) end where id=$1`, [v.id, step, on])
}
