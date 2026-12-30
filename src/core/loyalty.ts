/** A venue's loyalty card: games fill it, and the last one on it is free. docs/how-it-works.md "Loyalty cards". */
import type { Db, Q } from '../db.ts'
import { openDays } from './bookings.ts'
import { AppError, addDays, at, clip, intIn, normalPhone, secret, today, type User } from './base.ts'
import { record } from './history.ts'
import { endOf, passesOf, type Pass } from './passes.ts'
import { requireStaff, type Venue } from './venues.ts'

export interface Rule { venue_id: number; goal: number; minutes: number; look: Look; /** Cards are handed out. */ on: boolean }
export const GOALS = [5, 8, 10, 12]
/** Dark enough for white words. */
export const LOOKS = { blue: '#1d3f96', black: '#1b1b1b', green: '#14573a', clay: '#8a3d22', teal: '#0f5560', plum: '#54306b' } as const
export type Look = keyof typeof LOOKS
/** How many months somebody has for their free game. */
export const FREE_MONTHS = 3
const RULE = `select venue_id, goal, minutes, look, closed_at is null as "on" from loyalty where venue_id=$1`

interface Row { id: number; venue_id: number; phone: string; customer_name: string; goal: number; token: string; code: string; created_at: Date }
const ROW = `select id, venue_id, phone, customer_name, goal, token, code, created_at from loyalty_cards`
export interface Card extends Row {
  /** Games on it now. */ played: number; /** Games still to play before the free one. */ need: number
  /** Free games that wait, the one that ends first on top. */ free: Pass[]
  /** Packages they hold here. */ packs: Pass[]
  /** When they last played here, never from before the day the card was made. */ last?: { on: Date; sport: string }
}
/** Bookings that fill a card: played, and paid for by the customer. A lesson, a missed game and a free one don't. */
const GAMES = `from bookings b join courts c on c.id=b.court_id where c.venue_id=k.venue_id and b.customer_phone=k.phone and b.kind='booking' and b.coach_id is null and b.price_minor > b.shop_minor
  and b.status in ('confirmed','completed') and upper(b.during) <= now() and (upper(b.during), b.id) > (k.after_at, k.after_id)
  and not exists (select 1 from pass_uses u join passes p on p.id=u.pass_id where u.booking_id=b.id and u.undone_at is null and p.gift)`

export const ruleOf = (db: Q, venueId: number) => db.one<Rule>(RULE, [venueId])
export async function saveRule(db: Db, user: User, venue: Pick<Venue, 'id'>, i: { goal?: unknown; minutes?: unknown; look?: string }) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  const goal = intIn(i.goal, 3, 20), minutes = intIn(i.minutes, 30, 480), look = i.look && i.look in LOOKS ? i.look : 'blue'
  await db.tx(async (q) => {
    await q.all(`insert into loyalty (venue_id, goal, minutes, look) values ($1,$2,$3,$4) on conflict (venue_id) do update set goal=$2, minutes=$3, look=$4, closed_at=null`, [venue.id, goal, minutes, look])
    // A shorter way counts at once for everybody. A longer one starts with their next round, because this one was promised.
    await q.all(`update loyalty_cards set goal=$2 where venue_id=$1 and goal > $2`, [venue.id, goal])
    await record(q, venue.id, user, 'loyalty', { n: goal })
  })
}
/** No new cards. Games still fill the ones that people have. */
export async function stopRule(db: Db, user: User, venue: Pick<Venue, 'id'>) {
  if (user.desk) throw new AppError('err_not_staff', 403)
  await requireStaff(db, user, venue.id)
  await db.tx(async (q) => { if (await q.one(`update loyalty set closed_at=now() where venue_id=$1 and closed_at is null returning 1`, [venue.id])) await record(q, venue.id, user, 'loyalty_off', {}) })
}

