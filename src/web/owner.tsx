/** The owner's own pages: every venue together, what it costs, what came in, and who changed what. */
import { getCookie, setCookie } from 'hono/cookie'
import type { Child } from 'hono/jsx'
import { AppError, SPORTS, major, parseTime, today, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import type * as E from '../core/empty.ts'
import * as H from '../core/history.ts'
import * as O from '../core/owner.ts'
import * as P from '../core/prices.ts'
import { dayOf } from '../core/rules.ts'
import * as V from '../core/venues.ts'
import type { Row } from '../db.ts'
import { waitingFor } from '../core/assistants.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { dayNames, fmtMonth, hasKey } from './i18n.ts'
import { Columns, Meter, type Column, percent, share } from './chart.tsx'
import { CourtTag, Mark, courtColors } from './court.tsx'
import { Busy } from './empty.tsx'
import { Today, clockOf } from './pictures.tsx'
import { Tell } from './link.tsx'
import { deskPage } from './calendar.tsx'
import { readPlace } from '../../public/place.js'
import { readLogo } from '../core/logos.ts'
import { SpotPicker, type Area } from './spot.tsx'
import { registerHome } from './home.tsx'
import { registerMoney } from './money.tsx'
import { registerPrices } from './prices.tsx'
import { Quick, QuickFields, QuickSave, quickOf } from './quick.tsx'
import { courtsUrl, settingUrl } from './setup.tsx'
import * as C from './ui.tsx'
import { Logo, VenueBar, along } from './venuebar.tsx'

export const sums = (x: C.Ctx, s: O.Sums) => [...s].map(([cur, n]) => C.money(x.lang, n, cur)).join(' + ') || '0'
/** "7 h" or "7.5 h", whichever is true. */
export const hoursText = (x: C.Ctx, minutes: number) => x.t('o_hours', { n: Math.round(minutes / 30) / 2 })
/** Everybody writes to the same book, so this reads the same for a price, a booking or a setting. */
export function describe(x: C.Ctx, e: H.Entry) {
  const { t } = x, d = e.data, cash = (n: number) => C.money(x.lang, n, e.currency), clock = (min: number) => C.fmtTime(new Date(Date.UTC(2026, 0, 1, 0, min)), x.lang, 'UTC')
  const word = (v: unknown) => v === true ? t('o_yes') : v === false ? t('o_no') : v === '' ? t('o_empty') : hasKey(String(v)) ? t(String(v)) : /^\d\d:\d\d$/.test(String(v)) ? clock(parseTime(String(v))) : String(v)
  const rows: { label?: string; from: string; to: string }[] = [], extra: string[] = []
  if (['price', 'day_price', 'day_price_off'].includes(e.action)) {
    const evening = d.peak_from != null ? t('cf_from', { t: clock(d.peak_from) }) : t('p_evening')
    if (d.from[0] !== d.to[0]) rows.push({ label: d.to[1] === null ? undefined : t('p_day'), from: cash(d.from[0]), to: cash(d.to[0]) })
    if (d.from[1] !== d.to[1]) rows.push({ label: evening, from: d.from[1] === null ? t('o_empty') : cash(d.from[1]), to: d.to[1] === null ? t('o_empty') : cash(d.to[1]) })
  } else if (e.action === 'booking_price' || e.action === 'deposit_asked') rows.push({ from: cash(d.from), to: d.to || e.action === 'deposit_asked' ? cash(d.to) : t('p_free') })
  else if (e.action === 'shop_order' || (e.action === 'shop_item' && d.from !== d.to)) rows.push({ from: cash(d.from), to: cash(d.to) })
  else if (e.action === 'moved') {
    const when = (m: Row) => `${C.fmtDay(new Date(m.at), x.lang, e.tz)} ${C.fmtTime(new Date(m.at), x.lang, e.tz)}${x.comma}${t('minutes', { n: m.minutes })}`
    if (when(d.from) !== when(d.to)) rows.push({ from: when(d.from), to: when(d.to) })
    if (d.from.court !== d.to.court) rows.push({ label: t('court'), from: d.from.court, to: d.to.court })
    if (d.from.price !== d.to.price) rows.push({ label: t('price'), from: cash(d.from.price), to: cash(d.to.price) })
    if (d.to.usual) extra.push(`${t('ed_usual')} ${cash(d.to.usual)}`)
  } else for (const [k, from, to] of (d.changed ?? []) as [string, unknown, unknown][]) if (k !== 'spot_l') rows.push(k === 'sports' ? { label: t('f_sports'), from: String(from).split(',').map(word).join(x.comma), to: String(to).split(',').map(word).join(x.comma) } : { label: t(hasKey(`f_${k}`) ? `f_${k}` : k), from: word(from), to: word(to) })
  // Two long numbers would tell nobody anything.
  const moved = d.changed?.some((c: unknown[]) => c[0] === 'spot_l')
  const notes = [
    ...extra,
    moved && t('f_spot_l'),
    d.day && (e.action.startsWith('day_') ? t('h_only', { d: C.fmtDay(d.day, x.lang, e.tz) }) : C.fmtDay(d.day, x.lang, e.tz)), d.undo && t('h_undo'),
    e.person, e.customer, e.starts && `${C.fmtDay(e.starts, x.lang, e.tz, t)} ${C.fmtTime(e.starts, x.lang, e.tz)}`,
    d.holder, d.name ?? (e.action.startsWith('shop_item') && t(`it_${d.kind}`)), d.games_left !== undefined && t('h_left', { n: d.games_left }), d.from_date && t('h_since', { d: C.fmtDay(d.from_date, x.lang, 'UTC') }), d.from_day && `${C.fmtDay(d.from_day, x.lang, 'UTC')} – ${C.fmtDay(d.to_day, x.lang, 'UTC')}`, d.weekdays?.map((n: number) => dayNames(x.lang)[n]).join(x.comma), d.courts?.join(x.comma), d.closed && t('closed'), d.open && `${clock(parseTime(d.open))} – ${clock(parseTime(d.close))}`, d.rate !== undefined && t('hr_price', { p: cash(d.rate) }), d.peak != null && `${t('p_evening')} ${cash(d.peak)}`,
    d.amount !== undefined && cash(d.amount), d.out && t('cq_was', { p: cash(d.out) }), d.difference && t(d.difference < 0 ? 'cc_short' : 'cc_over', { p: cash(Math.abs(d.difference)) }), d.price !== undefined && (d.price ? cash(d.price) : t('p_free')), d.method && t(d.method), d.left && t('unpaid_left', { p: cash(d.left) }), d.category && t(d.category), d.weeks && t('h_weeks', { n: d.weeks }), d.task, d.weekday !== undefined && `${dayNames(x.lang)[d.weekday]} ${clock(d.time)}${d.until === undefined ? '' : ` – ${clock(d.until)}`}`, d.weekday === undefined && d.time !== undefined && clock(d.time),
  ].filter(Boolean).join(x.comma)
  const who = e.via === 'system' ? t(d.self ? 'h_by_coach' : 'h_system') : e.via === 'guest' ? t('h_guest') : e.via === 'desk' ? [t('dk_name'), d.device].filter((s, i, all) => s && all.indexOf(s) === i).join(x.comma) : (e.who ?? t('h_gone')) + (e.via === 'assistant' ? ` (${t('h_assistant')})` : '')
  return { title: t(e.action === 'day_price' && d.to_day ? 'h_days_price' : `h_${e.action}`, { c: d.court ?? '' }), rows, notes, who }
}
const ICON: Record<H.Group, string> = { prices: 'prices', bookings: 'desk', money: 'accounts', settings: 'setup' }
const groupOf = (a: H.Change) => (Object.keys(H.GROUPS) as H.Group[]).find((g) => (H.GROUPS[g] as readonly string[]).includes(a))!
/** One press can write several lines, such as six games paid at once. They stay separate in the records and are shown as one line that opens. Prices keep a line for each court, because the old and the new price stand there. */
const alike = (list: H.Entry[]) => list.reduce<H.Entry[][]>((all, e) => { const o = all.at(-1)?.[0]
  if (o && e.customer && groupOf(e.action) === 'money' && e.action === o.action && e.venue_id === o.venue_id && e.who === o.who && e.via === o.via && e.customer === o.customer && Math.abs(+o.at - +e.at) < 5000) all.at(-1)!.push(e); else all.push([e])
  return all }, [])
/** The last change to prices of each venue, where it can still be taken back: its batch, and how many courts it was. */
type Undo = Map<number, { batch: string; n: number }>
const Entries = ({ x, list, where, undo }: { x: C.Ctx; list: H.Entry[]; where?: boolean; undo?: Undo }) => {
  const days = Map.groupBy(list, (e) => today(e.tz, e.at)), back = (e: H.Entry) => { const u = undo?.get(e.venue_id); return u && e.data.batch === u.batch && list.find((o) => o.venue_id === e.venue_id && o.data.batch === u.batch) === e ? u : undefined }
  const Line = ({ e, more = [] }: { e: H.Entry; more?: H.Entry[] }) => { const d = describe(x, e), g = groupOf(e.action), u = back(e); return <li><time class="num">{C.fmtTime(e.at, x.lang, e.tz)}</time><i><C.Icon name={ICON[g]} /></i>
    <div><h3>{d.title}</h3>{d.rows.map((r) => <p class="was num">{r.label && <span class="soft">{r.label}: </span>}<span class="pairs"><s><span class="sr">{x.t('h_from')} </span>{r.from}</s> <span class="sr">{x.t('h_to')}</span><b>{r.to}</b></span></p>)}{d.notes && <p class="num">{d.notes}</p>}
      {more.length > 0 && <details class="alike"><summary>{x.t(more.length === 1 ? 'h_like1' : 'h_like', { n: more.length })}</summary><ul class="plain-list">{more.map((m) => { const o = describe(x, m); return <li><b>{o.title}</b>{o.notes && <span class="num">{o.notes}</span>}</li> })}</ul></details>}</div>
    <p class="by"><span>{d.who}</span>{where && x.mine.length > 1 && <span>{C.venueName(x, e)}</span>}</p>{u && <form method="post" action={`/manage/${e.slug}/undo-prices`}><input type="hidden" name="batch" value={u.batch} /><input type="hidden" name="back" value={x.path} /><button class="btn quiet sm"><C.Icon name="undo" />{u.n > 1 ? x.t('p_undo_n', { n: u.n }) : x.t('p_undo')}</button></form>}</li> }
  return <>{[...days].map(([day, all]) => <section class="stack"><h2>{C.fmtDay(day, x.lang, all[0]!.tz, x.t)}</h2><ol class="log panel">{alike(all).map(([e, ...more]) => <Line e={e!} more={more} />)}</ol></section>)}</>
}

/** What a new venue still needs before it can take bookings. */
export const Todo = ({ x, v, courts }: { x: C.Ctx; v: V.Venue; courts: number }) => {
  const live = v.status === 'live', todo = [!live && v.lat === null && ['o_do_spot', settingUrl(v.slug, 'about')], !live && !v.about && ['o_do_about', settingUrl(v.slug, 'about')], !live && ['o_do_live', `/manage/${v.slug}/setup#live`]].filter(Boolean) as [string, string][]
  // Without a court nothing else matters yet, so all of them are asked for right here.
  if (!courts) return <section class="panel stack wide first"><h2>{x.t('qk_title')}</h2><Quick x={x} v={v} /></section>
  return todo.length ? <div class="note"><h3>{x.t('o_open_steps')}</h3><ul class="plain-list">{todo.map(([k, to]) => <li><a href={to}>{x.t(k)}</a></li>)}</ul></div> : null
}
/** The week in one sentence, then in a picture. Money of two countries is never put in one picture. */
const WeekBox = ({ x, all, desk }: { x: C.Ctx; all: O.Glance[]; desk: string }) => {
  const { t } = x, each = (f: (g: O.Glance) => number) => all.reduce((n, g) => n + f(g), 0), T = all[0]!.week.days.at(-1)!.day, /** Seven names under seven bars, so Arabic leaves out "the". */ names = dayNames(x.lang).map((n) => n.replace(/^ال/, ''))
  const games = each((g) => g.week.bookings), gone = each((g) => g.week.no_shows), full = [each((g) => g.week.minutes), each((g) => g.week.open_minutes)] as const, was = each((g) => g.week.before_minutes)
  if (!games && !gone && !each((g) => Math.abs(g.week.income) + g.week.before_income + g.week.before_minutes)) return <section class="panel stack sevendays"><h2><small>{t('o_week')}</small>{t('ch_start')}</h2><p>{t('ch_start_s')}</p></section>
  const money = [...Map.groupBy(all, (g) => g.venue.currency)].map(([cur, list]) => {
    const cash = (n: number) => C.money(x.lang, n, cur), of = (f: (g: O.Glance) => number) => list.reduce((n, g) => n + f(g), 0), now = of((g) => g.week.income), was = of((g) => g.week.before_income)
    const days = all[0]!.week.days.map((d, i) => ({ day: d.day, now: of((g) => g.week.days[i]!.income), was: of((g) => g.week.days[i]!.before_income), min: of((g) => g.week.days[i]!.minutes), open: of((g) => g.week.days[i]!.open_minutes) })), bare = (n: number) => new Intl.NumberFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { maximumFractionDigits: 0 }).format(Number(major(n, cur)))
    const cols = days.map((d): Column => ({ name: d.day === T ? t('today') : names[new Date(d.day).getUTCDay()]!, value: d.now, href: `${desk}?date=${d.day}&view=list`, cap: d.now ? bare(d.now) : '0',
      tip: [C.fmtDay(d.day, x.lang, 'UTC'), cash(d.now), t(d.day === T ? 'ch_tip_by' : 'ch_tip_was', { p: cash(d.was) }), ...(d.open ? [t('ch_tip_full', { n: percent(d.min, d.open) })] : [])] }))
    return { any: now > 0 || was > 0, cols, say: t(now ? 'ch_in' : 'ch_none', { p: cash(now) }), up: Math.sign(now - was), than: !was ? '' : now === was ? t('ch_same') : t(now > was ? 'ch_more' : 'ch_less', { p: cash(Math.abs(now - was)) }) }
  })
  /** As high as the list of courts beside it leaves room for, a line of 30 for each. */
  const high = Math.min(260, 150 + 30 * Math.max(0, each((g) => g.courts.length) - 6))
  return <section class="panel sevendays"><div class="said num"><h2><small>{t('o_week')}</small>{money.map((m) => <span>{m.say}</span>)}</h2>{money.map((m) => m.than && <C.Than up={m.up}>{m.than}</C.Than>)}</div>
    {money.some((m) => m.any) && <div class="stack">{money.map((m) => m.any && <Columns x={x} label={t('ch_days')} cols={m.cols} high={high} />)}</div>}
    <dl class="gauges num"><div><dt>{t('o_fill')}</dt><dd class="of"><ul class="pair"><li><span>{t('pc_now')}</span><Meter x={x} part={share(...full)} /><b>{percent(...full)}%</b></li>{was > 0 && <li class="soft"><span>{t('pc_was')}</span><Meter x={x} part={share(was, full[1])} tone="was" /><b>{percent(was, full[1])}%</b></li>}</ul></dd></div>
      <div><dt>{t('o_lost')}</dt><dd class={gone ? 'bad' : undefined}>{sums(x, O.sum(all.map((g) => ({ currency: g.venue.currency, n: g.week.lost }))))}</dd><dd class="of">{gone > 0 ? <ul class="pair"><li><span>{t('ch_gone', { n: gone, m: gone + games })}</span><Meter x={x} part={share(gone, gone + games)} tone="bad" /><b>{percent(gone, gone + games)}%</b></li></ul> : <small>{t(games ? 'o_lost0' : 'ch_no_games')}</small>}</dd></div></dl></section>
}

