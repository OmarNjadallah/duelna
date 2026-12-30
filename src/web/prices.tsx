/** Court settings: when the courts are open, what they cost and on which days, with every court as a bar over the day. Under it the quiet hours to fill, and what each court is. */
import type { Child } from 'hono/jsx'
import { AppError, addDays, hhmm, isDate, major, parseMoney, priceStep, today, weekday, type User } from '../core/base.ts'
import { hourPrices, onWeekday, setWeekday, type HourPrice } from '../core/empty.ts'
import * as P from '../core/prices.ts'
import * as R from '../core/rules.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { dayNames, loc } from './i18n.ts'
import { CourtTag, courtColors } from './court.tsx'
import { Courts, CourtsAll, courtsOf } from './courts.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'
import { Empty, Normal, SomeHours, emptyShown, registerEmpty, type EmptyShown } from './empty.tsx'
import { Logo, VenueBar } from './venuebar.tsx'
import { weekStart } from './venues.tsx'

/** The currency as money is written elsewhere, before the number or after it. */
export const unit = (x: C.Ctx, cur: string) => { const all = C.money(x.lang, 0, cur), at = all.search(/[0٠]/); return { name: all.replace(/[0٠]/, '').replace(/[\u200e\u200f\u061c]/g, '').trim(), first: at > all.length / 2 } }

// ---- The days ----
/** The days the page is about. Without them: from now on. `period` keeps both dates in view, also when they are the same. */
interface Span { from: string; to: string; period: boolean }
const spanOf = (T: string, q: Record<string, string | undefined>, running: (from: string, to: string) => boolean): Span | undefined => {
  const last = addDays(T, P.FAR), day = q.when === 'today' ? T : q.when
  if (isDate(q.from) && isDate(q.to)) {
    // A first day after the last one moves the last one along.
    const from = running(q.from, q.to) || q.from >= T ? q.from : T, to = q.to < from ? from : q.to
    if (to <= last) return { from, to, period: true }
  }
  // Settings hold every day unless somebody asks for other days, so that is what the page opens on.
  return isDate(day) ? { from: day >= T && day <= last ? day : T, to: day >= T && day <= last ? day : T, period: false } : undefined
}
const spanQuery = (s: Span | undefined, venue?: string) => `/manage/prices?${new URLSearchParams({ ...(venue ? { venue } : {}), ...(!s ? { when: 'always' } : s.period ? { from: s.from, to: s.to } : { when: s.from }) })}`
/** The same day of every week. */
const weekQuery = (venue?: string, day?: number) => `/manage/prices?${new URLSearchParams({ ...(venue ? { venue } : {}), when: 'week', ...(day === undefined ? {} : { day: String(day) }) })}`
/** Days as somebody would say them: how far away they are, and their date. */
export function sayDays(x: Pick<C.Ctx, 't' | 'lang'>, T: string, from: string, to = from, /** Short names of months, for a button. */ month: 'long' | 'short' = 'long'): { lead: string; date: string } {
  const { t } = x, write = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc(x.lang), { timeZone: 'UTC', ...o }).format(new Date(d)), away = Math.round((Date.parse(from) - Date.parse(T)) / 864e5), many = from !== to
  const name = write(from, { weekday: 'long' }), near = away > 1 && away < 7, year = (d: string) => d.slice(0, 4) === T.slice(0, 4) ? {} : { year: 'numeric' as const }, months = (Number(from.slice(0, 4)) - Number(T.slice(0, 4))) * 12 + Number(from.slice(5, 7)) - Number(T.slice(5, 7))
  const lead = away < 0 ? t('p_now') : away === 0 ? t(many ? 'p_from_today' : 'today') : away === 1 ? t(many ? 'p_from_tomorrow' : 'tomorrow') : near ? t(many ? 'p_from_name' : 'p_this', { d: name })
    : away < 14 ? t('p_next_week') : !months ? t('p_this_month') : months > 1 && from.slice(0, 4) > T.slice(0, 4) ? t('p_next_year') : t('p_in_month', { m: write(from, { month: 'long' }) })
  // The name of the day is not said twice.
  const date = many ? t('p_for_span', { a: write(from, from.slice(0, 7) === to.slice(0, 7) ? { day: 'numeric' } : { day: 'numeric', month, ...(from.slice(0, 4) === to.slice(0, 4) ? {} : year(from)) }), b: write(to, { day: 'numeric', month, ...year(to) }) })
    : `${near ? '' : `${name} `}${write(from, { day: 'numeric', month, ...year(from) })}`
  return { lead, date }
}
/** Six days of a calendar with the ones a price is for filled in: one, some in a row, or all of them. */
const Days = ({ on }: { on: number[] | 'some' | 'all' }) => <svg class="days6" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v12A1.500 1.500 0 0 1 19 20H5a1.500 1.500 0 0 1-1.500-1.500v-12A1.500 1.500 0 0 1 5 5zM3.500 9.500h17M8 3v3.500M16 3v3.500" />
  {[0, 1, 2, 3, 4, 5].map((n) => <circle class={on === 'all' || (on === 'some' ? n > 0 && n < 5 : on.includes(n)) ? 'hit' : ''} style={`--n:${n}`} cx={7.5 + (n % 3) * 4.5} cy={n < 3 ? 12.6 : 16.6} r="1.500" stroke="none" />)}</svg>
