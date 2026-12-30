import { randomInt } from 'node:crypto'
import type { Environment } from '../settings.ts'
import * as F from '../core/feedback.ts'
import * as S from '../core/usage.ts'
import { DEMO_PHONES } from '../seed.ts'
import { matchedRoutes } from 'hono/route'
import { Hono, type Context } from 'hono'
import { csrf } from 'hono/csrf'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Child } from 'hono/jsx'
import type { Db } from '../db.ts'
import { AppError, addDays, at, isDate, isSport, major, parseMoney, parseTime, today, DAY, DEFAULT_SPOTS, type City, type User } from '../core/base.ts'
import * as U from '../core/users.ts'
import * as V from '../core/venues.ts'
import * as B from '../core/bookings.ts'
import * as M from '../core/matches.ts'
import * as A from '../core/account.ts'
import * as L from '../core/admin-login.ts'
import { cashierAt, jobOffers } from '../core/desk.ts'
import { listCups } from '../core/cups.ts'
import * as O from '../oauth.ts'
import { dayNames, hasKey, isLang, translator, type Lang } from './i18n.ts'
import { wanted } from './i18n-front.ts'
import { registerVenues } from './venues.tsx'
import { mapUrl, registerDoors } from './doors.tsx'
import { registerRequests } from './request.tsx'
import { countTry, visitorKey, type Form } from '../core/visitors.ts'
import { Logo } from './venuebar.tsx'
import { CupCard, registerCups } from './cups.tsx'
import { registerPlay } from './play.tsx'
import { registerDuels } from './duels.tsx'
import { registerPools } from './pool.tsx'
import { poolPage } from '../core/pools.ts'
import { FULL_NAME } from '../brand.ts'
import { registerComments } from './comments.tsx'
import { registerTesters } from './testers.tsx'
import { registerAdmin } from './admin.tsx'
import { registerMap } from './map.tsx'
import { ADMIN_PAGES, adminCookies, registerAdminLogin } from './admin-login.tsx'
import { registerPhone } from './phone.tsx'
import type { Phone } from '../phone.ts'
import { registerFeedback } from './feedback.tsx'
import { assistantDesks } from '../core/desk.ts'
import { Access, readAccess, registerAssistants } from './assistants.tsx'
import { registerCalendar } from './calendar.tsx'
import { dayText, nightOf } from './book.tsx'
import { VenueMap, registerManage } from './manage.tsx'
import { registerOwner } from './owner.tsx'
import { answerText, DepositNote, friendText, Pages, Reach, Standing, Ticket, TicketDo, TicketRules, Together, bookLink, leadOf, MovedNote, registerLink, sameState, standing, venueSeo, waLink, weekAhead } from './link.tsx'
import { registerDesk } from './desk.tsx'
import { registerRegulars } from './regulars.tsx'
import { registerHours } from './hours.tsx'
import { registerCustomers } from './customers.tsx'
import { TASKS, testerOf } from '../core/testers.ts'
import { registerAlerts } from './alerts.tsx'
import { registerPackages } from './packages.tsx'
import { registerLoyalty } from './loyalty.tsx'
import { registerCoaches } from './coaches.tsx'
import { menu } from '../core/shop.ts'
import { ShopBox, registerShop } from './shop.tsx'
import { registerTry } from './tryout.tsx'
import { TRY_DAYS, asksOf, isTry, maySee, mayTry, plainPath } from '../core/tryout.ts'
import { registerMessages } from './messages.tsx'
import type { Account } from '../core/whatsapp.ts'
import { registerInvoices } from './einvoice.tsx'
import type { Tax } from '../core/einvoice.ts'
import type { Sender } from '../core/reminders.ts'
import { unread } from '../core/alerts.ts'
import * as C from './ui.tsx'
import { adoptBookings, forgetBookings } from './mine.ts'
import { proofKit, registerProof, replies, WaButton, type Proofs } from './proof.tsx'

export type App = Hono<Env>
export type Ctx = Context<Env>
/** Helpers every group of pages uses. */
export interface Kit {
  /** Counts one use of a form that is open to everybody, and stops a visitor who uses it too often. `about` keeps venues apart. */ visit: (c: Ctx, form: Form, about?: string | number) => Promise<void>; visitor: (c: Ctx) => Promise<string | undefined>
  db: Db; cfg: Config; me: (c: Ctx) => User; id: (c: Ctx, name?: string) => number; form: (c: Ctx) => Promise<Record<string, string>>
  go: (c: Ctx, to: string, key?: string, vars?: Record<string, string | number>) => Response; flash: (c: Ctx, key: string, vars?: Record<string, string | number>, bad?: boolean) => void
  /** Proving a number on WhatsApp. */ proofs: Proofs; /** What follows once a number is proven: they are signed in and go on to `next`, or are asked first whose account it is. */ settle: (c: Ctx, r: U.Entered, next: string) => Promise<Response>
  /** Signs this browser in as this person, and out again. */ enter: (c: Ctx, userId: number, keep?: boolean) => Promise<void>; /** `keep` leaves the account that was here signed in on the server, to come back to. */ out: (c: Ctx, keep?: boolean) => Promise<void>; /** Signs everybody out here, an admin too. */ leave: (c: Ctx) => Promise<void>
}
/** demo shows the sign-in code on screen, so it must stay on one computer. invite needs a personal link. code sends a message. */
/** Production's cookie can't be planted from another address under the same name, such as the demo's: browsers take a __Host- cookie only from the host itself. The other copies keep the old name, so nobody there has to sign in again. */
export const sessionCookie = (cfg: Pick<Config, 'hostCookie'>) => (cfg.hostCookie ? '__Host-session' : 'session')
export interface Config { db: Db; env?: Environment; /** False where AI assistants are "Coming soon": nothing to connect to, and no page for it. */ assistants?: boolean; /** False keeps search engines away from the public site too. */ search?: boolean; /** The header that carries a visitor's address, set by the server in front. Without it nobody is counted. */ visitorHeader?: string; /** Friends pay for a booking together before it is confirmed. Only as practice: no money moves. */ shares?: 'practice'; /** Adding a loyalty card to a phone's wallet. Only as a picture of it: real cards need Apple's and Google's keys. */ wallets?: 'practice'; baseUrl: string; signIn: 'demo' | 'invite' | 'code'; samples: boolean; /** /try gives everybody a practice venue. */ tryout?: boolean; /** The demo link in the first message to a venue. */ tryUrl?: string; /** The sign-in cookie has the name that only this host can set. Production turns it on. */ hostCookie?: boolean; /** When the demo link has an address of its own: this copy of the app is the one there, or the one beside it. A sign-in works only where it belongs. */ tries?: 'here' | 'there'; /** Usage events are also copied to an outside service. The privacy page says so. */ outsideStats?: boolean; /** Where people write about their data, and the country it is kept in. Both are on the privacy page. */ contact?: string; hostedIn?: string; /** Tax invoices for venues in Jordan. */ tax?: Tax; /** Sends reminders to customers. Without one, the venue sends them. */ sender?: Sender; /** Booking news on WhatsApp: missing when off, and not live when it is only practised. */ messages?: { live: boolean; month: number; only?: string[] }; /** The account at WhatsApp, when there is one. */ whatsapp?: Account; /** Dev only: a page stands in for the WhatsApp of whoever proves a number. */ waPractice?: boolean; /** Lets a phone on the same Wi-Fi in. Only the demo on someone's own computer has it. */ phone?: Phone; /** False keeps the players' side out of sight: its pages lead to the venue side or the booking page. */ players?: boolean; /** Public courts and the games people post on them. They can be shown while the rest of the players' side is off. */ duels?: boolean; adminPhones: string[]; /** No dashboard at this address: a phone let in at the demo's computer sees the pages of people and venues only. */ noAdmin?: boolean; /** Somebody who books without an account types a code that was sent to their number. */ checkPhones?: boolean; sendCode?: (phone: string, code: string, lang: Lang) => Promise<void> }
type Env = { Variables: { user?: User; lang: Lang; x: C.Ctx; problem?: string; /** Search engines may list this page. Everything else is kept out. */ found?: boolean } }

/** Only ever send people to a path on this site. */
export const safeNext = (s: unknown) => (typeof s === 'string' && /^\/(?![/\\])[^\s\\]*$/.test(s) ? s : '/')

