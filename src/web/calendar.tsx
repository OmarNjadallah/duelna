/** The bookings page: the courts, a calendar to work in, and the payments to post. What needs an answer is on Home (home.tsx). */
import { getCookie } from 'hono/cookie'
import type { Child } from 'hono/jsx'
import { AppError, SPLITS, addDays, at, hhmm, isDate, localMin, localTime, major, parseMoney, parseTime, today, weekday, western, type User } from '../core/base.ts'
import { emptyHours, type Week } from '../core/empty.ts'
import * as B from '../core/bookings.ts'
import { markShare, type Share } from '../core/pools.ts'
import { CheckLink, PoolBox, venueShares, waits } from './pool.tsx'
import { openSum, settle } from '../core/accounts.ts'
import * as K from '../core/customers.ts'
import type { DayCourt } from '../core/prices.ts'
import * as O from '../core/owner.ts'
import * as R from '../core/regulars.ts'
import { dayOf } from '../core/rules.ts'
import * as S from '../core/stops.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { CourtTag, Mark, courtColors } from './court.tsx'
import { dayNames, fmtMonth, weekSpan } from './i18n.ts'
import { Contact } from './link.tsx'
import { Heads, columnsOf, reach } from './columns.tsx'
import { Frame, VenueMap, courtNow } from './manage.tsx'
import { Todo } from './owner.tsx'
import { PaidBar, Till, Together } from './till.tsx'
import { Weekly, type Groups } from './regulars.tsx'
import { CoachSelect, CoachWeeks, type Teaching } from './coaches.tsx'
import { PassPay, type Offer } from './packages.tsx'
import * as Co from '../core/coaches.ts'
import * as P from '../core/passes.ts'
import { handOver, orderFor, shelf, type Item } from '../core/shop.ts'
import { VenueItems, wantsIn } from './shop.tsx'
import { BookLink, Logo, VenueBar, along, deskOf, isHome } from './venuebar.tsx'
import { moneyAt } from './money.tsx'
import { AlsoCourts, CourtPick, CourtSelect, alsoIn } from './pick.tsx'
import { settingUrl } from './setup.tsx'
import { Busy } from './empty.tsx'
import { weekStart } from './venues.tsx'
import * as C from './ui.tsx'

type Venue = V.Venue; type Court = V.Court; type Booking = B.Booking

/** The page that says what to type on the card machine. Nothing is saved before somebody says it went through. */
/** Where a press comes back to: the day that was open on the bookings page, for one venue or all, or Home. */
const deskAt = (f: Partial<Record<string, string>>, v: Venue) => { const to = deskOf(f.back, v); return isDate(f.date) && !isHome(to) ? `${to}?date=${f.date}${f.view === 'unpaid' || f.view === 'list' ? `&view=${f.view}` : ''}` : to }
export const cardStep = (slug: string, q: Record<string, string | undefined>) => `/manage/${slug}/card?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]))}`
const PAY = ['cash', 'cliq', 'card'] as const
/** One amount, paid one way. The same three buttons wherever money is taken. */
const Take = ({ x, v, b, date, amount, label, home, view }: { view?: string; x: C.Ctx; v: Venue; b: Booking; date: string; amount: number; label: Child; /** Goes back to the page with several venues. */ home?: string }) => <form class="payby" method="post" action={`/manage/${v.slug}/bookings/${b.id}`}>
  <input type="hidden" name="action" value="paid" /><input type="hidden" name="date" value={date} /><input type="hidden" name="amount" value={major(amount, v.currency)} /><input type="hidden" name="seen" value={String(b.paid_minor)} />{home && <input type="hidden" name="back" value={home} />}{view && <input type="hidden" name="view" value={view} />}
  <span class="pl">{label}</span><span class="seg" role="group" aria-label={x.t('by_method')}>{PAY.map((m) => <button name="by" value={m}>{x.t(m)}</button>)}</span></form>
