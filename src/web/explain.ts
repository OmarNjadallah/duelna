/**
 * Says in plain words what an assistant wants to change. It is built from the request itself and
 * from what is in the database, never from the assistant's own summary, so it cannot be talked round.
 */
import type { Db } from '../db.ts'
import { AppError, at, localDate, localMin, parseMoney, parseTime, type User } from '../core/base.ts'
import { assistantDesks } from '../core/desk.ts'
import * as B from '../core/bookings.ts'
import * as R from '../core/prices.ts'
import { linksOf, readLink } from '../core/links.ts'
import { hourPrices, nextOf } from '../core/empty.ts'
import * as Rg from '../core/regulars.ts'
import { listRules } from '../core/rules.ts'
import * as V from '../core/venues.ts'
import { DAYS, ownDays } from '../mcp-words.ts'
import { explainOwner } from './explain-owner.ts'
import { dayNames, fmtDay, fmtTime, money, type Lang, type T } from './i18n.ts'

export interface Words { t: T; lang: Lang; comma: string }
export interface Explained { venue: V.Venue; title: string; lines: string[] }

export async function explain(db: Db, { t, lang, comma }: Words, user: User, tool: string, a: Record<string, any>): Promise<Explained> {
  const b = a.booking_id ? await B.getBooking(db, a.booking_id) : undefined
  if (a.booking_id && (!b || (a.venue && a.venue !== b.slug))) throw new AppError('err_not_found', 404)
  const venue = await V.getVenue(db, b?.slug ?? a.venue)
  if (tool.startsWith('desk_')) { if (!(await assistantDesks(db, user)).some((d) => d.id === venue.id)) throw new AppError('err_not_staff', 403) } else await V.requireStaff(db, user, venue.id)
  const cur = venue.currency, list = await V.courts(db, venue.id)
  const cash = (minor: number) => minor ? money(lang, minor, cur) : t('p_free'), typed = (n: number) => cash(parseMoney(n, cur))
  const courtOf = (id: number) => { const c = list.find((k) => k.id === id); if (!c) throw new AppError('err_not_found', 404); return c }
  const span = (open: string, close: string) => { const [o, c] = V.hours(open, close); return V.nonstop({ open_min: o!, close_min: c! }) ? t('hr_24_l') : `${clock(o!)} – ${clock(c!)}` }
  const clock = (min: number) => fmtTime(new Date(Date.UTC(2026, 0, 1, 0, min)), lang, 'UTC'), day = (d: string) => fmtDay(d, lang, venue.tz)
  const when = (d: Date) => `${fmtDay(d, lang, venue.tz)} ${fmtTime(d, lang, venue.tz)}`
  const change = (label: string, from: string, to: string) => t('ae_change', { l: label, a: from, b: to })
  const one = (k: B.Booking) => [k.customer_name, k.court, when(k.starts), cash(k.price_minor)].filter(Boolean).join(comma)
  const said = (title: string, lines: (string | false | undefined | null)[]): Explained => ({ venue, title, lines: lines.filter((l): l is string => !!l) })
  const names = (ds: string[]) => ds.map((d) => dayNames(lang)[DAYS.indexOf(d as (typeof DAYS)[number])]).join(comma)

  switch (tool) {
    case 'venue_set_prices': {
      if (a.to && (!a.date || a.to < a.date)) throw new AppError('err_date')
      const long = a.date && a.to && a.to !== a.date, now: R.SpanCourt[] = long ? await R.onSpan(db, list, a.date, a.to) : await R.onDay(db, list, a.date ?? '')
      return said(t('ae_prices'), [long ? `${day(a.date)} – ${day(a.to)}` : a.date ? t('h_only', { d: day(a.date) }) : t('ae_from_now'), now.some((n) => n.uneven && a.courts.some((k: any) => k.court_id === n.id)) && t('ae_uneven'), ...a.courts.flatMap((k: any) => {
        courtOf(k.court_id)
        const c = now.find((n) => n.id === k.court_id)!
        return [k.price !== undefined && change(c.name, cash(c.price_minor), typed(k.price)), k.evening_price !== undefined && c.peak_price_minor !== null && change(`${c.name}${comma}${t('p_evening')}`, cash(c.peak_price_minor), typed(k.evening_price))]
      })])
    }
    case 'venue_end_prices': {
      const l = (await R.ownPrices(db, venue)).lines.find((k) => k.from === a.from && k.to === (a.to ?? a.from))
      if (!l) throw new AppError('err_not_found', 404)
      return said(t('ae_prices_off'), [l.from === l.to ? t('h_only', { d: day(l.from) }) : `${day(l.from)} – ${day(l.to)}`, l.courts.map((c) => c.name).join(comma)])
    }
    case 'venue_set_hour_price': {
      const d = DAYS.indexOf(a.weekday), on = V.ground(list, (a.court_ids ?? list.map((c) => c.id)).map((k: number) => courtOf(k).id)), some = list.filter((c) => on.includes(c.id)), from = parseTime(a.from), now = await R.onDay(db, some, nextOf(venue, d, Math.floor(from / 60)))
      return said(t('ae_hour'), [`${t('eh_price_s', { d: dayNames(lang)[d]! })}`, `${clock(from)} – ${clock(parseTime(a.to))}`, ...now.map((c) => change(c.name, cash(B.priceFor(c, from < Math.min(c.open_min, 300) ? from + 1440 : from, 30) * 2), cash(parseMoney(a.price, cur) * (c.parts.length || 1))))])
    }
    case 'venue_end_hour_price': {
      const own = (await hourPrices(db, list.map((c) => c.id))).filter((h) => a.price_ids.includes(h.id))
      if (own.length !== new Set(a.price_ids).size) throw new AppError('err_not_found', 404)
      return said(t('ae_hour_off'), own.map((h) => [courtOf(h.court_id).name, dayNames(lang)[h.weekday], `${clock(h.from_min)} – ${clock(h.to_min)}`, cash(h.price_minor)].join(comma)))
    }
    case 'venue_automatic_reminders': return said(t(a.on ? 'ae_remind_on' : 'ae_remind_off'), [lang === 'ar' && venue.name_ar ? venue.name_ar : venue.name_en, a.on && `${t('f_remind_hours')}: ${a.hours_before ?? venue.remind_hours}`])
    case 'venue_undo_payment': {
      const p = a.payment_id ? (await B.payments(db, user, b!)).find((k) => k.id === a.payment_id) : undefined
      if (a.payment_id && !p) throw new AppError('err_not_found', 404)
      if (!p && b!.status !== 'no_show') throw new AppError('err_as_payment')
      return said(t('ae_undo_pay'), [one(b!), p && `${cash(p.amount_minor)}${comma}${t(p.method)}${comma}${when(p.at)}`])
    }
    case 'venue_set_link': {
      const now = readLink(a.page, a.link)
      return said(t('ae_link'), [lang === 'ar' && venue.name_ar ? venue.name_ar : venue.name_en, change(t(`link_${a.page}`), linksOf(venue).find((l) => l.kind === a.page)?.kept ?? t('o_empty'), now ?? t('o_empty'))])
    }
    case 'venue_refund': return said(t('ae_refund'), [one(b!), `${t('ae_back')}: ${typed(a.amount)}`])
    case 'venue_lower_booking_price': return said(t('ae_lower'), [one(b!), change(t('price'), cash(b!.price_minor), typed(a.price))])
    case 'venue_update_booking': return said(t(`ae_${a.action}`), [one(b!)])
    case 'desk_update_booking': return said(t(a.action === 'undo' ? 'ae_undo' : `ae_${a.action}`), [one(b!)])
    case 'desk_count_cash': return said(t('ae_count_off'), [])
    case 'venue_move_booking': case 'desk_change_booking': {
      const start = a.start ? parseTime(a.start) : localMin(b!.starts, b!.tz), minutes = (+b!.ends - +b!.starts) / 60_000
      return said(t('ae_move'), [one(b!), (a.date || a.start) && change(t('time'), when(b!.starts), when(at(a.date ?? localDate(b!.starts, b!.tz), start, b!.tz))), a.court_id && change(t('court'), b!.court, courtOf(a.court_id).name),
        a.minutes && a.minutes !== minutes && change(t('length'), t('minutes', { n: minutes }), t('minutes', { n: a.minutes })), a.price !== undefined && change(t('price'), cash(b!.price_minor), typed(a.price)), a.customer !== undefined && change(t('name'), b!.customer_name ?? t('o_empty'), a.customer), a.phone !== undefined && `${t('phone')}: ${a.phone}`])
    }
    case 'venue_court_day': {
      const c = courtOf(a.court_id), gone = a.set === 'closed' ? (await B.daySheet(db, user, venue, a.date)).bookings.filter((k) => a.cancel.includes(k.id)) : []
      return said(t(a.set === 'closed' ? 'ae_closed' : 'ae_full'), [`${c.name}${comma}${day(a.date)}`, ...gone.map((k) => `${t('ae_cancel')}: ${one(k)}`)])
    }
    case 'venue_add_booking': {
      const c = courtOf(a.court_id), s = at(a.date, parseTime(a.start), venue.tz)
      return said(t(a.block ? 'ae_block' : 'ae_add'), [[!a.block && a.customer, !a.block && a.phone, [c, ...(a.also ?? []).map(courtOf)].map((k) => k.name).join(' + '), `${when(s)} – ${fmtTime(new Date(+s + a.minutes * 60_000), lang, venue.tz)}`].filter(Boolean).join(comma), a.weeks > 1 && t('h_weeks', { n: a.weeks }), !a.block && a.price !== undefined && `${t('price')}: ${typed(a.price)}`, a.note])
    }
    case 'venue_change_regular': {
      const r = (await Rg.regulars(db, user, venue)).find((k) => k.series === a.group), k = r?.coming.find((n) => n.id === a.from_booking_id)
      if (!r || !k) throw new AppError('err_not_found', 404)
      return said(t(a.cancel ? 'ae_series_off' : 'ae_series'), [[r.name, k.court, when(k.starts)].join(comma), t('h_since', { d: day(k.day) }), ...(a.cancel ? [] : [a.weekday && `${t('ae_weekday')}: ${names([a.weekday])}`, a.start && `${t('time')}: ${clock(parseTime(a.start))}`, a.minutes && `${t('length')}: ${t('minutes', { n: a.minutes })}`, a.court_id && `${t('court')}: ${courtOf(a.court_id).name}`, a.price !== undefined && `${t('price')}: ${typed(a.price)}`])])
    }
    case 'venue_set_hours': return said(t('ae_hours'), [a.weekdays?.length ? names(a.weekdays) : `${a.from ? day(a.from) : ''} – ${a.to ? day(a.to) : ''}`, a.name, a.court_ids?.length ? a.court_ids.map((i: number) => courtOf(i).name).join(comma) : t('ae_all_courts'), a.closed && t('closed'), a.opens && a.closes && span(a.opens, a.closes), a.price !== undefined && `${t('price')}: ${typed(a.price)}`, a.evening_price !== undefined && `${t('p_evening')}: ${typed(a.evening_price)}`, a.tell_customers && a.from && `${t('pn_tell')}: ${t('pn_tell_s')}`])
    case 'venue_remove_hours': {
      const own = await ownDays(db, venue, a.rule)
      if (own) return said(t('ae_hours_off'), [own.from === own.to ? day(own.from) : `${day(own.from)} – ${day(own.to)}`, own.courts.map((c) => c.name).join(comma)])
      const r = (await listRules(db, venue)).find((k) => k.key === a.rule)
      if (!r) throw new AppError('err_not_found', 404)
      return said(t('ae_hours_off'), [r.weekday === null ? `${day(r.from!)} – ${day(r.to!)}` : dayNames(lang)[r.weekday], r.name])
    }
    case 'venue_describe': return said(t('ae_details'), [a.name !== undefined && change(t('name'), venue.name_en, a.name), a.name_in_arabic !== undefined && change(t('ae_name_ar'), venue.name_ar || t('o_empty'), a.name_in_arabic || t('o_empty')), a.phone !== undefined && change(t('phone'), venue.phones[0] ?? t('o_empty'), a.phone || t('o_empty')), a.whatsapp !== undefined && change(t('whatsapp'), venue.whatsapp || t('o_empty'), a.whatsapp || t('o_empty')), a.description !== undefined && change(t('about_l'), venue.about || t('o_empty'), a.description || t('o_empty')), a.sports && `${t('sports_l')}: ${a.sports.map((s: string) => t(s)).join(comma)}`, a.area !== undefined && change(t('area'), venue.area || t('o_empty'), a.area || t('o_empty')), a.address !== undefined && change(t('address_l'), venue.address || t('o_empty'), a.address || t('o_empty')), a.lat !== undefined && a.lng !== undefined && `${t('f_spot_l')}: ${a.lat}, ${a.lng}`])
    case 'venue_open_game': return said(t('ae_open_game'), [`${courtOf(a.court_id).name}${comma}${dayNames(lang)[a.weekday]} ${clock(parseTime(a.start))}${comma}${t('minutes', { n: a.minutes })}`, a.price_each !== undefined && `${t('price')}: ${typed(a.price_each)}`])
    case 'venue_take_bookings': return said(t(a.on ? 'ae_live_on' : 'ae_live_off'), [lang === 'ar' && venue.name_ar ? venue.name_ar : venue.name_en])
    // A big change nobody wrote words for must not reach a person as a blank question.
    default: {
      const e = await explainOwner(db, { t, lang, comma }, user, venue, tool, a, { cash, typed, change, one, b })
      if (!e) throw new Error(`No words for ${tool}`)
      return said(e[0], e.slice(1))
    }
  }
}
