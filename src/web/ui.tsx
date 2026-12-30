import { BUILD } from '../build.ts'
import type { Child } from 'hono/jsx'
import { AppError, DEFAULT_SPOTS, SPORTS, addDays, parseMoney, today, type City, type User } from '../core/base.ts'
import type { Counter } from '../core/desk.ts'
import { free, needsKeeper, type Match } from '../core/matches.ts'
import { AREAS_AR, marks as courtMarks, type Venue } from '../core/venues.ts'
import { canCancel, noticeFrom, thoughtsEnd, type Booking } from '../core/bookings.ts'
import { BRAND, BY, FULL_NAME } from '../brand.ts'
import { Emblem, Icon, MOON, SUN } from './art.tsx'
import type { Tester } from '../core/testers.ts'
import { CommentBar } from './commentbar.tsx'
import { Court, Mark } from './court.tsx'
import { Pics } from './pick.tsx'
import { LANGS, RTL, dayNames, fmtDay, fmtDayShort, fmtHour, fmtSpan, fmtTime, hasKey, levelRange, money, spotsLeft, translator, type Lang, type T } from './i18n.ts'
import { FROM_RIGHT, TONGUES, type Tongue } from './i18n-front.ts'

export interface Ctx { t: T; /** The practice venue of somebody who opened the demo link. */ trying?: Venue; /** They are at the demo's address or in a practice venue: nothing leads out of it, and the line at the top says what it is. */ practice?: boolean; /** Seconds until whoever is signed in at a shared counter is signed out, without a press. */ quiet?: number; /** They signed in there just now. */ arrived?: boolean; /** Venues that say this person is their cashier, and wait for a yes or no. */ offers?: { cashier: number; name_en: string; name_ar: string | null }[]; /** Public courts and the games on them are shown. */ duels?: boolean; /** Friends can pay for a booking together. */ shares?: boolean; /** Whoever books hears about it on WhatsApp. */ wa?: boolean; /** They chose the dark look for the venue pages. */ dark?: boolean; comma: string; lang: Lang; user?: User; /** Whoever is signed in as admin in this browser. `user` is the same person on the admin's own pages, and the ordinary account on every other one. */ admin?: User; /** The demo, where a button signs people in. */ button?: boolean; city: City; cities: City[]; path: string; url: string; /** Shown beside the name everywhere but production. */ env?: 'Dev' | 'Test'; /** The public site, where real people write to real venues. */ real?: boolean; /** Somebody in the demo who only books: they find the venues on the map, and nothing else of the players' side. */ booker?: boolean; /** This is the computer that can let a phone in. */ phone?: boolean; /** The strip at the top that says this is not the real site. */ note?: 'demo' | 'test'; /** Comments on the pages are on, and the page of the walk they are at. */ comments?: { step: number; tester?: Tester }; unread?: number; /** The venues this person runs. */ mine: (Venue & { hue?: Record<string, number> })[]; /** Venues where this person is a cashier, in their own account. */ desks?: Counter[]; /** A front desk is connected to this browser with a link. */ counter?: boolean; /** What this person is here for at the moment, when their account can do more than one thing. */ as?: Role; /** The players' side is shown. It waits until there are venues to play at. */ players?: boolean; /** The person runs a venue here, or looks after the site. */ venueSide?: boolean; flash?: { text: string; bad?: boolean; /** Something was taken away or put back. */ gone?: boolean; /** A customer who has to hear it from the venue: their booking, name and number. */ tell?: { to: string; name: string; tel: string } } }

/** What one account can be here for. Everybody can play; the others depend on what a venue gave them. */
export type Role = 'play' | 'desk' | 'venue'
export const rolesOf = (x: Pick<Ctx, 'mine' | 'desks' | 'practice'>): Role[] => [...(x.practice ? [] : ['play' as const]), ...(x.mine.length || x.desks?.length ? ['desk' as const] : []), ...(x.mine.length ? ['venue' as const] : [])]
/** The ways between them, one line each. The front desk is a form, because opening it connects this browser. */
export const RoleRows = ({ x, here, at }: { x: Ctx; here: Role; at?: string }) => {
  const { t } = x, named = (v: { name_en: string; name_ar: string | null }[]) => v.length > 2 ? t('ro_places', { n: v.length }) : v.map((k) => venueName(x, k)).join(x.comma), places = [...new Map([...x.mine, ...(x.desks ?? [])].map((v) => [v.slug, v])).values()]
  const Row = ({ k, icon, s }: { k: Role; icon: string; s?: string }) => <><Icon name={icon} /><span><b>{t(`ro_${k}`)}</b>{s && <small>{s}</small>}</span>{here === k && <Icon name="check" />}</>
  return <ul class="roles">{rolesOf(x).map((k) => <li>{here === k ? <div aria-current="true">{k === 'play' ? <Row k={k} icon="play" s={t('ro_play_s')} /> : <Row k={k} icon={k === 'desk' ? 'cash' : 'venues'} s={k === 'venue' ? named(x.mine) : undefined} />}</div>
    : k === 'desk' ? <form method="post" action="/desk/open">{at && !at.includes(',') && <input type="hidden" name="venue" value={at} />}<button><Row k={k} icon="cash" s={named(places)} /></button></form>
    : <a href={k === 'play' ? '/venues?side=play' : '/manage/home'}><Row k={k} icon={k === 'play' ? 'play' : 'venues'} s={k === 'play' ? t('ro_play_s') : named(x.mine)} /></a>}</li>)}</ul>
}