/** Turns every full card of these into a free game. The card is locked, so two looks at once give one. */
async function settle(db: Db, id: number) {
  await db.tx(async (q) => {
    const c = await q.one<Row & { tz: string }>(`select k.id, k.venue_id, k.phone, k.customer_name, k.goal, y.tz from loyalty_cards k join venues v on v.id=k.venue_id join cities y on y.id=v.city_id where k.id=$1 for update of k`, [id])
    const rule = c && await ruleOf(q, c.venue_id)
    if (!c || !rule) return
    for (let goal = c.goal; ; goal = rule.goal) {
      // The end as text: a Date keeps milliseconds only, and the last game would then count again on the next card.
      const last = await q.one<{ ends: string; id: number }>(`select x.ends::text ends, x.id from loyalty_cards k cross join lateral (select upper(b.during) ends, b.id ${GAMES}) x where k.id=$1 order by x.ends, x.id offset $2 limit 1`, [id, goal - 2])
      if (!last) return
      const T = today(c.tz)
      const pass = (await q.one<{ id: number }>(`insert into passes (venue_id, kind, name, customer_name, phone, price_minor, games, minutes, starts_on, ends_on, gift) values ($1,'package','Free game',$2,$3,0,1,$4,$5,$6,true) returning id`, [c.venue_id, c.customer_name, c.phone, rule.minutes, T, endOf(T, FREE_MONTHS)]))!.id
      await q.all(`update loyalty_cards set after_at=$2, after_id=$3, goal=$4 where id=$1`, [id, last.ends, last.id, rule.goal])
      await record(q, c.venue_id, 'system', 'loyalty_free', { holder: c.customer_name, pass })
    }
  })
}
/** Every card that is full. Runs by itself now and then, and nobody has to press anything. */
export async function giveFree(db: Db) {
  for (const { id } of await db.all<{ id: number }>(`select k.id from loyalty_cards k where (select count(*) ${GAMES}) >= k.goal - 1 order by k.id limit 500`)) await settle(db, id)
}
async function whole(db: Db, row: Row | undefined): Promise<Card | undefined> {
  if (!row) return
  await settle(db, row.id)
  const r = (await db.one<Row & { played: number; tz: string }>(`select k.id, k.venue_id, k.phone, k.customer_name, k.goal, k.token, k.code, k.created_at, y.tz, (select count(*)::int ${GAMES}) played from loyalty_cards k join venues v on v.id=k.venue_id join cities y on y.id=v.city_id where k.id=$1`, [row.id]))!
  const { tz, ...card } = r, held = (await passesOf(db, r.venue_id, r.phone, today(tz))).filter((p) => p.kind === 'package')
  const last = await db.one<{ on: Date; sport: string }>(`select lower(b.during) "on", c.sport from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.customer_phone=$2 and b.kind='booking' and b.status in ('confirmed','completed') and upper(b.during) <= now() and lower(b.during) >= $3 order by 1 desc limit 1`, [r.venue_id, r.phone, at(today(tz, r.created_at), 0, tz)])
  return { ...card, last, need: Math.max(0, r.goal - 1 - r.played), free: held.filter((p) => p.gift), packs: held.filter((p) => !p.gift) }
}
export const cardBy = async (db: Db, token: string) => whole(db, await db.one<Row>(`${ROW} where token=$1`, [token]))
export const cardOf = async (db: Db, venueId: number, phone: string | null | undefined) => (phone ? whole(db, await db.one<Row>(`${ROW} where venue_id=$1 and phone=$2`, [venueId, phone])) : undefined)
/** Which venue a scanned code belongs to, for somebody who isn't at its front desk. */
export const codeAt = (db: Q, code: string) => db.one<{ venue_id: number; phone: string }>(`select venue_id, phone from loyalty_cards where code=$1`, [code])
/** The cards of a number that was proven in this browser, without an account. */
export async function cardsOf(db: Db, phone: string) {
  const rows = await db.all<{ venue_id: number; slug: string }>(`select k.venue_id, v.slug from loyalty_cards k join venues v on v.id=k.venue_id and v.status <> 'hidden' where k.phone=$1 order by k.id`, [phone])
  return Promise.all(rows.map(async (r) => ({ slug: r.slug, card: await cardOf(db, r.venue_id, phone) })))
}
/** What somebody holds at any venue, and where they could have one: venues they booked at. Only for a number that was proven. */
export async function myCards(db: Db, user: Pick<User, 'id'>) {
  const rows = await db.all<{ venue_id: number; phone: string; has: boolean; slug: string }>(`select v.id venue_id, v.slug, u.phone, k.id is not null has from users u join venues v on v.status <> 'hidden' left join loyalty l on l.venue_id=v.id left join loyalty_cards k on k.venue_id=v.id and k.phone=u.phone
    where u.id=$1 and u.phone_checked_at is not null and (k.id is not null or l.closed_at is null and l.venue_id is not null and exists (select 1 from bookings b join courts c on c.id=b.court_id where c.venue_id=v.id and b.customer_phone=u.phone and b.kind='booking' and b.status in ('pending','confirmed','completed')))
    order by has desc, v.id`, [user.id])
  return Promise.all(rows.map(async (r) => ({ slug: r.slug, card: r.has ? await cardOf(db, r.venue_id, r.phone) : undefined })))
}