const PayForm = ({ x, v, b, date, refund }: { x: C.Ctx; v: Venue; b: Booking; date: string; refund?: boolean }) => { const { t } = x, over = b.paid_minor - b.price_minor; return <form class="inline" method="post" action={`/manage/${v.slug}/bookings/${b.id}`}>
  <input type="hidden" name="action" value={refund ? 'refund' : 'paid'} /><input type="hidden" name="date" value={date} /><input type="hidden" name="seen" value={String(b.paid_minor)} />
  <label>{t('amount', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" value={refund ? major(over > 0 ? Math.min(over, b.paid_minor - b.pass_minor) : b.paid_minor - b.pass_minor, v.currency) : undefined} required /></label>
  <label>{t('by_method')}<select name="by">{B.METHODS.map((m) => <option value={m}>{t(m)}</option>)}</select></label><button class="btn sm">{t(refund ? 'refund' : 'collect')}</button></form> }
export const PriceForm = ({ x, v, b, date, desk }: { x: C.Ctx; v: Venue; b: Booking; date: string; /** At the counter, which knows no price settings. */ desk?: boolean }) => { const { t } = x, court = B.courtPrice(b), half = Math.floor(court / 2); return <form class="stack" method="post" action={desk ? `/desk/bookings/${b.id}` : `/manage/${v.slug}/bookings/${b.id}`}>
  <input type="hidden" name="action" value="price" /><input type="hidden" name="date" value={date} />
  <div class="inline"><label>{t('d_new_price', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" placeholder={major(court, v.currency)} required /></label>
    <span class="row js" hidden><button type="button" class="btn quiet" data-fill="0">{t('p_free')}</button><button type="button" class="btn quiet" data-fill={major(half, v.currency)}>{t('d_half', { p: C.money(x.lang, half, v.currency) })}</button></span><button class="btn">{t('d_price_save')}</button></div>
  <p class="soft small">{t(b.user_id || b.guest_token ? 'd_price_rule' : 'd_price_rule2')}{!desk && <> <a href={`/manage/prices?venue=${v.slug}`}>{t('d_price_all')}</a></>}</p></form> }

/** Everything that can be changed about a booking, or about time that was closed. Day, court, time, length and price are pressed and dragged (public/edit.js). The plain fields underneath hold the answer, and are the form where that script doesn't run. */
/** What can still get another time: whatever isn't over, and a booking nobody came for. */
export const canMove = (b: Booking) => b.source !== 'calendar' && ((b.status === 'confirmed' && b.ends > new Date()) || (b.status === 'no_show' && b.kind === 'booking'))
export const EditForm = ({ x, v, b, date, courts, desk, teachers = [] }: { /** Who can teach here. */ teachers?: { id: number; name: string }[]; x: C.Ctx; v: Venue; b: Booking; date: string; courts: Court[]; /** At the counter: how many days ahead it can see. Notes stay with the managers. */ desk?: number }) => {
  const { t } = x, len = (+b.ends - +b.starts) / 60_000, own = !!b.user_id || !!b.guest_token, real = b.kind === 'booking', ahead = canMove(b), T = today(v.tz), to = desk ? `/desk/bookings/${b.id}` : `/manage/${v.slug}/bookings/${b.id}`
  /** Courts of its own sport come first. */
  const mine = [...courts.filter((c) => c.sport === b.sport), ...courts.filter((c) => c.sport !== b.sport)], color = courtColors(courts, x.mine), short = (n: number) => n % 60 ? `${Math.floor(n / 60) || ''}½` : String(n / 60)
  const Note = () => desk ? null : <label><span>{t('ad_note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={200} value={b.note} /></label>
  const Who = () => <div class="cols"><label><span>{t('customer')} <span class="soft">({t('optional')})</span></span><input name="name" maxlength={60} value={b.customer_name === B.NO_NAME ? '' : b.customer_name} /></label><label><span>{t('phone')} <span class="soft">({t('optional')})</span></span><input name="phone" type="tel" dir="ltr" value={b.customer_phone ?? ''} /></label></div>
  return <form class="f edform" method="post" action={to} data-room={`${to}/room`}>
    <input type="hidden" name="action" value="edit" /><input type="hidden" name="was" value={B.stateOf(b)} /><input type="hidden" name="back_date" value={date} />
    {ahead && <><div class="ed" hidden data-day={date} data-today={T} data-min={date < T ? date : T} data-max={addDays(T, desk ?? 180)} data-court={b.court_id} data-cash={C.money(x.lang, 0, v.currency)} data-start={String((+b.starts - +at(date, 0, v.tz)) / 60_000)} data-len={String(len)} data-name={real ? called(x, b) : b.customer_name || t('closed')} data-taken={t('ed_taken', { t: '{t}' })} data-tight={t('ed_tight')}>
        <div class="ed-say" aria-live="polite"><button type="button" class="btn quiet" data-go="-1" aria-label={t('ed_less')}><C.Icon name="down" /></button><p><b class="num" data-time></b><span data-where></span><b class="num" data-cost></b></p><button type="button" class="btn quiet" data-go="1" aria-label={t('ed_more')}><C.Icon name="down" /></button></div>
        <div class="ed-days"><button type="button" data-page="-1" aria-label={t('ed_before')}><C.Icon name="down" /></button><div data-days role="group" aria-label={t('date')}></div><button type="button" data-page="1" aria-label={t('ed_after')}><C.Icon name="down" /></button></div>
        <div class="ed-board" data-board><div class="ed-axis num" data-axis aria-hidden="true"></div>{mine.map((c) => <div class="ed-row" data-c={c.id} data-name={c.name} style={`--c:${color(c.id)}`}><CourtTag c={c} color={color(c.id)} /><div class="ed-track"></div></div>)}</div>
        <p class="soft small" data-hint aria-live="polite">{t('ed_hint')}</p><p class="wait" data-none hidden>{t('ed_none')}</p>
        <div class="pick ed-lens" data-lens role="group" aria-label={t('length')}>{[...new Set([60, 90, 120, 180, len])].sort((a, b) => a - b).map((n) => <button type="button" data-len={n}>{t('o_hours', { n: short(n) })}</button>)}</div></div>
      <div class="f ed-plain"><div class="cols"><C.DateInput x={x} value={date} min={date < T ? date : undefined} max={desk ?? 180} /><C.TimeInput x={x} value={localTime(b.starts, v.tz)} /></div>
        <CourtPick label={t('court')} courts={mine} value={b.court_id} color={color} /><C.LengthSelect x={x} value={len} options={[...new Set([30, 60, 90, 120, 180, 240, len])].sort((a, b) => a - b)} /></div>
      {real && <div class="ed-price"><label>{t('amount', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" value={major(B.courtPrice(b), v.currency)} /></label><button type="button" class="btn quiet" data-by="-1" aria-label={t('ed_down')}>−</button><button type="button" class="btn quiet" data-by="1" aria-label={t('ed_up')}>+</button><button type="button" class="aslink num" data-usual={t('ed_usual')} hidden></button></div>}</>}
    {real && (teachers.length > 0 || b.coach_id) && <label class="ed-coach">{t('co_coach')}<select name="coach"><option value="0">{t('co_no')}</option>{[...teachers, ...(b.coach_id && !teachers.some((c) => c.id === b.coach_id) ? [{ id: b.coach_id, name: b.coach! }] : [])].map((c) => <option value={c.id} selected={c.id === b.coach_id}>{c.name}</option>)}</select></label>}
    {real && !own ? ahead ? <details class="ed-who"><summary>{t(desk ? 'ed_who' : 'ed_who_note')}</summary><div class="f"><Who /><Note /></div></details> : <><Who /><Note /></> : <>{!real && <label><span>{t('ad_why')} <span class="soft">({t('optional')})</span></span><input name="name" maxlength={60} value={b.customer_name} placeholder={t('ad_why_eg')} /></label>}<Note /></>}
    {real && own && ahead && <p class="soft small">{t('mv_rule3')}</p>}<button class="btn full ed-save">{t('ed_save')}</button></form> }
/** The button of its own that opens it. It takes the whole panel, and the same button leads back. */
export const EditBox = (p: Parameters<typeof EditForm>[0]) => <details class="bl-edit" name="bl"><summary class="btn quiet"><span><C.Icon name={p.b.status === 'no_show' ? 'repeat' : 'edit'} />{p.x.t(p.b.status === 'no_show' ? 'ns_again' : 'ed_btn')}</span><span><C.Icon name="down" />{p.b.kind === 'booking' ? called(p.x, p.b) : p.x.t('back')}</span></summary><EditForm {...p} /></details>
/** Whoever hears of a cancelled booking from the venue alone: the note that it is cancelled brings the ways to tell them. */
export const untold = (b: Booking, to: string): Record<string, string> => B.sayable(b).includes('off') && (b.customer_phone || b.customer_name !== B.NO_NAME) ? { tell_to: to, n: b.customer_name, tel: b.customer_phone ?? '' } : {}
/** What it will cost there, in words and for the field. */
export async function priceOf(db: Db, x: C.Ctx, v: Venue, b: Booking, q: Record<string, string | undefined>) {
  const p = await B.movedPrice(db, b, { court_id: Number(q.court) || 0, date: q.date ?? '', start_min: parseTime(q.time ?? ''), minutes: Number(q.minutes) }), say = (n: number) => n ? C.money(x.lang, n, v.currency) : x.t('p_free'), raw = (n: number) => major(n, v.currency)
  return b.kind === 'booking' ? { now: say(p.price), raw: raw(p.price), ...(p.price !== B.courtPrice(b) && { was: say(B.courtPrice(b)) }), usual: say(p.usual), usual_raw: raw(p.usual), ...(p.most !== undefined && { most: raw(p.most) }) } : {}
}
/** What is taken on one day, for the picture in that form. The booking itself is left out, so it can move by an hour. */
export async function roomOf(db: Db, v: Venue, b: Booking, date: string, sheet: Day['sheet']) {
  const zero = +at(date, 0, v.tz), min = (d: Date) => Math.round((+d - zero) / 60_000)
  return { now: min(new Date()), courts: sheet.courts.map((c) => ({ id: c.id, open: c.open_min, close: c.close_min, off: c.off === 'closed', busy: [...sheet.early, ...sheet.bookings].filter((k) => k.id !== b.id && B.uses(c, k.court_id)).map((k) => [min(k.starts), min(k.ends)]) })) }
}

/** One booking as one line, the same in the calendar's list and among the unpaid games. The rest is in its panel, which opens from anywhere on the line. */
const Row = ({ x, v, b, date, color, at: when, pay, undo, id, home, site, view }: { /** The list it stands in, to come back to. */ view?: string; home?: string; /** Its venue, in a list of several. */ site?: string; x: C.Ctx; v: Venue; b: Booking; date: string; color: string; at: Child; /** Money can be taken right here. */ pay?: boolean; /** Settled a moment ago. */ undo?: boolean; id?: string }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), real = b.kind === 'booking', left = B.leftOf(b), stands = ['confirmed', 'completed'].includes(b.status), due = real && stands && left > 0, name = real ? called(x, b) : [t('closed'), b.customer_name].filter(Boolean).join(': '), link = `/manage/${v.slug}/bookings/${b.id}`, begun = b.paid_minor > 0 || b.split_n !== null, back = { ...(home ? { back: home } : {}), ...(view ? { view } : {}) }
  const phone = b.customer_phone ?? '', state = !real ? null : b.status === 'pending' ? <span class="wait">{waits(x, b)}</span> : b.status === 'no_show' ? <span class="bad">{t('cl_absent')}</span> : !b.price_minor ? t('p_free') : left ? b.paid_minor > 0 ? <span>{t('pp_of', { p: cash(b.price_minor) })}<PaidBar b={b} /></span> : pay ? null : t(b.ends < new Date() ? 'bl_due' : 'bl_not') : <span class="ok">{undo ? [t('paid'), ...(b.paid_by ?? '').split(',').filter(Boolean).map((m) => t(m))].join(x.comma) : t('paid')}</span>
  return <li id={id} class={`brow ${undo ? 'done' : ''}`} data-b={b.id} data-c={b.court_id} data-q={K.plain([b.customer_name, b.court, site].filter(Boolean).join(' '))} data-tel={phone.replace(/\D/g, '')} data-left={due ? left : 0} style={`--c:${color}`} tabindex={-1}>
    <a class="plain bn" data-peek href={link}><b>{name}</b>{site && <small class="soft">{site}</small>}{!!b.beside?.length && <small class="soft">{t('bk_with', { c: b.beside.join(' + ') })}</small>}</a><span class="btime num">{when}<em aria-hidden="true">{x.comma}{b.court}</em></span><span class="bc"><CourtTag c={{ name: b.court, sport: b.sport }} color={color} /></span>
    <span class="bs num">{real && <b class={due && !undo ? 'wait' : undefined}>{cash(undo || !left ? b.price_minor : left)}</b>}{state && <small>{state}</small>}</span>
    <div class="bm">{undo ? <C.Post to={link} label={t('cl_undo')} fields={{ action: 'undo', date, ...back }} /> : b.status === 'pending' && b.pool ? <CheckLink x={x} b={b} to={link} /> : b.status === 'pending' ? <C.Post to={link} label={t('accept')} cls="sm" fields={{ action: 'confirm', date, ...back }} />
      : due && pay && <>{begun ? <a class="btn quiet sm takes num" data-peek href={link} aria-label={`${t('bl_take')}: ${name}`}><b>{t('bl_take_p', { p: cash(left) })}</b><small>{[(b.split_n ?? 1) > 1 && t('bl_split_n', { n: b.split_n! }), t('bl_got', { p: cash(b.paid_minor) })].filter(Boolean).join(x.comma)}</small></a> : <><Take x={x} v={v} b={b} date={date} amount={left} label={t('cl_by')} home={home} view={view} /><a class="btn quiet sm splitbtn" data-peek href={link} aria-label={`${t('pp_btn')}: ${name}`}>{t('pp_btn')}</a><a class="btn quiet sm take" data-peek href={link} aria-label={`${t('bl_take')}: ${name}`}>{t('bl_take')}</a></>}</>}</div>
    <C.Icon name="down" /></li>
}

/** A closed time that has not passed and can be opened again. */
const isShut = (b: Booking) => b.kind === 'block' && b.status === 'confirmed' && b.source !== 'calendar' && b.ends > new Date()
const Line = ({ x, v, b, date, courts, color, parts, party, shares, teachers, offer, shelf }: { /** What can be added to a booking. */ shelf: Item[]; teachers: { id: number; name: string }[]; /** Packages it can be paid with. */ offer?: Offer; /** Of the friends who pay for it together. */ shares: Share[]; /** The courts booked in one go with it, itself included. */ party: Booking[]; x: C.Ctx; v: Venue; b: Booking; date: string; courts: Court[]; color: string; parts: B.Paid[] }) => {
  const { t } = x, now = new Date(), cash = (n: number) => C.money(x.lang, n, v.currency), time = (d: Date) => C.fmtTime(d, x.lang, v.tz), real = b.kind === 'booking', stands = ['confirmed', 'completed'].includes(b.status), over = ['cancelled', 'declined'].includes(b.status) ? b.paid_minor : b.paid_minor - b.price_minor, ahead = b.status === 'confirmed' && b.ends > now && b.source !== 'calendar'
  /** The courts that were closed in one go and still are. */
  const shut = real ? [] : party.filter(isShut)
  const act = (action: string, label: string, cls = 'quiet sm') => <C.Post to={`/manage/${v.slug}/bookings/${b.id}`} label={label} cls={cls} fields={{ action, date }} />
  return <li id={`b${b.id}`} class="bline" data-b={b.id} data-c={b.court_id} style={`--c:${color}`}>
    <div class="row between"><div class="stack tight"><h3 class="num ctag"><Mark sport={b.sport} color={color} /><span>{time(b.starts)} – {time(b.ends)}{x.comma}{b.court}</span></h3>
      <p class="bwho"><span>{real ? called(x, b) : [t('closed'), b.customer_name].filter(Boolean).join(': ')}</span>{b.customer_phone && <a href={`tel:${b.customer_phone}`} dir="ltr">{b.customer_phone}</a>}<span class="soft">{C.fmtDay(b.starts, x.lang, v.tz, t)}</span>{b.coach && <span>{t('co_with', { n: b.coach })}</span>}{!!b.beside?.length && <span class="soft">{t('bk_with', { c: b.beside.join(' + ') })}</span>}</p></div>
      {real && !(stands && b.price_minor > 0 && !b.paid_minor && !(b.first_price_minor! > b.price_minor)) && <p class="cost num">{b.first_price_minor !== null && b.first_price_minor > b.price_minor && <s>{cash(b.first_price_minor)}</s>} <b>{b.price_minor ? cash(b.price_minor) : t('p_free')}</b></p>}</div>
    <p class="row">{real && b.status !== 'confirmed' && !(b.status === 'completed' && over < 0) && (b.status === 'pending' ? <span class="tag wait">{waits(x, b)}</span> : <C.Status x={x} b={b} />)}{b.status === 'no_show' && act('played', t('cl_undo'))}{real && stands && b.price_minor > 0 && over >= 0 && <span class="tag ok">{t('paid')}</span>}{real && b.deposit_minor > 0 && stands && over < 0 && !B.depositLeft(b) && <span class="tag ok">{t('dp_in')}</span>}{b.reminded_at && b.starts > now && <span class="tag">{t(b.reminded_how === 'practice' ? 'rm_by_practice' : 'rm_done')}</span>}{b.pay_asked_at && over < 0 && <span class="tag">{t('say_asked')}</span>}{b.receipt_at && <span class="tag">{t('say_sent')}</span>}{b.channel && <span class="tag">{t(`ch_${b.channel}`)}</span>}{b.series_id && <a class="tag" data-series={`s${b.series_id}`} href={`/manage/${v.slug}?view=weekly#s${b.series_id}`}>{t('weekly')}</a>}{!!b.no_shows && <span class="tag bad">{t('past_no_shows', { n: b.no_shows })}</span>}{over > 0 && <span class="tag wait">{t('d_over', { p: cash(over) })}</span>}</p>
    {b.status === 'no_show' && canMove(b) && <div class="bl-do"><EditBox x={x} v={v} b={b} date={date} courts={courts} teachers={teachers} /></div>}
    {ahead && <div class="bl-do"><EditBox x={x} v={v} b={b} date={date} courts={courts} teachers={teachers} />{real ? <C.Sure to={`/manage/${v.slug}/bookings/${b.id}`} fields={{ action: 'cancel', date }} label={t('cancel')} text={t(b.paid_minor > b.pass_minor ? 'cx_paid' : 'cx_ask', { n: b.customer_name, p: cash(b.paid_minor - b.pass_minor) })} yes={t('cx_yes')} no={t('cx_no')} cls="bad" /> : <>{act('cancel', t('reopen'), 'quiet')}{shut.length > 1 && act('reopen_all', t('reopen_all', { n: shut.length }), 'quiet')}</>}</div>}
    {b.customer_note && <C.Wish x={x} b={b} />}
    {b.note && <p class="soft small">{b.note}</p>}
    {b.status === 'pending' && !b.pool && <div class="row">{act('confirm', t('accept'), 'sm')}{act('decline', t('decline'), 'bad sm')}</div>}
    <PoolBox x={x} b={b} shares={shares} to={`/manage/${v.slug}/bookings/${b.id}`} date={date} />{b.status === 'pending' && b.pool && <C.Sure to={`/manage/${v.slug}/bookings/${b.id}`} fields={{ action: 'cancel', date }} label={t('cancel')} text={t('pl_off_s')} yes={t('cx_yes')} no={t('cx_no')} cls="bad" />}
    <VenueItems x={x} shelf={shelf} b={b} party={party} to={`/manage/${v.slug}/bookings/${b.id}`} date={date} />
    {real && <Together x={x} b={b} party={party} date={date} />}{real && <Till x={x} b={b} date={date} parts={parts} offer={offer} />}
    {real && stands && b.price_minor > 0 && over >= 0 && !b.series_id && <p><a class="btn quiet full" href={`/manage/${v.slug}?${new URLSearchParams({ date: addDays(date, 7), court: String(b.court_id), time: localTime(b.starts, v.tz), minutes: String((+b.ends - +b.starts) / 6e4), for: String(b.id), add: '1' })}#add`}><C.Icon name="repeat" />{t('bl_week')}</a></p>}
    {real && stands && b.starts <= now && <div class="row">{act('no_show', t('cl_absent'))}</div>}
    {real && B.sayable(b).includes('off') && <Contact x={x} b={b} />}
    <div class="bl-rows">
    {stands && !ahead && b.source !== 'calendar' && <details name="bl" open={!real}><summary><C.Icon name="edit" />{t(real ? 'ed_book' : 'ed_block')}</summary><div class="f-more"><EditForm x={x} v={v} b={b} date={date} courts={courts} teachers={teachers} /></div></details>}
    {real && (stands || b.status === 'pending') && <details name="bl"><summary><C.Icon name="chat" />{t('ed_say')}</summary><div class="f-more says"><Contact x={x} b={b} /></div></details>}
    <details class="more" name="bl"><summary><C.Icon name="down" />{t('d_more')}</summary><div class="f-more">
      {B.canReprice(b) && <section class="stack"><h4>{t('d_price')}</h4><PriceForm x={x} v={v} b={b} date={date} /></section>}
      {real && b.status === 'confirmed' && b.starts > now && b.price_minor > 0 && (b.deposit_minor > 0 || !(b.user_id || b.guest_token)) && <section class="stack"><h4>{t('dp_set')}</h4><form class="inline" method="post" action={`/manage/${v.slug}/bookings/${b.id}`}><input type="hidden" name="action" value="deposit" /><input type="hidden" name="date" value={date} /><label>{t('amount', { c: v.currency })}<input name="amount" inputmode="decimal" value={b.deposit_minor ? major(b.deposit_minor, v.currency) : ''} required /></label><button class="btn sm">{t('save')}</button></form>{(b.user_id || b.guest_token) && <p class="soft small">{t('dp_down')}</p>}</section>}
      {b.paid_minor > b.pass_minor && <section class="stack"><h4>{t('refund')}</h4><PayForm x={x} v={v} b={b} date={date} refund /></section>}
      <div class="row">{real && b.starts <= now && b.status === 'confirmed' && act('played', t('played'))}
        {b.series_id && b.status === 'confirmed' && <C.Sure to={`/manage/${v.slug}/bookings/${b.id}`} fields={{ action: 'cancel_series', date }} label={t('cancel_series')} text={t('cx_series')} yes={t('cx_yes')} no={t('cx_no')} cls="bad sm" />}
        <a class="btn quiet sm" href={`/manage/history?venue=${v.slug}&booking=${b.id}`}>{t('d_history')}</a></div>
    </div></details></div></li>
}

/** So many bookings of one day are written out in the week. */
const AGENDA = 8
export const VIEWS = ['day', 'week', 'month', 'list', 'weekly', 'coaches', 'unpaid'] as const
type View = (typeof VIEWS)[number]
type Sheet = Awaited<ReturnType<typeof B.daySheet>>
interface Day { date: string; sheet: Pick<Sheet, 'courts' | 'bookings' | 'early'> }
/** What the calendar shows: one venue on its own page, or several of an owner's venues together. */
export interface CalView {
  /** Several venues: what a press comes back to. */ home?: string; /** Payments that wait, above the list. */ due?: Child
  /** On the screen at the counter: the days it can see, which of them is today, and a line of its list. Bookings open and are moved there, and nothing is closed from it. */ desk?: { min: string; max: string; today: string; line: (b: Booking) => Child; here: Set<number>; /** Minute until which a court is free from now on. */ free: (c: DayCourt) => number | undefined; /** How a court is now, under its name. */ now: (c: DayCourt) => Child }
  /** Somebody teaches here, so there is a view for the coaches. */ teach?: boolean; lessons?: Teaching[]; /** Where the pages of the coaches are. */ base?: string
  x: C.Ctx; venues: Venue[]; date: string; view: View; /** Courts shown. Empty means all of them. */ only: number[]
  /** The chosen day first, then the rest of the week when that is shown. */ days: Day[]; month?: Pick<Awaited<ReturnType<typeof B.monthSheet>>, 'days'>; /** Every booking from the chosen day on, and the day it goes on with. */ list?: Awaited<ReturnType<typeof B.listFrom>>; /** The groups that play every week, venue by venue. */ weekly?: Groups[]; /** How full each hour of the week was, venue by venue, under the week and the month. */ hours?: Week[]; /** The hours that are folded away are asked for. */ whole?: boolean; /** The booking or closed time that was just added. */ fresh?: number
}
interface Asked { court?: number; time?: string; minutes?: number; add?: boolean; close?: boolean; weekly?: boolean; coach?: number; name?: string; phone?: string }
const monthStart = (d: string) => `${d.slice(0, 7)}-01`
const nextMonth = (d: string, n: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10)
/** The weeks a month touches, from the day a week starts on in that country. */
export const monthDays = (d: string, start: number) => { const first = monthStart(d), from = addDays(first, -((weekday(first) - start + 7) % 7)), days: string[] = []; for (let k = from; k < nextMonth(first, 1) || weekday(k) !== start; k = addDays(k, 1)) days.push(k); return days }

const called = C.called
/** The day a week starts on where this venue is. */
export const startOf = (x: C.Ctx, v: Venue) => weekStart(x.cities.find((c) => c.id === v.city_id)?.country ?? 'JO')

/** Reads what the address asks for, for one venue or several. */
export async function loadCalendar(db: Db, user: User, x: C.Ctx, venues: Venue[], q: Record<string, string | undefined>) {
  const date = isDate(q.date) ? q.date : today(venues[0]!.tz), view = VIEWS.find((w) => w === q.view) ?? 'day', ids = new Set((q.courts ?? '').split(',').map(Number))
  const sheets = await Promise.all((view === 'week' ? [0, 1, 2, 3, 4, 5, 6] : [0]).map((n) => Promise.all(venues.map((v) => B.daySheet(db, user, v, addDays(date, n))))))
  const days: Day[] = sheets.map((list, n) => ({ date: addDays(date, n), sheet: { courts: list.flatMap((s) => s.courts), bookings: list.flatMap((s) => s.bookings).sort((a, b) => +a.starts - +b.starts), early: list.flatMap((s) => s.early) } }))
  let month: CalView['month']
  if (view === 'month') {
    const range = monthDays(date, startOf(x, venues[0]!)), all = await Promise.all(venues.map((v) => B.monthSheet(db, user, v, range[0]!, range.at(-1)!)))
    month = { days: new Map(range.map((d) => [d, all.flatMap((m) => m.days.get(d) ?? [])])) }
  }
  let list: CalView['list']
  if (view === 'list') {
    const all = await Promise.all(venues.map((v) => B.listFrom(db, user, v, date))), next = all.map((l) => l.next).filter((d) => d !== undefined).sort()[0]
    list = { next, rows: all.flatMap((l) => l.rows).filter((r) => !next || r.day < next).sort((a, b) => +a.b.starts - +b.b.starts) }
  }
  const weekly = view === 'weekly' ? await Promise.all(venues.map(async (v) => ({ v, list: await R.regulars(db, user, v), courts: days[0]!.sheet.courts.filter((c) => c.venue_id === v.id) }))) : undefined
  const hours = view === 'week' || view === 'month' ? await Promise.all(venues.map((v) => emptyHours(db, user, v))) : undefined
  const pick: Asked = { court: Number(q.court) || undefined, time: q.time && /^\d\d:\d\d$/.test(q.time) ? q.time : undefined, minutes: Number(q.minutes) || undefined, add: !!q.add, close: !!q.close, weekly: !!q.weekly, coach: Number(q.coach) || undefined }
  // A practice club shows what every venue needs first.
  const teachers = x.practice ? [] : (await Promise.all(venues.map(async (v) => (await Co.coaches(db, user, v)).map(({ id, name, price_minor }) => ({ id, name, price_minor, venue_id: v.id, currency: v.currency }))))).flat()
  const lessons = view === 'coaches' ? await Promise.all(venues.map(async (v): Promise<Teaching> => ({ v, list: await Co.coachWeek(db, user, v, date) }))) : undefined
  return { teachers, k: { teach: teachers.length > 0 || view === 'coaches', lessons, x, venues, date, view, only: V.ground(days[0]!.sheet.courts, [...ids]), days, month, list, weekly, hours, whole: q.whole === '1', fresh: Number(q.new) || undefined } as CalView, sheets: sheets[0]!, pick }
}

/** The day of one court in pieces: what is booked, and the free time between, an hour at a time. */
function pieces(c: DayCourt, v: Venue, date: string, bookings: Booking[], now: Date) {
  const zero = +at(date, 0, v.tz), out: { from: number; to: number; b?: Booking }[] = [], past = (+now - zero) / 60_000
  const list = bookings.filter((b) => B.uses(c, b.court_id)).map((b) => ({ b, from: (+b.starts - zero) / 60_000, to: (+b.ends - zero) / 60_000 })).sort((p, q) => p.from - q.from)
  let m = Math.max(c.open_min, Math.ceil(past / 30) * 30)
  const free = (until: number) => { while (m < until) { const to = Math.min(until, m + 60 - (m % 60)); out.push({ from: m, to }); m = to } }
  for (const e of list) { if (e.to <= past) continue; free(Math.min(e.from, c.close_min)); out.push(e); m = Math.max(m, e.to) }
  free(c.close_min)
  return out
}
/** The panel behind each court on the map: its day to press on, and whether customers can book it. */
const CourtPanel = ({ x, v, date, view, sheet, home, c, color, state }: { x: C.Ctx; v: Venue; date: string; view: View; sheet: Sheet; home?: string; c: DayCourt; color: string; state: string }) => {
  const { t } = x, now = new Date(), day = C.fmtDay(date, x.lang, v.tz, t), gone = S.affected(c, sheet.bookings), past = date < addDays(today(v.tz), -1), paid = gone.reduce((n, b) => n + b.paid_minor, 0)
  const by = c.off_by && sheet.courts.find((o) => o.id === c.off_by)?.name, base = `/manage/${v.slug}`, mode = c.off ?? 'open', clock = (m: number) => C.fmtTime(at(date, m, v.tz), x.lang, v.tz), list = c.off === 'closed' ? [] : pieces(c, v, date, [...sheet.early, ...sheet.bookings], now)
  /** The courts closed that day in the same way as this one. */
  const stopped = sheet.courts.filter((o) => !o.off_by && o.off && o.off === c.off).length
  /** One of the three. The one chosen says what it does, and only then has a button. */
  const Mode = ({ is, name, children }: { is: string; name: string; children?: Child }) => <><label><input type="radio" name="mode" value={is} checked={mode === is} /><span>{name}</span></label>{mode !== is && <div class="f-more stack tight" data-for={is}>{children}</div>}</>
  return <div id={`court-${c.id}`} popover="auto" class="pop court-pop" style={`--c:${color}`}>
    <header><h3><CourtTag c={c} color={color} /></h3><p class="small">{t(c.sport)}{x.comma}{day}{x.comma}{state}</p></header>
    {list.length > 0 && <section class="stack tight"><h4>{t('ct_day')}</h4><div class="bits">{list.map(({ from, to, b }) => b
      ? <a class={`${b.kind === 'booking' ? b.status : 'block'}`} data-peek href={`${base}/bookings/${b.id}`}><b>{b.kind === 'booking' ? b.customer_name : b.customer_name || t('closed')}</b><small class="num">{clock(from)} – {clock(to)}</small></a>
      : <a class="num" data-add data-c={c.id} data-d={date} data-m={from} data-n={to - from < 60 && list.some((o) => o.b && o.from === to) ? to - from : 60} href={`?date=${date}&court=${c.id}&time=${hhmm(from % 1440)}&add=1#add`} aria-label={`${t('d_booking')}: ${clock(from)}`}>{clock(from)}</a>)}</div></section>}
    <a class="btn full" data-add data-c={c.id} data-d={date} href={`?date=${date}&court=${c.id}&add=1#add`}>{t('d_booking')}</a>
    {by ? <p class="note small">{t('ct_by', { c: by })}</p> : !past && <form class="mode" method="post" action={`${base}/courts/${c.id}/stop`}>
      <input type="hidden" name="date" value={date} />{home && <input type="hidden" name="back" value={home} />}<input type="hidden" name="seen" value={gone.map((b) => b.id).join(',')} /><h4>{t('ct_mode')}</h4>
      <Mode is="open" name={t('ct_is_open')}><button class="btn sm" formaction={`${base}/courts/${c.id}/open`}>{t('ct_open', { d: day })}</button>{stopped > 1 && <button class="btn quiet sm" name="all" value="1" formaction={`${base}/courts/${c.id}/open`}>{t('reopen_all', { n: stopped })}</button>}</Mode>
      <Mode is="full" name={t('ct_is_full')}><p class="small">{t('ct_full_help', { d: day })}</p><button class="btn sm">{t('ct_full_btn', { d: day })}</button></Mode>
      <Mode is="closed" name={t('ct_is_closed')}><p class="small">{t(gone.length ? 'ct_close_help' : 'ct_close_none', { d: day, n: gone.length })}</p>
        {gone.length > 0 && <ul class="list small">{gone.map((b) => <li><span>{b.customer_name}{x.comma}<span class="num">{C.fmtTime(b.starts, x.lang, v.tz)}</span>{b.court !== c.name && `${x.comma}${b.court}`}</span>{b.paid_minor > 0 && <span class="tag wait">{t('ct_paid', { p: C.money(x.lang, b.paid_minor, v.currency) })}</span>}</li>)}</ul>}
        {paid > 0 && <p class="small">{t('ct_refund')}</p>}<button class="btn bad sm">{t(gone.length ? 'ct_close_btn' : 'ct_close_btn0', { n: gone.length, d: day })}</button></Mode></form>}
    <nav class="row small"><a data-soft href={`?date=${date}&view=${view === 'weekly' ? 'day' : view}&courts=${c.id}`}>{t('ct_only')}</a><a href={`${base}/setup?open=period#period`}>{t('ct_longer')}</a>{!c.parts.length && SPLITS.includes(c.sport) && <a href={settingUrl(v.slug, `court-${c.id}`)}>{t('cu_t')}</a>}</nav>
  </div>
}

/** The courts to show, for the calendar and for the payments below it. Courts that lie on a big one stand under it, and pressing the big one takes them all. They open in a panel under one button. */
const CourtFilter = ({ x, id, venues, all, only, href, color }: { x: C.Ctx; id: string; venues: Venue[]; all: Court[]; only: number[]; href: (only: number[]) => string; color: (id: number) => string }) => {
  const { t } = x, many = venues.length > 1, own = venues.map((o) => ({ o, courts: all.filter((c) => c.venue_id === o.id) })).filter((g) => g.courts.length), same = (ids: number[]) => ids.length === only.length && ids.every((n) => only.includes(n))
  const Press = ({ of, c, children }: { /** The courts it stands for. */ of: Court[]; c?: Court; children?: Child }) => { const ids = of.map((k) => k.id), on = ids.every((n) => only.includes(n)), single = of.filter((k) => !of.some((o) => V.inside(o, k))).map((k) => k.id)
    return <a data-soft data-ids={single.join(' ')} data-c={c?.id} class={c ? undefined : 'cf-n'} href={href(V.ground(all, on ? only.filter((n) => !ids.includes(n) && !of.some((k) => k.ties.includes(n))) : [...only, ...single]))} aria-current={on ? 'true' : undefined} style={c && `--c:${color(c.id)}`}><i class="cf-t" aria-hidden="true"></i>{children}</a> }
  const List = ({ l }: { l: V.Nest<Court>[] }) => <ul>{l.map(({ c, kids }) => { const of = [c, ...all.filter((k) => kids.length && V.inside(k, c))]; return <li class={kids.length ? 'cf-g' : undefined}><Press of={of} c={c}><CourtTag c={c} color={color(c.id)} /></Press>{kids.length > 0 && <List l={kids} />}</li> })}</ul>
  const one = all.find((c) => same(V.ground(all, [c.id]))), site = many ? own.find((g) => same(g.courts.map((c) => c.id))) : undefined, chosen = all.filter((c) => only.includes(c.id) && !all.some((k) => V.inside(k, c)))
  return <div class="cfwrap"><button type="button" class={`btn quiet pickcourts ${only.length ? 'some' : ''}`} popovertarget={id}>{!only.length || site ? <><Mark sport={(site?.courts ?? all)[0]!.sport} color={only.length ? color(site!.courts[0]!.id) : undefined} /><span class="cf-w">{site ? C.venueName(x, site.o) : t('cal_all')}</span>{!only.length && <span class="cf-s" aria-hidden="true">{t('courts')}</span>}</> : one ? <CourtTag c={one} color={color(one.id)} /> : <><span class="cf-names">{chosen[0]!.name}{chosen.length > 1 && ` +${chosen.length - 1}`}</span></>}<C.Icon name="down" /></button>
    <nav class="cfil" id={id} popover="auto" aria-label={t('courts')}><a class="cf-all" data-soft data-all-courts href={href([])} aria-current={only.length ? undefined : 'true'}><i class="cf-t" aria-hidden="true"></i>{t('cal_all')}</a>
      <div class="cf-sites">{own.map(({ o, courts }) => <div class="cf-v">{many && <Press of={courts}><Logo x={x} v={x.mine.find((m) => m.id === o.id) ?? o} /><span>{C.venueName(x, o)}</span></Press>}<List l={V.nest(courts)} /></div>)}</div>
      <button type="button" class="btn full" popovertarget={id} popovertargetaction="hide">{t('cal_ok')}</button></nav></div>
}
/** The bookings page with this day, view and courts. */
const calUrl = (all: Court[], o: { date: string; view: View; only: number[] }) => { const q = new URLSearchParams({ date: o.date }); if (o.view !== 'day') q.set('view', o.view); if (o.only.length && o.only.length < all.length) q.set('courts', o.only.join(',')); return `?${q}` }

export const Calendar = ({ k, color }: { k: CalView; color: (id: number) => string }) => {
  const { x, venues, date, view, only, days, home, desk } = k, { t } = x, v = venues[0]!, many = venues.length > 1, T = desk?.today ?? today(v.tz), page = (b: Booking) => desk ? `/desk/bookings/${b.id}` : `/manage/${b.slug}/bookings/${b.id}`, time = (d: Date, tz = v.tz) => C.fmtTime(d, x.lang, tz)
  const all = days[0]!.sheet.courts, of = (n: number) => venues.find((o) => o.id === n)!, where = (n: number) => many ? `${x.comma}${C.venueName(x, of(n))}` : '', shown = only.length ? all.filter((c) => only.includes(c.id)) : all, week = view === 'week'
  const href = (o: { date?: string; view?: View; only?: number[] }) => calUrl(all, { date, view, only, ...o })
  const step = view === 'week' || view === 'coaches' ? 7 : 1, away = (n: number) => (view === 'month' ? nextMonth(date, n) : addDays(date, n * step))
  /** The counter stops at the first and the last day it can see. */
  const move = (n: number) => { const to = away(n); return !desk ? to : to < desk.min ? desk.min : to > desk.max ? desk.max : to }, stuck = (n: number) => !!desk && (view === 'month' ? move(n).slice(0, 7) === date.slice(0, 7) : move(n) === date)
  const arrow = (n: number, key: string) => <a class="btn quiet arrow" data-soft={stuck(n) ? undefined : ''} href={stuck(n) ? undefined : href({ date: move(n) })} aria-disabled={stuck(n) ? 'true' : undefined} aria-label={t(key)}><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={n < 0 ? 'M12.5 4l-6 6 6 6' : 'M7.5 4l6 6-6 6'} /></svg></a>
  const title = view === 'month' ? fmtMonth(date.slice(0, 7), x.lang) : week || view === 'coaches' ? weekSpan(date, addDays(date, 6), x.lang) : C.fmtDay(date, x.lang, v.tz)
  /** How a booking stands, as a class: what still needs doing has a colour of its own. */
  const mood = (b: Booking) => b.status === 'pending' ? 'pend' : b.status === 'no_show' ? 'miss' : !b.price_minor ? '' : b.paid_minor >= b.price_minor ? 'ok' : 'due'
  const owes = (b: Booking) => b.kind === 'booking' && ['confirmed', 'completed'].includes(b.status) && B.leftOf(b) > 0
  const word = (b: Booking) => b.status === 'pending' ? waits(x, b) : b.status === 'no_show' ? t('no_show') : !b.price_minor ? t('p_free') : b.paid_minor >= b.price_minor ? t('paid') : t(b.paid_minor > 0 ? 'unpaid_left' : 'unpaid', { p: C.money(x.lang, b.price_minor - b.paid_minor, b.currency) })

  const k0 = k
  const Grid = () => {
    // A day when everything is closed still shows, with nothing to press.
    const open = days.flatMap((d) => d.sheet.courts.filter((c) => shown.some((s) => s.id === c.id) && c.close_min > c.open_min)), first0 = open.length ? Math.floor(Math.min(...open.map((c) => c.open_min)) / 60) * 60 : 540, last0 = open.length ? Math.max(...open.map((c) => c.close_min)) : 1440
    // A booking added by hand can lie outside the opening hours. The day grows until it is on it.
    const out = days.flatMap((d) => d.sheet.bookings.filter((b) => shown.some((c) => c.id === b.court_id)).map((b) => { const zero = +at(d.date, 0, b.tz); return [(+b.starts - zero) / 60_000, (+b.ends - zero) / 60_000] as const }))
    const begin = Math.max(0, Math.min(first0, ...out.map(([a]) => Math.floor(a / 60) * 60))), last = Math.max(last0, ...out.map(([, z]) => Math.ceil(z / 30) * 30))
    /** Hours before this one hold nothing to do: over, or empty before the first booking of a long day. They are folded into one line, so the day fits on a screen. */
    const late = days.some((d) => d.date === T), clock = (Date.now() - +at(T, 0, v.tz)) / 60_000
    // From 9 AM every hour that is left of today stays open, for whoever walks in. In the night and early in the morning nobody does, so today is folded like any other day.
    const live = late && clock >= 540
    const busy = days.flatMap((d) => d.sheet.bookings.filter((b) => (live || b.kind === 'booking') && shown.some((c) => c.id === b.court_id) && (!late || +b.ends > Date.now() || (!desk && owes(b)))).map((b) => (+b.starts - +at(d.date, 0, b.tz)) / 60_000))
    const from = Math.floor(Math.min(...busy.map((m) => m - (live ? 0 : 60)), live ? clock - 60 : last - begin > 840 ? 960 : begin) / 60) * 60
    const tight = from - begin < 120 ? begin : Math.max(begin, Math.min(from, last - 240)), before = (m: number) => m > begin ? days.flatMap((d) => d.sheet.bookings.filter((b) => shown.some((c) => c.id === b.court_id) && (+b.starts - +at(d.date, 0, b.tz)) / 60_000 < m)) : []
    /** What was just added is never folded away. */
    const whole = !!k0.whole || (!!k0.fresh && before(tight).some((b) => b.id === k0.fresh)), first = whole ? begin : tight, hides = before(first), folded = hides.filter((b) => b.kind === 'booking').length
    const k = columnsOf(days[0]!.sheet.courts.filter((c) => shown.some((s) => s.id === c.id))), sites = many
    /** The first line with a time. Above it are the courts, above those the big courts they make up, and on top the venues when there are several. */
    const top = 2 + k.deep + (sites ? 1 : 0)
    const rows = Math.ceil((last - first) / 30), heads = k.cols.map(({ c }) => ({ d: days[0]!, c }))
    const span = (b: Booking, d: string) => { const zero = at(d, first, b.tz).getTime(); return { from: Math.max(0, Math.floor((+b.starts - zero) / 1.8e6)), to: Math.min(rows, Math.ceil((+b.ends - zero) / 1.8e6)) } }
    /** Past midnight both times carry AM or PM, which is too long for the block: 11 PM – 1 AM, or 11:30 – 1:30 AM. */
    const past = (b: Booking) => today(b.tz, b.starts) === today(b.tz, b.ends) ? undefined : +b.starts % 36e5 || +b.ends % 36e5 ? `${C.fmtTime(b.starts, x.lang, b.tz).split('\u00a0')[0]} – ${C.fmtTime(b.ends, x.lang, b.tz)}` : `${C.fmtHour(b.starts, x.lang, b.tz)} – ${C.fmtHour(b.ends, x.lang, b.tz)}`
    const Event = ({ b, d, col, n = 1, from, to }: { b: Booking; d: string; col: number; /** Over how many courts it reaches. */ n?: number; from: number; to: number }) => { const real = b.kind === 'booking', name = real ? called(x, b) : b.customer_name || t('closed'); const Tag = desk && !real ? 'div' : 'a'; return <Tag {...(Tag === 'a' ? { href: page(b), draggable: 'false' } : {})} data-b={b.id} data-c={b.court_id} data-v={b.venue_id} data-s={real ? b.sport : undefined} {...moves(b, d)} data-d={d}
      data-p={b.beside?.length ? b.party : undefined} class={`bk ${real ? b.status : 'block'}${to - from < 3 ? ' line1' : ''}`} title={`${name}${x.comma}${b.court}${where(b.venue_id)}${x.comma}${time(b.starts, b.tz)} – ${time(b.ends, b.tz)}${b.customer_note ? `${x.comma}${b.customer_note}` : ''}`} style={`--c:${color(b.court_id)};grid-area:${from + top}/${col + 2}/${to + top}/span ${n}`}><b dir="auto">{desk?.here.has(b.id) && <span class="ok" title={t('dk_here')}><C.Icon name="check" /><span class="sr">{t('dk_here')}</span></span>}{name}{b.customer_note && <C.Icon name="chat" />}{b.items?.length && !b.items_given_at ? <C.Icon name="bag" /> : null}{b.coach && <small class="bk-co">{b.coach}</small>}</b>{real && to - from > (desk ? 2 : 3) && <span class="num">{past(b) ?? C.fmtSpan(b.starts, b.ends, x.lang, b.tz)}</span>}{to - from > 1 && real && <span class={`num ${mood(b)}`}>{n > 1 && `${b.court}${x.comma}`}{mood(b) === 'due' && n === 1 ? <><i class="wide">{word(b)}</i><i class="slim" aria-hidden="true">{major(b.price_minor - b.paid_minor, b.currency)}</i></> : word(b)}</span>}{real && <PaidBar b={b} />}</Tag> }
    return <>{(first > begin || whole) && <a class="foldrow num" data-soft data-whole={whole ? '' : undefined} href={`${href({})}${whole ? '' : '&whole=1'}`}><C.Icon name="down" />{whole ? t('cal_fold') : <><b>{C.fmtHour(at(date, begin, v.tz), x.lang, v.tz)} – {C.fmtHour(at(date, first, v.tz), x.lang, v.tz)}</b><span>{folded ? t('cal_n', { n: folded }) : t(hides.length ? 'cal_blocked' : 'cal_empty')}</span><i>{t('show')}</i></>}</a>}<div class={`board ${many ? 'roll' : ''} ${heads.length > 4 ? '' : 'fits'}`} tabindex={0} role="region" aria-label={title}><div class="grid" style={`--n:${heads.length};--h:${top - 1};--rows:${rows}`} data-first={first} data-top={top}>
      <div class="head corner" style={`grid-area:1/1/${top}`}></div>
      {sites && venues.map((o) => { const n = heads.filter((h) => h.c!.venue_id === o.id).length; return n > 0 && <div class="head site" style={`grid-area:1/${heads.findIndex((h) => h.c!.venue_id === o.id) + 2}/2/span ${n}`}><a class="plain" href={`/manage/${o.slug}?date=${date}`}>{C.venueName(x, o)}</a></div> })}
      <Heads k={k} row={sites ? 2 : 1} top={top} color={color}>{(c) => <>{desk ? <CourtTag c={c} color={color(c.id)} /> : <button type="button" class="plain" popovertarget={`court-${c.id}`} title={t('ct_one')}><CourtTag c={c} color={color(c.id)} /></button>}{(c as DayCourt).off && <small class="offmark" title={t((c as DayCourt).off === 'closed' ? 'ct_is_closed' : 'ct_is_full')}><C.Icon name="shut" /><span class="sr">{t((c as DayCourt).off === 'closed' ? 'ct_is_closed' : 'ct_is_full')}</span></small>}{k.cols.some((o) => o.c === c) && desk?.now(c as DayCourt)}</>}</Heads>
      {Array.from({ length: rows }, (_, r) => r % 2 === 0 && <div class="t num" style={`grid-area:${r + top}/1/span 2`}>{C.fmtHour(at(date, first + r * 30, v.tz), x.lang, v.tz)}</div>)}
      {heads.map(({ d, c }, i) => Array.from({ length: rows }, (_, r) => {
        const m = first + r * 30, court = c as DayCourt, style = `grid-area:${r + top}/${i + 2}`
        if (court.off === 'closed' || m < court.open_min || m >= court.close_min) return <div class="cell shut" style={style}></div>
        // At the counter a time that is over can't be booked, and every half hour knows its price.
        if (desk && +at(d.date, m + 30, v.tz) <= Date.now()) return <div class="cell past" style={style}></div>
        const short = desk && (m + 60 > court.close_min || d.sheet.bookings.some((b) => B.uses(court, b.court_id) && +b.starts === +at(d.date, m + 30, v.tz)))
        return <a class={`cell ${m < (desk?.free(court) ?? 0) ? 'free' : court.off ? 'full' : +at(d.date, m + 30, v.tz) <= Date.now() ? 'past' : ''}`} tabindex={-1} draggable="false" data-add data-d={d.date} data-m={m} data-c={court.id} data-v={court.venue_id} data-s={court.sport} {...(desk ? { 'data-n': short ? 30 : undefined } : {})} aria-label={`${t('d_booking')}: ${court.name}${where(court.venue_id)}${x.comma}${hhmm(m)}`} href={`${href({ date: d.date })}&court=${court.id}&time=${hhmm(m)}&add=1#add`} style={style}></a>
      }))}
      {[...days[0]!.sheet.early, ...days[0]!.sheet.bookings].flatMap((b) => { const { from, to } = span(b, date); return to <= from ? [] : reach(heads as { c: Court }[], b.court_id, all).map((r) => r.taken
          /* A court that is only in use because of it, when the courts are not drawn one inside the other. */
          ? <a href={desk && b.kind === 'block' ? undefined : page(b)} data-b={b.id} data-c={b.court_id} class="bk block" style={`--c:${color(b.court_id)};grid-area:${from + top}/${r.at + 2}/${to + top}/span ${r.n}`}><b>{b.court}</b></a>
          : <Event b={b} d={date} col={r.at} n={r.n} from={from} to={to} />) })}
      {days.map((d) => { const m = Math.floor((Date.now() - +at(T, 0, v.tz)) / 60_000), row = Math.floor((m - first) / 30); return d.date === T && row >= 0 && row < rows && <i class="nowline" style={`grid-area:${row + top}/2/auto/-1;--at:${((m - first) % 30) / 30}`}></i> })}
    </div></div></>
  }
  /** Those that can still be moved, how long they are, and when on that day they begin. */
  const moves = (b: Booking, d: string) => (!desk || b.kind === 'booking') && canMove(b) && +b.starts >= +at(d, 0, b.tz) ? { 'data-move': `${(+b.ends - +b.starts) / 60_000}`, 'data-m': `${(+b.starts - +at(d, 0, b.tz)) / 60_000}` } : {}
  /** A day a booking can be dropped on. */
  const lands = (d: string) => d >= T && (!desk || d <= desk.max) ? { 'data-drop': d } : {}
  /** The week as seven short lists. Beside each other the names of several courts would not fit on a clock. */
  const Agenda = () => <div class="agenda">{days.map((d) => { const list = d.sheet.bookings.filter((b) => shown.some((c) => c.id === b.court_id)), n = list.filter((b) => b.kind === 'booking').length, more = list.length - AGENDA
    /** A new booking on this day. It begins with the first time that is free, and the form stays open to change it. */
    const add = !desk || (d.date >= T && d.date <= desk.max), at0 = add ? firstFree(d.sheet, d.date, v.tz, shown.length === 1 ? shown[0]!.id : undefined) : undefined
    return <section class={d.date === T ? 'now' : undefined} {...lands(d.date)}><h3><a class="plain" data-soft href={href({ date: d.date, view: 'day' })} aria-label={C.fmtDay(d.date, x.lang, v.tz)}>{dayNames(x.lang)[weekday(d.date)]} <span class="num">{+d.date.slice(8)}</span></a><small class="soft num">{n > 0 && t('cal_n', { n })}</small>{add && <a class="agadd onphone" data-add data-ask data-d={d.date} data-c={at0?.court} data-m={at0 && parseTime(at0.time)} href={`${href({})}&add=1#add`} aria-label={`${t('d_booking')}: ${C.fmtDay(d.date, x.lang, v.tz)}`}><C.Icon name="plus" /></a>}</h3>
      {list.length > 0 && <ul>{list.slice(0, more > 1 ? AGENDA : undefined).map((b) => { const real = b.kind === 'booking', name = real ? called(x, b) : b.customer_name || t('closed'), inside = <><span class="num">{time(b.starts, b.tz)}</span><b dir="auto">{name}</b><small>{b.court}</small></>, own = { title: `${name}${x.comma}${b.court}${where(b.venue_id)}`, 'data-b': b.id, 'data-c': b.court_id, class: `bk ${real ? b.status : 'block'}`, style: `--c:${color(b.court_id)}` }
        return <li>{desk && !real ? <div {...own}>{inside}</div> : <a {...own} {...moves(b, d.date)} data-d={d.date} draggable="false" href={page(b)}>{inside}</a>}</li> })}</ul>}
      {more > 1 && <a class="agmore num" data-soft href={href({ date: d.date, view: 'day' })}>{t('cal_more', { n: more })}</a>}{add && <a class="agfree" data-add data-ask data-d={d.date} data-c={at0?.court} data-m={at0 && parseTime(at0.time)} href={`${href({})}&add=1#add`} aria-label={`${t('d_booking')}: ${C.fmtDay(d.date, x.lang, v.tz)}`} title={t('d_booking')}><C.Icon name="plus" /></a>}</section> })}</div>
  const Month = () => <div class="month">{dayNames(x.lang).map((_, i, l) => <b class="soft small">{l[(i + startOf(x, v)) % 7]!.replace(/^ال/, '')}</b>)}{monthDays(date, startOf(x, v)).map((d) => { const list = (k.month!.days.get(d) ?? []).filter((b) => shown.some((c) => c.id === b.court_id)), ask = list.filter((b) => b.status === 'pending').length, seen = !desk || (d >= desk.min && d <= desk.max)
    return <a data-soft={seen ? '' : undefined} data-d={d} href={seen ? href({ date: d, view: 'day' }) : undefined} aria-disabled={seen ? undefined : 'true'} class={`${seen && d.slice(0, 7) === date.slice(0, 7) ? '' : 'out'} ${d === T ? 'now' : ''}`} aria-label={`${C.fmtDay(d, x.lang, v.tz)}${x.comma}${t('cal_n', { n: list.length })}${ask ? `${x.comma}${t('br_confirm', { n: ask })}` : ''}`}><b class="num">{+d.slice(8)}</b>{list.length > 0 && <span class="num">{t('cal_n', { n: list.length })}</span>}{ask > 0 && <span class="tag wait num" data-n={ask}><span>{t('br_confirm', { n: ask })}</span></span>}<i>{list.slice(0, 24).map((b) => <u style={`--c:${color(b.court_id)}`} data-c={b.court_id}></u>)}</i></a> })}</div>
  /** Every booking from the chosen day on, under the day it belongs to. Earlier ones are one press away. */
  const List = () => {
    const rows = k.list!.rows.filter(({ b }) => shown.some((c) => c.id === b.court_id) && (!desk || b.kind === 'booking')), early = desk ? desk.min : addDays(date, -30), part = (to: string, key: string) => <p class="calmore"><a class="btn quiet" data-soft href={href({ date: to })}>{t(key)}</a></p>
    return <>{k.due}{early < date && part(early, 'cal_before')}{rows.length ? [...Map.groupBy(rows, (r) => r.day)].map(([d, of]) => <section class="rowset" {...lands(d)}><h3>{C.fmtDay(at(d, 720, v.tz), x.lang, v.tz, t)} <small class="soft num">{t('cal_n', { n: of.filter(({ b }) => b.kind === 'booking').length })}</small></h3>
      {desk ? <ul class="dk-rows">{of.map(({ b }) => desk.line(b))}</ul> : <ul class="rows">{of.map(({ b }) => <Row x={x} v={venues.find((o) => o.id === b.venue_id)!} b={b} date={date} view="list" site={many ? C.venueName(x, venues.find((o) => o.id === b.venue_id)!) : undefined} color={color(b.court_id)} pay={d <= T} home={home} at={<>{time(b.starts, b.tz)}<i> – {time(b.ends, b.tz)}</i></>} />)}</ul>}</section>) : <p class="soft rowset">{t('cal_nothing')}</p>}{k.list!.next && part(k.list!.next, 'cal_after')}</> }
  /** One court, or one big court with all that lies on it. */
  const one = only.length ? all.find((c) => { const g = V.ground(all, [c.id]); return g.length === only.length && g.every((n) => only.includes(n)) }) : undefined

  const weekly = view === 'weekly', plain = weekly || view === 'unpaid'
  /** Today is not on the screen: the calendar says so, and how far away it is. */
  const other = !plain && (view === 'list' ? date > T : view === 'month' ? date.slice(0, 7) !== T.slice(0, 7) : week ? !days.some((d) => d.date === T) : view === 'coaches' ? T < date || T > addDays(date, 6) : date !== T), far = Math.round((Date.parse(date) - Date.parse(T)) / 864e5), oneDay = view === 'day', /** Today is in the row of days, so nothing else has to lead back to it. */ near = oneDay && far >= -1 && far < 6
  return <section class={`panel calbox ${other ? 'away' : ''}`} id="calendar" data-keep aria-label={t('cal_name')}>
    <div class="chead"><div class="ch-row" data-live={desk ? 'deskhead' : undefined}>
      <nav class="seg" aria-label={t('cal_view')}>{VIEWS.filter((w) => w !== 'unpaid' && (w !== 'coaches' || (!desk && k.teach)) && (!desk || w !== 'weekly')).map((w) => <a data-soft href={href({ view: w, ...(w === 'list' && view !== 'list' && { date: T }) })} aria-current={w === view ? 'true' : undefined}>{t(`cal_${w}`)}</a>)}</nav>
      {all.length > 1 && view !== 'coaches' && <CourtFilter x={x} id="courts" venues={venues} all={all} only={only} href={(o) => href({ only: o })} color={color} />}{one && !desk && <button type="button" class="btn quiet onecourt" popovertarget={`court-${one.id}`}><C.Icon name="clock" />{t('ct_one')}</button>}
      <span class="ch-do"><a class="btn" data-add data-d={desk && date < T ? T : date} data-repeat={weekly ? '' : undefined} href={`${href({})}&${weekly ? 'weekly' : 'add'}=1#add`}>{t('d_booking')}</a>{!desk && !weekly && <a class="btn quiet" data-add data-block data-ask data-d={date} href={`${href({})}&close=1#add`}>{t('ad_block')}</a>}</span></div>
      <div class="ch-row"><form class={`ch-day ${oneDay ? 'one' : ''}`} method="get" data-auto data-live={desk ? 'deskday' : undefined}>{view !== 'day' && <input type="hidden" name="view" value={view} />}{only.length > 0 && <input type="hidden" name="courts" value={only.join(',')} />}
        {plain ? <h2 class="wk-title">{t(weekly ? 'rg_title' : 'cl_title')}</h2> : <>{!oneDay && view !== 'list' && <span class="steps2">{arrow(-1, 'cal_prev')}{arrow(1, 'cal_next')}</span>}
        <label class="datepick"><span class="when2"><h2>{oneDay ? <><span class="sr">{title}</span><span class="ch-d" aria-hidden="true">{C.fmtDayShort(date, x.lang)}</span><span class="ch-m" aria-hidden="true">{new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar' : 'en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(date))}</span></> : view === 'list' ? date === T ? t('cal_coming') : t('cal_from', { d: C.fmtDayShort(date, x.lang) }) : title}</h2>{other && !near && view !== 'month' && view !== 'list' && <small class="num">{new Intl.RelativeTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'auto' }).format(far, 'day')}</small>}</span><C.Icon name="down" /><input type="date" name="date" value={date} min={desk?.min} max={desk?.max} aria-label={t('cal_pick')} required /></label>
        {!near && other && <a class="btn quiet" data-soft href={href({ date: T })}>{t('today')}</a>}</>}</form>
      {oneDay && <nav class="days7" data-live="days7" aria-label={t('cal_days')}>{Array.from({ length: 7 }, (_, i) => addDays(near ? addDays(T, -1) : addDays(date, -3), i)).map((d) => { const off = !!desk && (d < desk.min || d > desk.max); return <a {...lands(d)} draggable="false" data-soft={off ? undefined : ''} href={off ? undefined : href({ date: d })} class={d === T ? 'now' : undefined} aria-disabled={off ? 'true' : undefined} aria-current={d === date ? 'date' : undefined} aria-label={C.fmtDay(d, x.lang, v.tz)}><small>{d === T ? t('today') : dayNames(x.lang)[weekday(d)]!.replace(/^ال/, '')}</small><b class="num">{+d.slice(8)}</b></a> })}</nav>}</div></div>
    <div data-live="cal">{view === 'month' ? <Month /> : view === 'list' ? <List /> : weekly ? <Weekly x={x} groups={k.weekly!} only={only} color={color} many={many} home={home} /> : view === 'unpaid' ? null : view === 'coaches' ? <CoachWeeks x={x} groups={k.lessons ?? []} date={date} home={home} color={color} base={k.base ?? ''} /> : week ? <Agenda /> : <Grid />}</div>
    {oneDay && !days[0]!.sheet.bookings.length && <p class="soft small calfoot"><span class="mouse">{t(desk ? 'dk_help' : 'cal_help')}</span><span class="touch">{t(desk ? 'dk_touch' : 'cal_touch')}</span></p>}
  </section>
}

/** The usual price of what is chosen, and the one that was typed instead. */
export async function costOf(db: Db, x: C.Ctx, v: Pick<Venue, 'currency'> & Parameters<typeof B.costAt>[1], q: Record<string, string | undefined>, ids: number[]) {
  const time = /^\d{1,2}:\d{2}$/.test(q.time ?? '') ? parseTime(q.time!) : NaN, what = { courts: ids, date: q.date ?? '', start_min: time, minutes: Number(q.minutes) }, usual = await B.costAt(db, v, what), held = await B.heldAt(db, v, what) ? { held: true } : {}, say = (n: number) => n ? C.money(x.lang, n, v.currency) : x.t('p_free')
  if (usual === undefined) return held
  const lesson = Number(q.coach) ? await db.one<{ price_minor: number }>(`select price_minor from coaches where id=$1 and venue_id=(select venue_id from courts where id=$2) and closed_at is null`, [Number(q.coach), ids[0]]) : undefined
  if (lesson && !q.price) return { ...held, now: say(Co.lessonPrice(lesson, what.minutes)) }
  let set = usual
  try { if (q.price) set = parseMoney(q.price, v.currency) } catch { /* Not a price yet: somebody is still typing. */ }
  return { ...held, now: say(set), ...(set !== usual ? { was: say(usual) } : {}) }
}

/** The first hour that is still free, on one court or on any, so a new booking doesn't begin on a time that is taken. In the evening first, unless the day is today. */
export function firstFree(sheet: Day['sheet'], date: string, tz: string, court?: number) {
  const now = date === today(tz) ? Math.ceil(localMin(new Date(), tz) / 30) * 30 : 0, list = sheet.courts.filter((c) => !c.off && (!court || c.id === court)), all = [...sheet.early, ...sheet.bookings]
  const free = (c: DayCourt, m: number) => m >= c.open_min && m + 60 <= c.close_min && !all.some((b) => (b.court_id === c.id || c.ties.includes(b.court_id)) && +b.starts < +at(date, m + 60, tz) && +b.ends > +at(date, m, tz))
  for (const from of now ? [now] : [1080, 0]) for (let m = from; m < 1740; m += 30) { const c = list.find((k) => free(k, m)); if (c) return { court: c.id, time: hhmm(m) } }
}

/** The small panels the calendar opens: add a booking, and say yes to a move. */
export const Boxes = ({ x, venues, courts, date, pick: asked, home, sheet, only, teachers = [] }: { /** Who can teach the booking that is added. */ teachers?: Parameters<typeof CoachSelect>[0]['list']; /** The one court the calendar shows. */ only?: number; home?: string; x: C.Ctx; venues: Venue[]; courts: Court[]; date: string; pick: Asked; sheet: Day['sheet'] }) => {
  const { t } = x, v = venues[0]!, many = venues.length > 1, now = new Date(), T = today(v.tz), isToday = date === T, adding = !!(asked.court || asked.add || asked.close || asked.weekly), pick = asked.time ? asked : { ...asked, ...firstFree(sheet, date, v.tz, asked.court ?? only) }, begins = pick.time ?? (isToday ? localTime(new Date(Math.ceil(now.getTime() / 1.8e6) * 1.8e6), v.tz) : '18:00')
  const options = (o: Venue) => V.nested(courts.filter((c) => c.venue_id === o.id)).map(({ c, depth }) => <option value={c.id} data-depth={depth || undefined} selected={c.id === pick.court}>{c.name}</option>)
  return <>
    <div class={adding ? 'panel adder stack' : 'pop adder'} id="add" {...(adding ? { 'data-open': '' } : { popover: 'auto' as const })}><h3 class="sr">{t('d_booking')}</h3>
      <form class="f addbox" method="post" action={home ? '/manage/add' : `/manage/${v.slug}/add`}>{home && <input type="hidden" name="back" value={home} />}
        <fieldset class="tabs2"><legend class="sr">{t('d_what')}</legend>{([['', 'ad_book'], ['1', 'ad_block']] as const).map(([k, l]) => <label><input type="radio" name="block" value={k} checked={!!k === !!pick.close} /><span>{t(l)}</span></label>)}</fieldset>
        <details class="whenbox" open={!(asked.court && asked.time) || !!pick.close}><summary><b data-when>{t('ad_when')}</b><span class="wb-end"><span class="onlybook num" data-cost={`/manage/${v.slug}/cost`} hidden><span class="sr">{t('dk_price')} </span><s></s><b></b></span><em class="wait">{t('ad_held')}</em><i>{t('ad_change')}</i></span></summary><div class="f f-more">
          <CourtSelect label={t('court')} courts={courts} color={courtColors(courts, x.mine)}>{many ? venues.map((o) => <optgroup label={C.venueName(x, o)}>{options(o)}</optgroup>) : options(v)}</CourtSelect>
          <AlsoCourts x={x} venues={venues} courts={courts} color={courtColors(courts, x.mine)} />
          <div class="cols"><C.DateInput x={x} value={date} min={addDays(T, -30)} max={180} /><label class="around onlyblock wholeday"><input type="checkbox" name="whole" value="1" /><span>{t('ad_whole')}</span></label><label><span class="onlybook">{t('time')}</span><span class="onlyblock">{t('ad_from')}</span><input type="time" name="time" value={begins} required /></label><label class="onlyblock"><span>{t('ad_until')}</span><input type="time" name="until" value={hhmm((parseTime(begins) + (pick.minutes ?? 60)) % 1440)} required /></label></div></div></details>
        <div class="lens onlybook" data-other={t('ad_other')} data-min={t('ed_minutes')} data-less={t('ed_shorter')} data-half={t('ed_halves')} data-more={t('ed_longer')}><C.LengthSelect x={x} value={pick.minutes ?? 60} options={[30, 60, 90, 120, 180, 240, 480]} /></div>
        <div class="cols onlybook"><label><span>{t('customer')} <span class="soft">({t('optional')})</span></span><input name="name" maxlength={60} value={pick.name} autofocus /></label><label><span>{t('phone')} <span class="soft">({t('optional')})</span></span><input name="phone" type="tel" dir="ltr" value={pick.phone} placeholder={t('optional')} /></label></div>
        <CoachSelect x={x} list={teachers} value={pick.coach} />
        <label class="onlyblock"><span>{t('ad_why')} <span class="soft">({t('optional')})</span></span><input name="why" maxlength={60} placeholder={t('ad_why_eg')} /></label>
        <details class="morebox" open={!!pick.weekly}><summary><span class="onlybook">{t('ad_more')}</span><span class="onlyblock">{t('ad_more2')}</span></summary><div class="f f-more">
          <div class="cols"><label>{t('ad_repeat')}<select name="weeks"><option value="1">{t('ad_once')}</option>{[4, 8, 12, 26].map((n) => <option value={n} selected={pick.weekly && n === 8}>{t('ad_weeks', { n })}</option>)}</select></label><label class="onlybook">{t('ad_price', { c: [...new Set(venues.map((o) => o.currency))].join(' / ') })}<input name="price" inputmode="decimal" autocomplete="off" placeholder={t('d_usual')} /></label></div>
          <label>{t('ad_note')}<input name="note" maxlength={200} /></label></div></details>
        <button class="btn full"><span class="onlybook">{t('ad_do_book')}</span><span class="onlyblock">{t('ad_do_block')}</span></button></form></div>
    <MoveBox x={x} home={home} />
  </>
}
/** Asked after a booking was dragged to another time or court. */
export const MoveBox = ({ x, home }: { x: C.Ctx; home?: string }) => { const { t } = x
  return <div class="pop" id="mv" popover="auto"><h3>{t('mv_ask')}</h3><dl class="facts"><dt>{t('mv_from')}</dt><dd data-from></dd><dt>{t('mv_to')}</dt><dd data-to></dd></dl><p class="num" data-price data-same={t('mv_drag')} data-usual={t('ed_usual')} data-label={t('price')}>{t('mv_drag')}</p>
      <form method="post" action="" class="row">{['date', 'time', 'court', 'minutes'].map((n) => <input type="hidden" name={n} />)}<input type="hidden" name="action" value="move" />{home && <input type="hidden" name="back" value={home} />}<button class="btn">{t('mv_btn')}</button><button class="btn quiet" type="button" popovertarget="mv" popovertargetaction="hide">{t('mv_keep')}</button></form></div> }

/** From this many rows on there is a search, and after this many the rest waits behind a button. */
const FIND = 8, CUT = 12
/** Everything about one venue that the bookings page shows. */
interface Site { v: Venue; g: O.Glance; /** The day that is open, when it has courts. */ sheet?: Sheet; close: Booking[]; /** Settled in the last hours, shown as done. */ settled: Booking[] }
interface Look { x: C.Ctx; /** The page is about this venue. Without it: about all of them, which is the same page with more in it. */ one?: Venue; sites: Site[]; cal?: Awaited<ReturnType<typeof loadCalendar>>; /** The courts above the calendar are unfolded. */ courts?: boolean }

/** The courts at this moment, or on the day that is open in the calendar, folded so that the calendar comes first. A press on one goes to the calendar and shows that court alone, there and in the payments below. */
const Courts = ({ x, sites, date, view, home, color, open }: { x: C.Ctx; sites: Site[]; date: string; view: View; home?: string; color: (id: number) => string; /** Left open the last time in this browser. */ open: boolean }) => {
  const { t } = x, now = new Date(), many = sites.length > 1, isToday = date === today(sites[0]!.v.tz)
  /** This moment for today. For any other day, how much is booked on it. */
  const drawn = sites.flatMap(({ v, g, sheet }) => { if (!sheet) return []
    const nowOn = courtNow(x, v, isToday ? [...g.early, ...g.bookings] : sheet.bookings, `/manage/${v.slug}`, now, date)
    const press = (c: DayCourt) => `?${new URLSearchParams({ date, ...(view === 'day' || view === 'weekly' ? {} : { view }), courts: String(c.id) })}#calendar`
    const state = (c: DayCourt) => { if (isToday) return { ...nowOn(c), href: press(c) }; const n = sheet.bookings.filter((b) => b.court_id === c.id && b.kind === 'booking').length, shut = c.off || c.close_min <= c.open_min; return { href: press(c), cls: shut ? 'shut' : 'open', text: shut ? t(c.off === 'full' ? 'ct_is_full' : 'ct_is_closed') : t('cal_n', { n }) } }
    return [{ v, sheet, state }] })
  const all = drawn.flatMap((d) => d.sheet.courts.map((c) => d.state(c).cls)), shut = all.filter((k) => k === 'shut').length, free = all.filter((k) => k === 'open').length, busy = all.filter((k) => k !== 'open' && k !== 'shut').length
  /** Before opening and after closing nobody plays, so the line says that instead of two zeros. */
  const opens = drawn.flatMap(({ v, sheet }) => sheet.courts.filter((c) => !c.off && c.close_min > c.open_min).map((c) => ({ w: at(date, c.open_min, v.tz), tz: v.tz }))).filter((o) => o.w > now).sort((p, q) => +p.w - +q.w)[0]
  const nowText = free || busy ? `${t('d_now_n', { n: busy, m: free })}${shut ? x.comma + t('d_now_n0', { n: shut }) : ''}` : opens ? t('d_now_until', { w: C.fmtTime(opens.w, x.lang, opens.tz) }) : t('d_now_shut')
  const Name = ({ v }: { v: Venue }) => <h3 class="named"><Logo x={x} v={x.mine.find((m) => m.id === v.id) ?? v} /><a class="plain" href={`/manage/${v.slug}${along(x, 'view', 'date')}`}>{C.venueName(x, v)}</a>{v.status !== 'live' && <small class="wait">{t('vs_off')}</small>}</h3>
  const left = sites.filter((s) => !s.sheet || s.v.status !== 'live')
  return <>
    {view === 'day' && drawn.length > 0 && <details class="panel nowbox fold" data-keep="courts" open={open}><summary><span data-live="courts-sum"><b class="h2">{isToday ? t('d_courts_now') : <>{t('d_courts')}{x.comma}{C.fmtDay(date, x.lang, sites[0]!.v.tz)}</>}</b>{isToday && <small class="soft num">{nowText}</small>}</span></summary>
      <div class="vnows" data-live="courts">{drawn.map(({ v, sheet, state }) => <div id={v.slug} class={v.status === 'live' ? undefined : 'asleep'}>{many && <Name v={v} />}<div class={many ? 'low pair' : 'low'}><VenueMap x={x} courts={sheet.courts} state={(c) => state(c as DayCourt)} soft color={color} /></div></div>)}</div>
      {x.practice ? null : home ? <a class="plusrow" href="/manage/new"><i aria-hidden="true"><C.Icon name="plus" /></i><span><b>{t('o_add')}</b><small>{t('o_add_text')}</small></span></a>
        : <a class="plusrow" href={settingUrl(sites[0]!.v.slug, 'map')}><i aria-hidden="true"><C.Icon name="map_l" /></i><span><b>{t('mp_edit')}</b><small>{t('mp_edit_s')}</small></span></a>}</details>}
    {left.length > 0 && <section class="panel stack" data-live="courts-todo">{left.map(({ v, sheet }) => <div class="stack tight" id={sheet ? undefined : v.slug}>{(many || !sheet) && <Name v={v} />}<Todo x={x} v={v} courts={sheet?.courts.length ?? 0} /></div>)}</section>}
    <div data-live="courts-day">{drawn.map(({ v, sheet, state }) => sheet.courts.map((c) => <CourtPanel x={x} v={v} date={date} view={view} sheet={sheet} home={home} c={c} color={color(c.id)} state={state(c).text} />))}</div></>
}

/** Games that are over, with money that may well be in the till but is not written down here. */
const Bills = ({ x, sites, date, home, first, color, only }: { /** Courts shown. Empty means all of them. */ only: number[]; x: C.Ctx; sites: Site[]; date: string; home?: string; first: boolean; color: (id: number) => string }) => {
  const { t } = x, cur = sites[0]!.v.currency, T = today(sites[0]!.v.tz), many = sites.length > 1, close = new Set(sites.flatMap((s) => s.close.map((b) => b.id))), site = (b: Booking) => sites.find((s) => s.v.id === b.venue_id)!.v, shows = (b: Booking) => !only.length || only.includes(b.court_id)
  const open = sites.flatMap((s) => s.close).filter(shows), bills = [...open, ...sites.flatMap((s) => s.settled).filter(shows)].sort((a, b) => +b.starts - +a.starts || a.id - b.id)
  return <section class="panel stack bills" id={first ? 'close' : undefined} data-lang={x.lang} data-cur={cur}><div class="row between"><div><h2 class="sr">{t('cl_title')}</h2><p class="num" data-sum data-found={t('bl_found', { n: '{n}', p: '{p}' })} aria-live="polite">{open.length ? t(open.length === 1 ? 'bl_n1' : 'bl_n', { n: open.length, p: C.money(x.lang, open.reduce((n, b) => n + B.leftOf(b), 0), cur) }) : t(only.length ? 'cl_none_c' : 'cl_none')}</p></div>
      <a href={`${moneyAt({ venue: home ? undefined : sites[0]!.v.slug })}#owed`}>{t('bl_old')}</a></div>
    {bills.length >= FIND && <label class="findrow js" hidden><span class="sr">{t('bl_find')}</span><C.Icon name="search" /><input type="search" placeholder={t('bl_find')} autocomplete="off" /></label>}
    {bills.length > 0 && <ul class={`rows ${bills.length > CUT ? 'cut' : ''}`}>{bills.map((b) => { const v = site(b), days = Math.round((Date.parse(T) - Date.parse(today(v.tz, b.starts))) / 864e5); return <Row x={x} v={v} b={b} id={`c${b.id}`} date={date} color={color(b.court_id)} home={home} site={many ? C.venueName(x, v) : undefined} view="unpaid" pay undo={!close.has(b.id)} at={<>{days < 1 ? t('today') : days === 1 ? t('cl_ago1') : t('cl_ago', { n: days })}{x.comma}{C.fmtTime(b.starts, x.lang, v.tz)}</>} /> })}</ul>}
    <p class="soft" data-nothing hidden>{t('bl_nobody')}</p>
    {bills.length > CUT && <label class="showall btn quiet sm"><input type="checkbox" class="sr" /><span>{t('bl_all', { n: bills.length })}</span><span>{t('bl_less')}</span></label>}</section>
}

/** The bookings page. One venue and all venues are the same page, with the same parts in the same order. */
const Desk = (k: Look) => {
  const { x, one, sites, cal } = k, { t } = x, some = one ? undefined : C.namesOf(x.mine, sites.map((s) => s.v)), home = one ? undefined : some ?? 'home', date = cal?.k.date ?? today(sites[0]!.v.tz), courts = cal?.k.days[0]!.sheet.courts ?? [], color = courtColors(courts, x.mine), live = sites.filter((s) => s.sheet)
  const only = cal?.k.only ?? [], wait = live.flatMap((s) => s.close).filter((b) => !only.length || only.includes(b.court_id)), same = new Set(live.map((s) => s.v.currency)).size === 1
  const due = wait.length > 0 && <a class="duerow num" data-soft href={`?${new URLSearchParams({ view: 'unpaid', ...(only.length && { courts: only.join(',') }) })}`}><C.Icon name="coins" /><span><b>{t('cl_title')}</b><small>{same ? t(wait.length === 1 ? 'bl_n1' : 'bl_n', { n: wait.length, p: C.money(x.lang, wait.reduce((n, b) => n + B.leftOf(b), 0), live[0]!.v.currency) }) : t('cal_n', { n: wait.length })}</small></span><C.Icon name="down" /></a>
  const inside = <>
    {cal && <><Calendar k={{ ...cal.k, home, due }} color={color} />{cal.k.hours && <div data-live="busy"><Busy x={x} venues={cal.k.venues} hours={cal.k.hours} one={cal.k.venues.length === 1 ? cal.k.venues[0]!.slug : undefined} /></div>}<Boxes x={x} venues={cal.k.venues} courts={courts} date={date} pick={cal.pick} home={home} sheet={cal.k.days[0]!.sheet} teachers={cal.teachers} only={cal.k.only.length === 1 ? cal.k.only[0] : undefined} /></>}
    {cal?.k.view === 'unpaid' && <div data-live="todo" class="stack wide">{[...Map.groupBy(live, (s) => s.v.currency).values()].map((list, i) => <Bills x={x} sites={list} date={date} home={home} first={!i} color={color} only={cal!.k.only} />)}</div>}
    <Courts x={x} sites={sites} date={date} view={cal?.k.view ?? 'day'} home={home} color={color} open={!!k.courts} />
  </>
  return one ? <Frame x={x} v={one} on="desk" page="">{inside}{one.status === 'live' && <BookLink x={x} v={one} />}</Frame> : <C.Page x={x} title={t('o_desk')} venue={{ on: 'desk' }}>
    <h1 class="sr">{t('o_desk')}{x.comma}{some ? sites.map((s) => C.venueName(x, s.v)).join(x.comma) : t('o_all')}</h1>
    <VenueBar x={x} on={some} all={`/manage${along(x, 'view', 'date')}`} to={(s) => `/manage/${s}${along(x, 'view', 'date')}`} />{inside}</C.Page>
}
export async function deskPage(db: Db, user: User, c: Ctx, venues: Venue[], one: Venue | undefined, base: string) {
  const x = c.get('x'), q = c.req.query(), glances = await Promise.all(venues.map((v) => O.glance(db, user, v))), running = venues.filter((_, i) => glances[i]!.courts.length)
  if (one && !running.length) return c.html(<Frame x={x} v={one} on="desk" page=""><Todo x={x} v={one} courts={0} /></Frame>)
  const loaded = running.length ? await loadCalendar(db, user, x, running, q) : undefined
  const sites = await Promise.all(venues.map(async (v, i): Promise<Site> => ({ v, g: glances[i]!, sheet: loaded?.sheets[running.indexOf(v)], close: await B.toClose(db, user, v), settled: await B.justSettled(db, user, v) })))
  // Coming from a customer's page. The number is looked up here, so it is never in the address.
  const known = one && Number(q.for) ? (await K.customer(db, user, one, Number(q.for))).person : undefined
  return c.html(<Desk x={x} one={one} sites={sites} courts={getCookie(c, 'open-courts') === '1'} cal={loaded && { ...loaded, k: { ...loaded.k, base }, pick: { ...loaded.pick, name: known?.name, phone: known?.phone ?? undefined } }} />)
}

export function registerCalendar(app: App, { db, cfg, me, id, form, go }: Kit) {
  const venue = (c: { req: { param: (k: 'slug') => string | undefined } }) => V.getVenue(db, c.req.param('slug') ?? '')
  app.get('/manage/:slug', async (c) => {
    const user = me(c), v = await venue(c)
    return deskPage(db, user, c, [v], v, cfg.baseUrl)
  })
  app.post('/manage/:slug/remind', async (c) => {
    const f = await form(c), v = await venue(c)
    await V.setReminders(db, me(c), v, { on: f.on ? f.on === '1' : undefined, hours: f.hours || undefined })
    return go(c, deskAt(f, v), 'saved')
  })
  /** One booking by itself. The calendar shows the same thing in a small panel. */
  app.get('/manage/:slug/bookings/:id{[0-9]+}', async (c) => {
    const user = me(c), v = await venue(c), x = c.get('x'), b = await B.getBooking(db, id(c))
    if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
    await V.requireStaff(db, user, v.id)
    const courts = await V.courts(db, v.id), [day] = await dayOf(db, courts, [b], v.tz)
    return c.html(<Frame x={x} v={v} on="desk" page="" way={{ to: `/manage/${v.slug}?date=${day}`, name: `${x.t('o_desk')}${x.comma}${C.fmtDay(day!, x.lang, v.tz, x.t)}`, title: x.t('nv_booking'), own: true }}><ul class="list panel"><Line x={x} v={v} b={b} date={day!} courts={courts} color={courtColors(courts, x.mine)(b.court_id)} shares={await venueShares(db, b)} parts={await B.payments(db, user, b)} shelf={await shelf(db, v.id)} teachers={x.practice ? [] : await Co.coaches(db, user, v)} offer={x.practice ? undefined : { ...await P.offers(db, b), plans: await P.plans(db, user, v) }} party={(await B.partyOf(db, b)).filter((k) => k.venue_id === v.id)} /></ul></Frame>)
  })
  app.get('/manage/:slug/bookings/:id{[0-9]+}/room', async (c) => {
    const user = me(c), v = await venue(c), b = await B.getBooking(db, id(c)), date = c.req.query('date') ?? ''
    if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
    if (!isDate(date)) throw new AppError('err_date')
    c.header('cache-control', 'no-store')
    return c.json(await roomOf(db, v, b, date, await B.daySheet(db, user, v, date)))
  })
  app.get('/manage/:slug/bookings/:id{[0-9]+}/price', async (c) => {
    const user = me(c), v = await venue(c), b = await B.getBooking(db, id(c))
    if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
    await V.requireStaff(db, user, v.id); c.header('cache-control', 'no-store')
    return c.json(await priceOf(db, c.get('x'), v, b, c.req.query()))
  })
  /** The amount to type on the card machine, for one booking or a month of a weekly group. There is no connection to the machine, so a person says how it went. */
  app.get('/manage/:slug/card', async (c) => {
    const user = me(c), v = await venue(c), x = c.get('x'), { t } = x, q = c.req.query(), Hidden = ({ f }: { f: Record<string, string | undefined> }) => <>{Object.entries({ ...f, by: 'card', typed: '1' }).map(([k, n]) => n && <input type="hidden" name={k} value={n} />)}</>
    await V.requireStaff(db, user, v.id)
    let minor: number, who: string, to: string, back: string, f: Record<string, string | undefined>
    if (q.series) {
      const r = (await R.regulars(db, user, v)).find((k) => k.series === q.series), o = r?.owed.find((k) => k.month === q.month)
      if (!r || o?.minor !== Number(q.seen)) throw new AppError('err_sum_moved', 409)
      minor = o.minor; who = `${r.name}${x.comma}${fmtMonth(o.month, x.lang)}`; to = `/manage/${v.slug}/regulars`; back = `${deskOf(q.back, v)}?view=weekly`; f = { back: q.back, action: 'pay', series: q.series, month: q.month, seen: q.seen }
    } else if (q.owed) {
      // From the Money page: all somebody owes, for one game or several.
      const o = await openSum(db, v, q.owed.split(',').map(Number).filter(Number.isSafeInteger))
      if (!o.rows.length || o.sum !== Number(q.seen)) throw new AppError('err_sum_moved', 409)
      minor = o.sum; who = o.rows[0]!.name; to = `/manage/${v.slug}/owed`; back = moneyAt({ month: q.month, venue: q.venue }); f = { ids: q.owed, seen: q.seen, month: q.month, venue: q.venue }
    } else {
      const b = await B.getBooking(db, Number(q.booking) || 0)
      if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
      minor = parseMoney(q.amount ?? '', v.currency); B.checkPay(b, minor, q.seen ? Number(q.seen) : undefined)
      who = `${b.customer_name}${x.comma}${b.court}${x.comma}${C.fmtDay(b.starts, x.lang, v.tz, t)} ${C.fmtTime(b.starts, x.lang, v.tz)}`; to = `/manage/${v.slug}/bookings/${b.id}`; back = q.stay ? to : deskAt(q, v)
      f = { action: 'paid', amount: q.amount, share: q.share, seen: q.seen, date: q.date, back: q.back, stay: q.stay }
    }
    return c.html(<Frame x={x} v={v} on="desk" page=""><section class="panel cardstep" data-cardstep><h2 id="cd-t"><C.Icon name="card" />{t('cd_title')}</h2><p class="sum num">{C.money(x.lang, minor, v.currency)}</p><p class="num">{who}</p><p class="soft small">{t('cd_text')}</p>
      <div class="row"><form method="post" action={to}><Hidden f={f} /><button class="btn">{t('cd_yes')}</button></form><a class="btn quiet" href={back} data-shut>{t('cd_no')}</a></div></section></Frame>)
  })
  app.post('/manage/:slug/courts/:id{[0-9]+}/stop', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c), mode = f.mode === 'closed' ? 'closed' : 'full'
    const n = await S.stopCourt(db, user, v, { court_id: id(c), day: f.date ?? '', mode, seen: (f.seen ?? '').split(',').map(Number) })
    return go(c, deskAt(f, v), mode === 'full' ? 'ct_full_done' : n ? 'ct_close_done_n' : 'ct_close_done', { n })
  })
  app.post('/manage/:slug/courts/:id{[0-9]+}/open', async (c) => { const f = await form(c), v = await venue(c); await S.openCourt(db, me(c), v, { court_id: id(c), day: f.date ?? '', all: f.all === '1' }); return go(c, deskAt(f, v), 'ct_open_done') })
  /** Which court is closed, and when. Closed hours can lie outside what the calendar shows. */
  const said = async (x: C.Ctx, id: number, v: Venue) => { const b = await db.one<{ court: string; starts: Date; ends: Date }>(`select c.name court, lower(b.during) starts, upper(b.during) ends from bookings b join courts c on c.id=b.court_id where b.id=$1`, [id]); return { c: b!.court, d: C.fmtDay(b!.starts, x.lang, v.tz, x.t), s: C.fmtSpan(b!.starts, b!.ends, x.lang, v.tz) } }
  const add = async (c: Ctx, user: User, f: Record<string, string | undefined>, v: Venue, to: string) => {
    // A whole day closes the courts for new bookings and leaves the ones that are there, so nobody is cancelled by it.
    if (f.block && f.whole) {
      const list = [...new Set([Number(f.court), ...await alsoIn(c)])], own = await V.courts(db, v.id)
      if (!list.every((n) => own.some((o) => o.id === n))) throw new AppError('err_not_found', 404)
      for (const court_id of list) await S.stopCourt(db, user, v, { court_id, day: f.date ?? '', mode: 'full' })
      return go(c, `${to}&new=day`, 'ad_whole_done', { c: own.filter((o) => list.includes(o.id)).map((o) => o.name).join(c.get('x').comma), d: C.fmtDay(f.date!, c.get('x').lang, v.tz) })
    }
    // Closing has two times, so nobody has to work out how long it takes. The same or an earlier one is on the next day.
    const starts = parseTime(f.time ?? ''), minutes = f.block && f.until ? (parseTime(f.until) - starts + 1440) % 1440 || 1440 : Number(f.minutes)
    const r = await B.addByVenue(db, user, v, { court_id: Number(f.court), also: await alsoIn(c), date: f.date ?? '', start_min: starts, minutes, block: !!f.block, name: f.block ? f.why ?? f.name : f.name?.trim() || (Number(f.weeks || 1) > 1 ? '' : B.NO_NAME), phone: f.block ? undefined : f.phone, note: f.note, price_minor: f.price ? parseMoney(f.price, v.currency) : undefined, weeks: Number(f.weeks || 1), coach: f.block ? undefined : Number(f.coach) || undefined }).catch((e) => { throw f.block && e instanceof AppError && e.key === 'err_taken' ? new AppError('err_block_taken', 409) : e })
    // The calendar goes to that day and shows the first one, so the result is in sight.
    to += `&new=${r.ids[0]}`
    return r.clashes.length ? go(c, to, 'clashes', { d: r.clashes.join(', ') }) : r.booked.length > 1 ? go(c, to, 'added_n', { n: r.booked.length }) : r.ids.length > 1 ? go(c, to, f.block ? 'ad_blocked_n' : 'added_courts', { n: r.ids.length }) : f.block ? go(c, to, 'ad_blocked', await said(c.get('x'), r.ids[0]!, v)) : go(c, to, 'added')
  }
  /** The price in the box that adds a booking, while the time is being chosen. */
  app.get('/manage/:slug/cost', async (c) => {
    const user = me(c), x = c.get('x'), q = c.req.query(), ids = (q.courts ?? '').split(',').map(Number), own = [await venue(c), ...x.mine]
    for (const v of own) {
      if (!(await V.courts(db, v.id)).some((o) => o.id === ids[0])) continue
      await V.requireStaff(db, user, v.id)
      return c.json(await costOf(db, x, v, q, ids))
    }
    throw new AppError('err_not_found', 404)
  })
  app.post('/manage/:slug/add', async (c) => { const user = me(c), f = await form(c), v = await venue(c); return add(c, user, f, v, `/manage/${v.slug}?date=${f.date}`) })
  // From the calendar with every venue on it. The court says which one.
  app.post('/manage/add', async (c) => {
    const user = me(c), f = await form(c), courts = await Promise.all(c.get('x').mine.map(async (v) => ({ v, own: await V.courts(db, v.id) }))), at = courts.find((k) => k.own.some((o) => o.id === Number(f.court)))
    if (!at) throw new AppError('err_not_found', 404)
    return add(c, user, f, at.v, `${deskOf(f.back ?? 'home', at.v)}?date=${f.date}`)
  })
  app.post('/manage/:slug/bookings/:id', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c), bid = id(c), to = f.back === 'alerts' ? '/alerts' : f.stay ? `/manage/${v.slug}/bookings/${bid}` : deskAt(f, v)
    if (f.action === 'refund') await B.addPayment(db, user, bid, -parseMoney(f.amount ?? '', v.currency), f.by ?? '')
    else if (f.action === 'paid_all') {
      const b = await B.getBooking(db, bid)
      if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
      await settle(db, user, v, (await B.partyOf(db, b)).map((k) => k.id), f.by ?? '', Number(f.seen)); return go(c, to, 'pt_done')
    }
    else if (f.action === 'reopen_all') {
      const b = await B.getBooking(db, bid)
      if (!b || b.venue_id !== v.id || b.kind !== 'block') throw new AppError('err_not_found', 404)
      const all = (await B.partyOf(db, b)).filter(isShut)
      for (const k of all) await B.updateByVenue(db, user, k.id, 'cancel')
      return go(c, to, 'reopen_done', { n: all.length })
    }
    else if (f.action === 'share') { const k = await B.getBooking(db, bid); if (!k || k.venue_id !== v.id) throw new AppError('err_not_found', 404); await markShare(db, user, bid, Number(f.share) || 0, f.state ?? ''); return go(c, to, (await B.getBooking(db, bid))!.pool!.done ? 'pl_ok' : 'pl_marked') }
    else if (f.action === 'price') { await B.lowerPrice(db, user, bid, parseMoney(f.amount ?? '', v.currency)); return go(c, to, 'd_price_done') }
    else if (f.action === 'undo') { await B.undoSettle(db, user, bid, Number(f.part) || undefined); return go(c, to, 'cl_undone') }
    else if (f.action === 'phone') { await B.addPhone(db, user, bid, f.phone ?? ''); return go(c, to, 'num_done') }
    else if (f.action === 'deposit') await B.askDeposit(db, user, bid, parseMoney(f.amount ?? '', v.currency))
    else if (f.action === 'move') { await B.moveBooking(db, user, bid, { court_id: Number(f.court) || 0, date: f.date ?? '', start_min: parseTime(f.time ?? ''), minutes: Number(f.minutes), price_minor: f.amount ? parseMoney(f.amount, v.currency) : undefined }); return go(c, to.includes('?date=') ? `${to}&new=${bid}` : to, 'mv_done') }
    else if (f.action === 'edit') {
      const b = await B.getBooking(db, bid)
      if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
      B.checkState(b, f.was)
      const words = B.newDetails(b, v, f)
      if (f.date) { const price = f.amount?.trim() ? parseMoney(f.amount, v.currency) : undefined; await B.moveBooking(db, user, bid, { court_id: Number(f.court) || 0, date: f.date, start_min: parseTime(f.time ?? ''), minutes: Number(f.minutes), price_minor: price, was: f.was }) }
      await B.saveDetails(db, user, bid, words)
      if (f.coach) await Co.changeCoach(db, user, bid, Number(f.coach) || null)
      // A booking that went to another day takes the calendar with it.
      const now = (await B.getBooking(db, bid))!, moved = +now.starts !== +b.starts || +now.ends !== +b.ends || now.court_id !== b.court_id, day = moved ? (await dayOf(db, await V.courts(db, v.id), [now], v.tz))[0] : undefined
      const goes = day && !f.stay && f.back !== 'alerts' ? deskAt({ ...f, date: day, back_date: day }, v) : to
      return go(c, moved && goes.includes('?date=') ? `${goes}&new=${bid}` : goes, moved ? 'mv_done' : 'saved')
    }
    else if (f.action === 'use_pass' || f.action === 'member' || f.action === 'sell') {
      const b = await B.getBooking(db, bid)
      if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
      if (f.action === 'use_pass') await P.usePass(db, user, bid, Number(f.pass) || 0); else if (f.action === 'member') await P.toMemberPrice(db, user, bid); else await P.sell(db, user, v, { plan: Number(f.plan) || 0, name: f.name, phone: f.phone, method: f.by ?? '', booking: bid })
      return go(c, to, f.action === 'use_pass' ? 'pk_done_used' : f.action === 'member' ? 'pk_done_member' : 'pk_done_sold', { n: f.name ?? '' })
    }
    else if (f.action === 'items' || f.action === 'given' || f.action === 'not_given') {
      const b = await B.getBooking(db, bid)
      if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
      if (f.action === 'items') await orderFor(db, user, bid, await wantsIn(c)); else await handOver(db, user, bid, f.action === 'given')
      return go(c, to, f.action === 'items' ? 'sh_done_put' : f.action === 'given' ? 'sh_done_give' : 'cl_undone')
    }
    else if (f.action === 'split') { const n = Number(western(f.people || f.many || '')); await B.splitBooking(db, user, bid, n, f.seen ? Number(f.seen) : undefined); return go(c, to, n > 1 ? 'done_split' : 'done_split0', { n }) }
    else if (f.action === 'paid') {
      if (f.who || f.tel) { const k = await B.getBooking(db, bid); if (!k || k.venue_id !== v.id) throw new AppError('err_not_found', 404); await B.nameIt(db, user, k, v, { name: f.who, phone: f.tel }) }
      // Who pays now comes with the amount that stood on the button: exactly that is written down. A typed amount is one person's part.
      const [who, shown] = f.pick && !f.amount?.trim() ? f.pick.split(':') : [], amount = shown ?? f.amount ?? '', share = f.pick ? who ?? '1' : f.share
      const minor = parseMoney(amount, v.currency), seen = f.seen ? Number(f.seen) : undefined
      if (f.by === 'card' && !f.typed) {
        const b = await B.getBooking(db, bid)
        if (!b || b.venue_id !== v.id) throw new AppError('err_not_found', 404)
        await V.requireStaff(db, user, v.id); B.checkPay(b, minor, seen)
        const next = cardStep(v.slug, { booking: String(bid), amount, share, seen: f.seen, date: f.date, back: f.back, stay: f.stay })
        return c.redirect(next, 303)
      }
      await B.addPayment(db, user, bid, minor, f.by ?? '', { share: Number(share) > 0, people: Number(share) || 1, seen })
    }
    else if (B.ACTIONS.includes(f.action as B.Action)) await B.updateByVenue(db, user, bid, f.action as B.Action)
    else throw new AppError('err_input')
    const off = f.action === 'cancel' ? await B.getBooking(db, bid) : undefined
    return go(c, to, `done_${f.action}`, off ? untold(off, `/manage/${v.slug}/bookings/${bid}`) : undefined)
  })
}