/** The address without a language, and facts for search engines. */
/** The address of a page in one language, for search engines. */
/** The address of a page in one language. English is what somebody gets who asks for no language, as search engines do, so it needs nothing added. */
export const inLang = (url: string, lang: string) => { const u = new URL(url); if (lang !== 'en') u.searchParams.set('lang', lang); return u.href }
export interface Seo { url: string; data?: object }
/** What happened when these are said: something was taken away or put back. The note says so in grey instead of green. */
export const TOOK = new Set(['v_removed', 'tx_gone', 'people_out_done', 'out_done', 'deleted', 'game_cancelled', 'as_off', 'p_undone', 'p_ended', 'cl_undone', 'cc_undone', 'dk_left', 'dk_cut_done', 'dk_stopped', 'dk_dropped', 'ph_closed', 'mo_gone'])
/** What the venue's side is about. Everything has one place in one of these; the venue tabs under them say where. */
const SUBJECTS = [['home', 'home', 'hm_home'], ['desk', 'desk', 'o_desk'], ['customers', 'teams', 'cu_tab'], ['prices', 'map_l', 'o_prices'], ['accounts', 'accounts', 'o_accounts'], ['setup', 'setup', 'setup_s']] as const
export type Subject = (typeof SUBJECTS)[number][0]
export const subjectName = (t: T, k: Subject) => t(SUBJECTS.find((s) => s[0] === k)![2])
/** The pages of whoever runs the site, in the same bar. Only pages that ask for `admin` show it, and those are for admins only. */
const ADMIN = [['today', 'home', '/admin'], ['outreach', 'phone', '/admin/outreach'], ['people', 'teams', '/admin/people'], ['weekly', 'send', '/admin/weekly'], ['stats', 'accounts', '/admin/stats'], ['map', 'map_l', '/admin/map'], ['feedback', 'chat', '/admin/feedback'], ['costs', 'coins', '/admin/costs']] as const
/** Pages of all venues together, which are not a venue's name. */
const SHARED = new Set(['home', 'prices', 'money', 'history', 'new', 'assistants', 'bookings', 'customers', 'settings'])
/** The venue a page is about, read from its address, or several of them as "north,south". Somebody with one venue is always there. */
export const placeOf = (x: Pick<Ctx, 'path' | 'mine'>) => {
  const u = new URL(x.path, 'http://x'), own = /^\/manage\/([\w,-]+)/.exec(u.pathname)?.[1], slug = own && !SHARED.has(own) ? own : /^\/manage(\/|$)/.test(u.pathname) ? u.searchParams.get('venue') : undefined
  return slug && /^[\w,-]+$/.test(slug) ? slug : x.mine.length === 1 ? x.mine[0]!.slug : undefined
}
/** In a route: several venues at once, as "north,south". */
export const SOME = ':some{[\\w,-]+,[\\w,-]+}'
/** The venues of this person an address names. Without any name: all of them. */
export const someOf = <T extends { slug: string }>(mine: T[], at?: string) => { if (!at) return mine; const names = new Set(at.split(',')), list = mine.filter((v) => names.has(v.slug)); if (!list.length) throw new AppError('err_not_found', 404); return list }
/** Several venues as an address names them, always in the same order. All of them need no name. */
export const namesOf = (mine: { slug: string }[], list: { slug: string }[]) => list.length === mine.length ? undefined : list.map((v) => v.slug).join(',')
/** Where a subject opens. The venue stays the same; without one it is all of them. */
export const subjectUrl = (x: Pick<Ctx, 'mine'>, k: Subject | 'history', at?: string) => {
  const one = at ?? (x.mine.length === 1 ? x.mine[0]!.slug : undefined), many = (p: string) => at && x.mine.length > 1 ? `${p}?venue=${at}` : p
  return k === 'desk' ? (at ? `/manage/${at}` : '/manage') : k === 'customers' || k === 'setup' ? (one ? `/manage/${one}/${k}` : !x.mine.length ? '/manage' : k === 'setup' ? '/manage/settings' : '/manage/customers') : many(`/manage/${k === 'accounts' ? 'money' : k}`)
}
/** The languages in the switch at the top, as short as they get. */
const SHORT: Record<Lang, string> = { en: 'EN', ar: 'ع' }
const Langs = ({ x, href }: { x: Ctx; /** This page in the other language. */ href: string }) => <span class="langs" dir="ltr" role="group" aria-label={x.t('lang_l')}>{LANGS.map((l) => (l === x.lang ? <b lang={l} aria-current="true">{SHORT[l]}</b> : <a href={href} lang={l} aria-label={x.t('other_lang')} title={x.t('other_lang')}>{SHORT[l]}</a>))}</span>
/** The front page speaks more languages than the pages behind it, so there it is a list. It opens without a script. */
const Tongues = ({ x, on, url }: { x: Ctx; on: Tongue; url: string }) => <details class="tongues"><summary><Icon name="globe" /><span class="sr">{x.t('lang_l')}: {TONGUES.find(([l]) => l === on)![1]}</span><b aria-hidden="true">{on === 'ar' ? SHORT.ar : on.toUpperCase()}</b></summary><ul>{TONGUES.map(([l, name]) => <li><a href={`${url}?lang=${l}`} lang={l} hreflang={l} dir={FROM_RIGHT.includes(l) ? 'rtl' : 'ltr'} aria-current={l === on ? 'true' : undefined}>{name}</a></li>)}</ul></details>
/** The same switch as a line of a list on a phone. */
export const LangRow = ({ x, href }: { x: Ctx; href: string }) => <div class="langrow"><Icon name="globe" /><span>{x.t('lang_l')}</span><Langs x={x} href={href} /></div>
/** More venues than this don't fit beside each other. The rest wait in a list with a search. */
export const FIT = 4
/** On a phone: the venue that is open, at the top of the page. It opens the list that VenueBar brings along. */
const Where = ({ x, at }: { x: Ctx; at?: string }) => { const several = at?.includes(','), v = several ? undefined : x.mine.find((m) => m.slug === at)
  return (!at || several || v) ? <button type="button" class="vsw" popovertarget={x.mine.length > FIT ? 'venues' : 'where'} aria-label={x.t('venue_l')}>{v?.logo ? <img src={`/logo/${v.slug}?v=${v.logo}`} alt="" /> : <Icon name="venues" />}<b>{v ? venueName(x, v) : several ? someOf(x.mine, at).map((m) => venueName(x, m)).join(x.comma) : x.t('o_all')}</b><Icon name="down" /></button> : null }
