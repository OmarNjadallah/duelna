/**
 * Reminding customers by itself, one or two hours before they play. Whoever has our alerts on their phone gets one.
 * Everybody else needs a message, and that takes a sender: WhatsApp, once it is connected. Without one, or when a
 * message can't go out, the venue is told, and sends it with one press. A reminder is about the customer's own booking, so people who don't
 * want offers (no_offers) get it too.
 */
import type { Db, Q, Row } from '../db.ts'
import { tellBooking } from './alerts.ts'
import { getBooking, type Booking } from './bookings.ts'
import type { User } from './base.ts'
import { record } from './history.ts'
import { requireStaff, type Venue } from './venues.ts'

/** How this copy of the site sends messages to customers. Without one, the venue sends each message itself. */
export interface Sender { live: boolean; send: (to: string, text: string, about: { b: Booking; lang?: string | null }) => Promise<{ ok: boolean }> }
/** Only for the demo on someone's own computer. Nothing leaves it. */
export const practiceSender: Sender = { live: false, send: async () => ({ ok: true }) }
export type Words = (b: Booking, lang?: string | null) => string

/** With less time than this they are already on their way. */
const TOO_LATE = `interval '15 minutes'`
/** Not for a booking made, accepted or moved after its reminder was due: that customer has only just heard the time. */
const DUE = `v.remind_auto and v.status <> 'hidden' and b.kind='booking' and b.status='confirmed' and b.reminded_at is null and b.remind_due_at is null and b.tell is null
  and (b.user_id is not null or b.customer_phone is not null) and lower(b.during) > $1::timestamptz + ${TOO_LATE} and lower(b.during) <= $1::timestamptz + make_interval(hours => v.remind_hours)
  and greatest(b.created_at, b.told_at) < lower(b.during) - make_interval(hours => v.remind_hours)`
const FROM = `from bookings b join courts c on c.id=b.court_id join venues v on v.id=c.venue_id`

/** Runs every minute. It goes by what is due and not by the clock, so after a pause it catches up on games that have not started. */
export async function runReminders(db: Db, sender?: Sender, words?: Words, now = new Date()) {
  for (const { id } of await db.all<{ id: number }>(`select distinct v.id ${FROM} where ${DUE}`, [now])) {
    const send = await db.tx((q) => remindVenue(q, id, !!sender && !!words, now))
    for (const m of send) {
      // Marked before it goes out. If the app stops right here one reminder is lost, which is better than sending it twice.
      const b = (await getBooking(db, m.id))!, { ok } = await sender!.send(m.phone, words!(b, m.lang), { b, lang: m.lang }).catch(() => ({ ok: false }))
      await db.tx(async (q) => {
        if (ok) { await q.all(`update bookings set reminded_how=$2 where id=$1 and reminded_at is not null`, [m.id, sender!.live ? 'message' : 'practice']); return record(q, id, 'system', sender!.live ? 'reminded' : 'remind_practice', { booking: m.id, court: m.court }) }
        await q.all(`update bookings set reminded_at=null, remind_due_at=$2 where id=$1 and status='confirmed' and reminded_at is not null`, [m.id, now])
        await tellVenue(q, id, now)
      })
    }
  }
}

async function remindVenue(q: Q, venueId: number, canSend: boolean, now: Date) {
  // One at a time for a venue, so two copies of the app never remind the same person or the venue twice.
  await q.one(`select id from venues where id=$1 for no key update`, [venueId])
  const rows = await q.all<{ id: number; phone: string | null; court: string; user_id: number | null; lang: string | null; reach: boolean; heard: boolean }>(
    `select b.id, b.customer_phone phone, c.name court, b.user_id, coalesce(b.guest_lang, (select lang from users where id=b.user_id), (select u.lang from venue_staff s join users u on u.id=s.user_id where s.venue_id=v.id order by u.id limit 1)) lang, exists (select 1 from push_devices where user_id=b.user_id) reach,
        exists (select 1 from alerts a join matches m on m.id=a.match_id where m.booking_id=b.id and a.user_id=b.user_id and a.kind='soon') heard
       ${FROM} where v.id=$2 and ${DUE} order by lower(b.during) for update of b`, [now, venueId])
  const send: { id: number; phone: string; court: string; lang: string | null }[] = []
  let due = 0
  for (const b of rows) {
    if (b.user_id && (b.reach || !b.phone)) {
      // Somebody with a game on this booking may have had the game's own reminder already.
      if (!b.heard) await tellBooking(q, b.id, 'player', 'book_soon')
      await q.all(`update bookings set reminded_at=$2, reminded_how='app' where id=$1`, [b.id, now])
      await record(q, venueId, 'system', 'reminded', { booking: b.id, court: b.court })
    } else if (canSend) {
      await q.all(`update bookings set reminded_at=$2 where id=$1`, [b.id, now])
      send.push({ id: b.id, phone: b.phone!, court: b.court, lang: b.lang })
    } else { await q.all(`update bookings set remind_due_at=$2 where id=$1`, [b.id, now]); due++ }
  }
  if (due) await tellVenue(q, venueId, now)
  return send
}

/** One alert for everybody who is waiting. It takes the place of an earlier one nobody has read. */
async function tellVenue(q: Q, venueId: number, now: Date) {
  await q.all(`delete from alerts where kind='remind' and read_at is null and vars->>'slug' = (select slug from venues where id=$1)`, [venueId])
  await q.all(`insert into alerts (user_id, kind, vars) select s.user_id, 'remind', jsonb_build_object('who', v.name_en, 'slug', v.slug, 'n', w.n, 'at', to_char(w.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'tz', y.tz)
    from venue_staff s join venues v on v.id=s.venue_id join cities y on y.id=v.city_id,
      lateral (select count(*)::int n, min(lower(b.during)) at from bookings b join courts c on c.id=b.court_id where c.venue_id=v.id and b.status='confirmed' and b.remind_due_at is not null and b.reminded_at is null and lower(b.during) > $2) w
    where v.id=$1 and w.n > 0`, [venueId, now])
}

/** Customers reminded without anybody pressing something, for games still to come. */
export async function remindedAlone(db: Db, user: User, venue: Venue, now = new Date()) {
  await requireStaff(db, user, venue.id)
  return db.all<Row & { id: number; name: string; starts: Date; how: 'app' | 'message' | 'practice' }>(`select b.id, b.customer_name name, lower(b.during) starts, b.reminded_how how ${FROM} where v.id=$1 and b.status='confirmed' and b.reminded_how is not null and lower(b.during) > $2 order by lower(b.during) limit 20`, [venue.id, now])
}