/** For which days: one button that says it, and behind it the choices. Another day, a period and a weekday ask for theirs in a small window over the page, so the page itself keeps its size. `When` is the button, `WhenAsk` what it opens, which holds forms and so stands outside the one of the prices. */
interface Whens { x: C.Ctx; T: string; span?: Span; only?: string; week?: number; /** The chosen days in words. */ which: string; /** Weekdays with prices of their own. */ has: Set<number> }
const When = ({ x, T, span, week, which }: Whens) => { const every = week !== undefined
  return <button type="button" class="btn quiet whenb" id="pfor" popovertarget="when-menu" data-drop><span class="sr">{x.t('p_when')} </span><Days on={every ? [1, 4] : !span ? 'all' : span.period ? 'some' : [span.from === T ? 0 : span.from === addDays(T, 1) ? 1 : 4]} /><span id={`for-${every ? `week-${week}` : span ? `${span.from}-${span.to}` : 'always'}`}>{which}</span><C.Icon name="down" /></button> }
const WhenAsk = ({ x, T, span, only, week, has }: Whens) => {
  const { t } = x, next = addDays(T, 1), day = span && !span.period ? span.from : undefined, other = !!day && day !== T && day !== next, one = (d: string): Span => ({ from: d, to: d, period: false }), every = week !== undefined
  const Tab = ({ on, s, k, days }: { on: boolean; s?: Span; k: string; days: Parameters<typeof Days>[0]['on'] }) => <a data-soft href={spanQuery(s, only)} aria-current={on ? 'true' : undefined}><Days on={days} />{t(k)}</a>
  const Ask = ({ on, to, k, days }: { on: boolean; to: string; k: string; days: Parameters<typeof Days>[0]['on'] }) => <button type="button" popovertarget={to} aria-haspopup="dialog" aria-current={on ? 'true' : undefined}><Days on={days} />{t(k)}</button>
  const Day = ({ name, k, value }: { name: string; k: string; value: string }) => <label>{t(k)}<input type="date" name={name} value={value} min={value < T ? value : T} max={addDays(T, P.FAR)} required /></label>
  const Window = ({ id, k, children }: { id: string; k: string; children?: Child }) => <div class="pop whenask" id={id} popover="auto" role="dialog" aria-labelledby={`${id}-h`}><h2 id={`${id}-h`}>{t(k)}</h2>{children}</div>
  const Dates = ({ children }: { children?: Child }) => <form method="get" action="/manage/prices" class="pdates">{only && <input type="hidden" name="venue" value={only} />}{children}<button class="btn full">{t('p_go')}</button></form>
  const run = span?.period ? span : { from: day ?? T, to: addDays(day ?? T, 6) }
  return <><div class="pop drop whenpop" id="when-menu" popover="auto"><h2>{t('p_when')}</h2><nav class="forday" aria-label={t('p_when')}><Tab on={!span && !every} k="p_always" days="all" /><Tab on={day === T} s={one(T)} k="p_today" days={[0]} /><Tab on={day === next} s={one(next)} k="p_tomorrow" days={[1]} /><Ask on={other} to="when-day" k="p_other" days={[4]} /><Ask on={!!span?.period} to="when-span" k="p_period" days="some" /><Ask on={every} to="when-week" k="p_weekly" days={[1, 4]} /></nav></div>
    <Window id="when-day" k="p_other"><Dates><Day name="when" k="p_which" value={other ? day! : addDays(T, 2)} /></Dates></Window>
    <Window id="when-span" k="p_period"><Dates><Day name="from" k="hr_first" value={run.from} /><Day name="to" k="hr_last" value={run.to} /></Dates></Window>
    <Window id="when-week" k="p_weekly"><WeekRow x={x} day={week} only={only} has={has} /></Window></>
}

// ---- One price ----
/** Minus, a number, plus. Works by typing too. */
const Step = ({ x, by, cur, quiet, children, after }: { x: C.Ctx; by: string; cur?: string; /** The arrow keys do the same as the buttons, so Tab goes from price to price. */ quiet?: boolean; children?: Child; after?: Child }) => { const u = cur ? unit(x, cur) : undefined, name = u && <i dir="auto">{u.name}</i>
  return <span class="step" data-step={by} dir="ltr"><button type="button" class="js" hidden data-by="-1" tabindex={quiet ? -1 : undefined} aria-label={x.t('p_less')}>−</button><span class="cash"><span class="cnum">{u?.first && name}{children}{u && !u.first && name}{after}</span></span><button type="button" class="js" hidden data-by="1" tabindex={quiet ? -1 : undefined} aria-label={x.t('p_more')}>+</button></span> }
const Up = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V4.500M5 11l7-7 7 7" /></svg>
interface Cell { name: string; value: number; /** What it costs on other days, or now when it changes for good. */ usual: number; cur: string; label: string; court: string }
/** A lower price keeps the usual one beside it, crossed out. A higher one only gets a small arrow. */
const Than = ({ x, c, now }: { x: C.Ctx; c: Cell; now: boolean }) => <small class="dwas num" data-was hidden={c.value >= c.usual}><span class="sr">{x.comma}{x.t(now ? 'p_was' : 'p_usual', { p: '' })}</span><s>{major(c.usual, c.cur)}</s></small>
const High = ({ x, c, now }: { x: C.Ctx; c: Cell; now: boolean }) => <span class="dup" data-up hidden={c.value <= c.usual} title={x.t(now ? 'p_high_now' : 'p_high')}><Up /><span class="sr">{x.comma}{x.t(now ? 'p_high_now' : 'p_high')}</span></span>
/** The whole part is the thing to press; the price stays where it is and gets its minus and plus around it. */
const Part = ({ x, c, now, cls }: { x: C.Ctx; c: Cell; /** The prices from now on, so there is no "usual" next to them. */ now: boolean; cls: string }) => <label class={`dpart ${cls}`} for={c.name} title={`${c.court}${x.comma}${c.label}`}><span class="sr">{c.court}{x.comma}{c.label}</span>
  <Step x={x} by={major(priceStep(c.value, c.cur), c.cur)} cur={c.cur} quiet after={<High x={x} c={c} now={now} />}><input id={c.name} name={c.name} data-price data-usual={major(c.usual, c.cur)} inputmode="decimal" autocomplete="off" value={major(c.value, c.cur)} required /></Step>
  <Than x={x} c={c} now={now} /><input type="hidden" name={`${c.name}_was`} value={major(c.value, c.cur)} /></label>

