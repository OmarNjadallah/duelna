/**
 * What somebody at the front desk does on their screen, for their own assistant. Every step goes through core/desk.ts, which knows
 * what a desk may do and which days it sees, and only while a manager of the venue lets assistants in there.
 */
import * as z from 'zod'
import type { Db } from './db.ts'
import type { Grant } from './core/assistants.ts'
import { AppError, major, parseMoney, parseTime, today, type User } from './core/base.ts'
import * as B from './core/bookings.ts'
import * as D from './core/desk.ts'
import { MAX_COURTS } from './core/bookings.ts'
import { getVenue } from './core/venues.ts'
import type { Court } from './core/venues.ts'
import { freely, movedTo, type Add } from './mcp-words.ts'

interface Out { bookingOut: (b: B.Booking) => object; paidOut: (b: B.Booking) => object; freeTimes: (c: Court, bookings: B.Booking[], day: string, tz: string) => object[] }
const id = z.number().int().positive(), venue = z.string().optional().describe('Leave out when they work at one venue'), gone = { destroys: true }, read = { reads: true }
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD, local time'), time = z.string().regex(/^\d{1,2}:\d{2}$/).describe('24-hour HH:MM, local time'), WAYS = ['cash', 'cliq', 'card'] as const

export function deskTools(db: Db, tool: Add, { bookingOut, paidOut, freeTimes }: Out) {
  const at = async (u: User, g: Grant | undefined, slug?: string) => {
    const mine = await D.assistantDesks(db, u), one = slug ? mine.find((m) => m.slug === slug) : mine.length === 1 ? mine[0] : undefined
    if (!g || !mine.length || (slug && !one)) throw new AppError('err_not_staff', 403)
    if (!one) throw new AppError('err_as_which')
    return D.assistantDesk(db, u, await getVenue(db, one.slug), g.id)
  }
  const ofBooking = async (u: User, g: Grant | undefined, n: number) => { const b = await B.getBooking(db, n); if (!b) throw new AppError('err_not_found', 404); const d = await at(u, g, b.slug); return { d, b: await D.deskBooking(db, d, n) } }
  const row = (b: B.Booking) => ({ ...bookingOut(b), kind: b.kind, customer: b.customer_name, has_a_number: !!b.customer_phone, ...(b.customer_note ? { customer_asked: b.customer_note } : {}), ...paidOut(b), ...(b.split_n ? { split_between: b.split_n, still_to_pay: B.sharesLeft(b) } : {}) })
  const now = async (n: number) => row((await B.getBooking(db, n))!)

  tool('desk_day', 'The day at the front desk', 'For front desk staff: every booking of one day, what each still has to pay, the free times of each court, and requests waiting for an answer. From yesterday up to two weeks ahead.', { venue, date: date.optional() }, async (a, u, _c, g) => {
    const d = await at(u, g, a.venue), s = await D.deskDay(db, d, a.date), v = d.venue
    if (a.date && s.date !== a.date) throw new AppError('err_desk_day')
    const here = await D.arrivals(db, d, s.bookings.map((b) => b.id))
    return { venue: v.slug, name: v.name_en, today: today(v.tz), date: s.date, currency: v.currency, courts: s.courts.map((c) => ({ court_id: c.id, name: c.name, sport: c.sport, ...(c.off ? { today_is: c.off === 'closed' ? 'closed' : 'full: takes nothing new online' } : {}), free: c.off === 'closed' ? [] : freeTimes(c, [...s.early, ...s.bookings], s.date, v.tz) })),
      bookings: s.bookings.map((b) => ({ ...row(b), ...(here.has(b.id) ? { is_here: true } : {}) })), waiting_for_answer: (await D.deskWaiting(db, d)).requests.map(row) }
  }, read)
  tool('desk_find', 'Find a booking', 'For front desk staff: bookings under a name, on the days the front desk sees. Numbers can\'t be searched.', { venue, name: z.string().min(2).max(60) }, async (a, u, _c, g) => {
    // Without digits, or hidden numbers could be worked out piece by piece.
    const d = await at(u, g, a.venue); return { bookings: (await D.deskFind(db, d, a.name.replace(/[\d٠-٩۰-۹+]/g, ''))).map(row) }
  }, read)
  tool('desk_add_booking', 'Add a booking', 'For front desk staff: write down a booking by phone or for somebody at the counter, at the usual price. Without a name when nobody gave one.', { venue, court_id: id, also: z.array(id).max(MAX_COURTS - 1).optional().describe('More courts for the same people at the same time'), date, start: time, minutes: z.number().int().min(30).max(240).multipleOf(30), customer: z.string().max(60).optional(), phone: z.string().max(30).optional() },
    async (a, u, _c, g) => now(await D.deskAdd(db, await at(u, g, a.venue), { court_id: a.court_id, also: a.also, date: a.date, start_min: parseTime(a.start), minutes: a.minutes, name: a.customer, phone: a.phone })))
  tool('desk_update_booking', 'Answer, cancel or tick off a booking', 'For front desk staff: accept or decline a request, cancel, no_show, here when the customer came in, or undo the last step the front desk took on it. Check with the person before declining or cancelling.', { booking_id: id, action: z.enum(['accept', 'decline', 'cancel', 'no_show', 'here', 'not_here', 'undo']) },
    async (a, u, _c, g) => {
      const { d } = await ofBooking(u, g, a.booking_id), n = a.booking_id
      if (a.action === 'accept' || a.action === 'decline') await D.deskDecide(db, d, n, a.action === 'accept')
      else if (a.action === 'here' || a.action === 'not_here') await D.deskHere(db, d, n, a.action === 'here')
      else await { cancel: D.deskCancel, no_show: D.deskAbsent, undo: D.deskUndo }[a.action](db, d, n)
      return now(n)
    }, gone)
  tool('desk_take_payment', 'Write down a payment', 'For front desk staff: money that came in now for a booking, not the total, and never more than what is left. It moves no money itself. Several people or ways of paying are several calls.', { booking_id: id, amount: z.number().positive(), paid_by: z.enum(WAYS), payer: id.max(20).optional().describe('When several people pay the same amount: 1 for the first, 2 for the second, and so on. Without it the same amount again is taken for a repeat'), pays_for: id.max(20).optional().describe('In a split booking, how many people this covers') },
    async (a, u, _c, g) => { const { d, b } = await ofBooking(u, g, a.booking_id); await D.deskPay(db, d, b.id, parseMoney(a.amount, b.currency), a.paid_by, b.paid_minor, a.pays_for ?? (b.split_n && a.payer ? 1 : 0)); return now(b.id) })
  tool('desk_split', 'Split a booking', 'For front desk staff: share what is left between the people who still have to pay. 1 takes the split away.', { booking_id: id, people: id.max(20) }, async (a, u, _c, g) => { const { d, b } = await ofBooking(u, g, a.booking_id); await D.deskSplit(db, d, b.id, a.people, b.paid_minor); return now(b.id) })
  tool('desk_change_booking', 'Change a booking', 'For front desk staff: another time, length, court or price, or correct the name or number. Leave out what stays. When the price would change, the answer says so first and nothing happens until you call again with price.', { booking_id: id, court_id: id.optional(), date: date.optional(), start: time.optional(), minutes: z.number().int().min(30).max(240).optional(), price: z.number().min(0).optional(), free: freely, customer: z.string().max(60).optional(), phone: z.string().max(30).optional() },
    async (a, u, _c, g) => {
      const { d, b } = await ofBooking(u, g, a.booking_id), who = a.customer !== undefined || a.phone !== undefined ? { name: a.customer ?? b.customer_name ?? undefined, phone: a.phone ?? b.customer_phone ?? undefined } : undefined
      await D.deskEdit(db, d, b.id, { ...(await movedTo(db, b, a)), price_minor: a.price === undefined ? undefined : parseMoney(a.price, b.currency) }, who)
      return now(b.id)
    }, gone)
  tool('desk_cash', 'Cash in the drawer', 'For front desk staff: the cash that should be in the drawer since the last count.', { venue }, async (a, u, _c, g) => { const d = await at(u, g, a.venue), c = await D.deskCash(db, d), n = (m: number) => +major(m, d.venue.currency), last = await D.deskCounted(db, d); return { currency: d.venue.currency, cash_from_bookings: n(c.taken), already_there: n(c.float), ...(last ? { last_count: { count_id: last.id, counted: n(last.counted_minor) } } : {}) } }, read)
  tool('desk_count_cash', 'Count the cash', 'For front desk staff: write down what somebody counted in the drawer, say how much of it was taken out, or undo their own count of the last hour. Only a person can count: never work out the amount yourself. cash_from_bookings is the value from desk_cash.', { venue, do: z.enum(['count', 'taken_out', 'undo']), counted: z.number().min(0).optional(), cash_from_bookings: z.number().optional(), count_id: id.optional(), amount: z.number().min(0).optional().describe('For taken_out'), what_for: z.string().max(200).optional() },
    async (a, u, _c, g) => {
      const d = await at(u, g, a.venue), cur = d.venue.currency, seen = a.cash_from_bookings ?? 0
      if (a.do === 'undo') { await D.deskCountOff(db, d, a.count_id ?? 0); return { undone: true } }
      if (a.do === 'count' ? a.counted === undefined || a.cash_from_bookings === undefined : a.amount === undefined || !a.count_id) throw new AppError('err_input')
      const r = a.do === 'count' ? await D.deskCount(db, d, { counted: parseMoney(a.counted!, cur), seen: Math.sign(seen) * parseMoney(Math.abs(seen), cur) }) : await D.deskTook(db, d, a.count_id!, parseMoney(a.amount!, cur), a.what_for)
      return { saved: true, ...(r.first ? { first_count: true } : { difference: +major(r.difference, cur) }), last_count: (await D.deskCounted(db, d))?.id }
    }, gone)
}