/** What can still be sold today comes first, with the one thing that sells it. */
const TodayBox = ({ x, all, one, color, desk }: { x: C.Ctx; all: O.Glance[]; one?: string; color: (id: number) => string; desk: string }) => {
  // Hours of a venue that takes no bookings can't be sold. The box says so, and turning bookings on comes first.
  const { t } = x, on = all.filter((g) => g.venue.status === 'live'), shut = all.filter((g) => g.venue.status !== 'live'), sell = on.filter((g) => g.empty_minutes >= 60).sort((a, b) => b.empty_minutes - a.empty_minutes), hours = Math.round(on.reduce((n, g) => n + g.empty_minutes, 0) / 30) / 2, any = sell.length > 0
  const to = x.practice ? undefined : (sell.length ? sell : on).find((g) => g.reachable), money = [...Map.groupBy(all, (g) => g.venue.currency)].map(([cur, list]) => ({ cur, came: list.reduce((n, g) => n + g.week.days.at(-1)!.income, 0), left: list.reduce((n, g) => n + g.left, 0) })).filter((m) => m.came || m.left)
  return <section class={`panel stack todaybox ${on.length ? '' : 'asleep'}`}><h2><small>{t('o_today')}</small>{!on.length ? t('ch_shut') : any ? t(hours === 1 ? 'ch_sell1' : 'ch_sell', { n: hours }) : t('ch_sold')}</h2>
    <Today x={x} all={on} color={color} desk={desk} />
    {/* Two ways to fill the same hours, so they look like two of a kind: one tells people, the other makes it cheaper. */}
    <div class="sells">{shut.map((g) => <form method="post" action={`/manage/${g.venue.slug}/live`}><input type="hidden" name="back" value={x.path} /><button class={`sell off ${on.length ? '' : 'main'}`} name="on" value="1"><C.Icon name="power" /><span><b>{t(on.length ? 'ch_open_at' : 'ch_open', { v: C.venueName(x, g.venue) })}</b><small>{g.empty_minutes ? t('ch_open_s', { h: hoursText(x, g.empty_minutes) }) : t('ch_open_s0')}</small></span></button></form>)}{to && <a class={`sell ${any ? 'main' : ''}`} href={`/manage/${to.venue.slug}/offers?about=${any ? 'today' : 'tomorrow'}`}><C.Icon name="chat" /><span><b>{t(any ? 'ch_fill' : 'ch_next')}</b><small>{t('ch_fill_s')}</small></span></a>}{any && <a class="sell" href={`/manage/prices?${new URLSearchParams({ ...(one ? { venue: one } : {}), when: 'today' })}`}><C.Icon name="prices" /><span><b>{t('ch_happy')}</b><small>{t('ch_happy_s')}</small></span></a>}</div>
    {money.map((m) => <div class="daymoney num"><Meter x={x} part={share(m.came, m.came + m.left)} /><dl><div><dt>{t('o_came')}</dt><dd>{C.money(x.lang, m.came, m.cur)}</dd></div><div><dt>{t('o_left')}</dt><dd>{C.money(x.lang, m.left, m.cur)}</dd></div></dl></div>)}</section>
}