/** 9 AM, and 9:30 AM only when it is not a whole hour. */
const clock = (x: C.Ctx, min: number) => C.fmtTime(new Date(Date.UTC(2026, 0, 1, 0, min)), x.lang, 'UTC').replace(/:[0٠]{2}/, '')
/** From when to when. A court that never closes says so, because "3 AM – 3 AM" reads like a mistake. */
const hoursOf = (x: C.Ctx, open: number, close: number) => close - open >= 1440 ? x.t('p_24h') : `${clock(x, open)} – ${clock(x, close)}`
/** The day all bars share, from the first court that opens to the last that closes, and the times written above it. `room` is left free at both ends, to pull a bar into. */
export function dayLine(courts: (Pick<P.SpanCourt, 'open_min' | 'close_min' | 'peak_price_minor' | 'peak_from_min'> & { shut?: boolean })[], room = 0) {
  const begin = Math.floor(Math.min(...courts.map((c) => c.open_min)) / 60) * 60, first = Math.max(0, begin - room), last = Math.min(1800, Math.max(begin + 60, Math.ceil(Math.max(...courts.map((c) => c.close_min)) / 60) * 60) + room), long = last - first
  // The evening most courts share is on the line. A court with another one says so itself.
  const starts = Map.groupBy(courts.filter((c) => c.peak_price_minor !== null && c.peak_from_min !== null && c.peak_from_min > c.open_min && c.peak_from_min < c.close_min), (c) => c.peak_from_min!), evening = [...starts].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])[0]?.[0]
  const most = (k: 'open_min' | 'close_min') => { const open = courts.filter((c) => !c.shut); return [...Map.groupBy(open.length ? open : courts, (c) => c[k])].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])[0]![0] }, opens = most('open_min'), closes = most('close_min')
  /** Written above the bars only when every court shares it. Otherwise each bar has its own. */
  const same = (k: 'open_min' | 'close_min') => new Set(courts.filter((c) => !c.shut).map((c) => c[k])).size < 2
  const step = long <= 600 ? 120 : 180, ticks: { min: number; /** What it says: when courts open or close, or when their evening price starts. */ edge?: Edge; /** Too close to another one on a phone. */ wide?: boolean }[] = [...(room && same('open_min') ? [{ min: opens, edge: 'o' as const }] : []), ...(room && same('close_min') ? [{ min: closes, edge: 'c' as const }] : []), ...(evening === undefined ? [] : [{ min: evening, edge: 'v' as const }])]
  for (let m = first; m <= last; m = m === first ? Math.floor(first / step) * step + step : m + step) {
    const near = (share: number, list: typeof ticks) => list.some((k) => Math.abs(k.min - m) < long * share)
    if (!near(0.085, ticks)) ticks.push({ min: m, ...(near(m - first < 360 ? (room ? 0.29 : 0.24) : 0.172, ticks.filter((k) => !k.wide)) ? { wide: true } : {}) })
  }
  return { first, last, evening, opens, closes, ticks: ticks.sort((a, b) => a.min - b.min), at: (m: number) => Math.round((m - first) / long * 1e4) / 100 }
}

type OwnLine = P.OwnPrice & { normal: Map<number, P.SpanCourt>; hours: R.OwnHours['courts'] }
interface PriceVenue { v: V.Venue; /** Hours with their own price every week, on the days shown. */ own: HourPrice[]; /** Those the bars don't say, when the page is about one day. */ rest: HourPrice[]; /** All of them, on any weekday. */ hours: HourPrice[]; courts: P.SpanCourt[]; lines: OwnLine[]; shared: boolean }
interface Shown { x: C.Ctx; list: PriceVenue[]; all: P.SpanCourt[]; color: (id: number) => string; now: boolean; /** One weekday, every week. Only its prices are its own, so no hours are pulled. */ week?: number; cells: (c: P.SpanCourt, cur: string) => Cell[]; evening: (c: P.SpanCourt) => string; /** Hours of a court that have their own price every week. */ own: (c: P.SpanCourt) => HourPrice[]; rest: (c: P.SpanCourt) => HourPrice[]; notes: (c: P.SpanCourt) => string[]; /** The page is about this venue only. */ only?: string }
/** What is not normal about a court on these days, in words. `time` is there when its evening starts at another hour than is written above. */
const notesOf = (x: C.Ctx, c: P.SpanCourt, time?: string) => [c.shut ? x.t('p_shut') : c.uneven && x.t('p_uneven'), time, c.plain && (c.plain.open_min !== c.open_min || c.plain.close_min !== c.close_min) && hoursOf(x, c.open_min, c.close_min)].filter((n): n is string => !!n)
/** One small sign beside the name of a court with something of its own, so every row stays as high as the others. What it says is behind it. */
const Sign = ({ x, c, own, notes }: { x: C.Ctx; c: P.SpanCourt; own: HourPrice[]; notes: string[] }) => own.length || notes.length ? <button type="button" class="dsign" popovertarget={`special-${c.id}`} aria-haspopup="dialog" title={x.t(own.length ? 'eh_own' : 'cs_other')} aria-label={`${c.name}${x.comma}${x.t(own.length ? 'eh_own' : 'cs_other')}`}><C.Icon name={own.length ? 'prices' : 'clock'} /></button> : null
/** What is behind the sign: the hours with a price of their own, each with the way back to the normal price, here and on every court that has the same hours. It holds forms, so it stands outside the one of the prices. */
const Special = ({ x, v, c, own, all, notes, back }: { x: C.Ctx; v: V.Venue; c: P.SpanCourt; own: HourPrice[]; /** Those of every court of the venue. */ all: HourPrice[]; notes: string[]; back: string }) => own.length || notes.length ? <div class="pop dspecial" id={`special-${c.id}`} popover="auto" role="dialog" aria-labelledby={`special-${c.id}-h`}><h2 id={`special-${c.id}-h`}><CourtTag c={c} /></h2>
  {notes.length > 0 && <ul class="plain-list num">{notes.map((n) => <li>{n}</li>)}</ul>}
  {own.length > 0 && <ul class="dspecials">{own.map((h) => { const same = all.filter((k) => k.weekday === h.weekday && k.from_min === h.from_min && k.to_min === h.to_min)
    return <li><p class="num"><span>{dayNames(x.lang, 'long')[h.weekday]}{x.comma}{hoursOf(x, h.from_min, h.to_min)}</span><b>{h.price_minor ? C.money(x.lang, h.price_minor, v.currency) : x.t('p_free')}</b></p>
      <Normal x={x} v={v} own={[h]} court={c.usual ? { ...c, ...c.usual } : c} back={back} />{same.length > 1 && <Normal x={x} v={v} own={same} label={same.length === 2 ? x.t('eh_back_both') : x.t('eh_back_all', { n: same.length })} back={back} />}</li> })}</ul>}</div> : null
