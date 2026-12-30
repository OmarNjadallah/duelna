/** The same as explain.ts, for what an owner's assistant wants to change in Settings, Finance and at the front desk (mcp-owner.ts). */
import type { Db } from '../db.ts'
import { AppError, SPLITS, hhmm, major, normalPhone, parseTime, type User } from '../core/base.ts'
import type { Booking } from '../core/bookings.ts'
import * as Cu from '../core/customers.ts'
import * as D from '../core/desk.ts'
import { ownDays } from '../mcp-words.ts'
import * as Ma from '../core/managers.ts'
import * as R from '../core/prices.ts'
import { listRules } from '../core/rules.ts'
import { upkeep } from '../core/upkeep.ts'
import * as V from '../core/venues.ts'
import { freed } from '../core/waiting.ts'
import { CONFIRMS, confirmsNow } from '../mcp-owner.ts'
import type { Words } from './explain.ts'
import { fmtDay, fmtTime } from './i18n.ts'

interface Tools { cash: (minor: number) => string; typed: (n: number) => string; change: (label: string, from: string, to: string) => string; one: (b: Booking) => string; b?: Booking }
type Line = string | false | undefined | null

/** The title first, then the lines. Nothing for a tool it doesn't know. */
export async function explainOwner(db: Db, { t, lang, comma }: Words, user: User, v: V.Venue, tool: string, a: Record<string, any>, { cash, typed, change, one, b }: Tools): Promise<[string, ...Line[]] | undefined> {
  const missing = () => new AppError('err_not_found', 404), empty = t('o_empty')
  const clock = (s: string) => { const m = parseTime(s); return fmtTime(new Date(Date.UTC(2026, 0, 1, 0, m)), lang, 'UTC') }, day = (d: string) => fmtDay(d, lang, v.tz), when = (d: Date) => `${fmtDay(d, lang, v.tz)} ${fmtTime(d, lang, v.tz)}`
  const every = await V.courts(db, v.id, true), courtOf = (id: number) => { const c = every.find((k) => k.id === id); if (!c) throw missing(); return c }
  switch (tool) {
    case 'venue_save_court': {
      const was = a.court_id ? courtOf(a.court_id) : undefined, sport = a.sport ?? was?.sport
      if (!was && (!a.name || !a.sport || !a.opens || !a.closes || a.price === undefined)) throw new AppError('err_input')
      if (a.split_into && (was?.parts.length || !SPLITS.includes(sport))) throw new AppError('err_halves')
      const row = (label: string, now: string | undefined, next: string | undefined) => next !== undefined && (was ? change(label, now || empty, next || empty) : `${label}: ${next || empty}`)
      const cover = (c: string | null | undefined) => c && c !== 'not_said' ? t(c) : ''
      return [t(was ? 'ae_court' : 'ae_court_new'), was?.name, row(t('f_court_name'), was?.name, a.name), a.sport && row(t('sport'), was && t(was.sport), t(a.sport)), a.players_each_side !== undefined && row(t('f_court_side'), was?.side ? String(was.side) : '', a.players_each_side ? String(a.players_each_side) : ''), a.indoor_or_outdoor && row(t('f_court_cover'), cover(was?.cover), cover(a.indoor_or_outdoor)),
        a.opens && row(t('opens'), was && clock(hhmm(was.open_min)), clock(a.opens)), a.closes && row(t('closes'), was && clock(hhmm(was.close_min)), clock(a.closes)), a.price !== undefined && row(t('price'), was && cash(was.price_minor), typed(a.price)),
        a.evening_price !== undefined && row(t('p_evening'), was && was.peak_price_minor !== null ? cash(was.peak_price_minor) : '', a.evening_price === null ? '' : typed(a.evening_price)), a.evening_starts && row(t('peak_from'), was && was.peak_from_min !== null ? clock(hhmm(was.peak_from_min)) : '', clock(a.evening_starts)),
        a.split_into && t('ae_split', { n: a.split_into }), a.split_into && a.part_price !== undefined && `${t('ae_part_price')}: ${typed(a.part_price)}`, a.split_into && a.part_evening_price !== undefined && `${t('ae_part_price')}${comma}${t('p_evening')}: ${typed(a.part_evening_price)}`]
    }
    case 'venue_join_courts': return [t('ae_join'), a.court_ids.map((i: number) => courtOf(i).name).join(' + '), a.name && `${t('f_court_name')}: ${a.name}`, `${t('price')}: ${typed(a.price)}`, a.evening_price !== undefined && `${t('p_evening')}: ${typed(a.evening_price)}`, new Set(a.court_ids.map((i: number) => courtOf(i).sport)).size > 1 && t('ae_mixed', { s: [...new Set<string>(a.court_ids.map((i: number) => t(courtOf(i).sport)))].join(comma) })]
    case 'venue_separate_courts': {
      const c = courtOf(a.court_id), parts = c.parts.map((p) => courtOf(p).name).join(comma)
      if (!c.parts.length) throw new AppError('err_parts')
      return V.isJoined(c, every) ? [t('ae_apart'), t('ae_goes', { n: c.name }), t('ae_stays', { n: parts })] : [t('ae_whole'), t('ae_goes', { n: parts }), t('ae_stays', { n: c.name })]
    }
    case 'venue_court_in_service': return [t(a.on ? 'ae_use_on' : 'ae_use_off'), courtOf(a.court_id).name]
    case 'venue_connect_calendar': {
      // All of the address, because our server opens it: a name or a number hidden in it would leave the venue that way.
      const address = a.address.trim(); if (address) try { new URL(address.replace(/^webcal:/i, 'https:')) } catch { throw new AppError('err_input') }
      return [t(address ? 'ae_cal' : 'ae_cal_off'), courtOf(a.court_id).name, address]
    }
    case 'venue_set_rules': {
      const n = (k: string, now: number, next?: number) => next !== undefined && change(t(k), String(now), String(next)), who = (k: keyof typeof CONFIRMS) => t(`ru_c_${CONFIRMS[k]}`)
      return [t('ae_rules'), a.confirm_at_once && change(t('ae_confirms'), who(confirmsNow(v)), who(a.confirm_at_once)), n('f_hold', v.hold_minutes, a.answer_until_minutes_before), n('f_cancel_hours', v.cancel_hours, a.cancel_until_hours_before), n('deposit_percent', v.deposit_percent, a.deposit_percent), a.deposit_sent_to !== undefined && change(t('ae_pay_to'), v.pay_to || empty, a.deposit_sent_to || empty), n('f_tax_percent', v.tax_percent, a.tax_percent),
        a.booking_page_look && change(t('f_link_style'), t(`style_${v.link_style}`), t(a.booking_page_look === 'dark' ? 'style_night' : 'style_pro'))]
    }
    case 'venue_period_notice': {
      const own = await ownDays(db, v, a.rule), r = own ?? (await listRules(db, v)).find((k) => k.key === a.rule)
      if (!r || !r.from || !r.to) throw missing()
      return [t(a.on ? 'ae_notice_on' : 'ae_notice_off'), `${day(r.from)} – ${day(r.to)}`, 'name' in r && r.name]
    }
    case 'venue_undo_price_change': {
      const last = await R.lastChange(db, v)
      if (!last || last.batch !== a.change_id) throw missing()
      return [t('ae_prices_back'), t('ae_changed_at', { d: when(last.rows[0]!.at) })]
    }
    case 'venue_whatsapp_news': {
      const to = a.on && a.person_id ? (await V.people(db, user, v.id)).find((p) => p.id === a.person_id) : undefined
      if (a.on && a.person_id && !to) throw missing()
      return [t(a.on ? 'ae_news_on' : 'ae_news_off'), to?.name]
    }
    case 'venue_managers': {
      if (a.do === 'invite') { if (!a.phone) throw new AppError('err_phone'); return [t('ae_manager'), normalPhone(a.phone, v.dial), t('ae_manager_s')] }
      const p = a.do === 'remove' ? (await V.people(db, user, v.id)).find((k) => k.id === a.person_id)?.name : (await Ma.invites(db, user, v.id)).find((k) => k.id === a.invite_id)?.phone
      if (!p) throw missing()
      return [t(a.do === 'remove' ? 'ae_manager_off' : 'ae_manager_back'), p]
    }
    case 'venue_front_desk_staff': {
      if (a.do === 'add') { if (!a.name || !a.phone) throw new AppError('err_input'); return [t('ae_staff'), a.name, normalPhone(a.phone, v.dial)] }
      const c = (await D.cashiers(db, user, v)).find((k) => k.id === a.staff_id)
      if (!c) throw missing()
      return [t({ remove: 'ae_staff_off', new_link: 'ae_staff_link', new_pin: 'ae_staff_pin' }[a.do as 'remove']), c.name]
    }
    case 'venue_front_desk_off': {
      const d = a.what === 'one_device' ? (await D.deskState(db, user, v)).devices.find((k) => k.id === a.device_id) : undefined
      if (a.what === 'one_device' && !d) throw missing()
      return [t(a.what === 'the_link' ? 'ae_desk_link' : 'ae_desk_out'), d ? d.name : a.what === 'all_devices' && t('ae_desk_all')]
    }
    case 'venue_edit_booking': return [t('ae_edit'), one(b!), a.customer !== undefined && change(t('name'), b!.customer_name || empty, a.customer || empty), a.phone !== undefined && `${t('phone')}: ${a.phone || empty}`, a.note !== undefined && change(t('note'), b!.note || empty, a.note || empty)]
    case 'venue_edit_customer': return [t('ae_customer'), (await Cu.customer(db, user, v, a.customer_id)).person.name, a.phone && `${t('phone')}: ${a.phone}`, a.gets_offers !== undefined && t(a.gets_offers ? 'ae_offers_on' : 'ae_offers_off')]
    case 'venue_ask_deposit': return [t('ae_deposit'), one(b!), change(t('ru_deposit'), b!.deposit_minor ? cash(b!.deposit_minor) : t('dp_0'), a.amount ? typed(a.amount) : t('dp_0'))]
    case 'venue_add_expense': return [t('ae_monthly'), [t(a.category), typed(a.amount), a.note].filter(Boolean).join(comma), t('h_since', { d: day(a.date) })]
    case 'venue_change_expense': {
      const e = await db.one<{ category: string; amount_minor: number; note: string | null; spent_on: string }>(`select category, amount_minor, note, spent_on::text spent_on from expenses where id=$1 and venue_id=$2`, [a.expense_id ?? 0, v.id])
      if (!e) throw missing()
      return [t(a.do === 'remove' ? 'ae_expense_off' : 'ae_monthly'), [t(e.category), cash(e.amount_minor), e.note, day(e.spent_on)].filter(Boolean).join(comma)]
    }
    case 'venue_count_cash': {
      const k = (await Cu.cash(db, user, v)).counts[0]
      if (!k || k.id !== a.count_id) throw missing()
      return [t('ae_count_off'), [cash(k.counted_minor), k.who, when(k.at)].filter(Boolean).join(comma)]
    }
    case 'venue_invoice': {
      if (a.do === 'send') return b ? [t('ae_invoice'), one(b), [a.buyer_name, a.buyer_tax_number].filter(Boolean).join(comma), a.before_it_is_paid && t('ae_unpaid')] : undefined
      if (a.do === 'try_again') { const i = await db.one(`select number, total_minor from einvoices where id=$1 and venue_id=$2`, [a.invoice_id ?? 0, v.id]); if (!i) throw missing(); return [t('ae_invoice'), `${i.number}${comma}${cash(i.total_minor)}`] }
      return [t({ automatic_on: 'ae_invoice_on', automatic_off: 'ae_invoice_auto_off', disconnect: 'ae_invoice_off' }[a.do as 'disconnect'])]
    }
    case 'venue_remove_waiting': { const w = (await freed(db, user, v)).flatMap((f) => f.people).find((k) => k.id === a.waiting_id); if (!w) throw missing(); return [t('ae_waiting_off'), [w.name, w.court, when(w.starts)].join(comma)] }
    case 'venue_upkeep_task': { const k = (await upkeep(db, user, v)).find((u) => u.id === a.task_id); if (!k) throw missing(); return [t('ae_upkeep_off'), [k.name, k.court].join(comma)] }
  }
}
