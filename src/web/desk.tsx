/** The screen on the counter of a venue, how a device is connected to it, and its part of Settings. What a desk may do is decided in core/desk.ts. */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { renderSVG } from 'uqr'
import { AppError, DAY, addDays, at, hhmm, isDate, localTime, major, parseMoney, parseTime, today, western, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import type { Share } from '../core/pools.ts'
import { CheckLink, PoolBox, venueShares, waits } from './pool.tsx'
import * as D from '../core/desk.ts'
import { device } from '../core/feedback.ts'
import { dayOf } from '../core/rules.ts'
import * as V from '../core/venues.ts'
import type { Child } from 'hono/jsx'
import type { App, Ctx, Kit } from './app.tsx'
import { CourtTag, Mark, courtColors } from './court.tsx'
import { nested } from '../core/venues.ts'
import { columnsOf } from './columns.tsx'
import { Contact, sayLink, tellLink } from './link.tsx'
import { AlsoCourts, CourtSelect, alsoIn } from './pick.tsx'
import { unit } from './prices.tsx'
import * as C from './ui.tsx'
import { askCashier, settingUrl } from './setup.tsx'
import { Till, Together } from './till.tsx'
import { CoachSelect } from './coaches.tsx'
import type { Offer } from './packages.tsx'
import type { Item } from '../core/shop.ts'
import { ToHand, VenueItems, wantsIn } from './shop.tsx'
import { CardAt, Strip, says } from './loyalty.tsx'
import * as L from '../core/loyalty.ts'
import { CashCount, Counted, resultOf } from './count.tsx'
import { Logo } from './venuebar.tsx'
import { Calendar, EditBox, MoveBox, PriceForm, VIEWS, costOf, priceOf, roomOf, canMove, untold, firstFree, monthDays, startOf, type CalView } from './calendar.tsx'

type Booking = B.Booking
type Day = Awaited<ReturnType<typeof D.deskDay>>
interface Asked { court?: number; time?: string; add?: boolean }

/** The address to open on the counter. The secret stands after the #, which browsers keep to themselves: it reaches no server, no log and no other site. */
export const deskUrl = (base: string, token: string) => `${base}/desk/connect#${token}`
/** How many lines of what to do stand on the screen before the rest is folded away. Requests always do. */
const LINES = 6

// ---- Settings, for the managers ----

/** Where the forms of Settings come back to. */
const HOME = (slug: string) => `/manage/${slug}/setup?open=desk#desk`
/** How it is now, in a few words, for the row that opens it. */
export const deskValue = (x: C.Ctx, s: D.DeskState) => { const n = s.devices.length; return n === 1 ? x.t('dk_on1') : n ? x.t('dk_on', { n }) : x.t(s.link ? 'dk_on0' : s.old ? 'dk_old' : 'dk_off') }
/** Everything about the front desk of a venue: its link, its PIN and the devices that are connected. */
export const DeskSettings = ({ x, v, base, desk, phones }: { x: C.Ctx; v: V.Venue; base: string; desk: D.DeskState; /** Cashiers whose own phone is connected. */ phones: number }) => {
  const { t } = x, { link, devices } = desk, to = `/manage/${v.slug}/desk`
  const Make = ({ again }: { again?: boolean }) => <form class="f dk-make" method="post" action={to} data-new>{again && <p class="soft hint">{t('dk_new_s')}</p>}
    <div class="dk-ask"><label for="dk-ask"><b>{t('dk_ask_pin')}</b><small class="soft hint">{t('dk_ask_s')}</small></label><input class="sw" id="dk-ask" type="checkbox" role="switch" name="ask" value="1" checked /></div>
    <label class="dk-pin">{t('dk_your_pin')}<input name="pin" inputmode="numeric" autocomplete="off" pattern="[0-9٠-٩]{4,6}" maxlength={6} dir="ltr" /></label>{again ? <div class="row"><button class="btn">{t('dk_make')}</button><C.Shut label={t('cancel')} sm={false} /></div> : <button class="btn">{t('dk_make')}</button>}</form>
  return <div class="dk-set"><p class="soft hint">{t('dk_what')} <a href={settingUrl(v.slug, 'people')}>{t('ca_go')}</a></p>
    {!link ? <>{desk.old && <p class="note">{t('dk_old_s')}</p>}<Make /></> : link.stopped ? <><p class="note">{t('dk_dead')}</p><Make /></> : <>
      <div class="dk-link"><div class="stack"><h4>{t('dk_1')}</h4><p class="soft hint">{t('dk_1s')}</p>
        <div class="copy" data-copy><input readonly dir="ltr" aria-label={t('dk_1')} value={deskUrl(base, link.token)} /><button type="button" class="btn js" hidden data-done={t('bl_copied')}>{t('bl_copy')}</button></div>
        <p class={link.pin ? 'soft hint' : 'note'}>{t(link.pin ? 'dk_with' : 'dk_without')}</p>{base.startsWith('http:') && <p class="soft hint">{t('bl_local')}</p>}</div>
        <div class="qr" role="img" aria-label={t('ch_qr')} dangerouslySetInnerHTML={{ __html: renderSVG(deskUrl(base, link.token), { border: 2 }) }}></div></div></>}
    {(link || devices.length > 0) && <div class="stack dk-devs"><div class="row between"><h4>{t('dk_devices')}</h4>{devices.length > 1 && <C.Post to={`${to}/disconnect`} label={t('dk_cut_all')} cls="bad sm" />}</div>
      {devices.length ? <ul class="list">{devices.map((d) => <li><span><b>{d.name}</b><small class="soft num">{t('dk_seen', { w: `${C.fmtDay(d.seen_at, x.lang, v.tz, t)} ${C.fmtTime(d.seen_at, x.lang, v.tz)}` })}</small></span><C.Post to={`${to}/disconnect`} label={t('dk_cut')} fields={{ device: d.id }} /></li>)}</ul> : <p class="soft">{t('dk_none')}</p>}</div>}
    {(link || desk.old) && <div class="dk-more">{link && !link.stopped && <details class="sure"><summary class="btn quiet">{t('dk_new')}</summary><Make again /></details>}<C.Post to={`${to}/off`} label={t('dk_stop')} cls="bad" /></div>}
    {phones > 0 && <p class="soft hint">{t('dk_phones', { n: phones })} <a href={settingUrl(v.slug, 'people')}>{t('dk_phones_go')}</a></p>}
  </div>
}

// ---- The screen ----

/** What a booking still owes, the word under the amount. */
const State = ({ x, b }: { x: C.Ctx; b: Booking }) => { const left = B.leftOf(b); return <span class="num dk-st">{b.status === 'pending' ? <span class="wait">{waits(x, b)}</span> : b.status === 'no_show' ? <span class="bad">{x.t('cl_absent')}</span> : !b.price_minor ? <span class="soft">{x.t('p_free')}</span> : left ? <><b class="wait">{C.money(x.lang, left, b.currency)}</b><small class="soft">{x.t(b.paid_minor > 0 ? 'dk_rest' : 'dk_due')}</small></> : <span class="ok">{x.t('dk_paid')}</span>}</span> }
const isOwed = (b: Booking) => b.kind === 'booking' && ['confirmed', 'completed'].includes(b.status) && B.leftOf(b) > 0
/** The one thing to do for a booking now: the money when they are here, on the court or done, then the items they paid for, before that their arrival, from an hour ahead. */
const stepOf = (b: Booking, here: boolean) => { const now = Date.now(); return isOwed(b) && (here || +b.starts <= now) ? 'pay' : (here || +b.starts <= now) && +b.ends > now && b.status === 'confirmed' && b.items?.length && !b.items_given_at ? 'give' : b.kind === 'booking' && b.status === 'confirmed' && !here && +b.starts - now < D.ARRIVE * 60_000 && +b.ends > now ? 'here' : undefined }

/** This device stops being a front desk. */
const Bye = ({ t, d }: { t: C.Ctx['t']; d: D.Desk }) => <details class="sure dk-bye"><summary><C.Icon name="plug" />{d.locked ? t('dk_leave') : t('dk_this', { n: d.name })}</summary><div class="stack"><p>{t(d.own ? 'ca_leave_s' : 'dk_leave_s')}</p><div class="row"><C.Post to="/desk/leave" label={t('dk_leave')} cls="bad sm" /><C.Shut label={t('sure_no')} /></div></div></details>
/** Who is at a shared counter, and how a colleague takes over: with their own PIN. */
const Take = ({ x, d, names, left, demo }: { x: C.Ctx; d: D.Desk; names: { id: number; name: string }[]; left?: string; /** The demo says what the PINs of its people are. */ demo?: boolean }) => {
  const { t } = x, others = names.filter((n) => n.name !== d.person)
  return <><h2>{d.person || t('dk_person')}</h2>{d.person && <><p class="soft">{t('ro_named')}</p><C.Post to="/desk/lock" label={t('dk_lock')} cls="full" /></>}
    {others.length > 0 ? <form class="f dk-take" method="post" action="/desk/person">{d.person && <h3>{t('dk_over')}</h3>}<fieldset><legend class="sr">{t('dk_person')}</legend><div class="pick">{others.map((n, i) => <label><input type="radio" name="cashier" value={n.id} checked={others.length === 1 || undefined} required /><span>{n.name}</span></label>)}</div></fieldset>
      <label>{t('dk_mypin')}<input class="dk-digits" name="pin" data-full="4" type="password" inputmode="numeric" autocomplete="off" maxlength={6} dir="ltr" required /></label><button class={d.person ? 'btn quiet full' : 'btn full'}>{t('dk_start')}</button><p class="soft small">{demo ? t('dk_pin_demo', { p: Object.entries(D.DEMO_PINS).map((k) => k.join(' ')).join(x.comma) }) : t('dk_pin_ask')}</p></form> : !names.length && <p class="soft">{t(d.locked ? 'dk_none_left' : 'dk_noone')}</p>}
    {left && <div class="stack tight"><p class="soft small">{t('ro_left', { n: `\u2068${left}\u2069` })}</p><C.Post to="/logout" label={t('ro_out', { n: `\u2068${left}\u2069` })} cls="quiet full" fields={{ back: 'desk' }} /></div>}</>
}
const Screen = ({ x, d, demo, till, roles, left, handover, places, day, cal, now, waiting, here, found, scan, q, counted, names, teachers, scans, pick: asked }: { /** The venue has loyalty cards. */ scans: boolean; /** The loyalty card that was scanned, or none of this venue. */ scan?: { card?: L.Card; look: L.Look }; /** Who can teach the booking that is added. */ teachers: Parameters<typeof CoachSelect>[0]['list']; /** On somebody's own device: what else they can do here. A shared one never leads to anybody's other pages. */ roles?: C.Ctx; demo?: boolean; /** What the drawer should hold. */ till: Awaited<ReturnType<typeof D.deskCash>>; /** Another account that is signed in on a shared device, and has nothing to do with this venue. */ left?: string; /** This is the counter that others share, and the account is only here for now. */ handover: boolean; /** Every venue whose front desk this account opens, with the requests that wait there. */ places: { v: D.Counter; n: number }[]; /** The venue's cashiers, to choose from on a shared device. */ names: { id: number; name: string }[]; /** The calendar as it was asked for. */ cal: CalView; /** Who has arrived. */ here: Set<number>; /** Bookings by the name or number they typed. */ found?: Booking[]; q: string; counted?: Awaited<ReturnType<typeof D.deskCounted>>; x: C.Ctx; d: D.Desk; day: Day; /** Today, whatever day is open. */ now: Day; waiting: Awaited<ReturnType<typeof D.deskWaiting>>; pick: Asked }) => {
  const { t } = x, v = d.venue, { date, courts } = day, T = day.today, clock = new Date(), color = courtColors(courts), time = (w: Date) => C.fmtTime(w, x.lang, v.tz)
  const { requests, tell } = waiting, showing = date === now.date, all = [...now.early.filter((b) => b.ends > clock), ...now.bookings]
  // Who is here or about to come stands first, then who left without paying, the last one first.
  const todo = all.filter((b) => stepOf(b, here.has(b.id))).sort((p, q) => { const over = p.ends <= clock; return over !== q.ends <= clock ? (over ? 1 : -1) : over ? +q.ends - +p.ends : +p.starts - +q.starts }), next = all.filter((b) => b.kind === 'booking' && b.status === 'confirmed' && b.starts > clock).sort((p, q) => +p.starts - +q.starts)[0]
  const asks = requests.length + tell.length, room = Math.max(3, LINES - asks), shown = todo.length > room + 1 ? room : todo.length
  /** One line of a list. Its name opens the booking, like in the calendar. */
  const Line = ({ b, when }: { b: Booking; when?: string }) => <li class="dk-line" data-b={b.id} data-c={b.court_id} style={`--c:${color(b.court_id)}`}><a class="dk-open" data-peek href={`/desk/bookings/${b.id}`}><b class="num dk-at">{time(b.starts)}{when && <small>{when}</small>}</b><span class="dk-who"><b>{C.called(x, b)}</b><CourtTag c={{ name: b.court, sport: b.sport }} color={color(b.court_id)} /></span></a><State x={x} b={b} /></li>
  /** One line of what to do: who, when and where, and at its end what to press. */
  const Do = ({ b, day, note, children }: { b: Booking; /** It can be on another day. */ day?: boolean; note?: Child; children: Child }) => <li class="dk-line" data-b={b.id} data-c={b.court_id} {...(day ? shows(b) : {})} style={`--c:${color(b.court_id)}`}><a class="dk-open flat" data-peek href={`/desk/bookings/${b.id}`}><b><bdi>{C.called(x, b)}</bdi></b><span class="dk-sub"><span class="num">{day && `${C.fmtDay(b.starts, x.lang, v.tz, t)}${x.comma}`}{time(b.starts)}</span><CourtTag c={{ name: b.court, sport: b.sport }} color={color(b.court_id)} />{note}</span></a>{children}</li>
  const Game = ({ b }: { b: Booking }) => {
    const is = here.has(b.id), left = Math.ceil((+b.ends - +clock) / 60_000), on = b.starts <= clock && left > 0
    return <Do b={b} note={<>{on && !is && <span class="wait">{t('dk_late')}</span>}{is && b.starts > clock && <span class="ok">{t('dk_here')}</span>}{on && left <= 15 && <span class="wait num">{t('dk_left_min', { n: left })}</span>}<ToHand x={x} b={b} /></>}>
      {stepOf(b, is) === 'give' ? <C.Post to={`/desk/bookings/${b.id}`} label={t('sh_give')} cls="quiet sm" fields={{ action: 'given', date }} /> : stepOf(b, is) === 'pay' ? <a class="btn quiet sm num" data-peek href={`/desk/bookings/${b.id}`}>{t('dk_take', { p: C.money(x.lang, B.leftOf(b), b.currency) })}</a> : <C.Post to={`/desk/bookings/${b.id}`} label={t('dk_checkin')} cls="quiet sm" fields={{ action: 'here', date }} />}</Do>
  }
  // Right now, court by court. It stands under the name of the court, over its evening.
  const min0 = +at(now.date, 0, v.tz), nowMin = (+clock - min0) / 60_000, slot = Math.floor(nowMin / 30) * 30, busy = [...now.early, ...now.bookings].sort((p, r) => +p.starts - +r.starts), hour = (m: number) => { const w = new Date(min0 + m * 60_000); return m % 60 ? time(w) : C.fmtHour(w, x.lang, v.tz) }
  type Court = Day['courts'][number]
  const taken = (c: Court) => busy.filter((b) => B.uses(c, b.court_id) && b.ends > clock).map((b) => ({ from: (+b.starts - min0) / 60_000, to: (+b.ends - min0) / 60_000 })), isOpen = (c: Court) => !c.off && nowMin >= c.open_min && nowMin < c.close_min
  const free = (c: Court) => { const next = taken(c)[0]; return showing && isOpen(c) && !(next && next.from <= nowMin) ? Math.min(c.close_min, next?.from ?? Infinity) : undefined }
  const Now = ({ c }: { c: Court }) => {
    if (!showing) return null
    const until = free(c), n = Math.min(60, Math.floor(((until ?? 0) - slot) / 30) * 30)
    if (until !== undefined) return n > 0 ? <a class="dk-now" data-add data-c={c.id} data-d={now.date} data-m={slot} data-n={n} href={`?date=${now.date}&court=${c.id}&time=${hhmm(slot % 1440)}&add=1#add`} aria-label={`${t('dk_book')}: ${c.name}${x.comma}${t('dk_free', { w: hour(until) })}`}><b class="btn quiet sm">{t('dk_book')}</b><span class="num ok"><i class="wide">{t('dk_free', { w: hour(until) })}</i><i class="slim">{t('dk_to', { w: hour(until) })}</i></span></a> : <span class="dk-now num ok">{t('dk_free', { w: hour(until) })}</span>
    const list = taken(c), left = list[0] && list[0].from <= nowMin ? Math.ceil(list[0].to - nowMin) : 0
    if (!isOpen(c) && !left) return <span class="dk-now num">{!c.off && nowMin < c.open_min ? t('dk_opens', { w: hour(c.open_min) }) : t('closed')}</span>
    // The first half hour that nobody has, after whoever is on it now.
    let from = nowMin; for (const o of list) if (o.from < from + 30) from = Math.max(from, o.to)
    return left && left <= 15 ? <span class="dk-now num wait">{t('dk_left_min', { n: left })}</span> : <span class="dk-now num">{from + 30 <= c.close_min ? t('dk_from', { w: hour(from) }) : t('dk_full')}</span>
  }
  const shows = (b: Booking) => { const w = today(v.tz, b.starts); return w >= day.min && w <= day.max ? { 'data-day': w } : {} }
  const adding = !!(asked.add || asked.court)
  /** The first time that is free, with its court, unless somebody pressed a time. */
  const pick = asked.time ? asked : { ...asked, ...firstFree(day, date, v.tz, asked.court) }
  const cur = { c: unit(x, v.currency).name }, cash = (n: number) => C.money(x.lang, n, v.currency), verdict = (n: number) => n === 0 ? t('cc_ok') : t(n < 0 ? 'cc_short' : 'cc_over', { p: cash(Math.abs(n)) })
  // On a phone the screen has two halves, and the bar at the bottom goes from one to the other. The language and the look stand with the person's name there.
  const here2 = new URL(x.url), turn = (k: string, n: string) => { const u = new URL(here2); u.searchParams.set(k, n); return u.pathname + u.search }, other = x.lang === 'ar' ? 'en' : 'ar'
  /** The other venues of whoever is here. On a computer they stand in the bar on top, on a phone under the venue's name. */
  const Places = ({ name }: { name: string }) => places.length > 1 ? <form class={`chips dk-places${name === 'places' ? ' onphone' : ''}`} method="post" action="/desk/open" aria-label={t('ro_which')} data-live={name}>{places.map(({ v: p, n }) => <button name="venue" value={p.slug} aria-pressed={p.slug === v.slug ? 'true' : 'false'}><span>{C.venueName(x, p)}</span>{n > 0 && <b class="num" title={t('requests')}>{n}</b>}</button>)}</form> : null
  const bar = {
    start: <><small class="env who">{t('dk_name')}</small>{places.length > 1 ? <><h1 class="sr">{C.venueName(x, v)}</h1><Places name="places-top" /></> : <div class="dk-home"><Logo x={x} v={v} /><h1>{C.venueName(x, v)}</h1></div>}</>,
    end: <button type="button" class="tool dk-cash" popovertarget="drawer" title={t('dk_count')}><C.Icon name="cash" /><span>{t('dk_count')}</span></button>,
    me: <button type="button" class="tool rolesw dk-me" popovertarget="who"><C.Icon name="me" /><span>{d.person || t('dk_name')}</span><C.Icon name="down" /></button>,
  }
  return <C.Page x={x} title={`${C.venueName(x, v)}${x.comma}${t('dk_name')}`} lean bar={bar}>
    <header class="dk-top onphone"><Logo x={x} v={v} /><div><h1>{C.venueName(x, v)}</h1><p class="soft">{t('dk_name')}</p></div>
      <div class="dk-shift"><button type="button" class="btn quiet" popovertarget="who"><C.Icon name="me" /><span>{d.person || t('dk_name')}</span>{roles && <C.Icon name="down" />}</button><button type="button" class="btn quiet" popovertarget="drawer"><C.Icon name="cash" />{t('dk_count')}</button></div></header>
    <div class="pop stack" id="who" popover="auto">{d.own ? <><h2>{d.person}</h2>{roles && <C.RoleRows x={roles} here="desk" />}<p class="soft">{t(d.user === null ? 'ca_own' : 'ro_named')}</p>{handover && <div class="stack tight"><C.Post to="/logout" label={t('ro_hand')} cls="full" fields={{ back: 'desk' }} /><p class="soft small">{t('ro_hand_s', { n: `\u2068${d.person}\u2069` })}</p></div>}</> : <><Take x={x} d={d} names={names} left={left} demo={demo} /></>}<div class="sheetrows onphone"><a href={turn('look', x.dark ? 'light' : 'dark')} rel="nofollow"><C.Icon name={x.dark ? 'sun' : 'moon'} /><span>{t(x.dark ? 'look_light' : 'look_dark')}</span></a><C.LangRow x={x} href={turn('lang', other)} /></div></div>
    <Places name="places" />
    <nav class="nav tabs dk-tabs" aria-label={t('nv_main')} data-live="dktabs"><button type="button" data-half="now"><i class="has"><C.Icon name="check" />{asks + todo.length > 0 && <b class="num">{asks + todo.length}</b>}</i><span>{t('dk_tab_now')}</span></button><button type="button" data-half="cal"><C.Icon name="desk" /><span>{t('dk_tab_cal')}</span></button><a class="plusone" data-add href="?add=1#add" aria-label={t('d_booking')}><i><C.Icon name="plus" /></i></a><button type="button" popovertarget="drawer"><C.Icon name="cash" /><span>{t('dk_count')}</span></button></nav>
    <div class="pop stack" id="drawer" popover="auto"><h2>{t('dk_count')}</h2>{counted ? <Counted x={x} v={v} to="/desk/count" k={counted} /> : <CashCount x={x} v={v} to="/desk/count" till={till} />}</div>
    <div class="dk" data-desk>
      <div class="dk-side">
        <form class="dk-find" method="get" action="/desk" role="search"><input type="search" name="q" value={q} maxlength={60} dir="auto" autocomplete="off" placeholder={t('dk_find_s')} aria-label={t('dk_find')} /><button aria-label={t('search_btn')}><C.Icon name="search" /></button></form>{scans && <><button type="button" class="btn quiet dk-scan" popovertarget="scan" data-scan hidden><C.Icon name="scan" />{t('ly_scan')}</button><div class="pop stack" id="scan" popover="auto" data-none={t('ly_nocam')}><h2>{t('ly_scan')}</h2><video playsinline muted></video><p role="status">{t('ly_aim')}</p></div><script src="/scan.js" type="module"></script></>}
        {found && <section class="panel dk-box" id="found" style={scan?.card && `--ly:${L.LOOKS[scan.look]}`}><div class="row between"><h2>{scan ? t('ly_title') : t('dk_found', { q })}</h2><a class="btn quiet sm" data-soft href="/desk">{t('rm_hide')}</a></div>{scan?.card && <div class="ly-seen"><p><b><bdi>{scan.card.customer_name}</bdi></b><b class={`num${scan.card.free.length ? ' ok' : ''}`}>{says(x, scan.card)}</b></p><Strip goal={scan.card.goal} played={scan.card.played} ready={scan.card.free.length > 0}  label={says(x, scan.card)} rtl={x.lang === 'ar'} /></div>}{found.length ? <ul>{found.map((b) => <Line b={b} when={C.fmtDay(b.starts, x.lang, v.tz, t)} />)}</ul> : <p class="soft">{t(!scan ? 'dk_found0' : scan.card ? 'ly_nobook' : 'ly_unknown')}</p>}</section>}
        <section class="panel dk-box"><h2>{t('dk_todo')}</h2>
          <ul data-live="ask" id="confirm">{requests.map((b) => <Do b={b} day>{b.pool ? <CheckLink x={x} b={b} to={`/desk/bookings/${b.id}`} /> : <div class="row"><C.Post to={`/desk/bookings/${b.id}`} label={t('accept')} cls="quiet sm" fields={{ action: 'accept', date }} /><C.Post to={`/desk/bookings/${b.id}`} label={t('decline')} cls="bad sm" fields={{ action: 'decline', date }} /></div>}</Do>)}
            {tell.map((b) => <Do b={b} day note={<span>{t(b.tell === 'yes' ? 's_confirmed' : b.tell === 'no' ? 's_declined' : b.tell === 'moved' ? 'mv_moved' : 's_cancelled')}</span>}><form method="post" action={`/desk/bookings/${b.id}/tell`} target="_blank"><button class="btn quiet sm say" title={t('say_opens')}><C.Icon name="chat" />{t('whatsapp')}</button></form></Do>)}</ul>
          <ul data-live="next">{todo.slice(0, shown).map((b) => <Game b={b} />)}{todo.length > shown && <li><details class="dk-rest"><summary>{t('dk_more', { n: todo.length - shown })}</summary><ul>{todo.slice(shown).map((b) => <Game b={b} />)}</ul></details></li>}
            {!todo.length && !asks && <><li class="soft dk-none">{t(next ? 'dk_next' : 'dk_todo0')}</li>{next && <Do b={next}><State x={x} b={next} /></Do>}</>}</ul></section>
        {showing && <section class="panel dk-box dk-courts onphone"><h2>{t('dk_courts')}</h2><ul data-live="courtsnow">{courts.map((c) => <li><CourtTag c={c} color={color(c.id)} /><Now c={c} /></li>)}</ul></section>}
      </div>

      <Calendar k={{ ...cal, desk: { min: day.min, max: day.max, today: T, line: (b) => <Line b={b} />, here, free, now: (c) => <Now c={c} /> } }} color={color} />
    </div>
    {d.user === null && <Bye t={t} d={d} />}

    <div class={adding ? 'panel adder stack' : 'pop adder'} id="add" data-still {...(adding ? { 'data-open': '' } : { popover: 'auto' as const })}><h3 class="sr">{t('d_booking')}</h3>
      <form class="f addbox" method="post" action="/desk/add">
        <details class="whenbox" open={!(asked.court && asked.time)}><summary><b data-when>{t('ad_when')}</b><span class="wb-end"><span class="dk-cost num" data-cost={'/desk/cost'} hidden><span class="sr">{t('dk_price')} </span><s></s><b></b></span><em class="wait">{t('ad_held')}</em><i>{t('ad_change')}</i></span></summary><div class="f f-more">
          <CourtSelect label={t('court')} courts={courts} color={color}>{nested(courts).map(({ c, depth }) => <option value={c.id} data-depth={depth || undefined} selected={c.id === pick.court}>{c.name}</option>)}</CourtSelect>
          <AlsoCourts x={x} venues={[v]} courts={courts} color={color} />
          <div class="cols"><C.DateInput x={x} value={date < T ? T : date} min={day.min} max={D.DESK_DAYS.ahead} /><C.TimeInput x={x} value={pick.time ?? (date === T ? localTime(new Date(Math.ceil(+clock / 1.8e6) * 1.8e6), v.tz) : '18:00')} /></div></div></details>
        <div class="lens" data-other={t('ad_other')} data-min={t('ed_minutes')} data-less={t('ed_shorter')} data-half={t('ed_halves')} data-more={t('ed_longer')}><C.LengthSelect x={x} value={60} options={[30, 60, 90, 120, 180, 240]} /></div>
        <div class="cols"><label><span>{t('customer')} <span class="soft">({t('optional')})</span></span><input name="name" maxlength={60} autocomplete="off" autofocus /></label><label><span>{t('phone')} <span class="soft">({t('optional')})</span></span><input name="phone" type="tel" dir="ltr" autocomplete="off" placeholder={t('optional')} /></label></div>
        <CoachSelect x={x} list={teachers} />
        <button class="btn full">{t('ad_do_book')}</button></form></div>
    <MoveBox x={x} />
  </C.Page>
}

/** One booking: who, when, what is left to pay, and every way to reach them. */
const One = ({ x, v, courts, b, date, undo, parts, here, party, shares, offer, shelf, loyal }: { /** Their loyalty card here. */ loyal?: Pick<Parameters<typeof CardAt>[0], 'card' | 'on' | 'base'>; /** What can be added to it. */ shelf: Item[]; /** Packages it can be paid with, or sold for it. */ offer?: Offer; /** Of the friends who pay for it together. */ shares: Share[]; v: V.Venue; courts: V.Court[]; /** The courts booked in one go with it, itself included. */ party: { b: Booking; drop: boolean }[]; x: C.Ctx; b: Booking; date: string; parts: B.Paid[]; here: boolean; undo: Awaited<ReturnType<typeof D.deskUndoable>> }) => {
  const { t } = x, to = `/desk/bookings/${b.id}`, cash = (n: number) => C.money(x.lang, n, b.currency), time = (w: Date) => C.fmtTime(w, x.lang, b.tz), real = b.kind === 'booking', began = b.starts <= new Date(), stands = real && ['confirmed', 'completed'].includes(b.status), near = stands && +b.starts - Date.now() < D.ARRIVE * 60_000 && b.ends > new Date()
  /** It can still be moved, changed or called off. */
  const ahead = real && b.status === 'confirmed' && b.source !== 'calendar' && b.ends > new Date()
  const act = (action: string, label: string, cls = 'quiet sm') => <C.Post to={to} label={label} cls={cls} fields={{ action, date }} />
  return <li class="bline dk-one" data-b={b.id} data-c={b.court_id}>
    <div class="row between"><div class="stack tight"><h3 class="dk-name">{real ? C.called(x, b) : t('closed')}</h3>{b.customer_phone && <a class="num" href={`tel:${b.customer_phone}`} dir="ltr">{b.customer_phone}</a>}
      <p class="ctag"><Mark sport={b.sport} /><span>{b.court}</span></p>{b.coach && <p>{t('co_with', { n: b.coach })}</p>}{!!b.beside?.length && <p class="soft">{t('bk_with', { c: b.beside.join(' + ') })}</p>}<p class="num">{C.fmtDay(b.starts, x.lang, b.tz, t)}{x.comma}{time(b.starts)} – {time(b.ends)}</p></div>{real && !(['confirmed', 'completed'].includes(b.status) && b.price_minor > 0 && !b.paid_minor) && <p class="cost num"><b>{b.price_minor ? cash(b.price_minor) : t('p_free')}</b></p>}</div>
    {real && !['confirmed', 'completed'].includes(b.status) && <p>{b.status === 'pending' ? <span class="tag wait">{waits(x, b)}</span> : <C.Status x={x} b={b} />}</p>}
    {b.status === 'no_show' && canMove(b) && <div class="bl-do"><EditBox x={x} v={v} b={b} date={date} courts={courts} desk={D.DESK_DAYS.ahead} /></div>}
    {ahead && <div class="bl-do"><EditBox x={x} v={v} b={b} date={date} courts={courts} desk={D.DESK_DAYS.ahead} />{undo?.what === 'added' ? act('undo', t('dk_drop'), 'bad') : <C.Sure to={to} fields={{ action: 'cancel', date }} label={t('cancel')} text={t(b.paid_minor > b.pass_minor ? 'dk_cx_paid' : 'cx_ask', { n: b.customer_name, p: cash(b.paid_minor - b.pass_minor) })} yes={t('cx_yes')} no={t('cx_no')} cls="bad" />}</div>}
    {b.customer_note && <C.Wish x={x} b={b} />}
    {b.status === 'pending' && !b.pool && <div class="row">{act('accept', t('accept'), '')}{act('decline', t('decline'), 'bad')}</div>}
    <PoolBox x={x} b={b} shares={shares} to={to} date={date} />{b.status === 'pending' && b.pool && <C.Sure to={to} fields={{ action: 'cancel', date }} label={t('cancel')} text={t('pl_off_s')} yes={t('cx_yes')} no={t('cx_no')} cls="bad" />}
    {near && <div class="row between dk-undo"><span class={here ? 'ok' : ''}>{t(here ? 'dk_is_here' : 'dk_not_here')}</span>{act(here ? 'not_here' : 'here', t(here ? 'cl_undo' : 'dk_checkin'))}</div>}
    <VenueItems x={x} shelf={shelf} b={b} party={party.map((k) => k.b)} to={to} date={date} />
    <Together x={x} b={b} party={party.map((k) => k.b)} date={date} desk />
    <Till x={x} b={b} date={date} parts={parts} offer={offer} desk />
    {loyal && !['declined', 'cancelled', 'expired'].includes(b.status) && <CardAt x={x} v={v} {...loyal} to={to} fields={{ action: 'loyalty', date, stay: 1 }} />}
    {undo?.what === 'no_show' && <div class="row between dk-undo"><span class="bad">{t('cl_absent')}</span>{act('undo', t('cl_undo'))}</div>}
    {real && (!['declined', 'cancelled', 'expired'].includes(b.status) || B.sayable(b).includes('off')) && <div class="row says"><Contact x={x} b={b} to={to} />{began && stands && !here && act('no_show', t('cl_absent'))}{party.length > 1 && party.every((k) => k.drop) && act('undo_all', t('dk_drop_all', { n: party.length }), 'bad sm')}</div>}
    {!ahead && b.status !== 'pending' && B.canReprice(b) && <div class="bl-rows"><details name="bl"><summary><C.Icon name="edit" />{t('d_price')}</summary><div class="f-more"><PriceForm x={x} v={v} b={b} date={date} desk /></div></details></div>}</li>
}

export function registerDesk(app: App, { db, cfg, me, id, form, go, flash, leave }: Kit) {
  const base = cfg.baseUrl, cookie = { httpOnly: true, sameSite: 'Lax', path: '/desk', secure: base.startsWith('https:') } as const
  const quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex') }
  /** The page as somebody at the counter sees it. Whoever else is signed in to this browser plays no part. */
  const plain = (c: Ctx, v?: V.Venue): C.Ctx => { const x = c.get('x'); return { ...x, user: undefined, mine: [], venueSide: false, unread: 0, city: x.cities.find((y) => y.id === v?.city_id) ?? x.city } }
  const give = (c: Ctx, secret: string) => setCookie(c, 'desk', secret, { ...cookie, maxAge: (D.DESK_LIMITS.idleDays * DAY) / 1000 })
  /** The desk somebody opened from their account has a cookie of its own, so a counter that others share is still there when they sign out. */
  const OWN = 'mydesk', giveOwn = (c: Ctx, secret: string) => setCookie(c, OWN, secret, { ...cookie, maxAge: (D.DESK_LIMITS.idleDays * DAY) / 1000 })
  /** The front desk is only for `/desk`. This tells the other pages that there is one here, so they can lead back to it. It opens nothing. */
  const hint = { ...cookie, path: '/' }
  /** A practice venue's desk works at the demo's address only, when it has one, and every other desk only at the site's. */
  const findDesk = async (secret: string | undefined, user?: number) => { const d = await D.findDesk(db, secret, user); return d && (!cfg.tries || (cfg.tries === 'here') === !!d.venue.demo_until) ? d : undefined }
  /** The counter this browser is connected as. When somebody signed in here, the shift that was on is over: whoever is next types their PIN. */
  const connected = async (c: Ctx) => {
    const look = () => findDesk(getCookie(c, 'desk'), c.get('user')?.id), d = await look()
    if (!d || d.own || !(c.get('x').arrived || getCookie(c, 'counter') === '3')) return d
    await D.deskLock(db, d); setCookie(c, 'counter', '2', { ...hint, maxAge: 31_536_000 })
    return look()
  }
  /** The desk of this browser. Whoever is signed in and works here is the one at the desk; without them it is the counter's. */
  const find = async (c: Ctx) => (c.get('user') && await findDesk(getCookie(c, OWN), c.get('user')!.id)) || await connected(c)
  const desk = async (c: Ctx) => { const d = await here(c); if (d.locked) throw new AppError('err_desk_who', 403); return d }
  /** The same, also while nobody has taken over. */
  const here = async (c: Ctx) => {
    quiet(c)
    const mine = getCookie(c, 'desk'), d = await find(c)
    if (!d) throw new AppError('err_desk_off', 401)
    if (d.renew) { if (d.user !== null) giveOwn(c, getCookie(c, OWN) ?? mine!); else give(c, mine!) }
    return d
  }
  const tell = (c: Ctx, d: D.Desk) => { const is = d.own ? '1' : '2'; if (getCookie(c, 'counter') !== is && !(is === '2' && getCookie(c, 'counter') === '3')) setCookie(c, 'counter', is, { ...hint, maxAge: 31_536_000 }) }
  const back = (date?: string) => (isDate(date) ? `/desk?date=${date}` : '/desk')

  app.get('/desk', async (c) => {
    quiet(c)
    if (!(await find(c))) { if (getCookie(c, 'counter')) deleteCookie(c, 'counter', hint); const u = c.get('user'); return c.redirect(u && (await places(c, u)).length ? '/desk/open' : '/desk/connect', 303) }
    const whole = c.get('x'), who = whole.user, before = await here(c), all = who ? await places(c, who) : []
    // One screen, one name: somebody who works here and signs in at the counter is at the desk as themselves.
    if (who && before.user === null && all.some((v) => v.slug === before.venue.slug) && (!before.own || whole.mine.some((v) => v.slug === before.venue.slug))) { if (!before.own) await D.deskLock(db, before); giveOwn(c, await D.openDesk(db, who, before.venue)); return c.redirect(whole.path, 303) }
    if (before.locked) {
      tell(c, before)
      const x = plain(c, before.venue), v = before.venue
      return c.html(<C.Page x={x} title={`${C.venueName(x, v)}${x.comma}${x.t('dk_name')}`} narrow lean><header class="dk-top"><Logo x={x} v={v} /><div><h1>{C.venueName(x, v)}</h1><p class="soft">{x.t('dk_name')}</p></div></header><section class="panel stack wide"><Take x={x} d={before} names={await D.cashierNames(db, before)} left={who?.name} demo={cfg.signIn === 'demo'} /></section>{!who && <p><a class="btn quiet full" href="/login?next=%2Fdesk">{x.t('dk_account')}</a></p>}<Bye t={x.t} d={before} /></C.Page>)
    }
    const d = before, waits = d.own && all.length > 1 ? await D.waitingAt(db, all.map((v) => v.slug)) : undefined, under = d.user !== null ? await connected(c) : undefined, q = c.req.query(), day = await D.deskDay(db, d, q.date), now = day.date === day.today ? day : await D.deskDay(db, d)
    const device = d.user === null ? d : under; if (device) tell(c, device)
    if (d.own && who && whole.as !== 'desk') setCookie(c, 'side', `desk.${who.id}`, { ...hint, maxAge: 31_536_000 })
    // A scanner that types puts the card's address where people search.
    const typed = /\/desk\/c\/([\w-]{16})$/.exec((q.q ?? '').trim())?.[1]
    if (typed) return c.redirect(`/desk?card=${typed}`, 303)
    const rule = await L.ruleOf(db, d.venue.id), scan = q.card && rule ? { card: await D.deskScan(db, d, q.card), look: rule.look } : undefined
    const said = (q.q ?? '').slice(0, 60), x = plain(c, d.venue), view = VIEWS.find((w) => w === q.view && w !== 'weekly') ?? 'day', range = monthDays(day.date, startOf(x, d.venue))
    const cal: CalView = { x, venues: [d.venue], date: day.date, view, only: V.ground(day.courts, (q.courts ?? '').split(',').map(Number)), days: view === 'week' ? await D.deskDays(db, d, day.date, 7) : [{ date: day.date, sheet: day }], whole: q.whole === '1', fresh: Number(q.new) || undefined, month: view === 'month' ? { days: await D.deskMonth(db, d, range[0]!, range.at(-1)!) } : undefined, list: view === 'list' ? await D.deskList(db, d, day.date) : undefined }
    return c.html(<Screen x={x} d={d} demo={cfg.signIn === 'demo'} till={await D.deskCash(db, d)} cal={cal} day={day} now={now} waiting={await D.deskWaiting(db, d)} here={await D.arrivals(db, d, [...now.early, ...now.bookings].map((b) => b.id))} q={said} scans={!!rule} scan={scan} found={scan ? scan.card ? await D.deskFind(db, d, scan.card.phone) : [] : said.trim() ? await D.deskFind(db, d, said) : undefined} counted={await D.deskCounted(db, d)} names={d.own ? [] : await D.cashierNames(db, d)} teachers={(await D.deskCoaches(db, d)).map((k) => ({ ...k, currency: d.venue.currency }))} roles={d.own ? whole : undefined} left={d.own ? undefined : who?.name} handover={!!under && under.user === null && !under.own} places={waits ? all.map((v) => ({ v, n: waits.get(v.slug) ?? 0 })) : []} pick={{ court: Number(q.court) || undefined, time: q.time && /^\d\d:\d\d$/.test(q.time) ? q.time : undefined, add: !!q.add }} />)
  })
  /** Where a scanned card leads. A phone's own camera opens it too, and whoever isn't at this front desk learns only which venue it is from. */
  app.get('/desk/c/:code{[\\w-]{16}}', async (c) => {
    quiet(c); c.header('x-robots-tag', 'noindex')
    const code = c.req.param('code'), d = await find(c)
    if (d) return c.redirect(d.locked ? '/desk' : `/desk?card=${code}`, 303)
    const at = await L.codeAt(db, code), slug = at && (await db.one<{ slug: string }>(`select slug from venues where id=$1 and status <> 'hidden'`, [at.venue_id]))?.slug
    if (!slug) throw new AppError('err_not_found', 404)
    const v = await V.getVenue(db, slug), x = plain(c, v)
    return c.html(<C.Page x={x} title={C.venueName(x, v)} narrow lean><h1>{C.venueName(x, v)}</h1><p>{x.t('ly_desk_only', { v: `\u2068${C.venueName(x, v)}\u2069` })}</p></C.Page>)
  })
  const loyal = async (d: D.Desk, b: Booking) => { const l = await D.deskLoyalty(db, d, b); return l && { ...l, base } }
  // The screen asks now and then whether it may still stay open.
  app.get('/desk/alive', async (c) => { quiet(c); return c.body(null, (await find(c)) ? 204 : 401) })
  app.on('GET', ['/desk/bookings/:id{[0-9]+}', '/desk/card'], async (c, next) => { const d = await find(c); if (!d || d.locked) { quiet(c); return c.redirect(d ? '/desk' : '/desk/connect', 303) } await next() })
  app.get('/desk/bookings/:id{[0-9]+}', async (c) => {
    const d = await desk(c), b = await D.deskBooking(db, d, id(c)), x = plain(c, d.venue), courts = await V.courts(db, d.venue.id), day = (await dayOf(db, courts, [b], b.tz))[0]!
    return c.html(<C.Page x={x} title={x.t('nv_booking')} narrow lean><C.Way to={back(day)} name={x.t('dk_name')} /><ul class="list panel"><One x={x} v={d.venue} courts={courts} b={b} date={day} shelf={await D.deskShelf(db, d)} undo={await D.deskUndoable(db, d, b)} shares={await venueShares(db, b)} parts={await D.deskParts(db, d, b)} offer={await D.deskOffers(db, d, b)} loyal={await loyal(d, b)} here={(await D.arrivals(db, d, [b.id])).has(b.id)} party={await Promise.all((await D.deskParty(db, d, b)).map(async (k) => ({ b: k, drop: (await D.deskUndoable(db, d, k))?.what === 'added' })))} /></ul></C.Page>)
  })
  app.get('/desk/bookings/:id{[0-9]+}/room', async (c) => {
    const d = await desk(c), b = await D.deskBooking(db, d, id(c)), r = D.deskRange(d.venue), date = c.req.query('date') ?? ''
    if (!isDate(date) || date < r.min || date > r.max) throw new AppError('err_desk_day')
    return c.json(await roomOf(db, d.venue, b, date, await D.deskDay(db, d, date)))
  })
  app.get('/desk/bookings/:id{[0-9]+}/price', async (c) => { const d = await desk(c); return c.json(await priceOf(db, plain(c, d.venue), d.venue, await D.deskBooking(db, d, id(c)), c.req.query())) })
  app.get('/desk/cost', async (c) => { const d = await desk(c), q = c.req.query(); return c.json(await costOf(db, plain(c, d.venue), d.venue, { ...q, price: '' }, (q.courts ?? '').split(',').map(Number))) })
  app.post('/desk/add', async (c) => {
    const d = await desk(c), f = await form(c)
    const also = await alsoIn(c), n = await D.deskAdd(db, d, { court_id: Number(f.court) || 0, also, date: f.date ?? '', start_min: parseTime(f.time ?? ''), minutes: Number(f.minutes), name: f.name, phone: f.phone, coach: Number(f.coach) || undefined })
    // The new booking glows in the calendar. Nothing opens by itself: paying is a press on it.
    return go(c, `/desk?date=${f.date}&new=${n}&go=1`, also.length ? 'added_courts' : 'added', { n: also.length + 1 })
  })
  /** The amount to type on the card machine. Nothing is saved before somebody says it went through. */
  app.get('/desk/card', async (c) => {
    const d = await desk(c), q = c.req.query(), b = await D.deskBooking(db, d, Number(q.booking) || 0), x = plain(c, d.venue), { t } = x, minor = parseMoney(q.amount ?? '', b.currency)
    B.checkPay(b, minor, Number(q.seen))
    return c.html(<C.Page x={x} title={t('cd_title')} narrow lean><section class="panel cardstep" data-cardstep><h2 id="cd-t"><C.Icon name="card" />{t('cd_title')}</h2><p class="sum num">{C.money(x.lang, minor, b.currency)}</p><p class="num">{C.called(x, b)}{x.comma}{b.court}{x.comma}{C.fmtTime(b.starts, x.lang, b.tz)}</p><p class="soft small">{t('cd_text')}</p>
      <div class="row"><form method="post" action={`/desk/bookings/${b.id}`}>{Object.entries({ action: 'paid', by: 'card', typed: '1', amount: q.amount!, seen: q.seen!, share: q.share ?? '', stay: q.stay ?? '', date: q.date ?? '' }).map(([k, n]) => n && <input type="hidden" name={k} value={n} />)}<button class="btn">{t('cd_yes')}</button></form><a class="btn quiet" href={q.stay ? `/desk/bookings/${b.id}` : back(q.date)} data-shut>{t('cd_no')}</a></div></section></C.Page>)
  })
  app.post('/desk/bookings/:id{[0-9]+}', async (c) => {
    const d = await desk(c), f = await form(c), n = id(c), to = f.stay ? `/desk/bookings/${n}` : back(f.date)
    switch (f.action) {
      case 'accept': {
        // The request can be for another day than the one that is open. The calendar goes to it, as far as the desk can see.
        const x = c.get('x'), b = await D.deskBooking(db, d, n), day = today(d.venue.tz, b.starts), r = D.deskRange(d.venue)
        await D.deskDecide(db, d, n, true)
        return go(c, f.stay || day < r.min || day > r.max ? to : `/desk?date=${day}&new=${n}`, 'done_confirm_on', { n: b.customer_name ?? '', d: `${C.fmtDay(day, x.lang, d.venue.tz)}${x.comma}${C.fmtTime(b.starts, x.lang, d.venue.tz)}` })
      }
      case 'share': await D.deskShare(db, d, n, Number(f.share) || 0, f.state ?? ''); return go(c, to, (await D.deskBooking(db, d, n)).pool!.done ? 'pl_ok' : 'pl_marked')
      case 'decline': await D.deskDecide(db, d, n, false); return go(c, to, 'done_decline')
      case 'paid': {
        if (f.who || f.tel) await D.deskName(db, d, n, { name: f.who, phone: f.tel })
        // Who pays comes with the amount that stood on the button. A typed amount is one person's part.
        const [who, shown] = f.pick && !f.amount?.trim() ? f.pick.split(':') : [], amount = shown ?? f.amount ?? '', share = f.pick ? who ?? '1' : f.share || '0', minor = parseMoney(amount, d.venue.currency), seen = f.seen ? Number(f.seen) : NaN
        if (f.by === 'card' && !f.typed) { B.checkPay(await D.deskBooking(db, d, n), minor, seen); return c.redirect(`/desk/card?${new URLSearchParams({ booking: String(n), amount, share, seen: f.seen!, date: f.date ?? '', ...(f.stay && { stay: '1' }) })}`, 303) }
        await D.deskPay(db, d, n, minor, f.by ?? '', seen, Number(share) || 0); return go(c, to, 'done_paid')
      }
      case 'split': { const k = Number(western(f.people || f.many || '')); await D.deskSplit(db, d, n, k, f.seen ? Number(f.seen) : NaN); return go(c, to, k > 1 ? 'done_split' : 'done_split0', { n: k }) }
      // Something breaks, or a customer calls: whoever is at the counter moves it, changes it or calls it off. History says who.
      case 'move': case 'edit': {
        const was = await D.deskBooking(db, d, n)
        if (f.action === 'edit') B.checkState(was, f.was)
        const day = await D.deskEdit(db, d, n, { court_id: Number(f.court) || 0, date: f.date ?? '', start_min: parseTime(f.time ?? ''), minutes: Number(f.minutes), price_minor: f.action === 'edit' && f.amount?.trim() ? parseMoney(f.amount, d.venue.currency) : undefined, was: f.action === 'edit' ? f.was : undefined }, f.action === 'edit' ? { name: f.name, phone: f.phone } : undefined)
        const now = await D.deskBooking(db, d, n), moved = +now.starts !== +was.starts || +now.ends !== +was.ends || now.court_id !== was.court_id
        return go(c, moved ? `/desk?date=${day}&new=${n}&go=1` : back(day), moved ? 'mv_done' : 'saved')
      }
      case 'price': await D.deskPrice(db, d, n, parseMoney(f.amount ?? '', d.venue.currency)); return go(c, to, 'd_price_done')
      case 'cancel': await D.deskCancel(db, d, n); return go(c, back(f.date), 'done_cancel', untold(await D.deskBooking(db, d, n), `/desk/bookings/${n}`))
      case 'items': await D.deskItems(db, d, n, await wantsIn(c)); return go(c, to, 'sh_done_put')
      case 'given': case 'not_given': await D.deskHand(db, d, n, f.action === 'given'); return go(c, to, f.action === 'given' ? 'sh_done_give' : 'cl_undone')
      case 'use_pass': await D.deskUsePass(db, d, n, Number(f.pass) || 0); return go(c, to, 'pk_done_used')
      case 'loyalty': await D.deskCard(db, d, n); return go(c, to, 'ly_given')
      case 'member': await D.deskMember(db, d, n); return go(c, to, 'pk_done_member')
      case 'sell': await D.deskSell(db, d, { plan: Number(f.plan) || 0, name: f.name, phone: f.phone, method: f.by ?? '', booking: n }); return go(c, to, 'pk_done_sold', { n: f.name ?? '' })
      case 'here': case 'not_here': await D.deskHere(db, d, n, f.action === 'here'); return go(c, to, f.action === 'here' ? 'dk_here_done' : 'cl_undone')
      case 'no_show': await D.deskAbsent(db, d, n); return go(c, to, 'done_no_show')
      case 'undo': return go(c, to, (await D.deskUndo(db, d, n)) === 'added' ? 'dk_dropped' : 'cl_undone')
      case 'paid_all': await D.deskPayAll(db, d, n, f.by ?? '', Number(f.seen)); return go(c, to, 'pt_done')
      case 'undo_all': await D.deskDropAll(db, d, n); return go(c, to, 'dk_dropped')
      case 'phone': await D.deskPhone(db, d, n, f.phone ?? ''); return go(c, to, 'num_done')
      default: throw new AppError('err_input')
    }
  })
  // The message opens in WhatsApp in the customer's language. The person at the desk presses send.
  app.post('/desk/bookings/:id{[0-9]+}/message', async (c) => { const d = await desk(c), f = await form(c), what = B.SAY.find((s) => s === f.what) ?? 'details'; return c.redirect(sayLink(plain(c, d.venue), base, await D.deskMessage(db, d, id(c), what), what), 303) })
  app.post('/desk/bookings/:id{[0-9]+}/tell', async (c) => { const d = await desk(c); const b = await D.deskTell(db, d, id(c)); return c.redirect(tellLink(plain(c, d.venue), base, b, await B.dearerThan(db, b)), 303) })
  app.post('/desk/person', async (c) => { const d = await here(c), f = await form(c); await D.deskEnter(db, d, Number(f.cashier) || 0, f.pin); return go(c, '/desk') })
  app.post('/desk/lock', async (c) => { await D.deskLock(db, await here(c)); return go(c, '/desk') })
  app.post('/desk/count', async (c) => {
    const d = await desk(c), f = await form(c), sum = (s: string | undefined) => (s?.trim() ? parseMoney(s, d.venue.currency) : 0)
    const soft = !!c.req.header('x-soft') // The panel stays open and says it itself.
    if (f.undo) { await D.deskCountOff(db, d, Number(f.undo) || 0); return soft ? go(c, '/desk') : go(c, '/desk', 'cc_undone') }
    const k = f.took ? await D.deskTook(db, d, Number(f.took) || 0, sum(f.out), f.note) : await D.deskCount(db, d, { counted: parseMoney(f.counted ?? '', d.venue.currency), seen: Number(f.seen) })
    return soft ? go(c, '/desk') : go(c, '/desk', resultOf(k), { p: C.money(c.get('x').lang, Math.abs(k.difference), d.venue.currency) })
  })
  // One press from the demo's sign-in page to the counter of a sample venue, without a link or a PIN.
  if (cfg.signIn === 'demo') app.post('/demo/desk', async (c) => { const park = (await form(c)).at === 'park'; await leave(c); give(c, await D.demoDesk(db, park ? 'sample-football-park' : 'sample-racket-club', park ? 'Yazan' : 'Sara')); return c.redirect('/desk', 303) })
  app.post('/desk/leave', async (c) => { await D.leaveDesk(db, await here(c)); deleteCookie(c, 'desk', cookie); deleteCookie(c, 'counter', hint); return go(c, '/desk/connect', 'dk_left') })

  // ---- From somebody's account ----
  /** Where this person may open the front desk: the venues they run, and those that made them a cashier. */
  const places = async (c: Ctx, user: User) => [...new Map([...c.get('x').mine, ...await D.cashierAt(db, user)].map((v) => [v.slug, v])).values()]
  // A venue typed their number for a cashier. Nobody works anywhere before they said so themselves.
  app.post('/me/job', async (c) => {
    const user = me(c), f = await form(c), job = (await D.jobOffers(db, user)).find((o) => o.cashier === Number(f.cashier)), yes = f.ok === '1'
    if (!job) throw new AppError('err_not_found', 404)
    await D.answerJob(db, user, job.cashier, yes)
    if (yes) flash(c, 'jo_in', { v: C.venueName(c.get('x'), job) }); else flash(c, 'jo_out')
    return go(c, '/me')
  })
  app.get('/desk/open', async (c) => {
    quiet(c)
    const x = c.get('x'), { t } = x, list = await places(c, me(c))
    if (!list.length) return c.redirect('/desk/connect', 303)
    return c.html(<C.Page x={x} title={t('dk_open')} narrow><h1>{t(list.length > 1 ? 'ro_which' : 'dk_open')}</h1><div class="stack start2">{list.map((v) => <C.Post to="/desk/open" fields={{ venue: v.slug }} label={C.venueName(x, v)} cls="quiet full" />)}</div></C.Page>)
  })
  app.post('/desk/open', async (c) => {
    const user = me(c), f = await form(c), now = await find(c), list = await places(c, user)
    if (now && now.user !== null && (!f.venue || f.venue === now.venue.slug)) return go(c, '/desk')
    // A cashier's own phone is their desk already.
    if (now?.own && now.user === null && !c.get('x').mine.length && (!f.venue || f.venue === now.venue.slug)) return go(c, '/desk')
    // Without a venue: the one of this counter, or else the one where most people wait for an answer. The others are one press away.
    const waits = f.venue || list.length < 2 ? undefined : await D.waitingAt(db, list.map((v) => v.slug))
    const at = f.venue ? list.find((v) => v.slug === f.venue) : list.find((v) => v.slug === now?.venue.slug) ?? (waits ? [...list].sort((a, b) => (waits.get(b.slug) ?? 0) - (waits.get(a.slug) ?? 0))[0] : list[0])
    if (f.venue && !at) throw new AppError('err_not_staff', 403)
    if (!at) return go(c, now ? '/desk' : '/desk/connect')
    giveOwn(c, await D.openDesk(db, user, await V.getVenue(db, at.slug)))
    return go(c, '/desk')
  })

  // ---- Connecting a device ----
  /** Connecting a counter signs out whoever is signed in here. Somebody who works there may only want the desk for themselves. */
  const Leaves = ({ t, u }: { t: C.Ctx['t']; u: User }) => <p class="note">{t('ro_ends', { n: `\u2068${u.name}\u2069` })}</p>
  const Myself = ({ t, u, v }: { t: C.Ctx['t']; u: User; v: V.Venue }) => <C.Post to="/desk/open" fields={{ venue: v.slug }} label={t('ro_as', { n: `\u2068${u.name}\u2069` })} cls="quiet full" />
  // The link carries its secret after the #, so it never reaches us in an address. public/app.js puts it in this form; without scripts it is pasted.
  app.get('/desk/connect', async (c) => {
    quiet(c)
    const x = plain(c), { t } = x, on = await find(c)
    // A tester's place at the counter follows them to the phone they used last. Here one press brings it back.
    if (!on && x.comments?.tester?.role === 'all') return c.html(<C.Page x={x} title={t('dk_open')} narrow lean><h1>{t('dk_open')}</h1><section class="panel stack wide"><p>{t('tg_other')}</p><C.Post to="/test/step/3" cls="full" label={t('tg_here')} /></section></C.Page>)
    return c.html(<C.Page x={x} title={t('dk_open')} narrow lean><h1>{t('dk_open')}</h1><section class="panel stack wide">{on ? <><p>{t('dk_linked', { v: C.venueName(x, on.venue) })}</p><a class="btn full" href="/desk">{t('dk_open')}</a></> : <p>{t('dk_paste_s')}</p>}
      <form class="f" method="post" action="/desk/connect" data-connect hidden={!!on}><label>{t('dk_paste')}<input name="link" autocomplete="off" dir="ltr" required /></label><button class="btn">{t('dk_go')}</button></form></section></C.Page>)
  })
  app.post('/desk/connect', async (c) => {
    quiet(c)
    const f = await form(c), x0 = plain(c)
    const own = await D.findCashierLink(db, f.link)
    if (own) {
      const u = c.get('user'), boss = !!u && c.get('x').mine.some((m) => m.id === own.venue.id)
      // Made for this number, and the account with it is signed in here: one press, and the front desk is in their account.
      const same = !!u && !boss && own.phone === u.phone, asks = !!own.phone && !same
      let bad: string | undefined
      if (f.ready) try { give(c, await D.connectCashier(db, own.token, same || f.account === String(u?.id) ? u : undefined, f.phone)); if (boss) await leave(c); return go(c, '/desk', 'dk_in') } catch (e) { if (!(e instanceof AppError) || !(await D.findCashierLink(db, f.link))) throw e; bad = e.key; c.set('problem', e.key) }
      const { t } = x0, v = C.venueName(x0, own.venue), joins = u?.name && !boss && !own.phone
      return c.html(<C.Page x={bad ? { ...x0, flash: { text: t(bad), bad: true } } : x0} title={t('dk_open')} narrow lean><header class="dk-top"><Logo x={x0} v={own.venue} /><div><h1>{v}</h1><p class="soft">{t('dk_name')}</p></div></header><section class="panel stack wide"><h2>{t('ca_hello', { n: own.name })}</h2><p>{t('ca_open_s', { v })}</p>
        <form class="f" method="post" action="/desk/connect"><input type="hidden" name="link" value={own.token} /><input type="hidden" name="ready" value="1" />{boss && <Leaves t={t} u={u} />}{joins && <label class="check"><input type="checkbox" name="account" value={u.id} /><span>{t('ro_join', { n: `\u2068${u.name}\u2069` })}</span></label>}{asks && <label>{t('ca_yours')}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" dir="ltr" placeholder="079 123 4567" required /><small class="soft hint">{t('ca_yours_s')}</small></label>}<button class="btn full">{t('ca_connect')}</button></form>{boss && <Myself t={t} u={u} v={own.venue} />}</section></C.Page>, bad ? 400 : 200)
    }
    let l: Awaited<ReturnType<typeof D.findDeskLink>>, wrong: string | undefined, status: 200 | 400 = 200
    try { l = await D.findDeskLink(db, f.link) } catch (e) { if (!(e instanceof AppError)) throw e; flash(c, e.key, {}, true); return c.redirect('/desk/connect', 303) }
    if (f.ready) try {
      give(c, await D.connectDesk(db, l.token, f.pin, f.name))
      // A counter is for everybody who works there, so nobody's own pages stay open behind it.
      await leave(c)
      return go(c, '/desk', 'dk_in')
    } catch (e) { if (!(e instanceof AppError)) throw e; wrong = e.key; status = 400; c.set('problem', e.key) }
    const u = c.get('user'), x = { ...x0, ...(wrong ? { flash: { text: x0.t(wrong), bad: true } } : {}) }, { t } = x, v = C.venueName(x, l.venue)
    return c.html(<C.Page x={x} title={t('dk_open')} narrow lean><header class="dk-top"><Logo x={x} v={l.venue} /><div><h1>{v}</h1><p class="soft">{t('dk_name')}</p></div></header><section class="panel stack wide"><p>{t('dk_open_s', { v })}</p>
      <form class="f" method="post" action="/desk/connect"><input type="hidden" name="link" value={l.token} /><input type="hidden" name="ready" value="1" />
        {l.pin && <label>{t('dk_pin')}<input class="dk-digits" name="pin" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength={6} dir="ltr" required autofocus /><small class="soft hint">{t('dk_pin_s')}</small></label>}
        <label>{t('dk_call')}<input name="name" maxlength={40} value={f.name || device(c.req.header('user-agent')) || t('dk_name')} required /></label>{u && <Leaves t={t} u={u} />}<button class="btn full">{t('dk_connect')}</button></form>{u && (await places(c, u)).some((p) => p.id === l.venue.id) && <Myself t={t} u={u} v={l.venue} />}</section></C.Page>, status)
  })

  // ---- Links of the old kind ----
  // They answer requests and nothing else, until a manager makes a new link. Opening one changes nothing, so a chat app that previews it cannot answer a request.
  app.get('/desk/:token{[\\w-]{20,}}', async (c) => {
    quiet(c)
    const x = plain(c), { t } = x, token = c.req.param('token'), { venue: v, requests } = await B.deskRequests(db, token)
    return c.html(<C.Page x={x} title={C.venueName(x, v)} narrow lean><h1>{C.venueName(x, v)}</h1><section class="panel stack" data-refresh="30"><h2>{t('requests')}</h2>
      {requests.length ? <ul class="list">{requests.map((b) => <li><div><h3>{C.called(x, b)}{x.comma}{b.court}</h3>{!!b.beside?.length && <p class="soft">{t('bk_with', { c: b.beside.join(' + ') })}</p>}<p class="num">{C.fmtDay(b.starts, x.lang, v.tz, t)}{x.comma}{C.fmtTime(b.starts, x.lang, v.tz)} – {C.fmtTime(b.ends, x.lang, v.tz)}{x.comma}{C.money(x.lang, b.price_minor, v.currency)}</p>{b.customer_phone && <a href={`tel:${b.customer_phone}`} dir="ltr">{b.customer_phone}</a>}{b.customer_note && <C.Wish x={x} b={b} />}</div>
        <div class="row"><C.Post to={`/desk/${token}/${b.id}`} label={t('accept')} cls="sm" fields={{ ok: 1 }} /><C.Post to={`/desk/${token}/${b.id}`} label={t('decline')} cls="bad sm" fields={{ ok: 0 }} /></div></li>)}</ul> : <p class="soft">{t('desk_none')}</p>}</section></C.Page>)
  })
  app.post('/desk/:token{[\\w-]{20,}}/:id{[0-9]+}', async (c) => { quiet(c); await B.deskAnswer(db, c.req.param('token'), id(c), (await form(c)).ok === '1'); return go(c, `/desk/${c.req.param('token')}`, 'saved') })

  // ---- What the managers press in Settings ----
  const venue = (c: Ctx) => V.getVenue(db, c.req.param('slug') ?? '')
  app.post('/manage/:slug/desk', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await D.makeDeskLink(db, user, v, f.ask ? f.pin ?? '' : undefined); return go(c, HOME(v.slug), 'dk_made') })
  // Cashiers, from a venue's own Settings or from the page for all venues, which says which venue it is about.
  const cashier = async (c: Ctx, act: (user: User, v: V.Venue, f: Record<string, string>) => Promise<unknown>, said: string) => {
    const user = me(c), f = await form(c), all = c.req.param('slug') === 'settings' || !!f.all, v = await V.getVenue(db, f.venue || (c.req.param('slug') ?? ''))
    await act(user, v, f)
    return go(c, all ? '/manage/settings?open=people#people' : `/manage/${v.slug}/setup?open=people#people`, said)
  }
  app.post('/manage/:slug/cashiers', async (c) => {
    let send: string | undefined
    const back = await cashier(c, async (user, v, f) => {
      if (!f.phone?.trim()) throw new AppError('err_phone')
      const made = await D.addCashier(db, user, v, f)
      // The same press that adds them opens WhatsApp with their link. The manager sends it, we send nothing.
      if (f.send === '1') { const k = (await D.cashiers(db, user, v)).find((k) => k.id === made)!; send = askCashier(c.get('x'), base, k, v) }
    }, 'ca_ready')
    return send ? c.redirect(send, 303) : back
  })
  app.post('/manage/:slug/cashiers/:id/pin', (c) => cashier(c, (user, v) => D.renewPin(db, user, v, id(c)), 'ca_pin_done'))
  app.post('/manage/:slug/cashiers/:id/link', (c) => cashier(c, (user, v) => D.renewCashier(db, user, v, id(c)), 'ca_ready'))
  app.post('/manage/:slug/cashiers/:id/remove', (c) => cashier(c, (user, v) => D.removeCashier(db, user, v, id(c)), 'ca_removed'))
  app.post('/manage/:slug/desk/off', async (c) => { const v = await venue(c); await D.stopDesk(db, me(c), v); return go(c, HOME(v.slug), 'dk_stopped') })
  app.post('/manage/:slug/desk/disconnect', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await D.closeDevices(db, user, v, f.device ? Number(f.device) || -1 : undefined); return go(c, HOME(v.slug), 'dk_cut_done') })
}