/** What can be pulled along the day: opening, closing, and the start of the evening price. */
type Edge = 'o' | 'c' | 'v'
const EDGE = { o: 'opens', c: 'closes', v: 'p_eve_from' } as const, SHORT = { o: 'opens', c: 'closes', v: 'p_evening' } as const
/** Something to pull: where a court opens or closes, or where its evening price starts. The arrow keys do the same. */
const Grip = ({ x, edge, c, at }: { x: C.Ctx; edge: Edge; c: string; at: number }) => <span class={`js dgrip g-${edge}`} hidden data-edge={edge} role="slider" tabindex={0} aria-label={`${c}${x.comma}${x.t(EDGE[edge])}`} aria-valuemin={0} aria-valuemax={1800} aria-valuenow={at} aria-valuetext={clock(x, at)}><b class="num" aria-hidden="true">{clock(x, at)}</b></span>
const NoCourt = ({ x, v }: { x: C.Ctx; v: V.Venue }) => <p class="soft"><a data-soft data-to="#new-court" href={settingUrl(v.slug, 'new-court')}>{x.t('o_do_court')}</a></p>

/** Which day of the week, in the order a week has here. A dot says that the day has prices of its own. */
const WeekRow = ({ x, day, only, has }: { x: C.Ctx; day?: number; only?: string; has: Set<number> }) => { const start = weekStart(x.city.country), long = dayNames(x.lang, 'long')
  return <nav class="wdays" aria-label={x.t('p_which')}>{Array.from({ length: 7 }, (_, n) => (start + n) % 7).map((d) => <a data-soft href={weekQuery(only, d)} aria-current={d === day ? 'true' : undefined}><span class="full">{long[d]}</span><span class="few" aria-hidden="true">{dayNames(x.lang)[d]!.replace(/^ال/, '')}</span>{has.has(d) && <i title={x.t('eh_dot')}><span class="sr">{x.comma}{x.t('eh_dot')}</span></i>}</a>)}</nav> }