/** Makes the card of a number, or finds the one it has. Games count from the morning of this day, so a card tells nobody what was played before. */
async function make(q: Q, venue: Pick<Venue, 'id' | 'tz'>, phone: string, name: string) {
  const rule = await ruleOf(q, venue.id)
  const old = await q.one<Row>(`${ROW} where venue_id=$1 and phone=$2`, [venue.id, phone])
  if (old) return { id: old.id, fresh: false }
  if (!rule?.on) throw new AppError('err_loyalty_off', 409)
  const id = (await q.one<{ id: number }>(`insert into loyalty_cards (venue_id, phone, customer_name, goal, token, code, after_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (venue_id, phone) do update set phone=excluded.phone returning id`, [venue.id, phone, clip(name, 60) || '-', rule.goal, secret(24), secret(12), at(today(venue.tz), 0, venue.tz)]))!.id
  return { id, fresh: true }
}
/** The venue gives a card to a customer who stands there, or whose number it has. */
export async function giveCard(db: Db, user: User, venue: Venue, i: { phone?: string | null; name?: string | null }) {
  await requireStaff(db, user, venue.id)
  const phone = normalPhone(i.phone ?? '', venue.dial)
  await db.tx(async (q) => { if ((await make(q, venue, phone, i.name ?? '')).fresh) await record(q, venue.id, user, 'loyalty_card', { holder: clip(i.name, 60) }) })
  return (await cardOf(db, venue.id, phone))!
}
/** A customer takes one themselves. The caller has seen a proof that this number is theirs. */
export async function takeCard(db: Db, venue: Venue, phone: string, name: string) { await db.tx((q) => make(q, venue, phone, name)); return (await cardOf(db, venue.id, phone))! }

export interface Offer { day: string; percent: number; /** The first free time at this price. */ from: Date }
/** The best discount of the next days on a court that is still free, for the sport they play. Whoever asked the venue for no offers gets none. */
export async function offerFor(db: Db, venue: Venue, card: Pick<Card, 'phone' | 'last'>, now = new Date()): Promise<Offer | undefined> {
  if (await db.one(`select 1 from no_offers where venue_id=$1 and phone=$2`, [venue.id, card.phone])) return
  const T = today(venue.tz, now), days = Array.from({ length: 7 }, (_, i) => addDays(T, i))
  let best: Offer | undefined
  for (const [day, courts] of await openDays(db, venue, days, 60, card.last?.sport, now)) for (const { slots } of courts) for (const s of slots) if (s.usual_minor) {
    const percent = Math.round((1 - s.price_minor / s.usual_minor) * 100), from = at(day, s.start_min, venue.tz)
    if (percent >= 5 && (!best || percent > best.percent || (percent === best.percent && from < best.from))) best = { day, percent, from }
  }
  return best
}

/** What the owner sees: how many have one, and how many free games wait. */
export async function loyaltyFigures(db: Db, user: User, venue: Venue) {
  await requireStaff(db, user, venue.id)
  return (await db.one<{ cards: number; waiting: number; used: number }>(`select (select count(*)::int from loyalty_cards where venue_id=$1) cards,
    count(*) filter (where not used and ends_on >= $2)::int waiting, count(*) filter (where used)::int used from (select p.ends_on, exists (select 1 from pass_uses u where u.pass_id=p.id and u.undone_at is null) used from passes p where p.venue_id=$1 and p.gift and p.cancelled_at is null) x`, [venue.id, today(venue.tz)]))!
}