/** The week, today, and which hours are busy. */
export const Glance = ({ x, all, one, desk, color, hours }: { x: C.Ctx; all: O.Glance[]; color: (id: number) => string; hours: E.Week[]; /** The page is about this venue only. */ one?: string; /** The bookings page, which a day of the week opens. */ desk: string }) => { const list = all.filter((g) => g.courts.length); return list.length ? <div class="glance" data-live="sum"><TodayBox x={x} all={list} one={one} color={color} desk={desk} /><WeekBox x={x} all={list} desk={desk} /><Busy x={x} venues={all.map((g) => g.venue)} hours={hours} one={one} /></div> : null }
/** An assistant asked for something that waits for a yes. */
export const Yes = ({ x, n }: { x: C.Ctx; n: number }) => n > 0 ? <a class="panel nudge ask" href="/manage/settings?open=assistant#assistant"><span><b>{x.t(n === 1 ? 'as_wait1' : 'as_wait', { n })}</b></span><span class="btn sm">{x.t('as_see')}</span></a> : null

const Log = ({ x, list, more, undo, f }: { x: C.Ctx; list: H.Entry[]; more: boolean; undo: Undo; f: { venue?: string; show?: H.Group; booking?: number } }) => {
  const { t } = x, to = (o: Record<string, string | undefined>) => { const q = new URLSearchParams(Object.entries({ venue: f.venue, show: f.show, ...o }).filter((e): e is [string, string] => !!e[1])); return q.size ? `/manage/history?${q}` : '/manage/history' }
  return <C.Page x={x} title={t('o_history')} venue={{ on: 'history' }}>
    <VenueBar x={x} on={f.venue} all={f.booking ? '/manage/history' : to({ venue: undefined })} to={(s) => f.booking ? `/manage/history?venue=${s}` : to({ venue: s })} />
    {f.booking ? <C.Way to={`/manage/${f.venue}/bookings/${f.booking}`} name={t('nv_booking')} title={t('h_title')} /> : <section class="panel stack"><div class="stack tight"><h1 class="h2">{t('h_title')}</h1><p class="soft">{t('h_text')}</p></div>
      <nav class="chips" aria-label={t('h_show')}><a href={to({ show: undefined })} aria-current={!f.show ? 'true' : undefined}>{t('h_all')}</a>{(Object.keys(H.GROUPS) as H.Group[]).map((g) => <a href={to({ show: g })} aria-current={f.show === g ? 'true' : undefined}>{t(`h_g_${g}`)}</a>)}</nav></section>}
    {list.length ? <Entries x={x} list={list} where={!f.venue || f.venue.includes(',')} undo={undo} /> : <p class="panel">{t('h_none')}</p>}
    {more && <a class="btn quiet" href={to({ before: String(list.at(-1)!.id) })}>{t('h_older')}</a>}
  </C.Page>
}