/** How far along the bar of a court a time is. */
const share = (c: P.SpanCourt, m: number) => Math.round((Math.min(c.close_min, Math.max(c.open_min, m)) - c.open_min) / (c.close_min - c.open_min) * 1e4) / 100
/** Every court is a bar over the hours it is open: light in the daytime, deep in the evening. */
const DayView = ({ s: { x, list, all, color, now, week, cells, own, rest, notes } }: { s: Shown }) => {
  const { t } = x, still = week !== undefined, line = all.length ? dayLine(all, still ? 0 : 120) : undefined, every = Array.from({ length: 121 }, (_, i) => clock(x, i * 15))
  const Bar = ({ c, cur, depth }: { c: P.SpanCourt; cur: string; /** How many bigger courts it lies on. */ depth: number }) => { const at = line!.at, two = c.peak_price_minor !== null, cut = Math.min(c.close_min, Math.max(c.open_min, c.peak_from_min ?? 1020))
    const edges = [['o', c.open_min], ['c', c.close_min], ...(two ? [['v', cut]] : [])] as [Edge, number][]
    return <li id={`price-${c.id}`} data-court={c.id} class={depth ? 'kid' : undefined} style={`--c:${color(c.id)}${depth ? `;--d:${depth}` : ''}`}><div class="dname"><h4><CourtTag c={c} color={color(c.id)} /><span class="sr">{x.comma}{t(c.sport)}{x.comma}{hoursOf(x, c.open_min, c.close_min)}</span></h4><Sign x={x} c={c} own={own(c)} notes={notes(c)} /></div>
      <div class="dtrack"><div class={`dbar ${c.shut ? 'off' : ''}`} style={`--a:${at(c.open_min)}%;--w:${at(c.close_min) - at(c.open_min)}%${two ? `;--x:${Math.max(1, cut - c.open_min)}fr;--y:${Math.max(1, c.close_min - cut)}fr` : ''}`}>{cells(c, cur).map((k, i) => <Part x={x} c={k} now={now} cls={i ? 'inbar dark' : 'inbar'} />)}{rest(c).map((h) => <i class="down" aria-hidden="true" style={`--a:${share(c, h.from_min)}%;--w:${share(c, h.to_min) - share(c, h.from_min)}%`}></i>)}{!c.shut && !still && edges.map(([e, m]) => <><Grip x={x} edge={e} c={c.name} at={m} /><input type="hidden" name={`${e}${c.id}`} value={String(m)} data-was={String(m)} /><input type="hidden" name={`${e}${c.id}_was`} value={String(m)} /></>)}</div></div></li> }
  return <div class="dline" data-first={line?.first} data-last={line?.last} data-clock={line && every.join('|')} data-whole={t('p_24h')}>{line && <div class="daxis"><p class="dticks num">{line.ticks.map((k) => still && k.edge ? <span class="dstill" style={`--a:${line.at(k.min)}%`}><small>{t(SHORT[k.edge])}</small><b>{clock(x, k.min)}</b></span> : k.edge ? <span class={`dmark m-${k.edge}`} style={`--a:${line.at(k.min)}%`} data-edge={k.edge} data-now={String(k.min)} role="slider" tabindex={0} aria-label={`${t('p_all_courts')}${x.comma}${t(EDGE[k.edge])}`} aria-valuemin={0} aria-valuemax={1800} aria-valuenow={k.min} aria-valuetext={clock(x, k.min)}><small>{t(SHORT[k.edge])}</small><b class="num">{clock(x, k.min)}</b></span>
    : <span class={`${k.wide ? 'wide' : ''} ${line.at(k.min) > 95 ? 'end' : k.min === line.first ? 'start' : ''}`} aria-hidden="true" style={`--a:${line.at(k.min)}%`}><b class="num">{clock(x, k.min)}</b></span>)}</p></div>}
    {list.map(({ v, courts }) => <section id={`prices-${v.slug}`}>{list.length > 1 && <div class="dvenue"><h3><Logo x={x} v={v} />{C.venueName(x, v)}</h3></div>}
      {courts.length ? <ul class="dbars">{V.nested(courts).map(({ c, depth }) => <Bar c={c} depth={depth} cur={v.currency} />)}</ul> : <NoCourt x={x} v={v} />}</section>)}</div>
}

// ---- Days with their own price ----
/** A sentence with pictures and numbers in it. */
const fill = (t: C.Ctx['t'], key: string, by: Record<string, Child>) => t(key, Object.fromEntries(Object.keys(by).map((k) => [k, `{${k}}`]))).split(/(\{\w+\})/).map((s) => /^\{\w+\}$/.test(s) ? by[s.slice(1, -1)] ?? '' : s)
/** What happens to the courts of one venue on some days, in as few sentences as say it exactly. */
const Says = ({ x, l, cur, every, color }: { x: C.Ctx; l: OwnLine; cur: string; /** How many courts the venue has. */ every: number; color: (id: number) => string }) => {
  const { t } = x, cash = (n: number) => <bdi class="num">{C.money(x.lang, n, cur)}</bdi>
  const rows = l.courts.map((c) => { const k = l.normal.get(c.court_id), two = k?.peak_price_minor != null
    const parts = [c.price !== null && { p: c.price, was: k?.price_minor ?? c.price, w: t(two ? 'p_w_day' : 'p_w_all') }, c.peak !== null && { p: c.peak, was: k?.peak_price_minor ?? c.peak, w: k?.peak_from_min != null ? t('p_w_from', { t: clock(x, k.peak_from_min) }) : t('p_w_evening') }].filter((p) => !!p)
    const by = new Set(parts.map((p) => p.p - p.was)), one = by.size === 1 ? [...by][0]! : 0, all = parts.length === (two ? 2 : 1)
    return { c, parts, one, part: all ? '' : ` ${parts[0]!.w}`, same: JSON.stringify(parts), alike: one ? `${one}${all ? '' : parts[0]!.w}` : JSON.stringify(parts) } })
  return <ul class="osay">{[...Map.groupBy(rows, (r) => r.alike).values()].map((g) => { const { parts, one, part } = g[0]!, few = g.length < 3 || g.length < every
    const who = few ? g.map((r, i) => <>{i > 0 && (i === g.length - 1 ? ` ${t('p_and')}` : x.comma)}<CourtTag c={r.c} color={color(r.c.court_id)} /></>) : t('p_all_courts'), n = g.length > 1 ? '_n' : ''
    // The same for all of them: both prices are said. The same step up or down from different prices: only the step.
    return <li>{g.every((r) => r.same === g[0]!.same) ? <>{fill(t, `p_say${n}`, { c: who })} {parts.map((p, i) => <>{i > 0 && ` ${t('p_and')}`}{p.p === p.was ? fill(t, 'p_say_same', { p: cash(p.p), w: p.w }) : fill(t, 'p_say_part', { p: <b>{cash(p.p)}</b>, w: p.w, n: cash(p.was) })}</>)}</>
      : fill(t, `${one > 0 ? 'p_say_up' : 'p_say_down'}${n}`, { c: who, p: <b>{cash(Math.abs(one))}</b>, w: part })}{x.lang === 'en' && '.'}</li> })}</ul>
}
/** The hours that were pulled for some days, the same ones said once. */
const Hours = ({ x, l, every, color }: { x: C.Ctx; l: OwnLine; every: number; color: (id: number) => string }) => {
  const { t } = x, rows = l.hours.flatMap((h) => { const n = l.normal.get(h.court_id), was = n?.plain ?? n; if (!was) return []
    const span = (a: number, b: number) => hoursOf(x, a, b), open = h.open ?? was.open_min, close = h.close ?? was.close_min
    return [...(open !== was.open_min || close !== was.close_min ? [{ h, k: 'p_say_open', a: span(open, close), b: span(was.open_min, was.close_min) }] : []), ...(h.evening !== null && was.peak_from_min !== null && h.evening !== was.peak_from_min ? [{ h, k: 'p_say_eve', a: clock(x, h.evening), b: clock(x, was.peak_from_min) }] : [])] })
  return rows.length ? <ul class="osay">{[...Map.groupBy(rows, (r) => r.k + r.a + r.b).values()].map((g) => <li>{fill(t, g[0]!.k, { c: g.length > 2 && g.length === every ? t('p_all_courts') : g.map((r, i) => <>{i > 0 && (i === g.length - 1 ? ` ${t('p_and')}` : x.comma)}<CourtTag c={r.h} color={color(r.h.court_id)} /></>), a: <b><bdi class="num">{g[0]!.a}</bdi></b>, b: <bdi class="num">{g[0]!.b}</bdi> })}{x.lang === 'en' && '.'}</li>)}</ul> : null
}
const Own = ({ x, T, list, here, only, color }: { x: C.Ctx; T: string; list: PriceVenue[]; here: string; only?: string; color: (id: number) => string }) => {
  const { t } = x, days = [...Map.groupBy(list.flatMap((g) => g.lines.map((l) => ({ g, l }))), ({ l }) => `${l.from} ${l.to}`).values()].sort((a, b) => a[0]!.l.from.localeCompare(b[0]!.l.from) || a[0]!.l.to.localeCompare(b[0]!.l.to))
  return days.length ? <section class="panel pown" id="own" data-fold="own"><h2>{t('p_days')}</h2><ul>{days.map((all) => { const { from, to } = all[0]!.l, say = sayDays(x, T, from, to), about = <span class="sr">{x.comma}{say.lead}{x.comma}{say.date}</span>; return <li>
    <h3>{say.lead}<small>{say.date}</small></h3>
    <div>{all.map(({ g, l }) => <>{list.length > 1 && <p class="ovenue"><Logo x={x} v={g.v} />{C.venueName(x, g.v)}</p>}{l.courts.length > 0 && <Says x={x} l={l} cur={g.v.currency} every={g.courts.length} color={color} />}<Hours x={x} l={l} every={g.courts.length} color={color} /></>)}</div>
    <div class="oacts"><form method="post" action="/manage/end-prices"><input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} />{only && <input type="hidden" name="venue" value={only} />}<input type="hidden" name="back" value={here} /><button class="btn quiet sm"><C.Icon name="undo" />{t('p_normal')}{about}</button></form>
      <a class="btn quiet sm" data-soft data-to="#pfor" href={`${spanQuery({ from, to, period: from !== to }, only)}#pfor`}>{t('p_edit')}{about}</a></div></li> })}</ul>
    {list.some((l) => l.shared) && <p class="soft">{t('p_shared')}</p>}</section> : null
}

