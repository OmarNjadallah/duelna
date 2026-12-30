/** The smaller things a customer does on the site, for their assistant. Searching and booking are in mcp.ts. */
import * as z from 'zod'
import type { Db } from './db.ts'
import { AppError, SPORTS, major, parseTime } from './core/base.ts'
import { LENGTHS, availability } from './core/bookings.ts'
import * as N from './core/alerts.ts'
import { askVenue } from './core/requests.ts'
import { isChecked, saveProfile } from './core/users.ts'
import * as V from './core/venues.ts'
import { countUp } from './core/visitors.ts'
import * as Wa from './core/waiting.ts'
import type { Add } from './mcp-words.ts'
import { canAsk, chatOf } from './web/doors.tsx'
import { translator } from './web/i18n.ts'

const id = z.number().int().positive(), date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD, local time'), start = z.string().regex(/^\d{1,2}:\d{2}$/).describe('24-hour HH:MM, local time. For after midnight on the same night use hours past 24, such as 25:00 for 1 am.')
const minutes = z.number().int().min(60).max(240).multipleOf(30).default(60)
const HOUR = 60, DAY = 24 * HOUR

export function customerTools(db: Db, base: string, tool: Add, real = false) {
  /** The limits of the open forms, counted for the account instead of the address: many people's assistants come from the same few computers. */
  const count = (user: number, kind: string, most: readonly (readonly [number, number])[]) => countUp(db, `ai-${kind}`, `u${user}`, most, 'err_visitor')
  tool('get_booking_link', 'Get a booking link', 'A link that opens the booking page of a venue with this court, day and time chosen, so the person can look and book there themselves, also without an account. It holds nothing until they book.', { venue: z.string().describe('The venue value from search_venues'), court_id: id, date, start, minutes },
    async (a) => {
      const v = await V.getVenue(db, a.venue), from = parseTime(a.start)
      if (v.status !== 'live') throw new AppError('err_not_bookable', 409)
      const one = (await availability(db, v, a.date, a.minutes)).find((k) => k.court.id === a.court_id), slot = one?.slots.find((s) => s.start_min === from)
      if (!one || !slot) throw new AppError('err_taken', 409)
      return { link: `${base}/b/${v.slug}?${new URLSearchParams({ sport: one.court.sport, court: String(one.court.id), date: a.date, start: String(from), minutes: String(a.minutes) })}`, price: +major(slot.price_minor, v.currency), currency: v.currency, held: false }
    }, { open: true, reads: true })
  tool('join_waiting_list', 'Wait for a taken hour', 'When the hour the person wants is taken: ask to hear if it becomes free. The venue sees their name and number and writes to them. It is no booking. Keep waiting, the value in the answer, to take them off the list again.', { venue: z.string(), court_id: id, date, start, minutes },
    async (a, u) => { if (!LENGTHS.includes(a.minutes)) throw new AppError('err_duration'); const token = await Wa.wait(db, await V.getVenue(db, a.venue), { name: u.name, phone: u.phone, lang: u.lang, proven: await isChecked(db, u.id) }, { court_id: a.court_id, date: a.date, start_min: parseTime(a.start), minutes: a.minutes }); return { waiting: token, page: `${base}/w/${token}` } })
  tool('my_waiting_list', 'What I wait for', 'The taken hours the person asked to hear about.', {}, async (_a, u) => (await isChecked(db, u.id)) ? { waiting_for: (await Wa.waitsOf(db, u.phone)).map((w) => ({ waiting: w.token, venue: w.slug, court: w.court, date: w.day, start_minutes_after_midnight: w.start_min, minutes: w.minutes })) } : { note: 'Their number is not proven here, so this list stays closed. The link they got when they joined still works.' }, { reads: true })
  tool('leave_waiting_list', 'Stop waiting for an hour', 'Take the person off the waiting list of one hour.', { waiting: z.string().max(60).describe('From join_waiting_list or my_waiting_list') }, async (a) => { await Wa.leave(db, (await Wa.waiter(db, a.waiting)).token); return { left: true } }, { destroys: true })
  tool('mark_alerts_read', 'Mark alerts as read', 'Mark everything in my_alerts as read, once the person has heard it.', {}, async (_a, u) => { await N.markRead(db, u); return { done: true } })
  tool('change_my_name', 'Change my name', 'Change the name venues see on the person\'s next bookings.', { name: z.string().min(2).max(60) }, async (a, u) => { await saveProfile(db, u, { name: a.name, gender: u.gender ?? undefined }); return { name: a.name } })
  tool('report_venue_mistake', 'Report wrong venue details', 'Tell the people who run this site that something about a venue is wrong, such as a closed place or an old number. Only what the person noticed.', { venue: z.string(), what: z.string().min(3).max(1000) }, async (a, u) => { const v = await V.getVenue(db, a.venue); await count(u.id, 'report', [[6, DAY]]); await V.reportVenue(db, v.id, a.what, ''); return { sent: true } })
  tool('claim_venue', 'Say that a venue is theirs', 'For somebody who owns or runs a venue that is listed here: ask to manage it. The people who run this site check it before anything opens.', { venue: z.string(), note: z.string().max(500).default('').describe('What helps to check it, such as their job there') }, async (a, u) => { const v = await V.getVenue(db, a.venue); await count(u.id, 'claim', [[5, DAY]]); await V.claimVenue(db, u, v.id, a.note); return { sent: true } })
  tool('ask_venue_for_time', 'Ask a venue for a time', 'For venues that don\'t take bookings here: get a WhatsApp message with a page where the venue can answer yes or no. The person opens the link and sends it themselves. Nothing is booked, and nothing is sent by this tool.', { venue: z.string(), sport: z.enum(SPORTS), date, start, minutes: z.union([z.literal(60), z.literal(90), z.literal(120)]).default(60) },
    async (a, u) => {
      const v = await V.getVenue(db, a.venue), t = translator(u.lang === 'ar' ? 'ar' : 'en')
      if (!canAsk(v)) throw new AppError('err_not_bookable', 409)
      await count(u.id, `ask:${v.id}`, [[6, DAY]]); await count(u.id, 'ask', [[8, HOUR], [20, DAY]])
      const token = await askVenue(db, v, { sport: a.sport, day: a.date, start: String(parseTime(a.start)), long: String(a.minutes), name: u.name })
      // As on the page: only the public site fills in the venue's number.
      return { nothing_sent_yet: true, open_and_send: `https://wa.me/${real ? chatOf(v) : ''}?text=${encodeURIComponent(t('aw_text', { v: u.lang === 'ar' && v.name_ar ? v.name_ar : v.name_en, u: `${base}/ask/${token}` }))}` }
    })
}
