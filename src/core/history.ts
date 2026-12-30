/** Who changed what, and when. Every change a venue can see is written here in the same step as the change itself. */
import type { Db, Q, Row } from '../db.ts'
import { AppError, type User } from './base.ts'
import { isStaff } from './venues.ts'

/** The groups people can look through, and what belongs to each. */
export const GROUPS = {
  prices: ['price', 'day_price', 'day_price_off', 'booking_price', 'hour_price', 'hour_price_off'],
  bookings: ['booked', 'asked', 'added', 'closed', 'reopened', 'accepted', 'declined', 'cancelled', 'series_cancelled', 'reminded', 'remind_practice', 'wa_sent', 'wa_practice', 'wa_failed', 'deposit_asked', 'phone_added', 'customer_messaged', 'series_moved', 'player_cancelled', 'moved', 'edited', 'played', 'no_show', 'expired', 'court_off', 'court_full', 'court_on', 'open_game', 'open_game_off', 'waiting', 'waiter_told', 'miss_left', 'pool_paid', 'lesson_coach', 'coach_away', 'coach_back'],
  money: ['share_in', 'share_gone', 'share_undone', 'share_back', 'paid', 'refunded', 'payment_undone', 'pay_asked', 'receipt_sent', 'expense', 'expense_off', 'expense_repeat', 'expense_stop', 'invoiced', 'invoice_returned', 'cash_count', 'cash_count_off', 'pass_sold', 'pass_undone', 'pass_ended', 'pass_used', 'pass_back', 'coach_paid', 'loyalty_free', 'shop_order', 'shop_given', 'shop_not_given'],
  settings: ['loyalty', 'loyalty_off', 'loyalty_card', 'upkeep_on', 'upkeep_done', 'upkeep_off', 'venue_added', 'details', 'settings', 'live_on', 'live_off', 'court_added', 'court', 'map', 'calendar_on', 'calendar_off', 'feed', 'desk_on', 'desk_off', 'desk_in', 'desk_out', 'cashier_added', 'cashier_link', 'cashier_pin', 'cashier_yes', 'cashier_in', 'cashier_removed', 'hours_told', 'hours_untold', 'weekly_on', 'weekly_off', 'person_added', 'person_removed', 'person_invited', 'person_uninvited', 'feed_off', 'tax_on', 'tax_details', 'tax_off', 'tax_auto_on', 'tax_auto_off', 'hours', 'hours_off', 'court_parts', 'logo', 'logo_off', 'links', 'shop_item_added', 'shop_item', 'shop_item_out', 'shop_item_in', 'shop_item_close', 'shop_item_open', 'plan_added', 'plan', 'plan_off', 'coach_added', 'coach', 'coach_off', 'coach_link'],
} as const
export type Group = keyof typeof GROUPS
export type Change = (typeof GROUPS)[Group][number]
export const isGroup = (s: unknown): s is Group => typeof s === 'string' && Object.hasOwn(GROUPS, s)

export interface Entry {
  id: number; at: Date; venue_id: number; slug: string; name_en: string; name_ar: string | null; tz: string; currency: string
  who: string | null; staff: boolean; via: 'site' | 'assistant' | 'desk' | 'system' | 'guest'; action: Change; booking_id: number | null; person: string | null; customer: string | null; starts: Date | null; data: Row
}

/** A line that made a booking cheaper: on its own, or together with another time or court. The price of a membership is the venue's own rule, so it is left out. */
export const CHEAPER = `((h.action='booking_price' and not h.data ? 'member' and (h.data->>'to')::bigint < (h.data->>'from')::bigint) or (h.action='moved' and (h.data->'to'->>'price')::bigint < (h.data->'from'->>'price')::bigint))`

export async function record(q: Q, venueId: number, by: User | 'desk' | 'system' | 'guest', action: Change, about: Row & { booking?: number } = {}) {
  const { booking, ...rest } = about, desk = typeof by === 'object' && by.desk ? by : undefined, person = typeof by === 'object' && !desk ? by : undefined, data = desk ? { ...rest, device: desk.name } : rest
  await q.all(`insert into history (venue_id, user_id, via, action, booking_id, data) values ($1,$2,$3,$4,$5,$6)`,
    [venueId, person?.id ?? null, person ? person.via ?? 'site' : desk ? 'desk' : by, action, booking ?? null, JSON.stringify(data)])
}

export async function history(db: Db, user: User, venueIds: number[], f: { group?: Group; booking?: number; before?: number; limit?: number; /** Only these lines. */ ids?: number[] } = {}) {
  for (const v of venueIds) if (!(await isStaff(db, user, v))) throw new AppError('err_not_staff', 403)
  const limit = f.limit ?? 40
  const list = await db.all<Entry>(
    `select h.id, h.at, h.venue_id, v.slug, v.name_en, v.name_ar, y.tz, y.currency, u.name who, h.via, h.action, h.booking_id, b.customer_name customer, lower(b.during) starts, h.data, p.name person,
        exists (select 1 from venue_staff s where s.venue_id=h.venue_id and s.user_id=h.user_id) staff
       from history h join venues v on v.id=h.venue_id join cities y on y.id=v.city_id left join users u on u.id=h.user_id left join bookings b on b.id=h.booking_id left join users p on p.id=(h.data->>'user_id')::bigint
      where h.venue_id = any($1::bigint[]) and ($2::text[] is null or h.action = any($2)) and ($3::bigint is null or h.booking_id=$3) and ($4::bigint is null or h.id < $4) and ($6::bigint[] is null or h.id = any($6))
      order by h.id desc limit $5`, [venueIds, f.group ? GROUPS[f.group] : null, f.booking ?? null, f.before ?? null, limit + 1, f.ids ?? null])
  return { list: list.slice(0, limit), more: list.length > limit }
}