/** On a phone: what is used all day under the thumb, a new booking in the middle, and the rest behind More. The computer has the whole menu at the top instead. */
const PhoneNav = ({ x, at, on, own, look, lang }: { x: Ctx; at?: string; on?: Subject | 'history'; own?: boolean; look: string; lang: { href: string; code: string } }) => {
  const { t } = x, link = (k: Subject | 'history', icon: string, label: string) => <a href={subjectUrl(x, k, at)} aria-current={on === k ? 'true' : undefined}><Icon name={icon} /><span>{t(label)}</span></a>, rest = on === 'customers' || on === 'prices' || on === 'setup' || on === 'history', desk = subjectUrl(x, 'desk', at)
  return <><nav class="nav tabs" aria-label={t('nv_main')}>{link('home', 'home', 'hm_home')}{link('desk', 'desk', 'o_desk')}<a class="plusone" data-add={on === 'desk' ? '' : undefined} href={`${desk}?add=1#add`} aria-label={t('d_booking')}><i><Icon name="plus" /></i></a>{link('accounts', 'accounts', 'o_accounts')}<button type="button" popovertarget="more" aria-current={rest ? 'true' : undefined}><Icon name="more" /><span>{t('nv_more')}</span></button></nav>
    <div class="pop more" id="more" popover="auto" aria-label={t('nv_more')}><div class="sheetrows">{link('customers', 'teams', 'cu_tab')}{link('prices', 'map_l', 'o_prices')}{link('setup', 'setup', 'setup_s')}{link('history', 'history', 'o_history')}</div>
      {!own && <RoleRows x={x} here="venue" at={at} />}<div class="sheetrows small2">{x.user && <a href={own ? '/admin/account' : '/me'}><Icon name="me" /><span>{t(own ? 'ain_mine' : 'nav_me')}</span></a>}<a href={look} rel="nofollow"><Icon name={x.dark ? 'sun' : 'moon'} /><span>{t(x.dark ? 'look_light' : 'look_dark')}</span></a><LangRow x={x} href={lang.href} /></div></div></> }