const Prices = ({ x, list, span, only, empty, week, courts, open }: { /** What each court is, when the page is about one venue. */ courts?: Awaited<ReturnType<typeof courtsOf>>; /** The drawer the address asks for. */ open?: string; empty?: EmptyShown; /** The same day of every week, instead of days in a row. */ week?: number; x: C.Ctx; list: PriceVenue[]; span?: Span; only?: string }) => {
  const { t } = x, T = today(list[0]?.v.tz ?? x.city.tz), every = week !== undefined, long = dayNames(x.lang, 'long'), here = every ? weekQuery(only, week) : spanQuery(span, only), all = list.flatMap((l) => l.courts), color = courtColors(all, x.mine), now = !span && !every, venues = list.filter((l) => l.courts.length)
  const said = span && sayDays(x, T, span.from, span.to, 'short'), which = every ? t('p_every', { d: long[week]! }) : said ? /* Far away the date says enough, so the button keeps one line on a phone. */ span.from === span.to && span.from < addDays(T, 7) ? `${said.lead}${x.comma}${said.date}` : said.date : t('p_always'), evening = (c: P.SpanCourt) => c.peak_from_min === null ? t('p_evening') : t('cf_from', { t: clock(x, c.peak_from_min) })
  const cells = (c: P.SpanCourt, cur: string): Cell[] => { const of = { cur, court: c.name }; return [{ ...of, name: `p${c.id}`, value: c.price_minor, usual: c.usual?.price_minor ?? c.price_minor, label: t(c.peak_price_minor === null ? 'p_allday' : 'p_day') }, ...(c.peak_price_minor === null ? [] : [{ ...of, name: `e${c.id}`, value: c.peak_price_minor, usual: c.usual?.peak_price_minor ?? c.peak_price_minor, label: evening(c) }])] }
  const pick = (k: 'own' | 'rest') => (c: P.SpanCourt) => list.flatMap((l) => l[k]).filter((h) => h.court_id === c.id), own = pick('own'), rest = pick('rest'), shared = all.length ? dayLine(all).evening : undefined
  const notes = (c: P.SpanCourt) => notesOf(x, c, c.peak_price_minor !== null && shared !== undefined && c.peak_from_min !== shared ? `${t('p_evening')}: ${clock(x, c.peak_from_min!)}` : undefined)
  const s: Shown = { x, list, all, color, now, week, cells, evening, own, rest, notes, only }, low = venues.length ? Math.min(...venues.map(({ v, courts }) => Number(major(priceStep(Math.min(...courts.map((c) => c.price_minor)), v.currency), v.currency)))) : 1
  const foot = <div class="dfoot"><p class="soft">{every ? t('p_rule_week', { d: long[week]! }) : t(span ? 'p_rule_back' : 'p_rule')}</p>{all.length > 0 && <div class="savebar"><p class="js" hidden aria-live="polite"><b data-count={t('p_count', { n: '{n}' })}></b><span>{which}</span></p><button type="button" class="btn quiet" data-alike hidden>{t('p_alike')}</button><button type="button" class="js btn quiet" data-reset hidden>{t('p_undo')}</button><button class="btn" data-save>{t('p_save')}</button></div>}</div>
  /** The currency, when all the venues here share one. */
  const one = new Set(list.map((l) => l.v.currency)).size === 1 ? list[0]!.v.currency : undefined
  const whens: Whens = { x, T, span, only, week, which, has: new Set(list.flatMap((l) => l.hours).map((h) => h.weekday)) }
  return <C.Page x={x} title={t('cs_title')} venue={{ on: 'prices' }}>
    <VenueBar x={x} on={only} all={every ? weekQuery(undefined, week) : spanQuery(span)} to={(s) => every ? weekQuery(s, week) : spanQuery(span, s)} /><div class="pbook">
      <div class="panel pset">
      <div class="cshead"><div><h1>{t('cs_title')}</h1><p class="soft">{one ? t('p_hour_c', { c: unit(x, one).name }) : t('p_hour')}{x.mine.length > 1 && <>{x.comma}{only ? list.map((l) => C.venueName(x, l.v)).join(x.comma) : t('p_for_all')}</>}</p></div><When {...whens} /></div>
      <form method="post" action="/manage/prices" data-prices data-free={C.freeAsk(x)}>{every ? <><input type="hidden" name="when" value="week" /><input type="hidden" name="weekday" value={String(week)} /></> : span ? <><input type="hidden" name="from" value={span.from} /><input type="hidden" name="to" value={span.to} />{span.period && <input type="hidden" name="period" value="1" />}</> : <input type="hidden" name="when" value="always" />}{only && <input type="hidden" name="venue" value={only} />}
        <div class="dhead"><p class="soft">{all.length > 0 && t(every ? 'p_press1' : 'p_press')}</p>
          {all.length > 1 && <label class="js allby" for="allby" hidden><span>{t('p_all')}</span><Step x={x} by={String(low)} cur={one}><input id="allby" data-all inputmode="text" value="0" autocomplete="off" /></Step></label>}</div>
        <DayView s={s} />
        <p class="sr" aria-live="polite" data-say></p>
        <C.FreeOk x={x} />{foot}
      </form><WhenAsk {...whens} />
        {list.map((l) => l.courts.map((c) => <Special x={x} v={l.v} c={c} own={own(c)} all={l.own} notes={notes(c)} back={`${here}#price-${c.id}`} />))}</div>
      {empty?.on && <div class="panel quietbox"><Empty x={x} s={empty} color={color} here={here} open={/[?&]at=(?![^&]*\.w)/.test(x.path)} /></div>}
      {courts ? <Courts x={x} d={courts} open={open} color={color} /> : <CourtsAll x={x} list={list} to={(slug) => spanQuery(undefined, slug)} />}
      {!every && <Own x={x} T={T} list={list} here={here} only={only} color={color} />}
      {every && empty && <SomeHours x={x} s={empty} day={week} open={/[?&]at=[^&]*\.w/.test(x.path)} color={color} here={here} />}
      <p class="plog"><a href={`/manage/history?${new URLSearchParams({ ...(only ? { venue: only } : {}), show: 'prices' })}`}><C.Icon name="history" />{t('p_log_all')}</a></p>
    </div>
  </C.Page>
}