export { unit } from './prices.tsx'

export function registerOwner(app: App, kit: Kit) {
  const { db, cfg, me, form, go } = kit
  /** Only invited people reach a site that isn't production, so nobody's first venue waits to be checked there. */
  const trust = cfg.env === 'dev' || cfg.env === 'test'
  /** The venues a page is about: all of mine, or the ones in the address. */
  const scope = async (c: Ctx, user: User) => {
    const slug = c.req.query('venue')
    if (!slug || slug.includes(',')) return C.someOf(c.get('x').mine, slug)
    const v = await V.getVenue(db, slug)
    await V.requireStaff(db, user, v.id)
    return [v]
  }
  /** Somebody without a venue has nothing here, so they get the front page (with the players' side on, that page is about games, so the form for a venue). A message on the way there goes along. */
  const none = async (c: Ctx) => { const says = getCookie(c, 'flash'); if (says) setCookie(c, 'flash', says, { path: '/', httpOnly: true, sameSite: 'Lax', secure: cfg.baseUrl.startsWith('https:'), maxAge: 60 }); return c.redirect(cfg.players === false ? '/' : '/manage/new', 303) }

  app.get('/manage', async (c) => {
    const user = me(c), x = c.get('x')
    if (!x.mine.length) return none(c)
    // With one venue, all venues and that venue are the same page.
    if (x.mine.length === 1) return c.redirect(`/manage/${x.mine[0]!.slug}${new URL(c.req.url).search}`)
    return deskPage(db, user, c, x.mine, undefined, cfg.baseUrl)
  })
  app.get(`/manage/${C.SOME}`, async (c) => {
    const user = me(c), x = c.get('x'), list = C.someOf(x.mine, c.req.param('some'))
    if (list.length === 1 || list.length === x.mine.length) return c.redirect(`/manage${list.length === 1 ? `/${list[0]!.slug}` : ''}${new URL(c.req.url).search}`)
    return deskPage(db, user, c, list, undefined, cfg.baseUrl)
  })
  // The long list of venues sends its ticks here, with the addresses of the page it was opened on.
  app.get('/manage/pick', (c) => {
    me(c)
    const own = c.get('x').mine, q = c.req.query(), list = C.someOf(own, c.req.queries('v')?.join(',')), names = C.namesOf(own, list), to = !names ? q.all : (names.includes(',') ? q.some : q.one)?.replace(/~|%7E/, names)
    return c.redirect(/^\/manage(\/[\w,/-]*)?(\?[^#\s\\]*)?$/.test(to ?? '') ? to! : '/manage')
  })
  app.get('/manage/bookings', (c) => { me(c); return c.redirect('/manage') })

  registerHome(app, { ...kit, scope, none })
  registerPrices(app, { ...kit, scope, none })
  registerMoney(app, { ...kit, none })
  app.get('/manage/history', async (c) => {
    const user = me(c), x = c.get('x'), q = c.req.query(), booking = Number(q.booking) || undefined
    const b = booking ? await B.getBooking(db, booking) : undefined
    const about = b ? [] : await scope(c, user), venues = b ? [b.venue_id] : about.map((v) => v.id), show = H.isGroup(q.show) ? q.show : undefined
    if (!venues.length) return none(c)
    const r = await H.history(db, user, venues, { group: show, booking, before: Number(q.before) || undefined })
    const undo: Undo = new Map((await Promise.all(about.map(async (v) => ({ v, last: await P.lastChange(db, v) })))).flatMap(({ v, last }) => last ? [[v.id, { batch: last.batch, n: last.rows.length }] as const] : []))
    return c.html(<Log x={x} {...r} undo={undo} f={{ venue: b ? b.slug : q.venue?.includes(',') ? C.namesOf(x.mine, about) : q.venue, show, booking }} />)
  })

  app.get('/manage/new', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x
    if (!user.name) throw new AppError('err_name')
    return c.html(<C.Page x={x} title={t('o_add')} narrow={!x.mine.length} venue={{ on: x.mine.length ? 'setup' : undefined }}>{x.mine.length > 0 && <VenueBar x={x} all="/manage/settings" to={(s) => `/manage/${s}/setup`} adding />}
      <div class="stack"><div class="stack tight"><h1>{t('o_add')}</h1><p class="soft">{t(x.mine.length || trust ? 'o_add_text' : 'o_add_check')}</p></div>
      <div class="panel"><NewVenue x={x} areas={await V.areas(db, x.city.id)} quick={trust || x.mine.length > 0} /></div></div></C.Page>)
  })
  app.post('/manage/new', async (c) => {
    const f = await form(c), x = c.get('x'), user = me(c), more = await moreOf(c), first = f.open ? quickOf(x, f, x.city.currency) : undefined
    const given = { ...detailsOf(f), sports: first?.sorts.map((s) => s.sport) ?? more.sports, logo: more.logo }
    const r = first ? await V.addWithCourts(db, user, x.city, given, first, trust) : await V.addVenue(db, user, x.city, given, trust)
    if (!r.known) return go(c, '/manage', 'claim_sent')
    return first ? opened(c, await V.getVenue(db, r.slug), true) : go(c, `/manage/${r.slug}`, 'o_added')
  })
  /** After the first courts: opens the venue when that was the button. Then the booking link is there to be sent. */
  const opened = async (c: Ctx, v: V.Venue, added: boolean) => {
    const live = (await form(c)).live === '1'
    if (added && live) await V.setLive(db, me(c), v, true)
    return !added ? c.redirect(courtsUrl(v.slug), 303) : live ? go(c, `/manage/${v.slug}/setup`, 's_now_on') : go(c, courtsUrl(v.slug), 'saved')
  }
  app.post('/manage/:slug/first-courts', async (c) => { const user = me(c), v = await V.getVenue(db, c.req.param('slug')); await V.requireStaff(db, user, v.id); return opened(c, v, await V.firstCourts(db, user, v.id, quickOf(c.get('x'), await form(c), v.currency))) })
}

/** Whoever's venue is here at once adds its courts in the same go. One that is checked first has nobody yet who may add them. */
export const NewVenue = ({ x, areas, quick }: { x: C.Ctx; areas: Area[]; quick: boolean }) => !quick ? <form class="f" method="post" action="/manage/new" enctype="multipart/form-data"><p class="soft">{x.t('o_add_need')}</p><Details x={x} areas={areas} /><button class="btn go full">{x.t('o_add')}</button></form>
  : <form class="f quick" method="post" action="/manage/new" enctype="multipart/form-data" data-free={C.freeAsk(x)}><label>{x.t('name_l')}<input name="name_en" maxlength={80} dir="auto" required /></label><QuickFields x={x} currency={x.city.currency} />
    <details><summary>{x.t('qk_more')}</summary><div class="f-more"><Details x={x} areas={areas} rest /></div></details><QuickSave x={x} /></form>
/** The words and numbers of the form. A place pasted from Google Maps counts more than the pin, because the page empties that field when the pin moves. */
export const detailsOf = (f: Partial<Record<string, string>>): V.Details => {
  const place = f.where ? readPlace(f.where) : null
  if (place?.short && !f.lat) throw new AppError('err_short')
  return { name_en: f.name_en, name_ar: f.name_ar, about: f.about, area: f.area, address: f.address, lat: place?.lat ?? f.lat, lng: place?.lng ?? f.lng, phone: f.phone, whatsapp: f.whatsapp }
}
/** What the form can hold several of, and its logo: made small by the page and sent as text, or the file itself where scripts are off. */
export async function moreOf(c: Ctx) {
  const b = await c.req.parseBody({ all: true }), small = /^data:image\/[a-z]+;base64,([\w+/=]+)$/.exec(String(b.logo_data ?? ''))?.[1], file = [b.logo].flat()[0]
  const bytes = small ? Buffer.from(small, 'base64') : file instanceof File && file.size ? new Uint8Array(await file.arrayBuffer()) : undefined
  return { sports: b.sport === undefined && !b.sports ? undefined : [b.sport ?? []].flat().filter((s) => typeof s === 'string'), logo: bytes && readLogo(bytes), off: b.logo_off === '1' }
}
/** The logo is what to press to change it, or to drop another picture on. The real file field lies over it, so both work without a script. */
const LogoPick = ({ x, v }: { x: C.Ctx; v?: V.Venue }) => { const { t } = x; return <div class="logopick" role="group" aria-label={t('logo_l')} data-logo data-bad={t('err_logo')}>
  <label class="drop">{v ? <Logo x={x} v={v} /> : <i class="vlogo" aria-hidden="true"><C.Icon name="image" /></i>}<b>{t(v?.logo ? 'logo_other' : 'logo_pick')}</b><input type="file" name="logo" accept="image/png,image/jpeg,image/webp" /></label>
  <input type="text" hidden name="logo_data" autocomplete="off" />
  {v?.logo && <label class="check"><input type="checkbox" name="logo_off" value="1" />{t('logo_off')}</label>}<p role="status"></p></div> }
/** The sports customers see. One that has a court here is only said, because it can't be taken away. The ones the venue doesn't have lie folded. */
const Sports = ({ x, v, courts }: { x: C.Ctx; v?: V.Venue; courts: V.Court[] }) => { const { t } = x, busy = new Set<string>(courts.filter((c) => c.active).map((c) => c.sport)), on = SPORTS.filter((s) => !busy.has(s) && v?.sports.includes(s)), rest = SPORTS.filter((s) => !busy.has(s) && !on.includes(s))
  const Tick = ({ s }: { s: string }) => <label><input type="checkbox" name="sport" value={s} checked={on.includes(s as never)} /><span><CourtTag c={{ name: t(s), sport: s }} /></span></label>
  return <fieldset class="sports"><legend>{t('sports_l')}</legend><input type="hidden" name="sports" value="1" />
    <div class="pick">{[...busy].map((s) => <CourtTag c={{ name: t(s), sport: s }} />)}{on.map((s) => <Tick s={s} />)}{!busy.size && !on.length && rest.map((s) => <Tick s={s} />)}
    {(busy.size > 0 || on.length > 0) && <details><summary>{t('sports_add')}</summary><div class="pick f-more">{rest.map((s) => <Tick s={s} />)}</div></details>}</div></fieldset> }
/** The venue as a customer meets it: its sign, its words and its sports, beside them where it is, and under both how to reach it. The same fields for a new venue and an old one. */
export const Details = ({ x, v, courts = [], areas, rest }: { x: C.Ctx; v?: V.Venue; courts?: V.Court[]; areas: Area[]; /** Without the name and the sports, which were asked before. */ rest?: boolean }): Child => { const { t } = x; return <div class="venueface">
  <div class="stack"><div class="sign"><LogoPick x={x} v={v} /><div class="stack">{!rest && <label>{t('name_l')}<input name="name_en" maxlength={80} value={v?.name_en} required /></label>}<label>{t('name_ar_l')}<input name="name_ar" maxlength={80} dir="rtl" value={v?.name_ar ?? ''} /></label></div></div>
    <label>{t('about_l')}<textarea name="about" rows={3} maxlength={600} dir="auto" placeholder={t('about_hint')}>{v?.about}</textarea></label>
    {!rest && <Sports x={x} v={v} courts={courts} />}</div>
  <SpotPicker x={x} lat={v?.lat ?? null} lng={v?.lng ?? null} areas={areas} />
  <div class="reach"><label>{t('area')}<input name="area" maxlength={60} placeholder={t('area_hint')} value={v?.area ?? ''} /></label><label>{t('address_l')}<input name="address" maxlength={160} dir="auto" value={v?.address ?? ''} /></label><label>{t('phone')}<input name="phone" type="tel" dir="ltr" value={v?.phones[0] ?? ''} /></label><label>{t('whatsapp')}<input name="whatsapp" type="tel" dir="ltr" value={v?.whatsapp ?? ''} /></label></div></div> }
