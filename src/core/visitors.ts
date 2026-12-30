/** Limits for the forms that are open to everybody. They count per visitor, by the address they come from, so one of them cannot fill a venue's evening or a list of requests.
 * Whole neighbourhoods share an address on mobile networks, so the limits leave room for several people, and nobody is counted once their number is proven. */
import { createHmac } from 'node:crypto'
import type { Db } from '../db.ts'
import { AppError, secret } from './base.ts'

const HOUR = 60, DAY = 24 * HOUR
/** At most so many in so many minutes. */
const LIMITS = {
  book: [[6, HOUR], [15, DAY]], wait: [[6, HOUR]], code: [[12, HOUR]],
  /** Codes to the phone behind one booking, whoever asks for them: its page is shared with friends. */ prove: [[3, HOUR], [5, DAY]],
  ask: [[4, HOUR], [8, DAY]], request: [[8, HOUR], [20, DAY]], /** The same at one venue, so that it takes many visitors to use up what a venue gets in a day. */ requestAt: [[6, DAY]], report: [[6, DAY]], feedback: [[20, DAY]], try: [[5, HOUR], [15, DAY]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>
export type Form = keyof typeof LIMITS

/** One home or phone has a whole block of the long addresses, so only the part they share counts. */
export function addressOf(raw: string) {
  const ip = raw.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '')
  if (!ip.includes(':')) return ip
  const [head = '', tail] = ip.split('::') as [string, string?], left = head ? head.split(':') : [], right = tail ? tail.split(':') : []
  const all = tail === undefined ? left : [...left, ...Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0'), ...right]
  return all.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, '')).join(':')
}
const keyOf = async (db: Db) => {
  await db.all(`insert into settings values ('visitor-key',$1) on conflict do nothing`, [secret(32)])
  return (await db.one(`select value from settings where key='visitor-key'`))!.value as string
}
/** A visitor as we know them: a keyed hash, from which nobody gets the address back. */
export const visitorKey = async (db: Db, address?: string) => address ? createHmac('sha256', await keyOf(db)).update(addressOf(address)).digest('hex').slice(0, 32) : undefined
/** Counts this try, or says that it was one too many. `about` keeps the counts of different venues apart. */
export async function countTry(db: Db, form: Form, address: string | undefined, about: string | number = '') {
  // Without an address there is nobody to count: the app runs on somebody's own computer.
  const visitor = await visitorKey(db, address), kind = about === '' ? form : `${form}:${about}`
  if (!visitor) return
  await countUp(db, kind, visitor, LIMITS[form], 'err_visitor')
}
/** The same for anything that can be counted. At most so many in so many minutes, for each of `most`. */
export async function countUp(db: Db, kind: string, key: string, most: readonly (readonly [number, number])[], error: string) {
  await db.tx(async (q) => {
    // Many at once take turns, so they cannot pass together.
    await q.all(`select pg_advisory_xact_lock(hashtext($1))`, [kind + key])
    for (const [times, minutes] of most) {
      const { n } = (await q.one(`select count(*)::int n from visitor_tries where kind=$1 and visitor=$2 and at > now() - $3::int * interval '1 minute'`, [kind, key, minutes]))!
      if (n >= times) throw new AppError(error, 429)
    }
    await q.all(`insert into visitor_tries (kind, visitor) values ($1,$2)`, [kind, key])
  })
}
export async function forgetTries(db: Db) {
  await db.all(`delete from visitor_tries where at < now() - interval '2 days'`)
  await db.all(`update bookings set visitor=null where visitor is not null and created_at < now() - interval '2 days'`)
}