/** Only this page and the history can be gone back to. */
export const pricesBack = (back?: string) => /^\/manage\/(prices|history)(\?|$)/.test(back ?? '') ? back! : '/manage/prices'
export function registerPrices(app: App, { db, cfg, me, form, go, scope, none }: Kit & { /** The venues a page is about: all of mine, or the one in the address. */ scope: (c: Ctx, user: User) => Promise<V.Venue[]>; none: (c: Ctx) => Response | Promise<Response> }) {
  app.get('/manage/prices', async (c) => {
    const user = me(c), x = c.get('x'), q = c.req.query(), list = await scope(c, user)
    if (!list.length) return none(c)
    const day = q.when !== 'week' ? undefined : /^[0-6]$/.test(q.day ?? '') ? Number(q.day) : weekday(today(list[0]!.tz))
    const own = await Promise.all(list.map(async (v) => { const { lines, shared } = await P.ownPrices(db, v), hours = await R.ownHours(db, v), key = (l: { from: string; to: string }) => `${l.from} ${l.to}`
      return { shared, lines: [...new Set([...lines, ...hours].map(key))].map((k) => { const l = lines.find((o) => key(o) === k), h = hours.find((o) => key(o) === k), at = (l ?? h)!; return { from: at.from, to: at.to, courts: l?.courts ?? [], hours: h?.courts ?? [] } }) } })), span = spanOf(today(list[0]!.tz), q, (from, to) => own.some((o) => o.lines.some((l) => l.from === from && l.to === to)))
    return c.html(<Prices x={x} open={q.open} courts={list.length === 1 ? await courtsOf(db, user, list[0]!) : undefined} empty={await emptyShown(db, x, user, cfg.baseUrl, list, q.at, day ?? (span && span.from === span.to ? weekday(span.from) : undefined))} week={day} span={span} only={q.venue?.includes(',') ? C.namesOf(x.mine, list) : q.venue} list={await Promise.all(list.map(async (v, i) => {
      const courts = await V.courts(db, v.id), { lines, shared } = own[i]!
      const runs = span && (Date.parse(span.to) - Date.parse(span.from)) / 864e5 < 6 ? Array.from({ length: Math.round((Date.parse(span.to) - Date.parse(span.from)) / 864e5) + 1 }, (_, n) => weekday(addDays(span.from, n))) : undefined
      const hours = await hourPrices(db, courts.map((k) => k.id)), its = day === undefined ? undefined : onWeekday(courts, hours, day)
      return { v, shared, hours, own: hours.filter((h) => day !== undefined ? h.weekday === day : !runs || runs.includes(h.weekday)), rest: its ? its.rest : runs?.length === 1 ? hours.filter((h) => h.weekday === runs[0]) : [], courts: its ? its.courts : span ? await P.onSpan(db, courts, span.from, span.to) : courts, lines: await Promise.all(lines.map(async (l) => ({ ...l, normal: new Map((await P.onSpan(db, courts, l.from, l.to)).map((k) => [k.id, k.usual ? { ...k, ...k.usual } : k])) }))) }
    }))} />)
  })
  app.post('/manage/prices', async (c) => {
    const user = me(c), f = await form(c), every = f.when === 'week' ? Number(f.weekday || NaN) : undefined, always = f.when === 'always' || every !== undefined, from = always ? undefined : f.from ?? f.when, to = f.to ?? from
    if (!always && (!isDate(from) || !isDate(to))) throw new AppError('err_date')
    const back = every !== undefined ? weekQuery(f.venue, Number.isInteger(every) ? every : undefined) : spanQuery(from ? { from, to: to!, period: !!f.period } : undefined, f.venue), list = !f.venue || f.venue.includes(',') ? C.someOf(c.get('x').mine, f.venue) : [await V.getVenue(db, f.venue)]
    // Only prices that were touched are sent on, so two people working at once don't undo each other.
    const todo: [V.Venue, P.NewPrice[]][] = [], pulled: [V.Venue, { id: number; open?: number; close?: number; evening?: number; all: number[] }[]][] = []
    for (const v of list) {
      const price = (k: string) => f[k] && f[k] !== f[`${k}_was`] ? parseMoney(f[k]!, v.currency) : undefined
      const min = (k: string) => f[k] && f[k] !== f[`${k}_was`] ? Number(f[k]) : undefined, courts = await V.courts(db, v.id)
      const hours = courts.map((k) => ({ id: k.id, open: min(`o${k.id}`), close: min(`c${k.id}`), evening: min(`v${k.id}`), all: [k.open_min, k.close_min] })).filter((k) => k.open !== undefined || k.close !== undefined || k.evening !== undefined)
      if (hours.some((h) => [h.open, h.close, h.evening].some((n) => n !== undefined && (!Number.isInteger(n) || n < 0 || n > 1800)))) throw new AppError('err_hours')
      if (hours.length) pulled.push([v, hours])
      const changed = courts.map((k) => ({ court_id: k.id, price_minor: price(`p${k.id}`), peak_price_minor: price(`e${k.id}`) })).filter((k) => k.price_minor !== undefined || k.peak_price_minor !== undefined)
      if (!f.free && changed.some((k) => k.price_minor === 0 || k.peak_price_minor === 0)) throw new AppError('err_free')
      if (changed.length) todo.push([v, changed])
    }
    if (every !== undefined) {
      let n = 0; for (const [v, changed] of todo) n += await setWeekday(db, user, v, every, changed.map((k) => ({ ...k, peak_price_minor: k.peak_price_minor ?? undefined })))
      return n ? go(c, back, 'p_saved_week', { d: dayNames(c.get('x').lang, 'long')[every]! }) : go(c, back, 'p_nothing')
    }
    let n = 0, out = 0, moved = 0
    for (const [v, hours] of pulled) {
      moved += hours.length
      if (from) out += (await R.setDayHours(db, user, v, hours, from, to!)).outside
      else out += await R.setHours(db, user, v, hours.map((h) => ({ id: h.id, open: hhmm(h.open ?? h.all[0]!), close: hhmm(h.close ?? h.all[1]!), evening: h.evening })))
    }
    for (const [v, changed] of todo) n += await P.setPrices(db, user, v, changed, from, to)
    if (out) return go(c, back, 'hr_outside', { n: out })
    if (moved) return go(c, back, !from ? 'p_kept' : from === to ? 'p_kept_day' : 'p_kept_days')
    return n ? go(c, back, !from ? 'p_saved' : from === to ? 'p_saved_day' : 'p_saved_days') : go(c, back, 'p_nothing')
  })
  /** Some days back to normal, at every venue the page showed them for. */
  app.post('/manage/end-prices', async (c) => {
    const user = me(c), f = await form(c), all = !f.venue || f.venue.includes(',') ? C.someOf(c.get('x').mine, f.venue) : [await V.getVenue(db, f.venue)], from = f.from ?? '', to = f.to ?? from
    for (const v of all) await V.requireStaff(db, user, v.id)
    const its = (l: { from: string; to: string }) => l.from === from && l.to === to, has = await Promise.all(all.map(async (v) => (await P.ownPrices(db, v)).lines.some(its))), pulled = await Promise.all(all.map(async (v) => (await R.ownHours(db, v)).some(its)))
    if (!has.includes(true) && !pulled.includes(true)) throw new AppError('err_not_found', 404)
    for (const [i, v] of all.entries()) { if (has[i]) await P.endPrices(db, user, v, from, to); if (pulled[i]) await R.endHours(db, user, v, from, to) }
    return go(c, pricesBack(f.back), 'p_ended')
  })
  registerEmpty(app, { db, me, form, go })
  app.post('/manage/:slug/undo-prices', async (c) => { const f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await P.undoPrices(db, me(c), v, f.batch ?? ''); return go(c, pricesBack(f.back), 'p_undone') })
}