export function webApp(cfg: Config) {
  const { db } = cfg
  const app = new Hono<Env>()
  const secure = cfg.baseUrl.startsWith('https:')
  const cookie = { httpOnly: true, sameSite: 'Lax', path: '/', secure } as const
  const SESSION = sessionCookie(cfg)
  /** In the demo on somebody's own computer a button signs the admin in. Everywhere else core/admin-login.ts does. */
  const byButton = cfg.signIn === 'demo' && cfg.samples && !cfg.noAdmin, keys = adminCookies(cfg.baseUrl)

  // The page sends forms by itself and stays where it is. It asks for the next address as data, because following it would use up the message on the way.
  app.use(async (c, next) => {
    await next()
    const to = c.res.headers.get('location')
    if (!to || c.req.method !== 'POST' || !c.req.header('x-soft')) return
    const headers = new Headers(c.res.headers)
    headers.delete('location'); headers.set('content-type', 'application/json')
    c.res = undefined
    c.res = new Response(JSON.stringify({ to }), { headers })
  })
  app.use(csrf({ origin: new URL(cfg.baseUrl).origin }))
  app.use(async (c, next) => {
    const url = new URL(c.req.url)
    const asked = c.req.query('lang')
    if (c.req.method === 'GET' && isLang(asked)) {
      setCookie(c, 'lang', asked, { ...cookie, maxAge: 31_536_000 }); deleteCookie(c, 'tongue', cookie)
    }
    // Light or dark, from the button at the top. The address stays as it was.
    const look = c.req.query('look')
    if (c.req.method === 'GET' && (look === 'dark' || look === 'light')) { setCookie(c, 'look', look, { ...cookie, maxAge: 31_536_000 }); url.searchParams.delete('look'); return c.redirect(safeNext(url.pathname + url.search)) }
    // Venue pages keep the language in the address, so a search engine finds each one.
    if (c.req.method === 'GET' && isLang(asked) && !/^\/(venues|b|courts|for-venues)(\/|$)/.test(url.pathname) && !(cfg.players === false && url.pathname === '/')) {
      url.searchParams.delete('lang')
      return c.redirect(safeNext(url.pathname + url.search))
    }
    const saved = getCookie(c, 'lang')
    const lang: Lang = c.req.method === 'GET' && isLang(asked) ? asked : isLang(saved) ? saved : wanted(c.req.header('accept-language'), isLang) ?? 'en'
    const token = getCookie(c, SESSION)
    // Two sign-ins side by side: `person` is the ordinary account in this browser, `boss` whoever signed in as admin. Only the admin's own pages act for the second one.
    const found = token ? await U.sessionUser(db, token, byButton) : undefined, person = found && (!cfg.tries || (cfg.tries === 'here') === isTry(found)) ? found : undefined, adminPage = ADMIN_PAGES.test(url.pathname)
    const boss = byButton || cfg.noAdmin ? undefined : await L.adminOf(db, getCookie(c, keys.session), adminPage && !c.req.header('x-live'))
    // Signed in at a counter that others share. What a page sends by itself says so with `x-live`, and a page that loads again proves nobody is there.
    // It ended there, by itself or from elsewhere: nothing that this browser remembers of them stays for the next person.
    const shared = U.isShared(getCookie(c, 'counter'))
    if (token && !person && shared) { await leave(c); if (c.req.method === 'GET') return c.redirect(safeNext(url.pathname + url.search)) }
    const quiet = person ? await U.quietLeft(db, token!, { counter: shared, pressed: c.req.method === 'POST' && !c.req.header('x-live') }) : undefined
    // The next look at the desk ends the shift that was on, also when they never open the desk and are gone by then.
    if (quiet?.arrived) setCookie(c, 'counter', '3', { ...cookie, maxAge: 31_536_000 })
    const demo = cfg.env === 'dev' && cfg.signIn === 'demo' && cfg.samples, tests = cfg.env === 'test' && cfg.samples, dash = /^\/admin(\/|$)/.test(url.pathname)
    // Comments on the pages: anybody at the demo's computer, and on the test site its admins and the testers with a link.
    const trying = demo || tests ? getCookie(c, 'tester') : undefined, tester = trying ? await testerOf(db, trying) : undefined
    // Somebody trying the site is that tester everywhere, apart from the dashboard, where only the admin counts.
    const tried = boss && dash ? undefined : tester
    const user = byButton ? person : dash ? boss : adminPage && boss && !tried ? boss : person, admin = byButton ? (person?.is_admin && !tried ? person : undefined) : tried ? undefined : boss
    if (cfg.noAdmin && (dash || (!tester && /^\/(comments|test\/report(\.\w+)?)$/.test(url.pathname) && c.req.method === 'GET'))) return c.notFound()
    const cities = await V.cities(db)
    const pick = c.req.query('city'), chosen = cities.find((y) => y.slug === pick)
    // On the admin's reach-out page it says which list to show, and stays in the address.
    if (chosen && c.req.method === 'GET' && !dash) {
      setCookie(c, 'city', chosen.slug, { ...cookie, maxAge: 31_536_000 })
      if (user) await db.all(`update users set city_id=$2 where id=$1`, [user.id, chosen.id])
      return c.redirect(safeNext(url.pathname))
    }
    const kept = getCookie(c, 'city')
    const city = cities.find((y) => (user?.city_id ? y.id === user.city_id : y.slug === kept)) ?? cities[0]!
    const t = translator(lang)
    let flash: C.Ctx['flash']
    const raw = getCookie(c, 'flash')
    if (raw && c.req.method === 'GET') {
      deleteCookie(c, 'flash', cookie)
      try { const [key, vars, bad] = JSON.parse(raw); flash = { text: t(String(key), vars), bad: !!bad, gone: C.TOOK.has(String(key)), tell: /^\/(desk|manage\/[\w-]+)\/bookings\/\d+$/.test(vars?.tell_to ?? '') ? { to: vars.tell_to, name: String(vars.n ?? ''), tel: String(vars.tel ?? '').replace(/[^\d+]/g, '') } : undefined } } catch { /* an unreadable message is just dropped */ }
    }
    const mine = user ? await V.staffVenues(db, user) : [], desks = user ? await cashierAt(db, user) : [], offers = user && c.req.method === 'GET' && /^\/(|me|venues|manage\/home)$/.test(url.pathname) ? await jobOffers(db, user) : []
    // What somebody with more than one role is here for. It is remembered for this account only, and it opens nothing: every page still asks who may see it.
    const [was, whose] = (getCookie(c, 'side') ?? '').split('.'), real = !c.req.header('x-live') && !/prefetch/.test(c.req.header('sec-purpose') ?? c.req.header('purpose') ?? '')
    let as = user && whose === String(user.id) ? (['play', 'desk', 'venue'] as const).find((k) => k === was) : undefined
    if (user && c.req.method === 'GET' && real) {
      const now = c.req.query('side') === 'play' ? 'play' : mine.length && /^\/manage(\/|$)/.test(url.pathname) ? 'venue' : undefined
      if (now && now !== as) { as = now; setCookie(c, 'side', `${now}.${user.id}`, { ...cookie, maxAge: 31_536_000 }) }
    }
    if (c.req.method === 'GET' && c.req.query('side') !== undefined) { url.searchParams.delete('side'); return c.redirect(safeNext(url.pathname + url.search)) }
    if (user) c.header('cache-control', 'private, no-store')
    c.set('user', user); c.set('lang', lang)
    // The test ended on another device, or its link got too old: whoever was signed in here before it gets their own account back.
    const own = trying && !tester && !person ? getCookie(c, 'before') : undefined
    if (own && c.req.method === 'GET') {
      for (const k of ['before', 'tester']) deleteCookie(c, k, { path: '/' })
      if (await U.sessionUser(db, own)) { setCookie(c, SESSION, own, { ...cookie, maxAge: (60 * DAY) / 1000 }); return c.redirect(safeNext(url.pathname + url.search)) }
    }
    c.set('x', { t, /* Where only some numbers get messages, nobody else is promised one. */ wa: !!cfg.messages?.live && (!cfg.messages.only || (!!user && cfg.messages.only.includes(user.phone))), dark: getCookie(c, 'look') === 'dark', comma: lang === 'ar' ? '، ' : ', ', lang, user, admin, trying: mine.find((v) => v.demo_until), practice: cfg.tries === 'here' || mine.some((v) => v.demo_until), button: byButton, city, cities, path: url.pathname + url.search, url: c.req.url, phone: !!cfg.phone, env: cfg.env === 'dev' ? 'Dev' : cfg.env === 'test' ? 'Test' : undefined, real: cfg.env === 'production', note: cfg.signIn === 'demo' && cfg.samples ? 'demo' : cfg.env === 'test' ? 'test' : undefined, comments: demo || (tests && (tried || admin)) ? { step: Number(getCookie(c, 'walk')) || 0, tester: tried } : undefined, flash, unread: user && c.req.method === 'GET' ? await unread(db, user, cfg.players !== false || !!cfg.duels) : 0, mine, desks, counter: !!getCookie(c, 'counter'), offers, quiet: quiet?.left, arrived: quiet?.arrived, as, players: cfg.players !== false, duels: !!cfg.duels, shares: !!cfg.shares, booker: cfg.players === false && !user?.is_admin && (!mine.length || as === 'play'), venueSide: !!user && (user.is_admin || mine.length > 0) })
    // The demo's address knows practice venues only: no times of another one, and its booking page leads to the start.
    if (cfg.tries === 'here') {
      const path = plainPath(url.pathname) ?? '/', asks = asksOf(path), page = /^\/b\/([^/]+)/.exec(path)?.[1] ?? (path === '/book' ? url.searchParams.get('venue') : undefined), slug = asks ?? page
      if (slug && !(await V.getVenue(db, slug)).demo_until) { if (asks) throw new AppError('err_not_found', 404); return c.redirect('/try', 303) }
    }
    // A stranger with a practice venue stays inside it.
    if (c.get('x').trying && !['GET', 'HEAD'].includes(c.req.method) && !(mayTry(url.pathname) && maySee(url.pathname, c.get('x').trying!.slug))) throw new AppError('err_try', 403)
    if (c.get('x').trying && !maySee(plainPath(url.pathname) ?? '/', c.get('x').trying!.slug)) return c.redirect('/try')
    // Somebody trying the site at the demo's computer never gets to the dashboard: real names, numbers and costs may be on it.
    if (tried && dash && byButton) throw new AppError('err_not_found', 404)
    // The admin's session ended while they were on one of these. A page that is not there would only puzzle them.
    if (tests && !tried && !boss && c.req.method === 'GET' && /^\/(test|test\/report|comments)$/.test(url.pathname)) return c.redirect(`/admin/login?next=${encodeURIComponent(url.pathname)}`)
    // A page that was open before somebody else signed in never acts in their name. Its forms say whose page it was.
    // The front desk is nobody's page: its device acts for itself, also in a browser where a manager is signed in.
    if (c.req.method === 'POST' && /form/.test(c.req.header('content-type') ?? '') && !/^\/(join|test|login|logout|comments|desk|admin\/(login|set))(\/|$)/.test(url.pathname)) {
      const whose = (await c.req.parseBody({ all: true })).page_of
      if (typeof whose === 'string' && whose !== String(user?.id ?? '')) throw new AppError('err_other_user', 409)
    }
    if (user && c.req.method === 'GET') { const d = today(city.tz); if (getCookie(c, 'seen') !== d) { await A.visited(db, user, d); setCookie(c, 'seen', d, { ...cookie, maxAge: 86_400 }) } }
    // News about a game leads to its old address.
    const game = cfg.duels && cfg.players === false && c.req.method === 'GET' && /^\/games\/(\d+)$/.exec(url.pathname)
    if (game) return c.redirect(`/duels/${game[1]}`)
    if (cfg.players === false && c.req.method === 'GET' && /^\/(|(games|venues|players|ranks|teams|cups|u|me)(\/.*)?)$/.test(url.pathname) && !asksOf(url.pathname)) {
      const slug = /^\/venues\/([\w-]+)$/.exec(url.pathname)?.[1], v = slug && !/^\d+$/.test(slug) ? await V.getVenue(db, slug).catch(() => undefined) : undefined
      const booker = c.get('x').booker, path = url.pathname
      if (v && (v.status === 'live' || await V.joined(db, v))) return c.redirect(`/b/${v.slug}`)
      // Without the players' side everybody still has their account, everybody has the map with the venues, and a venue that hasn't joined has a page with its phone number.
      const stays = v || path === '/me' || path.startsWith('/me/') || path === '/venues' || (path === '/' && !mine.length)
      // An admin starts at the dashboard, whatever else is in their account.
      if (admin && (!stays || path === '/')) return c.redirect('/admin')
      // Somebody who works at a venue starts where they were last: playing, at the front desk, or running it.
      if (path === '/' && user && (mine.length || desks.length) && as !== 'venue' && (as || !mine.length)) return c.redirect(as === 'play' ? '/venues' : '/desk')
      if (!stays) return c.redirect(!user ? (slug ? '/venues' : '/') : booker ? '/venues' : '/manage/home')
    }
    await next()
    if (cfg.env === 'production' && cfg.search !== false && !c.get('found') && !['/', '/privacy'].includes(url.pathname)) c.header('x-robots-tag', 'noindex')
    // Nobody waits for this, apart from the few milliseconds of one insert.
    // The first route that fits is the one that answered: /manage/history also fits /manage/:slug, which never got to see it.
    const route = matchedRoutes(c).find((r) => r.method !== 'ALL')?.path ?? '', get = c.req.method === 'GET', opened = get ? S.LOOKS[route] : undefined, name = opened ?? (get ? S.PAGES : S.ACTIONS)[route], early = /prefetch/.test(c.req.header('sec-purpose') ?? c.req.header('purpose') ?? '')
    if (!name || early || c.req.header('x-live') || (c.error && !(c.error instanceof AppError)) || (get && (c.error || c.res.status !== 200))) return
    // The kind of visitor, so that people who try the site, and the ones who run it, are not taken for customers.
    const who: S.Who = S.isRobot(c.req.header('user-agent')) ? 'robot' : tried || c.get('x').trying ? 'tester' : boss || user?.is_admin ? 'admin' : url.pathname.startsWith('/desk') ? 'desk' : mine.length ? 'venue' : user ? 'person' : 'visitor'
    const props: Record<string, string> = { lang, who }
    if (!get) { const b = await c.req.parseBody().catch(() => ({} as Record<string, unknown>)); for (const k of ['sport', 'mode'] as const) { const v = b[k]; if (typeof v === 'string' && (k === 'sport' ? isSport(v) : ['casual', 'ranked', 'arcade'].includes(v))) props[k] = v } }
    // Which part of the tour a tester opened, and for which task they asked how. Both are from our own lists.
    if (name === 'test_step') props.at = /(\d)$/.exec(url.pathname)?.[1] ?? ''
    if (name === 'test_how') { const k = (await c.req.parseBody().catch(() => ({} as Record<string, unknown>))).task; if (Object.values(TASKS).flat().some((n) => n === k)) props.at = String(k) }
    const reason = (c.error as AppError | undefined)?.key ?? c.get('problem') ?? (c.res.status >= 400 ? 'err_input' : '')
    if (reason) props.reason = reason
    if (get && !opened) props.from = S.cameFrom(c.req.header('referer'), cfg.phone && url.port !== new URL(cfg.baseUrl).port ? url.origin : cfg.baseUrl)
    await S.track(db, user, get && !opened ? 'page' : reason ? 'problem' : 'action', name, props)
  })

  const flash = (c: Ctx, key: string, vars: Record<string, string | number> = {}, bad = false) => { if (bad) c.set('problem', key); setCookie(c, 'flash', JSON.stringify([key, vars, bad]), { ...cookie, maxAge: 60 }) }
  const go = (c: Ctx, to: string, key?: string, vars?: Record<string, string | number>) => { if (key) flash(c, key, vars); return c.redirect(to, 303) }
  // Somebody pressed something on a page at a shared counter. The middleware has noted it.
  app.post('/still', (c) => c.body(null, c.get('user') ? 204 : 401))
  const me = (c: Ctx) => { const u = c.get('user'); if (!u) throw new AppError('err_sign_in', 401); return u }
  const id = (c: Ctx, name = 'id') => { const n = Number(c.req.param(name)); if (!Number.isSafeInteger(n) || n < 1) throw new AppError('err_not_found', 404); return n }
  const form = async (c: Ctx) => {
    const b = await c.req.parseBody({ all: true })
    return new Proxy({} as Record<string, string>, { get: (_, k: string) => { const v = b[k]; return typeof v === 'string' ? v : Array.isArray(v) ? String(v[0]) : '' } })
  }

  app.onError((e, c0) => {
    const c = c0 as unknown as Ctx
    if (!(e instanceof AppError)) {
      if ('getResponse' in e && typeof e.getResponse === 'function') return e.getResponse()
      console.error(e)
    }
    const key = e instanceof AppError ? e.key : 'err_unknown'
    const x = c.get('x')
    if (!x) return c.text('Error', 500)
    if (c.req.header('accept') === 'application/json') return c.json({ error: key }, e instanceof AppError ? e.status : 500)
    // Come back to where the person was, with the reason at the top.
    let from = '/'
    try { const r = new URL(c.req.header('referer') ?? ''); if (r.origin === new URL(cfg.baseUrl).origin) from = safeNext(r.pathname + r.search) } catch { /* no referer */ }
    if (key === 'err_sign_in' && ADMIN_PAGES.test(x.path.split('?')[0]!) && !x.button) return c.redirect(`/admin/login?next=${encodeURIComponent(c.req.method === 'GET' ? x.path : from)}`, 303)
    if (key === 'err_sign_in') return c.redirect(`/login?next=${encodeURIComponent(c.req.method === 'GET' ? x.path : from)}`, 303)
    if (key === 'err_name' && x.user && !x.user.name) return c.redirect(`/me/profile?next=${encodeURIComponent(c.req.method === 'GET' ? x.path : from)}`, 303)
    if (c.req.method === 'POST') { flash(c, key, {}, true); return c.redirect(from, 303) }
    const status = e instanceof AppError ? e.status : 500
    // The link of a practice venue, or of a booking there, that somebody opens after its week.
    if (key === 'err_not_found' && cfg.tries === 'here' && /^\/(b|r|w)\//.test(x.path)) return c.html(<C.Page x={x} title={x.t('tr_over')} narrow lean><h1>{x.t('tr_over')}</h1><p>{x.t('tr_over_s', { n: TRY_DAYS })}</p><p><a class="btn" href="/try">{x.t('tr_new')}</a></p></C.Page>, status)
    return c.html(<C.Page x={x} title={x.t(key)} narrow><h1>{x.t(key)}</h1><p><a class="btn" href="/">{x.t(x.players ? 'nav_games' : 'to_start')}</a></p></C.Page>, status)
  })

  // The demo's people. Real mode has no way in without a code or an invite.
  const as = async (c: Ctx, who?: string) => {
    if (!cfg.samples || cfg.signIn !== 'demo') throw new AppError('err_not_found', 404)
    const old = getCookie(c, SESSION), wanted = who === 'player' ? DEMO_PHONES.player : who === 'venue' ? DEMO_PHONES.venue : who === 'booker' ? DEMO_PHONES.booker : who === 'admin' && cfg.adminPhones[0] ? cfg.adminPhones[0] : `+96279${randomInt(5_000_000, 10_000_000)}`
    // Switching back and forth is what the demo is for, so the limit on codes does not count here.
    await db.all(`delete from login_codes where phone=$1`, [wanted])
    const { phone, code } = await U.requestCode(db, wanted, c.get('x').city.dial), { user, token } = await U.verifyCode(db, phone, code, c.get('lang'), cfg.adminPhones, c.get('x').city.id)
    if (!user) throw new AppError('err_phone_used', 409)
    if (old) { await U.endSession(db, old); forgetBookings(c) }
    setCookie(c, SESSION, token, { ...cookie, maxAge: (60 * DAY) / 1000 })
    return user
  }
  const enter = async (c: Ctx, userId: number, keep = false) => { const old = getCookie(c, SESSION); if (old) forgetBookings(c); if (old && !keep) await U.endSession(db, old); setCookie(c, SESSION, await U.startSession(db, userId), { ...cookie, maxAge: (60 * DAY) / 1000 }) }
  /** Everybody who is signed in here, an admin too, and what this browser remembers of them. */
  const leave = async (c: Ctx) => {
    const s = getCookie(c, SESSION), known = getCookie(c, 'known'); if (s) await U.endSession(db, s); if (known) await U.forgetPhone(db, known); forgetBookings(c); deleteCookie(c, SESSION, cookie); deleteCookie(c, 'known', cookie); deleteCookie(c, 'side', cookie); for (const k of ['wa', 'wa_D', 'wa_B']) deleteCookie(c, k, cookie); deleteCookie(c, 'whose', { ...cookie, path: '/login' }); deleteCookie(c, 'bk_note', { ...cookie, path: '/b' }); const before = getCookie(c, 'before'); if (before) { await U.endSession(db, before); deleteCookie(c, 'before', cookie) }; const boss = getCookie(c, keys.session); if (boss) { await L.signOut(db, boss); deleteCookie(c, keys.session, keys.opts) }
  }
  /** Dev's wanderer: this browser forgets everything of ours, as if it had never been here. Only the pass that lets a phone reach Dev stays. */
  const stranger = async (c: Ctx) => {
    if (!cfg.samples || cfg.signIn !== 'demo') throw new AppError('err_not_found', 404)
    await leave(c)
    for (const k of ['lang', 'look', 'tongue', 'city', 'seen', 'counter', 'walk', 'flash', 'tester', 'asked', 'desk']) deleteCookie(c, k, cookie)
    for (const k of ['desk', 'mydesk']) deleteCookie(c, k, { ...cookie, path: '/desk' })
  }
  const out = async (c: Ctx, keep = false) => { const old = getCookie(c, SESSION); if (old && !keep) await U.endSession(db, old); forgetBookings(c); deleteCookie(c, SESSION, cookie) }
  const address = (c: Ctx) => cfg.visitorHeader ? c.req.header(cfg.visitorHeader) : undefined, visit = (c: Ctx, form: Form, about?: string | number) => countTry(db, form, address(c), about), visitor = (c: Ctx) => visitorKey(db, address(c))
  const proofs = proofKit({ db, cfg })
  /** Joining and posting a game ask a new person for their name themselves. */
  const asksName = (next: string) => !!cfg.duels && /^\/(duels\/\d+|public\/[^/]+)$/.test(next.replace(/[?#].*/, ''))
  const settle = async (c: Ctx, r: U.Entered, next: string) => {
    if (!r.user) { setCookie(c, 'whose', r.ask, { ...cookie, path: '/login', maxAge: 600 }); return c.redirect(`/login/yours?next=${encodeURIComponent(next)}`, 303) }
    const old = getCookie(c, SESSION), was = c.get('user')
    // What was booked here before anybody signed in may be theirs. What somebody else left behind is not.
    if (!was) await adoptBookings(db, c, r.user); else if (was.id !== r.user.id) forgetBookings(c)
    if (old) await U.endSession(db, old)
    setCookie(c, SESSION, r.token, { ...cookie, maxAge: (60 * DAY) / 1000 })
    return c.redirect(r.user.name || asksName(next) ? next : `/me/profile?next=${encodeURIComponent(next)}`, 303)
  }
  const kit: Kit = { db, cfg, me, id, form, go, flash, enter, out, leave, visit, visitor, proofs, settle }
  registerProof(app, kit)
  registerRequests(app, kit)
  registerDoors(app, kit) // Before the players' pages, which have the same addresses.
  registerPlay(app, kit)
  registerDuels(app, kit)
  registerPools(app, kit)
  registerAdminLogin(app, kit)
  registerAdmin(app, kit)
  registerMap(app, kit)
  if (cfg.assistants !== false) registerAssistants(app, kit)
  registerOwner(app, kit) // Before the pages of one venue, so /manage/prices is not taken for a venue's name.
  registerCustomers(app, kit)
  registerPackages(app, kit)
  registerLoyalty(app, kit)
  registerCoaches(app, kit)
  registerShop(app, kit)
  registerInvoices(app, kit)
  registerManage(app, kit)
  registerDesk(app, kit)
  registerCalendar(app, kit)
  registerLink(app, kit)
  registerHours(app, kit)
  registerRegulars(app, kit)
  registerFeedback(app, kit)
  registerComments(app, kit)
  registerTesters(app, kit)
  registerTry(app, kit)
  registerPhone(app, kit)
  registerAlerts(app, kit)
  registerMessages(app, kit)
  registerCups(app, kit)
  registerVenues(app, kit)

  // ---- Games ----
  app.get('/games/new', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, q = c.req.query()
    if (!user.name) throw new AppError('err_name')
    const booking = q.booking ? await B.getBooking(db, Number(q.booking) || 0) : undefined
    if (q.booking && booking?.user_id !== user.id) throw new AppError('err_not_found', 404)
    const sport = booking?.sport ?? (isSport(q.sport) ? q.sport : 'padel')
    const teams = (await M.listTeams(db, { captain: user.id })).filter((tm) => !booking || tm.sport === sport)
    const kind = q.kind === 'teams' && teams.length ? 'teams' : 'players'
    const spots = Number(q.spots) || DEFAULT_SPOTS[sport as keyof typeof DEFAULT_SPOTS]
    return c.html(<C.Page x={x} title={t('new_game')} narrow nav="play">
      <h1>{t('new_game')}</h1>
      <form class="f panel" method="post" action="/games">
        {teams.length > 0 && <C.Radios legend={t('kind')} name="kind" value={kind} options={[['players', t('kind_players')], ['teams', t('kind_teams')]]} />}
        <C.Radios legend={t('mode')} name="mode" value={['ranked', 'arcade'].includes(q.mode ?? '') ? q.mode! : 'casual'} options={['casual', 'ranked', 'arcade'].map((m) => [m, t(m)] as [string, string])} />
        {booking ? <>
          <input type="hidden" name="booking_id" value={String(booking.id)} />
          <p>{t('using_booking', { v: C.venueName(x, booking), w: `${C.fmtDay(booking.starts, x.lang, booking.tz, t)} ${C.fmtTime(booking.starts, x.lang, booking.tz)}` })}</p>
        </> : <>
          <C.SportSelect x={x} value={sport} />
          <div class="cols"><C.DateInput x={x} value={isDate(q.date) ? q.date : addDays(today(x.city.tz), 1)} max={60} /><C.TimeInput x={x} value={q.time ?? '20:00'} /><C.LengthSelect x={x} value={Number(q.minutes) || 90} /></div>
          <C.PlaceInput x={x} venues={await V.listVenues(db, { city: x.city.id })} value={q.place} />
        </>}
        {teams.length > 0 && <div data-kind="teams"><label>{t('team')}<select name="team_id">{teams.map((tm) => <option value={tm.id} selected={String(tm.id) === q.team}>{tm.name} ({t(tm.sport)})</option>)}</select></label></div>}
        <div class="cols" data-kind="players">
          <label>{t('spots')}<input type="number" name="spots" min="2" max="40" value={String(spots)} /></label>
          <label>{t('guests')}<input type="number" name="guests" min="0" max="38" value={q.guests ?? '0'} /></label>
        </div>
        <div class="cols"><C.LevelSelect x={x} label={t('level_from')} name="level_min" value={Number(q.level_min) || 1} /><C.LevelSelect x={x} label={t('level_to')} name="level_max" value={Number(q.level_max) || 5} /></div>
        <C.Radios legend={t('who')} name="who" value={q.who ?? 'anyone'} options={[['anyone', t('anyone')], ...(user.gender === 'woman' ? [['women', t('women')] as [string, string]] : []), ...(user.gender === 'man' ? [['men', t('men')] as [string, string]] : [])]} />
        <label><span>{t('share', { c: booking?.currency ?? x.city.currency })} <span class="soft">({t('optional')})</span></span><input name="share" inputmode="decimal" value={q.share ?? (booking ? major(Math.ceil(booking.price_minor / spots), booking.currency) : '')} /></label>
        <label><span>{t('note')} <span class="soft">({t('optional')})</span></span><textarea name="note" rows={2} maxlength={300}>{q.note ?? ''}</textarea></label>
        <button class="btn go full">{t('post_game')}</button>
      </form>
    </C.Page>)
  })
  app.post('/games', async (c) => {
    const user = me(c), f = await form(c)
    try {
      const gid = await M.createMatch(db, user, c.get('x').city, {
        kind: f.kind, mode: f.mode, sport: f.sport, booking_id: f.booking_id || undefined, date: f.date, start_min: f.booking_id ? undefined : parseTime(f.time ?? ''), minutes: f.minutes || undefined,
        place: f.place, team_id: f.team_id, spots: f.spots || undefined, guests: f.guests || 0, level_min: f.level_min, level_max: f.level_max, who: f.who,
        share_minor: f.share ? parseMoney(f.share, c.get('x').city.currency) : 0, note: f.note,
      })
      return go(c, `/games/${gid}`)
    } catch (e) {
      if (!(e instanceof AppError) || e.status === 401 || e.key === 'err_name') throw e
      // Keep what they typed.
      const keep = new URLSearchParams()
      for (const k of ['kind', 'mode', 'sport', 'date', 'time', 'minutes', 'place', 'spots', 'guests', 'level_min', 'level_max', 'who', 'share', 'note'] as const) if (f[k]) keep.set(k, f[k]!)
      if (f.booking_id) keep.set('booking', f.booking_id)
      if (f.team_id) keep.set('team', f.team_id)
      flash(c, e.key, {}, true)
      return c.redirect(`/games/new?${keep}`, 303)
    }
  })

  app.post('/games/:id/join', async (c) => { const f = await form(c); await M.join(db, me(c), id(c), f.level, { pos: f.pos, outside: f.outside }); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/leave', async (c) => { await M.leave(db, me(c), id(c)); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/accept', async (c) => { await M.acceptChallenge(db, me(c), id(c), Number((await form(c)).team_id)); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/invite', async (c) => { await M.invite(db, me(c), id(c), Number((await form(c)).player) || 0); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/guests', async (c) => { await M.setGuests(db, me(c), id(c), (await form(c)).guests); return go(c, `/games/${id(c)}`, 'saved') })
  app.post('/games/:id/cancel', async (c) => { await M.cancelMatch(db, me(c), id(c)); return go(c, '/me', 'game_cancelled') })

  // ---- Venues and booking ----
  app.get('/venues/:slug', async (c) => {
    const x = c.get('x'), { t } = x, q = c.req.query(), user = c.get('user')
    const v = await V.getVenue(db, c.req.param('slug'))
    const staff = await V.isStaff(db, user, v.id)
    const date = isDate(q.date) ? q.date : today(v.tz), minutes = B.DURATIONS.includes(Number(q.minutes)) ? Number(q.minutes) : 60
    const free = v.status === 'live' ? await B.availability(db, v, date, minutes) : []
    const name = C.venueName(x, v)
    // A real venue is only reached from the real site, so nobody who tries things out writes to one by accident.
    const reach = x.real || v.is_sample
    const contact = <div class="row">
      {reach && v.booking_url && <a class="btn" href={v.booking_url} rel="noopener">{t('own_booking')}</a>}
      {(reach ? v.phones : []).map((p) => <a class="btn quiet" href={`tel:${p}`}>{t('call')} <bdi dir="ltr">&nbsp;{p}</bdi></a>)}
      {reach && v.whatsapp && <a class="btn quiet" href={`https://wa.me/${v.whatsapp.replace(/\D/g, '')}`}>{t('whatsapp')}</a>}
      {reach && v.email && <a class="btn quiet" href={`mailto:${v.email}`}>{v.email}</a>}
      {v.lat !== null && v.lng !== null && <a class="btn quiet" href={`https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}`} rel="noopener">{t('map')}</a>}
      <Pages x={x} v={v} />
    </div>
    const joined = await V.hasJoined(db, v.id), s = venueSeo(x, cfg.baseUrl, v, await weekAhead(db, v, v.status === 'live' ? await V.courts(db, v.id) : []))
    if (joined) c.set('found', true)
    return c.html(<C.Page x={x} title={joined ? s.title : name} nav="venues" {...(joined || v.status === 'live' ? { desc: s.desc, image: s.image, seo: s.seo } : {})}>
      <div class="stack">
        <h1 class="named">{v.logo && <Logo x={x} v={v} />}{name}</h1>
        <p>{v.sports.map((s) => C.sportName(t, s)).join(x.comma)}</p>
        {v.about && <p dir="auto" class="about">{v.about}</p>}
        {(v.address || v.area) && <p class="soft">{[v.address, v.area && C.areaName(x, v.area)].filter(Boolean).join(x.comma)}</p>}
        <p class="row"><C.VenueTags x={x} v={v} /></p>
        <div class="row">{v.status === 'live' && <a class="btn go" href={bookLink('', v.slug)}>{t('book_court')}</a>}<a class={v.status === 'live' ? 'btn quiet' : 'btn go'} href={`/games/new?${new URLSearchParams({ place: name, ...(isSport(v.sports[0]) ? { sport: v.sports[0] } : {}) })}`}>{t('game_here')}</a>{v.lat !== null && <a class="btn quiet" href={`/venues#${v.slug}`}>{t('v_onmap')}</a>}</div>
        {staff && <p><a class="btn" href={`/manage/${v.slug}`}>{t('manage')}</a></p>}
      </div>
      {v.status === 'live' ? <section class="stack wide">
        <VenueMap x={x} courts={free.map((f) => f.court)} link />
        <h2>{t('free_times')}</h2>
        <form class="inline" method="get" data-auto><C.DateInput x={x} value={date} /><C.LengthSelect x={x} value={minutes} /><button class="btn quiet">{t('show')}</button></form>
        {free.map(({ court, slots }) => <div class="panel stack" id={`court-${court.id}`}><h3>{court.name} <span class="soft">{t(court.sport)}</span></h3>
          {slots.length ? <div class="slots">{slots.map((s) => <a href={`/book?${new URLSearchParams({ venue: v.slug, court: String(court.id), date, start: String(s.start_min), minutes: String(minutes) })}`}><b class="num">{C.fmtTime(at(date, s.start_min, v.tz), x.lang, v.tz)}</b><small class="num">{s.usual_minor !== undefined && <><s>{C.money(x.lang, s.usual_minor, v.currency)}</s> </>}{C.money(x.lang, s.price_minor, v.currency)}</small></a>)}</div> : <p class="soft">{t('no_times')}</p>}</div>)}
        {contact}
      </section> : <section class="stack">
        <h2>{t('contact_title')}</h2>
        {contact}
        {v.public_booking !== 'yes' && <p class="note">{t({ likely: 'call_first', unconfirmed: 'not_public', members: 'members_only' }[v.public_booking])}</p>}
        {!v.phones.length && !v.whatsapp && !v.instagram && !v.facebook && !v.email && !v.website && !v.booking_url && <p class="note">{t('no_contact')}</p>}
        <dl class="facts">{v.hours_note && <><dt>{t('hours')}</dt><dd dir="auto">{v.hours_note}</dd></>}{v.courts_note && <><dt>{t('courts')}</dt><dd dir="auto">{v.courts_note}</dd></>}</dl>
        <p class="soft">{t('no_times_here')} {v.checked_on ? t('checked', { d: C.fmtDay(v.checked_on, x.lang, 'UTC') }) : t('unverified')}</p>
        {v.sources.length > 0 && <details><summary>{t('sources')}</summary><ul class="list small" dir="ltr">{v.sources.map((s) => <li><a href={s} rel="noopener nofollow">{new URL(s).hostname.replace(/^www\./, '')}</a></li>)}</ul></details>}
      </section>}
      {!staff && !v.is_sample && <section class="panel stack"><h2>{t('claim_title')}</h2><p>{t('claim_text')}</p>
        <form class="inline" method="post" action={`/venues/${v.slug}/claim`}><label>{t('claim_note')}<input name="note" maxlength={200} required /></label><button class="btn quiet">{t('claim_btn')}</button></form>
        <details><summary>{t('fix_title')}</summary><form class="f f-more" method="post" action={`/venues/${v.slug}/report`}><label>{t('fix_note')}<textarea name="note" rows={2} maxlength={1000} required></textarea></label><label><span>{t('fix_contact')} <span class="soft">({t('optional')})</span></span><input name="contact" maxlength={100} /></label><button class="btn quiet">{t('save')}</button></form></details></section>}
    </C.Page>)
  })
  app.post('/venues/:slug/claim', async (c) => { const v = await V.getVenue(db, c.req.param('slug')); await V.claimVenue(db, me(c), v.id, (await form(c)).note ?? ''); return go(c, `/venues/${v.slug}`, 'claim_sent') })

  app.post('/venues/:slug/report', async (c) => { const v = await V.getVenue(db, c.req.param('slug')), f = await form(c); if (!c.get('user')) await visit(c, 'report'); await V.reportVenue(db, v.id, f.note ?? '', f.contact ?? ''); return go(c, `/venues/${v.slug}`, 'fix_sent') })

  app.get('/bookings/:id', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x
    const one = await B.getBooking(db, id(c))
    if (!one || one.user_id !== user.id) throw new AppError('err_not_found', 404)
    if (one.pool && !one.pool.done && cfg.shares) return c.redirect(poolPage(one.pool.token), 303)
    const all = await B.partyOf(db, one), b = leadOf(all, one), v = await V.getVenue(db, b.slug), marks = V.marks(await V.courts(db, v.id, true))
    const active = b.starts > new Date() && ['pending', 'confirmed'].includes(b.status)
    const game = await db.one(`select id from matches where booking_id=$1 and status='open'`, [b.id])
    return c.html(<C.Page x={x} title={t('s_' + b.status)} narrow nav="me">{!x.players && <C.Way to="/me" name={t('hm_mine')} />}<Standing b={b} live={active}>{t(!active ? 's_' + b.status : b.status === 'confirmed' ? 'bl_done' : 'bl_asked')}</Standing>
      {active && b.status === 'pending' && b.expires_at && <p data-until>{answerText(x, b, C.venueName(x, v))}</p>}
      <div class="panel stack wide" {...(active ? { 'data-refresh': '30' } : {})}>
        <Ticket x={x} b={b} v={v} list={sameState(all, b)} marks={marks} price />
        {active && <ShopBox x={x} menu={await menu(db, v.id)} all={all} b={b} to={(k) => `/bookings/${k.id}`} />}
        {all.length > 1 && <Together x={x} marks={marks} all={all} lead={b} to={(k) => `/bookings/${k.id}/cancel`} />}
        {standing(all, b).map((k) => <DepositNote x={x} b={k} />)}
        {active && b.moved && <MovedNote x={x} b={b} was={await B.dearerThan(db, b)} />}
        {active && <><TicketDo x={x} v={v} all={all} marks={marks} share={waLink(friendText(x, sameState(all, b), b, v, b.guest_token ? `${cfg.baseUrl}${B.pageOf(b)}?lang=${x.lang}` : undefined, marks))} /><TicketRules x={x} b={b} v={v} /></>}
        {!active && v.status === 'live' && <a class="btn" href={`/b/${v.slug}`}>{t('bl_again')}</a>}
        {active && x.players && (game ? <a class="btn" href={`/games/${game.id}`}>{t('nav_games')}</a> : <a class="btn" href={`/games/new?booking=${b.id}`}>{t('find_players')}</a>)}
        {active && standing(all, b).length < 2 && B.canCancel(b) && <C.Sure to={`/bookings/${b.id}/cancel`} label={t('cancel_booking')} text={t('cx_mine')} yes={t('cx_yes')} no={t('cx_no')} />}
      </div>
      <Reach x={x} v={v} way={false} say={active && b.status === 'pending' ? t('bk_nudge', { n: b.customer_name, w: `${C.fmtDay(b.starts, x.lang, b.tz)} ${C.fmtTime(b.starts, x.lang, b.tz)}`, v: C.venueName(x, v) }) : undefined} /></C.Page>)
  })
  app.post('/bookings/:id/cancel', async (c) => { await B.cancelMine(db, me(c), id(c)); return go(c, `/bookings/${id(c)}`) })

  // ---- Players and teams ----
  app.get('/players', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user')
    const sport = isSport(c.req.query('sport')) ? c.req.query('sport') : undefined
    const list = await M.listPosts(db, x.city, { sport }), names = dayNames(x.lang)
    return c.html(<C.Page x={x} title={t('players_title')} nav="play">
      <h1>{t('players_title')}</h1>
      <div class="two"><section class="stack wide"><C.Chips x={x} base="/players" sport={sport} />
        {list.length ? <div class="panel"><ul class="list">{list.map((p) => <li><div><h3>{p.name}</h3><p>{t(p.sport)}{x.comma}{t('lvl' + p.level)}</p><p class="soft small">{p.days.length === 7 ? '' : [...p.days].sort().map((d: number) => names[d]).join(x.comma) + ' · '}{C.fmtTime(at(today(x.city.tz), p.from_min, x.city.tz), x.lang, x.city.tz)} – {C.fmtTime(at(today(x.city.tz), p.to_min, x.city.tz), x.lang, x.city.tz)}{p.area && ` · ${C.areaName(x, p.area)}`}</p>{p.note && <p class="small">{p.note}</p>}</div>
          {p.user_id === user?.id && <C.Post to={`/players/${p.id}/remove`} label={t('remove')} />}</li>)}</ul></div> : <p class="panel">{t('players_none')}</p>}</section>
      <section class="panel stack wide"><h2>{t('post_title')}</h2><p class="soft">{t('post_text')}</p>
        {user ? <form class="f" method="post" action="/players"><div class="cols"><C.SportSelect x={x} value={sport} /><C.LevelSelect x={x} required={false} /></div><C.HeldLevel x={x} /><C.DayPicks x={x} /><div class="cols"><C.TimeInput x={x} label={t('from')} name="from" value="18:00" /><C.TimeInput x={x} label={t('to')} name="to" value="23:00" /></div><C.AreaInput x={x} />
          <label><span>{t('note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={200} /></label><button class="btn full">{t('post_btn')}</button></form> : <a class="btn" href="/login?next=/players">{t('sign_in')}</a>}
      </section></div></C.Page>)
  })
  app.post('/players', async (c) => {
    const user = me(c), body = await c.req.parseBody({ all: true }), f = await form(c)
    const from = parseTime(f.from ?? '')
    let to = parseTime(f.to ?? '')
    if (to <= from && to < 300) to += 1440 // "8 pm to 1 am"
    await M.savePost(db, user, c.get('x').city, { sport: f.sport, level: f.level, outside: f.outside, days: body.days, from_min: from, to_min: to, area: f.area, note: f.note })
    return go(c, '/players', 'saved')
  })
  app.post('/players/:id/remove', async (c) => { await M.removePost(db, me(c), id(c)); return go(c, '/players') })

  app.get('/teams', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user')
    const sport = isSport(c.req.query('sport')) ? c.req.query('sport') : undefined
    const list = await M.listTeams(db, { sport, city: x.city.id })
    const mine = user ? await M.listTeams(db, { member: user.id }) : [], cups = await listCups(db, x.city, sport)
    const open = await M.listMatches(db, x.city, { sport, kind: 'teams', open: true })
    const team = (tm: (typeof list)[number]) => <div><h3>{tm.name}</h3><p>{t(tm.sport)}{x.comma}{t('lvl' + tm.level)}{tm.area && `${x.comma}${C.areaName(x, tm.area)}`}</p><p class="soft small">{t('captain')}: {tm.captain} · {t('members', { n: tm.members })}</p></div>
    return c.html(<C.Page x={x} title={t('teams_title')} nav="teams"><h1>{t('teams_title')}</h1><C.Chips x={x} base="/teams" sport={sport} />
      <section class="stack"><div class="row between"><h2>{t('cups')}</h2><div class="row"><a class="btn quiet sm" href="/cups">{t('cups_all')}</a><a class="btn quiet sm" href="/cups/new">{t('cup_new')}</a></div></div>{cups.length ? <div class="cards">{cups.slice(0, 3).map((k) => <CupCard x={x} c={k} />)}</div> : <p class="soft">{t('cups_none')}</p>}</section>
      {open.length > 0 && <section class="stack"><h2>{t('needs_team')}</h2><div class="cards">{open.map((m) => <C.MatchCard x={x} m={m} />)}</div></section>}
      <div class="two"><section class="stack wide">
        {mine.map((tm) => <div class="panel stack">{team(tm)}<label>{t('invite_link')}<input readonly dir="ltr" value={`${cfg.baseUrl}/teams/join/${tm.invite_code}`} /></label>{tm.captain_id === user!.id && <a class="btn quiet" href={`/games/new?kind=teams&team=${tm.id}&sport=${tm.sport}`}>{t('find_opponent')}</a>}</div>)}
        {list.length ? <div class="panel"><ul class="list">{list.filter((tm) => !mine.some((n) => n.id === tm.id)).map((tm) => <li>{team(tm)}</li>)}</ul></div> : <p class="panel">{t('teams_none')}</p>}</section>
      <section class="panel stack wide" id="new"><h2>{t('make_team')}</h2>{user ? <form class="f" method="post" action="/teams"><label>{t('team_name')}<input name="name" minlength={2} maxlength={40} required /></label><div class="cols"><C.SportSelect x={x} value={sport} /><C.LevelSelect x={x} /></div><C.AreaInput x={x} /><button class="btn full">{t('make_team')}</button></form> : <a class="btn" href="/login?next=/teams">{t('sign_in')}</a>}</section></div>
    </C.Page>)
  })
  app.post('/teams', async (c) => { const f = await form(c); await M.createTeam(db, me(c), c.get('x').city, { name: f.name, sport: f.sport, level: f.level, area: f.area }); return go(c, '/teams') })
  app.get('/teams/join/:code', async (c) => {
    const x = c.get('x'), tm = await M.teamByCode(db, c.req.param('code'))
    if (!tm) throw new AppError('err_not_found', 404)
    return c.html(<C.Page x={x} title={tm.name} narrow nav="teams"><h1>{x.t('join_team', { n: tm.name })}</h1><p>{x.t(tm.sport)}. {x.t('captain')}: {tm.captain}</p><C.Post to={`/teams/join/${tm.invite_code}`} label={x.t('join_team', { n: tm.name })} cls="" /></C.Page>)
  })
  app.post('/teams/join/:code', async (c) => { const tm = await M.joinTeam(db, me(c), c.req.param('code')); return go(c, '/teams', 'team_joined', { n: tm.name }) })

  // ---- Account ----
  app.get('/login', async (c) => {
    const x = c.get('x'), { t } = x, next = safeNext(c.req.query('next'))
    const demo = cfg.samples && cfg.signIn === 'demo'
    if (c.get('user') && !(demo && c.req.query('switch'))) return c.redirect(next)
    const mine = next === '/me', intro = <>{mine ? <div class="mine"><C.Emblem tier={null} size={92} /><div><h1>{t(cfg.players === false ? 'hm_mine' : 'me_title')}</h1>{cfg.players !== false && <p class="soft">{t('me_text')}</p>}</div></div> : <h1>{t(demo ? 'demo_who' : 'login_title')}</h1>}</>
    const Demo = () => <>{demo && <section class="stack who-list">{cfg.players === false && <><C.Post to="/demo/desk" cls="quiet full" label={t('dk_demo')} /><C.Post to="/demo/desk" cls="quiet full" label={t('dk_demo2')} fields={{ at: 'park' }} /></>}{(cfg.players === false ? (cfg.duels && /^\/(duels|public)\b/.test(next) ? ['player', 'new', 'venue', 'booker', 'wanderer', 'admin'] as const : ['venue', 'booker', 'wanderer', 'admin'] as const) : ['new', 'player', 'venue', 'wanderer', 'admin'] as const).filter((who) => who !== 'admin' || (byButton && !x.comments?.tester)).map((who) => <C.Post to="/demo/as" fields={{ who, next: who === 'venue' ? '/manage/home' : who === 'booker' ? '/venues' : who === 'wanderer' ? '/' : who === 'admin' ? '/admin' : who === 'new' ? next : mine ? '/me' : next }} cls={who === 'new' ? 'go full' : 'quiet full'} label={t(`demo_${who}_b`)} />)}</section>}</>
    // The players' side has a sign-in of its own, with a code.
    if (x.players && cfg.signIn !== 'invite') return c.html(<C.Page x={x} title={t('sign_in')} narrow nav={mine ? 'me' : undefined}>{intro}<Demo />
      {demo && <h2>{t('login_title')}</h2>}<form class="f panel" method="post" action="/login"><input type="hidden" name="next" value={next} /><label>{t('phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" dir="ltr" placeholder="079 123 4567" required autofocus /></label><button class="btn full">{t('send_code')}</button></form></C.Page>)
    // One line for each kind of person. Whoever plays comes first, unless they came from a page for venues.
    const open = /^\/(manage|for-venues|run)(\/|\?|$)/.test(next) || c.req.query('as') === 'venue' ? 'venue' : /^\/desk(\/|\?|$)/.test(next) ? 'desk' : 'play'
    const send = (await proofs.state()).signIn ? await proofs.start(c, 'D', next) : undefined
    const Typed = () => cfg.signIn === 'invite' ? <form class="f" method="post" action="/login/link"><label>{t('cq_phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" dir="ltr" placeholder="079 123 4567" required /></label><button class="btn full">{t('si_send')}</button><p class="soft">{t('si_how')}</p></form>
      : <form class="f" method="post" action="/login"><input type="hidden" name="next" value={next} /><label>{t('cq_phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" dir="ltr" placeholder="079 123 4567" required /></label><button class="btn full">{t('send_code')}</button></form>
    const Phone = () => send ? <><WaButton x={x} send={send} next={next} /><details class="sub"><summary>{t('pr_else')}</summary><Typed /></details></> : <Typed />
    const Way = ({ k, icon, children }: { k: C.Role; icon: string; children: Child }) => <details name="way" id={`as-${k}`} open={open === k}><summary><C.Icon name={icon} /><span><b>{t(`si_${k}`)}</b><small>{t(`si_${k}_s`)}</small></span><C.Icon name="down" /></summary><div class="stack">{children}</div></details>
    return c.html(<C.Page x={x} title={t('sign_in')} narrow nav={mine ? 'me' : undefined}>{demo && <><h1>{t('demo_who')}</h1><Demo /></>}
      <div class="stack tight">{demo ? <h2>{t('sign_in')}</h2> : <h1>{t('sign_in')}</h1>}<p>{t('si_pick')}</p></div>
      <section class="panel ways">
        <Way k="play" icon="play"><Phone /><p>{t('si_free')} <a href={mapUrl(x)}>{t('fd_book')}</a></p></Way>
        <Way k="venue" icon="venues"><Phone /><p>{t('si_new')} <a href="/for-venues">{t('si_new_go')}</a></p></Way>
        <Way k="desk" icon="cash">{x.counter ? <a class="btn full" href="/desk">{t('dk_open')}</a> : <><p>{t('si_desk_1')}</p><p class="soft">{t('si_desk_2')}</p><details class="sub"><summary>{t('si_desk_3')}</summary><form class="f" method="post" action="/desk/connect"><label>{t('dk_paste')}<input name="link" autocomplete="off" dir="ltr" required /></label><button class="btn quiet">{t('dk_go')}</button></form></details></>}</Way>
      </section>
      <p class="soft">{t('si_more')}</p></C.Page>)
  })
  const codePage = (x: C.Ctx, phone: string, next: string, code?: string) => <C.Page x={x} title={x.t('sign_in')} narrow><h1>{x.t('code')}</h1>
    <form class="f panel" method="post" action="/login/code"><p>{code ? x.t('code_demo', { c: code }) : x.t('code_sent', { p: `\u2066${phone}\u2069` })}</p><input type="hidden" name="next" value={next} /><input type="hidden" name="phone" value={phone} />
      <label>{x.t('code')}<input class="code num" name="code" data-full="6" inputmode="numeric" autocomplete="one-time-code" maxlength={6} required autofocus /></label><button class="btn full">{x.t('enter')}</button></form></C.Page>
  app.post('/login', async (c) => {
    const f = await form(c), x = c.get('x')
    if (cfg.signIn === 'invite') throw new AppError('err_forbidden', 403)
    if (cfg.signIn === 'code') await visit(c, 'code')
    const { phone, code } = await U.requestCode(db, f.phone ?? '', x.city.dial)
    if (cfg.signIn === 'code') await cfg.sendCode!(phone, code, x.lang)
    return c.html(codePage(x, phone, safeNext(f.next), cfg.signIn === 'demo' ? code : undefined))
  })
  app.post('/demo/as', async (c) => {
    const f = await form(c), next = safeNext(f.next)
    if (f.who === 'admin' && (!byButton || c.get('x').comments?.tester)) throw new AppError('err_forbidden', 403)
    if (f.who === 'wanderer') { await stranger(c); return c.redirect('/', 303) }
    const user = await as(c, f.who)
    return c.redirect(user.name || asksName(next) ? next : `/me/profile?next=${encodeURIComponent(next)}`, 303)
  })
  app.post('/login/code', async (c) => {
    const f = await form(c), next = safeNext(f.next)
    try {
      return await settle(c, await U.verifyCode(db, f.phone ?? '', f.code ?? '', c.get('lang'), cfg.adminPhones, c.get('x').city.id, c.get('user')), next)
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      const x = c.get('x')
      return c.html(codePage({ ...x, flash: { text: x.t(e.key), bad: true } }, f.phone ?? '', next), 400)
    }
  })
  const Privacy = ({ x }: { x: C.Ctx }) => <ul class="plain-list">{[1, 2, 3, 9, 14, 4, cfg.outsideStats ? '8b' : 8, 12, 13, 18, ...(cfg.assistants === false ? [] : [16]), 17, 19, 7, ...(cfg.duels ? [20] : []), ...(cfg.tax ? [15] : []), ...(cfg.messages?.live ? [21] : []), ...(cfg.whatsapp ? [22] : []), 5, 6, 10, 11].map((n) => <li>{x.t(`pv_${n}`)}</li>)}{cfg.hostedIn && <li>{x.t('pv_place', { p: cfg.hostedIn })}</li>}{cfg.contact && <li>{x.t('pv_contact')} <a href={`mailto:${cfg.contact}`} dir="ltr">{cfg.contact}</a></li>}</ul>
  app.get('/privacy', (c) => { const x = c.get('x'); return c.html(<C.Page x={x} title={x.t('privacy')} narrow><h1>{x.t('privacy')}</h1><div class="panel"><Privacy x={x} /></div></C.Page>) })
  const JoinPage = async ({ x, token, go, f = {} }: { x: C.Ctx; token: string; /** They know that this link signs them out of the account they are in. */ go?: boolean; f?: Record<string, string> }) => {
    const { t } = x, i = await A.findInvite(db, token), own = A.forNumber({ kind: i.kind, label: i.label }), action = `/join/${token}`, theirs = x.admin && i.user_id !== x.admin.id
    const other = x.user && i.user_id !== x.user.id, device = i.kind === 'device', again = other ? '?go=1' : ''
    // A link that would change who is signed in here says so first. An admin can't come back by themselves, so for them it stops here.
    if (other && !theirs && !go) return <C.Page x={x} title={t('ln_title', { n: x.user!.name || t('demo_new') })} narrow><h1>{t('ln_title', { n: x.user!.name || t('demo_new') })}</h1><section class="panel stack wide"><p>{t(device ? 'ln_device' : 'ln_new', { n: i.name ?? '' })}</p><p class="soft">{t('out_warn')}</p><a class="btn full" href="/">{t('ln_stay', { n: x.user!.name || t('demo_new') })}</a><a class="btn quiet full" href={`${action}?go=1`}>{t(device ? 'ln_go' : 'ln_go_new', { n: i.name ?? '' })}</a></section></C.Page>
    const ready = device && i.slug ? C.venueName(x, await V.getVenue(db, i.slug)) : undefined
    if (ready && !theirs) return <C.Page x={x} title={t('rd_title', { v: ready })} narrow lean><h1>{t('rd_title', { v: ready })}</h1><section class="panel stack wide"><p>{t('rd_text', { n: `\u2068${i.asked_name ?? i.name}\u2069` })}</p><C.Post to={action + again} label={t('rd_open')} cls="full" />{i.alone && <p class="soft">{t('rd_alone')}</p>}</section></C.Page>
    if (device && !theirs) return <C.Page x={x} title={t('sign_in')} narrow><h1>{t('device_title', { n: i.name })}</h1><C.Post to={action + again} label={t('enter')} cls="" />{i.alone && <p class="soft">{t('rd_alone')}</p>}</C.Page>
    // Whoever made the link opens it to see what it looks like. The form would sign them out of their own account and into the new one.
    if (theirs) return <C.Page x={x} title={t('invite_title', { b: FULL_NAME })} narrow venue={{}}><h1>{t('invite_title', { b: FULL_NAME })}</h1><p class="panel">{i.label || i.name ? t('ts_admin', { n: i.label || i.name }) : t('invite_admin')}</p></C.Page>
    return <C.Page x={x} title={t('invite_title', { b: FULL_NAME })} narrow><h1>{t('invite_title', { b: FULL_NAME })}</h1><p>{t(x.players ? 'invite_text' : 'invite_text2')}</p><form class="f panel" method="post" action={action + again}><label>{t('name')}<input name="name" autocomplete="name" minlength={2} maxlength={60} value={f.name} required autofocus /></label><label>{t('phone')}<input name="phone" type="tel" autocomplete="tel" dir="ltr" value={own ?? f.phone} readonly={!!own} required /></label><label class="check"><input type="checkbox" name="agree" value="1" required /><span>{t('agree')} <a href="/privacy" target="_blank">{t('privacy_read')}</a></span></label><button class="btn go full">{t('invite_btn')}</button></form><details class="panel"><summary>{t('privacy')}</summary><Privacy x={x} /></details></C.Page>
  }
  app.get('/join/:token', async (c) => c.html(await JoinPage({ x: c.get('x'), token: c.req.param('token'), go: !!c.req.query('go') })))
  app.post('/join/:token', async (c) => {
    const f = await form(c), x = c.get('x'), token = c.req.param('token')
    if (x.user || x.admin) {
      const whose = (await A.findInvite(db, token)).user_id
      if (x.admin && whose !== x.admin.id) throw new AppError('err_forbidden', 403)
      if (x.user && whose !== x.user.id && !c.req.query('go')) return c.redirect(`/join/${token}`, 303)
    }
    try {
      const link = await A.findInvite(db, token), first = link.kind === 'admin'
      const s = await A.useInvite(db, token, { phone: f.phone, name: f.name, agree: f.agree, lang: x.lang, cityId: x.city.id, dial: x.city.dial }), old = getCookie(c, SESSION)
      if (old) { await U.endSession(db, old); if (c.req.query('go')) forgetBookings(c) }
      const who = await U.sessionUser(db, s); if (who && !x.user) await adoptBookings(db, c, who)
      setCookie(c, SESSION, s, { ...cookie, maxAge: (60 * DAY) / 1000 })
      // The link for the first admin comes from the server, so it goes on to where they choose their password.
      return c.redirect(first && who ? `/admin/set/${await db.tx((q) => L.newLink(q, who.id))}` : who && !x.players && (link.kind === 'device' || !!A.forNumber({ kind: link.kind, label: link.label })) && !(await V.staffVenues(db, who)).length && !(await cashierAt(db, who)).length ? '/me' : '/', 303)
    } catch (e) {
      if (!(e instanceof AppError) || e.key === 'err_invite') throw e
      return c.html(await JoinPage({ x: { ...x, flash: { text: x.t(e.key), bad: true } }, token, go: true, f: { name: f.name ?? '', phone: f.phone ?? '' } }), 400)
    }
  })
  app.post('/me/device', async (c) => {
    const x = c.get('x'), user = me(c), link = `${cfg.baseUrl}/join/${await A.createInvite(db, 'device', { by: user, userId: user.id })}`
    return c.html(<C.Page x={x} title={x.t('other_device')} narrow nav="me"><h1>{x.t('other_device')}</h1><div class="panel stack"><p>{x.t('other_device_text')}</p><input readonly dir="ltr" aria-label={x.t('link')} value={link} /></div></C.Page>)
  })
  app.post('/me/delete', async (c) => { const user = me(c); if ((await form(c)).sure !== '1') throw new AppError('err_input'); if (!byButton && (await U.userById(db, user.id))?.is_admin) throw new AppError('err_admin_stays', 403); await A.deleteAccount(db, user); forgetBookings(c); deleteCookie(c, SESSION, cookie); return go(c, '/', 'deleted') })

  // With invite links there is no code to come back with, so say so before it is too late.
  app.get('/logout', (c) => { const x = c.get('x'), { t } = x; me(c); return c.html(<C.Page x={x} title={t('sign_out')} narrow nav="me"><h1>{t('sign_out')}</h1><div class="panel stack"><p>{x.trying ? t('tr_out') : t('out_warn')}</p><div class="row"><a class="btn" href="/me">{t('out_stay')}</a><C.Post to="/logout" label={t('sign_out')} cls="quiet" /></div></div></C.Page>) })
  app.post('/me/sign-out-others', async (c) => { const user = me(c); await db.tx((q) => A.signOutEverywhere(q, user.id, getCookie(c, SESSION))); return go(c, cfg.players === false ? '/me' : '/me/profile', 'out_done') })
  app.post('/logout', async (c) => {
    // The next person at a shared computer must not book in the name of the one who leaves, so the remembered number goes too.
    await leave(c)
    return c.redirect((await form(c)).back === 'desk' ? '/desk' : '/', 303)
  })

  app.get('/me/profile', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x
    // Without the players' side there is one page about somebody. This one only asks a new person for their name.
    if (!x.players && user.name) return c.redirect('/me')
    const checked = await U.isChecked(db, user.id), asked = await U.genderAsked(db, user.id), blocks = await M.myBlocks(db, user)
    return c.html(<C.Page x={x} title={t('profile')} narrow nav="me"><h1>{user.name ? t('profile') : t('name_title')}</h1><form class="f panel" method="post" action="/me/profile"><input type="hidden" name="next" value={c.req.query('next') ? safeNext(c.req.query('next')) : '/me'} /><label>{t('name')}<input name="name" value={user.name} autocomplete="name" minlength={2} maxlength={60} required autofocus /></label>
      {!x.players && <input type="hidden" name="gender" value={user.gender ?? ''} />}{x.players && <C.Radios legend={t('gender')} name="gender" value={user.gender ?? ''} options={[['', t('no_say')], ['woman', t('woman')], ['man', t('man')]]} />}{!x.players ? null : asked ? <p class="note">{t('gender_wait', { g: t(asked) })}</p> : user.gender && <p class="soft small">{t('gender_note')}</p>}{!user.name && <label class="check"><input type="checkbox" name="agree" value="1" required /><span>{t('agree')} <a href="/privacy" target="_blank">{t('privacy_read')}</a></span></label>}<button class="btn full">{t('save')}</button></form>
      {user.name && <>{cfg.signIn === 'code' && !checked && <section class="panel stack"><h2>{t('check_number')}</h2><p class="soft small">{t('check_number_text')}</p><C.Post to="/login" label={t('send_code')} fields={{ phone: user.phone, next: '/me/profile' }} /></section>}<section class="panel stack"><h2>{t('other_device')}</h2><C.Post to="/me/device" label={t('get_device')} /></section>
      {blocks.length > 0 && <section class="panel stack"><h2>{t('blocked_t')}</h2><ul class="list">{blocks.map((b) => <li><span>{b.name}</span><C.Post to={`/u/${b.id}/block`} label={t('unblock')} fields={{ off: 1 }} /></li>)}</ul></section>}
      <section class="panel stack"><h2>{t('out_all')}</h2><p class="soft small">{t(cfg.assistants === false ? 'out_all_text0' : 'out_all_text')}</p><C.Post to="/me/sign-out-others" label={t('out_all_btn')} /></section>
      <section class="panel"><details><summary>{t('delete_title')}</summary><form class="f f-more" method="post" action="/me/delete"><p>{t('delete_text')}</p><label class="check"><input type="checkbox" name="sure" value="1" required />{t('delete_check')}</label><button class="btn bad">{t('delete_title')}</button></form></details></section>
      <p><a href="/privacy">{t('privacy')}</a></p></>}</C.Page>)
  })
  app.post('/me/profile', async (c) => { const f = await form(c), { asked } = await U.saveProfile(db, me(c), { name: f.name ?? '', gender: f.gender, agree: f.agree, lang: c.get('lang') }); return asked ? go(c, '/me/profile', 'gender_asked') : go(c, safeNext(f.next), 'saved') })

  // ---- Letting an assistant in ----
  if (cfg.assistants !== false) {
    app.post('/me/assistants/:id/disconnect', async (c) => { await O.revoke(db, me(c), id(c)); return (await form(c)).back ? go(c, '/assistant', 'as_off') : go(c, '/me') })

    app.get('/oauth/authorize', async (c) => {
      const x = c.get('x'), { t } = x, q = c.req.query()
      const client = await O.checkRequest(db, q) // Refuses unknown apps and addresses before anything else.
      const user = me(c)
      if (!user.name) throw new AppError('err_name')
      const venue = O.placeOf(q.resource) === 'venue', desk = venue && !x.mine.length && (await assistantDesks(db, user)).length > 0
      if (venue && !x.mine.length && !desk) throw new AppError('err_as_venue', 403)
      return c.html(<C.Page x={x} title={t('assistant')} narrow><h1>{t('oauth_title', { n: client.name })}</h1><div class="panel stack wide"><p>{t(desk ? 'as_oauth_desk' : venue ? 'as_oauth' : x.players ? 'oauth_text' : x.mine.length ? 'as_oauth_both' : 'as_oauth_mine')}</p><p class="note">{t('oauth_goes', { h: new URL(q.redirect_uri!).host })}</p>
        <form method="post" action="/oauth/authorize" class="stack wide">{(x.mine.length > 0 || desk) && <Access x={x} desk={desk} />}<div class="row">{['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type', 'state', 'resource'].map((k) => q[k] !== undefined && <input type="hidden" name={k} value={q[k]} />)}<button class="btn" name="ok" value="1">{t('allow')}</button><button class="btn quiet" name="ok" value="0">{t('deny')}</button></div></form></div></C.Page>)
    })
    app.post('/oauth/authorize', async (c) => {
      const f = await form(c), user = me(c)
      const q = Object.fromEntries(['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type', 'state', 'resource'].map((k) => [k, f[k] ?? '']))
      const client = await O.checkRequest(db, q)
      if (O.placeOf(q.resource) === 'venue' && !c.get('x').mine.length && !(await assistantDesks(db, user)).length) throw new AppError('err_as_venue', 403)
      const to = new URL(q.redirect_uri!)
      if (f.ok === '1') to.searchParams.set('code', await O.issueCode(db, user, client.id, q.redirect_uri!, q.code_challenge!, { ...readAccess(f), place: O.placeOf(q.resource) }))
      else to.searchParams.set('error', 'access_denied')
      if (q.state) to.searchParams.set('state', q.state)
      to.searchParams.set('iss', cfg.baseUrl)
      return c.redirect(to.href, 303)
    })
  }
  app.all('*', () => { throw new AppError('err_not_found', 404) })
  return app
}
