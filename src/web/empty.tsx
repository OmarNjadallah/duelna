/** Which hours of the week stay empty, under the prices: a map of the week to press, and next to it what to do with the time that is chosen. */
import type { Db } from '../db.ts'
import { AppError, addDays, at, hhmm, major, parseMoney, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as E from '../core/empty.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { Meter, percent, share } from './chart.tsx'
import { CourtTag } from './court.tsx'
import { CourtTicks } from './pick.tsx'
import { dayNames } from './i18n.ts'
import { bookLink } from './link.tsx'
import { pricesBack, unit } from './prices.tsx'
import { WeekMap, clockOf, together } from './pictures.tsx'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'
import { weekStart } from './venues.tsx'

/** The five shades of the map of the week in pictures.tsx. */
const shade = (percent: number) => percent && Math.min(4, Math.ceil(percent / 25)) * 22 + 12
/** Below this part booked, an hour counts as empty. */
const LOW = 0.25
interface Block { weekday: number; from: number; to: number; open: number; full: number }
export interface EmptyShown { v: V.Venue; venues: V.Venue[]; week: E.Week; courts: V.Court[]; own: E.HourPrice[]; /** The emptiest stretches of the week, the emptiest first. */ worst: Block[]; /** The one that somebody pressed, or else the emptiest. */ on?: Block; /** The next day it is free, ready to offer. */ offer?: { date: string; text: string } }
export const isLow = (c?: E.Cell) => !!c && c.full / c.open <= LOW

/** No block is longer than this, or a quiet day would be one block from morning to night, which says nothing. */
const LONG = 4
/** From midnight to six nobody expects a game, so a place that never closes is not told to fill its nights. */
const asleep = (hour: number) => hour % 24 < 6
/** Empty hours that follow each other are one block. A fuller hour stands alone. */
export const blockOf = (w: E.Week, day: number, hour: number): Block | undefined => {
  const cell = (h: number) => w.cells.find((c) => c.weekday === day && c.hour === h), c = cell(hour)
  if (!c) return
  let a = hour, b = hour
  const goes = (h: number) => isLow(cell(h)) && asleep(h) === asleep(hour)
  if (isLow(c)) { while (goes(a - 1)) a--; while (goes(b + 1)) b++; a += Math.floor((hour - a) / LONG) * LONG; b = Math.min(b, a + LONG - 1) }
  const all = w.cells.filter((k) => k.weekday === day && k.hour >= a && k.hour <= b)
  return { weekday: day, from: a, to: b + 1, open: all.reduce((n, k) => n + k.open, 0), full: all.reduce((n, k) => n + k.full, 0) }
}
/** The emptiest first: the smallest part booked, among the stretches long enough to be worth filling. */
export const worstOf = (week: E.Week) => {
  const low = week.cells.filter(isLow), day = low.filter((c) => !asleep(c.hour)), blocks = (day.length ? day : low).map((c) => blockOf(week, c.weekday, c.hour)!), most = Math.max(0, ...blocks.map((b) => b.open - b.full)), part = (b: Block) => b.full / b.open
  return [...new Map(blocks.filter((b) => b.open - b.full >= most / 2).sort((a, b) => part(a) - part(b) || (b.open - b.full) - (a.open - a.full) || a.weekday - b.weekday || a.from - b.from).map((b) => [`${b.weekday}.${b.from}`, b])).values()]
}
/** Which hours of the week are busy, with the emptiest stretch marked and one press to fill it. On Home, and under the week and the month of the calendar. */
export const Busy = ({ x, venues, hours, one }: { x: C.Ctx; venues: V.Venue[]; /** One for every venue, in the same order. */ hours: E.Week[]; /** The page is about this venue only. */ one?: string }) => {
  if (!hours.length) return null
  const { t } = x, week = together(hours), low = worstOf(week)[0]
  if (!week.cells.some((c) => c.full)) return null
  // The venue with the most empty hours there is the one to fill.
  const empty = (w: E.Week) => w.cells.filter((c) => c.weekday === low?.weekday && c.hour >= low.from && c.hour < low.to).reduce((n, c) => n + c.open - c.full, 0), where = venues.map((v, i) => ({ v, n: empty(hours[i]!) })).sort((a, b) => b.n - a.n)[0]!.v
  const q = new URLSearchParams({ ...(one && { venue: one }), at: low ? `${where.slug}.${low.weekday}.${low.from}` : where.slug })
  return <section class="panel stack busybox" data-fold="busy"><h2><small>{t('pc_6')}</small>{t('pc_week')}</h2><WeekMap x={x} week={week} low={low && { d: low.weekday, from: low.from, to: low.to }} country={x.cities.find((c) => c.id === venues[0]!.city_id)?.country ?? 'JO'} />
    <p><a class="btn quiet" href={`/manage/prices?${q}#empty`}>{low ? t('pc_fill1', { t: `${dayNames(x.lang, 'long')[low.weekday]}${x.comma}${clockOf(x, low.from * 60)} – ${clockOf(x, low.to * 60)}` }) : t('pc_fill')}</a></p></section>
}
/** `at` is venue.weekday.hour, as the address has it. */
export async function emptyShown(db: Db, x: C.Ctx, user: User, base: string, list: V.Venue[], where = '', /** The page is about this weekday, so its emptiest hours come first. */ today?: number): Promise<EmptyShown | undefined> {
  const [slug, d, h] = where.split('.'), v = list.find((k) => k.slug === slug) ?? list[0]!, courts = await V.courts(db, v.id)
  if (!courts.length) return
  const week = await E.emptyHours(db, user, v), young = week.days < 7 || !week.cells.length, own = await E.hourPrices(db, courts.map((c) => c.id))
  const worst = young ? [] : worstOf(week).slice(0, 3), least = !young ? week.cells.reduce((a, c) => (c.full / c.open < a.full / a.open ? c : a)) : undefined
  const its = young || today === undefined ? undefined : worstOf({ ...week, cells: week.cells.filter((c) => c.weekday === today) })[0]
  const on = young ? undefined : (d && h ? blockOf(week, Number(d), Number(h)) : undefined) ?? its ?? worst[0] ?? (least && blockOf(week, least.weekday, least.hour))
  return { v, venues: list, week, courts, own, worst, on, offer: on && v.status === 'live' ? await offerOf(db, x, base, v, on) : undefined }
}
/** The next time this block has a free court, in words for customers. Only what is really free is named. */
async function offerOf(db: Db, x: C.Ctx, base: string, v: V.Venue, b: Block) {
  const first = E.nextOf(v, b.weekday, b.from), days = [0, 7, 14].map((n) => addDays(first, n)), open = await B.openDays(db, v, days)
  for (const date of days) {
    const free = open.get(date)!.map((k) => ({ name: k.court.name, slots: k.slots.filter((s) => s.start_min >= b.from * 60 && s.start_min + 60 <= b.to * 60) })).filter((k) => k.slots.length)
    if (!free.length) continue
    const all = free.flatMap((k) => k.slots), low = Math.min(...all.map((s) => s.price_minor)), one = all.every((s) => s.price_minor === low), clock = (m: number) => C.fmtTime(at(date, m, v.tz), x.lang, v.tz)
    return { date, text: [x.t(one ? 'eh_text' : 'eh_text_from', { v: C.venueName(x, v), d: C.fmtDay(date, x.lang, v.tz), a: clock(Math.min(...all.map((s) => s.start_min))), b: clock(Math.max(...all.map((s) => s.start_min)) + 60), c: free.map((k) => k.name).join(x.comma), p: C.money(x.lang, low, v.currency) }), '', x.t('cx_book', { u: `${bookLink(base, v.slug, 'whatsapp')}&date=${date}` })].join('\n') }
  }
}

/** The hours of a week to press, dark where they are booked. On a computer a day is a line, on a phone it is a column, so that every hour is wide enough for a finger. The chosen time has a frame, the emptiest ones their number, and an hour with a price of its own a dot. */
const Pick = ({ x, s: { v, week, own, worst, on }, to }: { x: C.Ctx; s: EmptyShown; to: (at: string) => string }) => {
  const { t } = x, long = dayNames(x.lang, 'long'), start = weekStart(x.cities.find((c) => c.id === v.city_id)?.country ?? 'JO'), days = Array.from({ length: 7 }, (_, n) => (start + n) % 7), hours = Array.from({ length: week.last - week.first + 1 }, (_, i) => week.first + i), step = [2, 3, 4, 6].find((n) => hours.length / n <= 6) ?? 8
  const cells = new Map(week.cells.map((c) => [`${c.weekday}.${c.hour}`, c])), at = (d: number, h: number) => `--d:${days.indexOf(d)};--h:${h - week.first}`, priced = (d: number, h: number) => own.some((o) => o.weekday === d && o.from_min < (h + 1) * 60 && o.to_min > h * 60)
  return <div class="ehmap"><div class="ehgrid num" role="group" aria-label={t('pc_week')} style={`--n:${hours.length}`}>
    {hours.map((h, i) => <small class={i % step || i >= hours.length - 1 - step / 4 ? 'odd' : undefined} style={`--h:${i}`}>{clockOf(x, h * 60)}</small>)}
    {days.map((d) => <><b style={`--d:${days.indexOf(d)}`}>{dayNames(x.lang)[d]!.replace(/^ال/, '')}</b>{hours.map((h) => { const c = cells.get(`${d}.${h}`); if (!c) return null
      const hit = on && d === on.weekday && h >= on.from && h < on.to, n = worst.findIndex((b) => b.weekday === d && b.from === h) + 1, say = `${t('eh_cell', { d: long[d]!, t: clockOf(x, h * 60), p: percent(c.full, c.open) })}${priced(d, h) ? `${x.comma}${t('eh_dot')}` : ''}`
      return <a data-soft href={to(`${v.slug}.${d}.${h}`)} style={`${at(d, h)};--f:${shade(percent(c.full, c.open))}`} aria-current={hit ? 'true' : undefined} aria-label={say} title={say}>{n > 0 && <b aria-hidden="true">{n}</b>}{priced(d, h) && <i aria-hidden="true"></i>}</a> })}</>)}
    {on && <span class="ehframe" style={`${at(on.weekday, on.from)};--l:${on.to - on.from}`}></span>}</div>
    <p class="keys"><span>{t('pc_empty')}</span>{[0, 1, 26, 51, 76].map((n) => <i class="step5" style={`--f:${shade(n)}`}></i>)}<span class="num">{t('pc_full', { n: 100 })}</span>{own.length > 0 && <span class="ehdot"><i></i>{t('eh_dot')}</span>}</p></div>
}

type Part = { x: C.Ctx; s: EmptyShown }
const Which = ({ x, s: { v, venues }, to }: Part & { to: (at: string) => string }) => venues.length > 1 && <nav class="chips wraps" aria-label={x.t('s_all')}>{venues.map((k) => <a data-soft href={to(k.slug)} aria-current={k.id === v.id ? 'true' : undefined}><Logo x={x} v={x.mine.find((m) => m.id === k.id) ?? k} />{C.venueName(x, k)}</a>)}</nav>
/** One press takes hours back to the normal price, and says which price that is when it is one. */
export const Normal = ({ x, v, own, court, label, back }: { x: C.Ctx; v: V.Venue; own: E.HourPrice[]; /** Whose normal price it is. */ court?: Pick<V.Court, 'price_minor' | 'peak_price_minor' | 'peak_from_min'>; label?: string; back: string }) => {
  const h = own[0]!, cut = court && court.peak_price_minor !== null ? court.peak_from_min ?? 1020 : Infinity, was = !court ? undefined : h.to_min <= cut ? court.price_minor : h.from_min >= cut ? court.peak_price_minor : undefined
  return <form method="post" action={`/manage/${v.slug}/hour-price/end`}><input type="hidden" name="ids" value={own.map((k) => k.id).join()} /><input type="hidden" name="back" value={back} /><button class="btn quiet sm"><C.Icon name="undo" />{label ?? (was == null ? x.t('eh_end') : x.t('eh_back', { p: C.money(x.lang, was, v.currency) }))}</button></form>
}
/** A price for only some hours of one weekday, folded under its prices: between which hours, on which courts, how much. */
export const SomeHours = ({ x, s, day, color, here, open }: Part & { day: number; /** Another venue was chosen in it. */ open?: boolean; color: (id: number) => string; here: string }) => {
  const { v, courts } = s, { t } = x, u = unit(x, v.currency), big = V.wholes(courts), /** The w keeps it apart from a time chosen in the quiet hours above. */ to = (at: string) => `${here}&at=${at}.w#some-hours`
  return <details class="panel nowbox fold somehours" id="some-hours" open={open}><summary><span><b class="h2">{t('eh_some')}</b></span></summary><div class="ehhead"><Which x={x} s={s} to={to} /></div>
    <form class="ehweekly f" data-free={C.freeAsk(x)} data-hour={`${u.first ? 'first' : 'last'} ${u.name}`} method="post" action={`/manage/${v.slug}/hour-price`}><input type="hidden" name="back" value={`${here}&at=${v.slug}.w#pfor`} /><input type="hidden" name="weekday" value={String(day)} />
      <div class="cols"><C.TimeInput x={x} label={t('eh_from')} name="from" /><C.TimeInput x={x} label={t('eh_until')} name="to" /></div>
      {courts.length > 1 ? <fieldset><legend>{t('eh_which')}</legend><CourtTicks name="court" list={V.nested(courts)} on={() => false} color={color} data={(c) => ({ 'data-over': big.includes(c) ? c.parts.join(' ') : undefined })} note={(c) => big.includes(c) && <em class="num" data-sum={c.parts.length} hidden></em>} />{big.length > 0 && <p class="soft">{t('eh_sum')}</p>}</fieldset> : <input type="hidden" name="court" value={String(courts[0]!.id)} />}
      <div class="ehsave"><label>{t('eh_hour', { d: dayNames(x.lang, 'long')[day]! })}<span class="ehcash" dir="ltr">{u.first && <i dir="auto">{u.name}</i>}<input name="amount" inputmode="decimal" autocomplete="off" required />{!u.first && <i dir="auto">{u.name}</i>}</span></label><button class="btn">{t('eh_save')}</button></div><C.FreeOk x={x} /></form></details>
}

/** The quietest time as one line with something to do about it, in its own place right below the prices. A press opens the week and the ways to fill it in the same place. */
export const Empty = ({ x, s, color, here, open }: { x: C.Ctx; s: EmptyShown; /** A time was chosen in it. */ open?: boolean; color: (id: number) => string; /** The page as it is now, to come back to. */ here: string }) => {
  const { v, venues, week, courts, own, worst, on, offer } = s, { t } = x, names = dayNames(x.lang, 'long'), to = (at: string) => `${here}&at=${at}#empty`, hours = (b: Block) => `${clockOf(x, b.from * 60)} – ${clockOf(x, b.to * 60)}`, same = (b: Block) => !!on && b.weekday === on.weekday && b.from === on.from
  const mine = on && own.filter((h) => !courts.find((c) => c.id === h.court_id)?.parts.length).filter((h) => h.weekday === on.weekday && h.from_min < on.to * 60 && h.to_min > on.from * 60), u = unit(x, v.currency), back = on ? to(`${v.slug}.${on.weekday}.${on.from}`) : here
  /** Every price of its own that lies in the chosen time, also of the big courts. */
  const had = on ? own.filter((h) => h.weekday === on.weekday && h.from_min < on.to * 60 && h.to_min > on.from * 60) : []
  // A price for the hour is the price of a small court, and a big one costs its courts together.
  const big = V.wholes(courts), set = mine?.[0]?.price_minor ?? 0, small = courts.filter((c) => !big.includes(c))
  // One price fits the courts that cost the same now, so only the largest such group is ticked, or the courts that have this price already.
  const normal = (c: V.Court) => B.priceFor(c, on!.from * 60, 60), chosen = !on ? [] : mine!.length ? small.filter((c) => mine!.some((h) => h.court_id === c.id && h.price_minor === set)) : [...Map.groupBy(small, normal).values()].sort((a, b) => b.length - a.length)[0]!
  /** Whose price it is. The button names the normal price only when they all share one. */
  const theirs = courts.filter((c) => had.some((h) => h.court_id === c.id && (!mine?.length || small.includes(c))))
  const ids = new Set(chosen.map((c) => c.id)), ticked = (c: V.Court) => (big.includes(c) ? c.parts : [c.id]).every((id) => ids.has(id)), usual = on && chosen.length ? Math.min(...chosen.map(normal)) : 0
  const all = week.cells.reduce((n, c) => ({ open: n.open + c.open, full: n.full + c.full }), { open: 0, full: 0 })
  return !on ? null : <details class="quiet1" id="empty" open={open}><summary><C.Icon name="clock" /><span><small>{t('eh_title')}</small><b class="num">{venues.length > 1 && `${C.venueName(x, v)}${x.comma}`}{names[on.weekday]}{x.comma}{hours(on)}</b></span><em class="num">{t('eh_booked', { p: percent(on.full, on.open) })}</em><span class="btn quiet sm">{t('eh_do')}<C.Icon name="down" /></span></summary>
    <div class="ehours"><Which x={x} s={s} to={to} /><div class="ehbox">
      <div class="ehfew"><p class="soft">{week.days >= 7 * E.WEEKS ? t('eh_lead', { n: E.WEEKS }) : t('eh_days', { n: week.days })}</p>
        {worst.length > 0 && <ol class="ehtop num">{worst.map((b, i) => <li><a data-soft href={to(`${v.slug}.${b.weekday}.${b.from}`)} aria-current={same(b) ? 'true' : undefined}><i aria-hidden="true">{i + 1}</i><b>{names[b.weekday]}</b><span>{hours(b)}</span></a></li>)}</ol>}</div>
      <div class="ehside" aria-live="polite"><div class="ehsaid"><h3 class="num">{names[on.weekday]}<span>{hours(on)}</span></h3>
          <ul class="pair num"><li><span>{t('eh_this')}</span><Meter x={x} part={share(on.full, on.open)} /><b>{percent(on.full, on.open)}%</b></li><li class="soft"><span>{t('eh_all')}</span><Meter x={x} part={share(all.full, all.open)} tone="was" /><b>{percent(all.full, all.open)}%</b></li></ul></div>
        {had.length > 0 && <div class="ehnow"><p class="num"><span>{t('eh_now')}</span><b>{[...new Set((mine!.length ? mine! : had).map((h) => h.price_minor ? C.money(x.lang, h.price_minor, v.currency) : t('p_free')))].join(x.comma)}</b></p><Normal x={x} v={v} own={had} court={new Set(theirs.map(normal)).size === 1 ? theirs[0] : undefined} back={back} /></div>}
        {!(offer && x.practice) && <div class="ehdo">{offer ? <><a class="btn" href={`/manage/${v.slug}/offers?${new URLSearchParams({ about: 'own', text: offer.text })}`}>{t('of_btn')}</a><p class="soft">{t('eh_offer_s', { d: C.fmtDay(offer.date, x.lang, v.tz) })}</p></> : <p class="soft">{t(v.status === 'live' ? 'eh_taken' : 'ch_shut')}</p>}</div>}
        <form class="ehprice f" data-free={C.freeAsk(x)} data-hour={`${u.first ? 'first' : 'last'} ${u.name}`} method="post" action={`/manage/${v.slug}/hour-price`}><input type="hidden" name="weekday" value={String(on.weekday)} /><input type="hidden" name="back" value={back} />
          {/* On which courts and between which hours stands in sight, because the price is saved for exactly these. */}
          {courts.length > 1 ? <fieldset class={big.length ? undefined : 'ehflat'}><legend>{t('eh_which')}</legend><CourtTicks name="court" list={V.nested(courts)} on={ticked} color={color} data={(c) => ({ 'data-over': big.includes(c) ? c.parts.join(' ') : undefined })} note={(c) => big.includes(c) && <em class="num" data-sum={c.parts.length} hidden={!set}>{set ? C.money(x.lang, set * c.parts.length, v.currency) : ''}</em>} />{big.length > 0 && <p class="soft">{t('eh_sum')}</p>}</fieldset> : <input type="hidden" name="court" value={String(courts[0]!.id)} />}
          <div class="cols"><C.TimeInput x={x} label={t('eh_from')} name="from" value={hhmm((on.from * 60) % 1440)} /><C.TimeInput x={x} label={t('eh_until')} name="to" value={hhmm((on.to * 60) % 1440)} /></div>
          <div class="ehsave"><label>{t('eh_hour', { d: names[on.weekday]! })}<span class="ehcash" dir="ltr">{u.first && <i dir="auto">{u.name}</i>}<input name="amount" inputmode="decimal" autocomplete="off" value={mine?.length ? major(set, v.currency) : ''} placeholder={major(usual, v.currency)} required />{!u.first && <i dir="auto">{u.name}</i>}</span></label><button class="btn quiet">{t('eh_save')}</button></div>
          <C.FreeOk x={x} /></form></div>
      <div class="ehweek"><Pick x={x} s={s} to={to} /></div></div></div>
  </details>
}

export function registerEmpty(app: App, { db, me, form, go }: Pick<Kit, 'db' | 'me' | 'form' | 'go'>) {
  app.post('/manage/:slug/hour-price', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')), all = [(await c.req.parseBody({ all: true })).court ?? []].flat().map(Number)
    const price_minor = parseMoney(f.amount ?? '', v.currency)
    // Free is said on purpose, never by a slip of the finger.
    if (!price_minor && !f.free) throw new AppError('err_free')
    await E.setHourPrice(db, user, v, { sum: true, courts: V.ground(await V.courts(db, v.id), all), weekday: Number(f.weekday), from: f.from ?? '', to: f.to ?? '', price_minor })
    return go(c, pricesBack(f.back), 'eh_saved')
  })
  app.post('/manage/:slug/hour-price/end', async (c) => { const f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await E.endHourPrice(db, me(c), v, (f.ids ?? '').split(',').map(Number)); return go(c, pricesBack(f.back), 'eh_ended') })
}