/** The way back from a page that lies one level deeper, and its title. */
export const Way = ({ to, name, title, text, children }: { to: string; name: string; title?: string; text?: string; children?: Child }) => <div class="way"><a href={to}><Icon name="down" />{name}</a>{title && <div class="row between"><div class="stack tight"><h1>{title}</h1>{text && <p class="soft">{text}</p>}</div>{children}</div>}</div>
export const Page = ({ x: ctx, title, narrow, nav, desc, image, wide, venue, admin, seo, lean, night, sky, tongue, bar, children }: { /** What the front desk has in the bar on top: where, what can be done, and who. */ bar?: { start: Child; end: Child; me: Child }; /** The language of a page that speaks more than LANGS. Its words come with `x.t`. */ tongue?: Tongue; /** A page of the dashboard, for admins. */ admin?: (typeof ADMIN)[number][0] | 'none'; /** Always the dark look of the players' side. */ night?: boolean; /** The booking page in the gamey look: light by day and dark at night. */ sky?: 'day' | 'night'; x: Ctx; title: string; venue?: { on?: Subject | 'history' }; narrow?: boolean; nav?: string; desc?: string; image?: string; seo?: Seo; /** For people who came to do one thing: no menu. */ lean?: boolean; wide?: Child; children?: Child }) => {
  const x = sky ? { ...ctx, dark: sky === 'night' } : ctx, { t } = x
  // An admin has the dashboard's menu wherever they are, also when they run a venue. Only on the venue's own pages it is the venue's, with a line that says so.
  const path = x.path.split('?')[0]!, boss = !!x.user?.is_admin && !x.comments?.tester, side = !!x.admin && /^\/manage(\/|$)/.test(path)
  admin ??= boss && !side && !lean && !night && !sky && (venue || !x.players) ? (/^\/(test|comments)(\/|$)/.test(path) ? 'feedback' : 'none') : undefined
  /** On these pages the admin is signed in as admin, and not with the account that /me and the alerts belong to. */
  const own = boss && !x.button
  // Without the players' side, somebody who runs a venue finds its menu on every page.
  if (admin || (!x.players && !lean && x.mine.length && x.as !== 'play')) venue ??= {}
  const at = venue && placeOf(x), calm = !night && (venue || lean || !x.players)
  /** Somebody who books finds the map and their bookings at the top of every page, also where they add their first venue, except on a venue's own booking page. */
  const phone = !!venue && !admin && !lean && x.mine.length > 0
  const books = !x.players && !admin && (!venue || (path === '/manage/new' && !x.mine.length)) && (!lean || nav === 'venues' || nav === 'bookings' || nav === 'duels')
  /** The front page is two big buttons, so the way to the map and the one for venues aren't there a second time. */
  const front = path === '/' && !venue && !admin
  /** The bar of everybody who books stands still from page to page: public/app.css, "The bar that stands still". */
  const same = books || path.startsWith('/b/')
  /** Whoever can do more than play here moves between those things behind the person's icon. */
  const here: Role = venue && x.mine.length ? 'venue' : 'play', switches = !x.players && !!x.user && !own && !admin && rolesOf(x).length > 1
  const item = (href: string, key: string) => <a href={href} aria-current={nav === key ? 'page' : undefined}><Icon name={key} />{t('nav_' + key)}</a>
  const swap = new URL(x.url)
  const nextLang = LANGS[(LANGS.indexOf(x.lang) + 1) % LANGS.length]!
  swap.searchParams.set('lang', nextLang)
  const look = new URL(x.url)
  look.searchParams.set('look', x.dark ? 'light' : 'dark')
  return (
    <html lang={tongue ?? x.lang} dir={FROM_RIGHT.includes(tongue ?? x.lang) ? 'rtl' : 'ltr'} data-look={calm ? (x.dark ? 'dark' : 'light') : undefined} data-sky={sky}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{`${title} · ${FULL_NAME}${x.env && !x.practice ? ` ${x.env}` : ''}`}</title>
        <meta property="og:title" content={title} /><meta property="og:site_name" content={FULL_NAME} />
        {desc && <><meta name="description" content={desc} /><meta property="og:description" content={desc} /></>}
        {seo && <><link rel="canonical" href={inLang(seo.url, tongue ?? x.lang)} />{(tongue ? TONGUES.map(([l]) => l) : LANGS).map((l) => <link rel="alternate" hreflang={l} href={inLang(seo.url, l)} />)}<link rel="alternate" hreflang="x-default" href={seo.url} /></>}
        {seo?.data && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(seo.data).replace(/</g, '\\u003c') }}></script>}
        {image && <><meta property="og:image" content={image} /><meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" /><meta name="twitter:card" content="summary_large_image" /></>}
        <meta name="theme-color" content={calm ? (x.dark ? '#1c1c1c' : '#fcfcfc') : '#070a26'} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/icon-180.png" />
        <link rel="manifest" href={`/app.webmanifest${/^\/desk(\/|$)/.test(path) ? '?at=desk' : phone ? '?at=venue' : ''}`} />
        <link rel="stylesheet" href="/app.css" />
        <script src="/app.js" defer></script>
        <script src="/pick.js" defer></script>
        {calm && <script src="/guide.js" type="module"></script>}
        {x.comments && !/^\/test(\/(tasks|end))?$/.test(x.path.split('?')[0]!) && <script src="/comments.js" type="module"></script>}
      </head>
      <body data-build={BUILD} class={calm ? (admin ? 'ops adm' : 'ops') : undefined} data-in={x.user ? '' : undefined} data-account={x.user?.id ?? ''} data-lost={t('no_net')} data-leave={JSON.stringify(['lv_title', 'lv_text', 'lv_stay', 'lv_go', 'lv_mark', 'lv_back'].map((k) => t(k, { a: '{a}' })))} data-quiet={x.user && x.quiet !== undefined ? JSON.stringify([x.quiet, t('qu_title'), t('qu_text'), t('qu_stay')]) : undefined} data-close={t('v_close')} data-news={x.user ? t('alerts') : undefined} data-news-x={x.user ? t('v_close') : undefined} data-pick-find={t('pk_find')} data-pick-none={t('pk_none')}>
        {!wide && <a class="skip" href="#main">{t('skip')}</a>}
        {(x.note || x.practice) && <div class={x.practice ? 'demo stay practice' : x.button && /^\/desk(\/|$)/.test(path) ? 'demo stay' : 'demo'}><div class="wrap">{!x.practice && <a class="tell" href="/feedback">{t('fb_short')}</a>}{x.practice ? <>{t('tr_bar')}{!/^\/try\b/.test(path) && <> <a href="/try">{t('tr_bar_a')}</a></>}</> : x.note === 'test' ? t('test_banner') : x.user ? <>{t('demo_as', { n: x.user.name || t('demo_new') })} <a href="/login?switch=1">{t('demo_switch')}</a>{x.phone && <a class="wide-only" href="/phone">{t('ph_short')}</a>}</> : <>{t('demo_banner')}{x.button && !x.comments?.tester && <> <a href="/login?switch=1">{t('demo_switch')}</a></>}</>}</div></div>}
        <header class={same ? 'top same' : 'top'}><div class="wrap">
          <a class="brand" href={admin ? '/admin' : venue && !lean && x.mine.length ? '/manage/home' : x.practice ? '/try' : '/'} dir="ltr"><span>{BRAND}{BY && <small>{BY}</small>}</span>{x.env && !x.practice && <small class="env">{x.env}</small>}{admin && <small class="env who">{t('ad_me')}</small>}</a>{phone && <Where x={x} at={at || undefined} />}{bar?.start}
          {lean ? null : admin ? <nav class="nav seven" aria-label={t('ad_nav')}>{ADMIN.map(([k, icon, href]) => <a href={href} aria-current={admin === k ? 'page' : undefined}><Icon name={icon} />{t(k === 'feedback' && x.comments ? 'ad_testers' : `ad_${k}`)}</a>)}</nav> : venue ? (x.mine.length > 0 || venue.on) && <nav class="nav" aria-label={t('nv_main')}>{SUBJECTS.map(([k, icon, label]) => <a href={subjectUrl(x, k, at)} aria-current={venue.on === k ? 'page' : undefined}><Icon name={icon} />{t(label)}</a>)}</nav>
            : x.players && <nav class="nav">{item('/', 'play')}{item('/venues', 'venues')}{item('/ranks', 'ranks')}{item('/teams', 'teams')}{item('/me', 'me')}</nav>}
          {phone && <PhoneNav x={x} at={at || undefined} on={venue!.on} own={own} look={look.pathname + look.search} lang={{ href: swap.pathname + swap.search, code: nextLang }} />}
          {books && !front && !x.practice && <nav class="tomaps" aria-label={t('nv_main')}><a class="tomap" href="/venues" aria-current={nav === 'venues' ? 'page' : undefined}><Icon name="venues" />{t('nv_map')}</a>{x.duels && <a class="tomap" href="/duels" aria-current={nav === 'duels' ? 'page' : undefined}><Icon name="play" />{t('nav_games')}</a>}</nav>}
          <div class="end">
            {/* First, because not every page has it. What stands after it keeps its place. */}
            {books && !x.user && !x.counter && <a class="tool" href="/mine" aria-current={nav === 'bookings' ? 'page' : undefined} aria-label={t('hm_mine')} title={t('hm_mine')}><Icon name="desk" /><span>{t('hm_mine')}</span></a>}
            {books && !x.user && x.counter && <a class="tool" href="/desk" aria-label={t('dk_name')} title={t('dk_name')}><Icon name="cash" /><span>{t('dk_name')}</span></a>}
            {x.players && !lean && !admin && (x.venueSide || venue) && <nav class="flip" aria-label={t('side')}><a href="/me" aria-current={venue ? undefined : 'true'}>{t('side_me')}</a><a href="/manage" aria-current={venue ? 'true' : undefined}>{t('side_venue')}</a></nav>}
            {venue && !admin && !lean && x.mine.length > 0 && <a class="tool" href={subjectUrl(x, 'history', at)} aria-current={venue.on === 'history' ? 'page' : undefined} aria-label={t('o_history')} title={t('o_history')}><Icon name="history" /><span>{t('o_history')}</span></a>}
            {bar?.end}
            {calm && <a class="look" href={look.pathname + look.search} rel="nofollow" aria-label={t(x.dark ? 'look_light' : 'look_dark')} title={t(x.dark ? 'look_light' : 'look_dark')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={x.dark ? SUN : MOON} /></svg></a>}
            {tongue ? <Tongues x={x} on={tongue} url={path} /> : <Langs x={x} href={swap.pathname + swap.search} />}
            {bar?.me}
            {x.players && !lean && x.cities.length > 1 && <form method="get" action="/" data-auto><select name="city" aria-label={t('city')}>{x.cities.map((c) => <option value={c.slug} selected={c.id === x.city.id}>{venueName(x, c)}</option>)}</select></form>}
            {switches && <button type="button" class="tool rolesw" popovertarget="roles" aria-label={t('ro_switch', { r: t(`ro_${here}`) })} title={t('ro_switch', { r: t(`ro_${here}`) })}><Icon name="me" /><span>{t(`ro_${here}`)}</span><Icon name="down" /></button>}
            {!switches && !x.players && x.user && <a class="tool" href={own ? '/admin/account' : '/me'} aria-current={nav === 'me' ? 'page' : undefined} aria-label={t(own ? 'ain_mine' : 'nav_me')} title={t(own ? 'ain_mine' : 'nav_me')}><Icon name="me" /></a>}
            {x.user && !own && <a class="bell" href="/alerts" aria-label={x.unread ? t('alerts_n', { n: x.unread }) : t('alerts')}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M6 17V10.5a6 6 0 0 1 12 0V17l1.5 2h-15zM10 21.5h4" /></svg>{!!x.unread && <b class="num">{x.unread > 99 ? '99+' : x.unread}</b>}</a>}
            {/* A computer at the front desk is a counter and nobody's own: whoever works there goes to the front desk, and signs in there too. */}
            {!x.user && !x.counter && !x.practice && (!lean || books || path.startsWith('/b/')) && !/^\/admin(\/|$)/.test(path) && (x.duels ? <a class="tool" href={`/login?next=${encodeURIComponent(x.path)}`} aria-label={t('sign_in')} title={t('sign_in')}><Icon name="me" /><span>{t('sign_in')}</span></a> : <a href={`/login?next=${encodeURIComponent(x.path)}`}>{t('sign_in')}</a>)}
          </div>
        </div></header>
        {switches && <div class="pop drop" id="roles" popover="auto" aria-label={t('ro_title')}><RoleRows x={x} here={here} at={at || undefined} /><a class="rolesme" href="/me"><Icon name="me" /><span>{t(here === 'play' ? 'ro_bookings' : 'ro_account')}</span></a></div>}
        {side && <div class="asadmin"><div class="wrap"><span>{t('ad_side_s')}</span><a href="/admin">{t('ad_back')}</a></div></div>}
        {(!lean || nav === 'venues') && !admin && x.offers?.map((o) => <div class="asadmin joboffer"><div class="wrap"><span>{t('jo_ask', { v: `\u2068${venueName(x, o)}\u2069` })}</span><div class="row"><Post to="/me/job" label={t('jo_yes')} cls="sm" fields={{ cashier: o.cashier, ok: 1 }} /><Post to="/me/job" label={t('jo_no')} cls="quiet sm" fields={{ cashier: o.cashier, ok: 0 }} /></div></div></div>)}
        {wide ?? <><main id="main" tabindex={-1} class={narrow ? 'wrap narrow' : 'wrap'}>
          {x.flash && (x.flash.tell ? <div class="flash gone tells" role="status"><span>{x.flash.text}<small>{t('cx_untold', { n: x.flash.tell.name })}</small></span><form method="post" action={`${x.flash.tell.to}/message`} target="_blank"><button class="btn quiet sm say" name="what" value="off" title={t('say_opens')}><Icon name="chat" />{t('whatsapp')}</button></form>{x.flash.tell.tel && <a class="btn quiet sm say" href={`tel:${x.flash.tell.tel}`}><Icon name="phone" />{t('call')}</a>}</div> : <p class={x.flash.bad ? 'flash err' : x.flash.gone ? 'flash gone' : 'flash'} role={x.flash.bad ? 'alert' : 'status'}>{x.flash.text}</p>)}
          {children}
        </main>
        <footer class="wrap foot">{!x.practice && <a class={x.note ? 'small told' : 'small'} href="/feedback">{t('fb_link')}</a>}<a class="small" href="/privacy">{t('privacy')}</a>{books && <a class="small flook" href={look.pathname + look.search} rel="nofollow">{t(x.dark ? 'look_light' : 'look_dark')}</a>}{!x.players && !x.user && !front && !x.practice && !/^\/(desk|for-venues$)/.test(path) && <a class="small" href="/for-venues">{t('fv_short')}</a>}{own ? x.mine.length > 0 && <form method="post" action="/admin/venue"><button class="linkish small">{t('ad_side')}</button></form> : venue && x.admin && (!admin || x.mine.length > 0) && <a class="small" href={admin ? '/manage' : '/admin'}>{t(admin ? 'ad_side' : 'ad_home')}</a>}</footer></>}
        {x.comments && !/^\/test(\/(tasks|end))?$/.test(x.path.split('?')[0]!) && <CommentBar t={t} step={x.comments.step} tester={x.comments.tester} path={x.path} />}
      </body>
    </html>
  )
}

export const venueName = (x: Ctx, v: { name_en?: string | null; name_ar?: string | null }) => (x.lang === 'ar' && v.name_ar) || v.name_en || ''
export const areaName = (x: Ctx, area: string | null | undefined) => (area && x.lang === 'ar' && AREAS_AR[area]) || area || ''
export const sportName = (t: T, s: string) => (hasKey(s) ? t(s) : s)
export const matchTitle = (x: Ctx, m: Match) =>
  m.kind === 'teams' ? x.t('versus', { a: m.home ?? '', b: m.away ?? x.t('open_team') }) : x.t(m.sport)

export const Chips = ({ x, base, sport, extra = {} }: { x: Ctx; base: string; sport?: string; extra?: Record<string, string | undefined> }) => {
  const href = (s?: string) => {
    const q = new URLSearchParams(Object.entries({ ...extra, sport: s }).filter((e): e is [string, string] => !!e[1]))
    return q.size ? `${base}?${q}` : base
  }
  return <nav class="chips" aria-label={x.t('sport')}>
    <a href={href()} aria-current={!sport ? 'true' : undefined}>{x.t('all_sports')}</a>
    {SPORTS.map((s) => <a href={href(s)} aria-current={s === sport ? 'true' : undefined}>{x.t(s)}</a>)}
  </nav>
}

export const Need = ({ x, m }: { x: Ctx; m: Match }) => {
  const n = free(m)
  if (m.status === 'cancelled') return <span class="tag bad">{x.t('off')}</span>
  if (m.kind === 'teams') return n ? <span class="need">{x.t('needs_team')}</span> : <span class="need none">{x.t('full')}</span>
  return n ? <span class="need">{spotsLeft(x.t, n)}</span> : <span class="need none">{x.t('full')}</span>
}
/** Dots alternate between the two halves, so names do too once sides are known. */
const bySides = (names: string[], sides?: (string | null)[]) => {
  if (!sides || sides.some((s) => !s)) return names
  const a = names.filter((_, i) => sides[i] === 'a'), b = names.filter((_, i) => sides[i] === 'b')
  return Array.from({ length: 2 * Math.max(a.length, b.length) }, (_, i) => (i % 2 ? b : a)[i >> 1] ?? null)
}
export const MatchCourt = ({ m }: { m: Match }) => {
  const total = m.kind === 'teams' ? DEFAULT_SPOTS[m.sport as keyof typeof DEFAULT_SPOTS] ?? 10 : m.spots
  // A team waiting for an opponent fills its own half.
  return <Court sport={m.sport} total={total} filled={m.kind === 'teams' ? total : m.joined + m.guests} names={m.kind === 'teams' ? [] : bySides(m.names ?? [], m.sides ?? undefined)} bySide={m.kind === 'teams' && !m.away_team_id} />
}

export const Place = ({ x, m }: { x: Ctx; m: Match }) => m.slug
  ? <>{venueName(x, { name_en: m.venue_en, name_ar: m.venue_ar })}{m.booking_status === 'pending' && <>, {x.t('court_pending')}</>}</>
  : m.place_slug ? <>{venueName(x, { name_en: m.place_en, name_ar: m.place_ar })}{x.comma}{x.t(m.host_booked ? 'host_says' : 'court_open')}</>
  : <>{m.area ? `${areaName(x, m.area)}${x.lang === 'ar' ? '،' : ','} ${x.t('court_open')}` : x.t('court_needed')}</>

export const MatchCard = ({ x, m, tag }: { x: Ctx; m: Match; tag?: string }) => (
  <a class={`card m-${m.mode}`} href={`/games/${m.id}`}>
    <MatchCourt m={m} />
    <div class="in">
      <div class="row between"><span class="when num">{fmtTime(m.starts_at, x.lang, m.tz)}</span><Need x={x} m={m} /></div>
      <h3>{matchTitle(x, m)}{m.kind === 'teams' && <span class="soft">, {x.t(m.sport)}</span>}</h3>
      <p><Place x={x} m={m} /></p>
      <p class="soft small">{levelRange(x.t, m.level_min, m.level_max)}{m.who !== 'anyone' && `, ${x.t(m.who)}`}{m.share_minor > 0 && `, ${x.t('each', { p: money(x.lang, m.share_minor, m.currency) })}`}</p>
      {(tag || needsKeeper(m) || m.is_sample || m.boosted || m.mode !== 'casual') && <p class="row">{m.mode !== 'casual' && <span class={`tag ${m.mode}`}>{x.t(m.mode)}</span>}{m.boosted && <span class="tag spot">{x.t('in_spotlight')}</span>}{needsKeeper(m) && <span class="tag live">{x.t('needs_keeper')}</span>}{tag && <span class="tag live">{tag}</span>}{m.is_sample && <span class="tag">{x.t('sample')}</span>}</p>}
    </div>
  </a>
)

/** What the customer wrote for the venue. */
export const Wish = ({ x, b }: { x: Ctx; b: Pick<Booking, 'customer_note'> }) => <p class="wish"><Icon name="chat" /><span dir="auto"><span class="sr">{x.t('bk_wish')}: </span>{b.customer_note}</span></p>
export const Status = ({ x, b }: { x: Ctx; b: Pick<Booking, 'status'> & Partial<Pick<Booking, 'pool'>> }) => {
  const paying = b.pool && !b.pool.done
  const tone = { pending: 'wait', confirmed: 'ok', completed: 'ok', no_show: 'bad', cancelled: '', declined: 'bad', expired: 'bad' }[b.status]
  return <span class={`tag ${tone}`}>{paying && b.status === 'pending' ? x.t('pl_state', { a: b.pool!.in, n: b.pool!.people }) : x.t(paying && b.status === 'expired' ? 'pl_over' : 's_' + b.status)}</span>
}
/** A name inside a sentence: it stays on one line, and keeps its own direction in Arabic. */
export const solid = (name: string) => `\u2068${name.replaceAll(' ', '\u00a0')}\u2069`
/** Who a booking is for. A game that is open to anybody and a booking without a name say so in the language of the page. */
export const called = (x: Pick<Ctx, 't'>, b: { customer_name: string }) => b.customer_name === 'Open game' ? x.t('cal_open') : b.customer_name === 'No name' ? x.t('no_name') : b.customer_name
export const Post = ({ to, label, cls = 'quiet sm', fields = {} }: { to: string; label: string; cls?: string; fields?: Record<string, string | number> }) => (
  <form method="post" action={to}>{Object.entries(fields).map(([k, v]) => <input type="hidden" name={k} value={String(v)} />)}<button class={`btn ${cls}`}>{label}</button></form>
)

/** The court of a booking and its sport, once when the court is named after it. */
/** How many play on a court: "5 vs 5". Nothing when it isn't known. */
export const sideOf = (x: Pick<Ctx, 't'>, c: { side?: number | null }) => c.side ? x.t('ct_vs', { n: c.side }) : ''
/** What customers call a court: "Football A". */
export const courtName = (x: Pick<Ctx, 't'>, sport: string, mark: string) => `${x.t(hasKey(`on_${sport}`) ? `on_${sport}` : sport)} ${mark}`
/** The court on the page of a booking: as the customer chose it, with the venue's own name beside it when that is another one. */
export const courtBoth = (x: Ctx, b: { court_id: number; court: string; sport: string; side?: number | null; cover?: string | null }, marks: ReturnType<typeof courtMarks>) => { const m = marks.get(b.court_id); if (m && LANGS.some((l) => b.court.toLowerCase() === courtName({ t: translator(l) }, b.sport, m.mark).toLowerCase())) return [courtName(x, b.sport, m.mark), sideOf(x, b), b.cover && x.t(b.cover)].filter(Boolean).join(x.comma); return !m || m.own || b.court.toLowerCase() === x.t(b.sport).toLowerCase() ? courtOf(x, b) : [`${courtName(x, b.sport, m.mark)} (\u2068${b.court}\u2069)`, sideOf(x, b), b.cover && x.t(b.cover)].filter(Boolean).join(x.comma) }
export const courtOf = (x: Ctx, b: { court: string; sport: string; side?: number | null; cover?: string | null }) => [b.court, !b.court.toLowerCase().includes(x.t(b.sport).toLowerCase()) && x.t(b.sport), sideOf(x, b), b.cover && x.t(b.cover)].filter(Boolean).join(x.comma)
/** What somebody has booked, in one line: the courts, the day and the time. */
export const bookedText = (x: Ctx, all: Booking[], marks: ReturnType<typeof courtMarks>) => { const b = all[0]!; return [all.map((k) => { const m = marks.get(k.court_id); return m ? courtName(x, k.sport, m.mark) : k.court }).join(' + '), fmtDay(b.starts, x.lang, b.tz, x.t), fmtSpan(b.starts, b.ends, x.lang, b.tz)].join(x.comma) }
/** Until when it can be cancelled here, or that it is too late. */
/** Until when a booking can be cancelled, and changed when its page offers that too. */
export const cancelText = (x: Ctx, b: Booking, v: { cancel_hours: number }, change: boolean) => !canCancel(b) ? x.t('cancel_late') : !b.moved && v.cancel_hours ? +noticeFrom(b) > Date.now() ? x.t(change ? 'cancel_rule' : 'cancel_only', { n: v.cancel_hours }) : +thoughtsEnd(b) > Date.now() ? +thoughtsEnd(b) === +b.starts ? x.t(change ? 'cancel_rule0' : 'cancel_only0') : x.t(change ? 'cancel_soon' : 'cancel_soon_only', { t: fmtTime(thoughtsEnd(b), x.lang, b.tz) }) : x.t('cancel_none', { n: v.cancel_hours }) : x.t(change ? 'cancel_rule0' : 'cancel_only0')
/** Closes a question or a form that opened in place. Every one needs it: the button that opened it is hidden meanwhile. */
export const Shut = ({ label, sm = true }: { label: string; sm?: boolean }) => <button type="button" class={`btn quiet ${sm ? 'sm ' : ''}js`} hidden data-shut>{label}</button>
/** Something that can't be taken back asks once more, in place. */
export const Sure = ({ to, label, text, yes, no, cls = 'bad', fields }: { to: string; label: string; text?: string; yes: string; no: string; cls?: string; fields?: Record<string, string | number> }) => (
  <details class="sure"><summary class={`btn quiet ${cls}`}>{label}</summary><div class="stack">{text && <p>{text}</p>}<div class="row"><Post to={to} label={yes} cls={cls} fields={fields} /><Shut label={no} sm={cls.includes('sm')} /></div></div></details>
)

// ---- Form pieces ----
export const SportSelect = ({ x, value, name = 'sport' }: { x: Ctx; value?: string; name?: string }) => (
  <label>{x.t('sport')}<select name={name} required>{SPORTS.map((s) => <option value={s} selected={s === value}>{x.t(s)}</option>)}</select><Pics of={SPORTS.map((s) => [s, <Mark sport={s} />])} /></label>
)
export const LevelSelect = ({ x, label, name = 'level', value, required = true }: { x: Ctx; label?: string; name?: string; value?: number; required?: boolean }) => (
  <label>{label ?? x.t('level')}<select name={name} required={required}>{!value && <option value=""></option>}{[1, 2, 3, 4, 5].map((n) => <option value={n} selected={n === value}>{x.t('lvl' + n)}</option>)}</select></label>
)
/** Padel players can bring the 0 to 7 level they have elsewhere. */
export const HeldLevel = ({ x }: { x: Ctx }) => (
  <details data-sport="padel"><summary>{x.t('held')}</summary><label class="f-more">{x.t('held_l')}<input name="outside" inputmode="decimal" placeholder="3.5" maxlength={4} dir="ltr" /></label></details>
)
/** Where somebody wants to play in football. An empty choice means anywhere. */
export const POSITIONS = ['', 'keeper', 'defence', 'midfield', 'attack']
export const PositionSelect = ({ x, value }: { x: Ctx; value?: string | null }) => (
  <label>{x.t('position')}<select name="pos">{POSITIONS.map((p) => <option value={p} selected={p === (value ?? '')}>{x.t(`pos_${p || 'any'}`)}</option>)}</select></label>
)
export const DateInput = ({ x, value, max = 30, min }: { x: Ctx; value?: string; max?: number; min?: string }) => (
  <label>{x.t('date')}<input type="date" name="date" value={value ?? today(x.city.tz)} min={min ?? today(x.city.tz)} max={addDays(today(x.city.tz), max)} required /></label>
)
export const TimeInput = ({ x, label, name = 'time', value }: { x: Ctx; label?: string; name?: string; value?: string }) => (
  <label>{label ?? x.t('time')}<input type="time" name={name} value={value} required /></label>
)
export const LengthSelect = ({ x, value = 60, options = [60, 90, 120] }: { x: Ctx; value?: number; options?: number[] }) => (
  <label>{x.t('length')}<select name="minutes">{options.map((n) => <option value={n} selected={n === value}>{x.t('minutes', { n })}</option>)}</select></label>
)
export const AreaInput = ({ x, value }: { x: Ctx; value?: string | null }) => (
  <label><span>{x.t('area')} <span class="soft">({x.t('optional')})</span></span><input name="area" maxlength={60} placeholder={x.t('area_hint')} value={value ?? ''} /></label>
)
/** Venue names to pick from. Anything else typed is kept as an area. */
export const PlaceInput = ({ x, venues, value }: { x: Ctx; venues: Venue[]; value?: string | null }) => (
  <label><span>{x.t('where_l')} <span class="soft">({x.t('optional')})</span></span><input name="place" list="venues" maxlength={100} placeholder={x.t('where_hint')} value={value ?? ''} autocomplete="off" /><datalist id="venues">{venues.map((v) => <option value={venueName(x, v)}>{v.area ?? ''}</option>)}</datalist></label>
)
export const Radios = ({ name, value, options, legend }: { name: string; value: string; legend: string; options: [string, string][] }) => (
  <fieldset><legend>{legend}</legend><div class="pick">{options.map(([v, l]) => <label><input type="radio" name={name} value={v} checked={v === value} /><span>{l}</span></label>)}</div></fieldset>
)
export const DayPicks = ({ x }: { x: Ctx }) => (
  <fieldset><legend>{x.t('days')}</legend><div class="pick">{dayNames(x.lang).map((d, i) => <label><input type="checkbox" name="days" value={i} /><span>{d}</span></label>)}</div></fieldset>
)
export const VenueTags = ({ x, v }: { x: Ctx; v: Venue }) => <>
  {v.status === 'live' ? <span class="tag live">{x.t('book_here')}</span> : <span class="tag">{x.t('by_phone')}</span>}
  {v.is_sample && <span class="tag">{x.t('sample')}</span>}
</>
export { Icon, courtMarks, fmtDay, fmtDayShort, hasKey, fmtHour, fmtSpan, fmtTime, levelRange, money, MOON, SUN }

// ---- Ranks and progress ----
export { Emblem }
export const rankName = (t: T, b: { tier: string | null; division: number | null; played: number }) =>
  b.tier ? `${t(b.tier)}${b.division ? ` ${['I', 'II', 'III'][b.division - 1]}` : ''}` : t('placing')
export const Bar = ({ value, label }: { value: number; label: string }) => (
  <div class="bar" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}><i style={`width:${Math.round(Math.min(1, value) * 100)}%`}></i></div>
)

/** More or less than before, said the same way on every page: an arrow, a colour and the words. */
export const Than = ({ up, children }: { up: number; children: Child }) => <p class={`mo-than num ${up > 0 ? 'up' : up < 0 ? 'down' : ''}`}>{up !== 0 && <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={up > 0 ? 'M8 2.500l6 9.500H2z' : 'M8 13.500L2 4h12z'} fill="currentColor" /></svg>}<span>{children}</span></p>

/** The question before something becomes free, for the script of the page, and without a script the same as a tick. */
export const freeAsk = (x: Ctx) => JSON.stringify(['pf_ask', 'pf_text', 'pf_no', 'pf_yes'].map((k) => x.t(k)))
export const FreeOk = ({ x }: { x: Ctx }) => <noscript><label class="opt"><input type="checkbox" name="free" value="1" /><span>{x.t('pf_tick')}</span></label></noscript>
/** What was typed becomes free only with that yes. Prices left empty, or not sent, say nothing. */
export const noFree = (f: Partial<Record<string, string>>, currency: string, prices: (string | undefined)[]) => { if (!f.free && prices.some((p) => p?.trim() && parseMoney(p, currency) === 0)) throw new AppError('err_free') }
