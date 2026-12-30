import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { etag } from 'hono/etag'
import { secureHeaders } from 'hono/secure-headers'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relative } from 'node:path'
import { BRAND, FULL_NAME } from './brand.ts'
import { openDb } from './db.ts'
import { createInvite } from './core/account.ts'
import { adminOf } from './core/admin-login.ts'
import { sealOld, useAppKey } from './core/app-secret.ts'
import { sessionUser } from './core/users.ts'
import { adminCookies } from './web/admin-login.tsx'
import { comments, logLine } from './core/comments.ts'
import { pushKeys, pushNew, remind, sender } from './core/alerts.ts'
import { syncAll } from './core/calendars.ts'
import { practiceTax, runInvoices, type Tax } from './core/einvoice.ts'
import { send as jofotara } from './core/jofotara.ts'
import { runOpenHours } from './core/open.ts'
import { practiceSender, runReminders } from './core/reminders.ts'
import { practicePost, sendMessages, sendReminder, tellLate } from './core/messages.ts'
import { greet, handIn, learnNumber, receive, signed, subscribe, whatsapp } from './core/whatsapp.ts'
import { replies } from './web/proof.tsx'
import { letters, templates } from './web/messages.tsx'
import { runQueues } from './core/queue.ts'
import { addDue } from './core/accounts.ts'
import { giveFree } from './core/loyalty.ts'
import { closeEnded } from './core/testers.ts'
import { asksOf, closeTries, plainPath } from './core/tryout.ts'
import { openAdded } from './core/venues.ts'
import { loadPlaces, loadPublic } from './import.ts'
import { countLate } from './core/duels.ts'
import { hasOf } from './mcp-owner.ts'
import { mcpRoute } from './mcp.ts'
import { forgetClients, oauthApp } from './oauth.ts'
import { seedDemo, seedDuels } from './seed.ts'
import { alertWords } from './web/alerts.tsx'
import { appIcon } from './web/images.tsx'
import { forgetOld, sendOutside, usageLog } from './core/usage.ts'
import { phoneDoor } from './phone.ts'
import { claimDatabase, readSettings } from './settings.ts'
import { FRAMES } from './web/front-map.ts'
import { tiles } from './tiles.ts'
import { remindText } from './web/link.tsx'
import { webApp, type Config } from './web/app.tsx'

const dir = (p: string) => relative(process.cwd(), fileURLToPath(new URL(p, import.meta.url))) || '.'

/** What the demo's own address doesn't have: the front page and the map, signing in, testers, the dashboard, assistants. */
const ELSEWHERE = /^\/($|(admin|test|comments(\.json)?|login|join|run|venues|for-venues|duels|public|games|teams|ranks|cups|courts|m|u|feedback|ask|demo|players|queue|score|walk|whatsapp|mcp|oauth|assistant|\.well-known)(\/|$))/

/** The site, and beside it the demo link at an address of its own when TRY_URL names one. There the app builds its links with that address, takes forms from it, has no dashboard, and its front door is the demo. */
export function site(cfg: Config): { fetch: (r: Request) => Response | Promise<Response> } {
  const at = cfg.tryout && cfg.tryUrl ? new URL(cfg.tryUrl) : undefined
  if (!at || at.origin === new URL(cfg.baseUrl).origin) return buildApp(cfg)
  const app = buildApp({ ...cfg, tries: 'there' })
  const demo = buildApp({ ...cfg, phone: undefined, noAdmin: true, tries: 'here', baseUrl: at.origin })
  return { fetch: (r) => {
    const url = new URL(r.url)
    if (url.host !== at.host) return app.fetch(r)
    const path = plainPath(url.pathname) ?? '/'
    // The app there answers these for practice venues only.
    if (!ELSEWHERE.test(path) || (r.method === 'GET' && asksOf(path))) return demo.fetch(r)
    return r.method === 'GET' ? new Response(null, { status: 302, headers: { location: '/try', 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 })
  } }
}

export function buildApp(cfg: Config) {
  const app = new Hono()
  app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], workerSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"] },
    referrerPolicy: 'same-origin',
  }))
  if (cfg.env !== 'production' || cfg.search === false) app.use(async (c, next) => { await next(); c.header('x-robots-tag', 'noindex, nofollow') })
  // The two forms that can carry a logo may be larger.
  const usual = bodyLimit({ maxSize: 200_000 }), withLogo = bodyLimit({ maxSize: 600_000 }), withLists = bodyLimit({ maxSize: 4_000_000 })
  // Only an admin may send something as large as the lists. Who it is comes first, before any of it is read.
  const boss = async (c: Context) => cfg.signIn === 'demo' && cfg.samples ? !cfg.noAdmin && !!(await sessionUser(cfg.db, getCookie(c, 'session') ?? '', true))?.is_admin : !!(await adminOf(cfg.db, getCookie(c, adminCookies(cfg.baseUrl).session), false))
  app.use(async (c, next) => (/^\/manage\/(new|[\w-]+\/details)$/.test(c.req.path) ? withLogo : (c.req.path === '/admin/load' && await boss(c)) || (cfg.whatsapp && c.req.path === '/whatsapp') ? withLists : usual)(c, next))
  app.use('/fonts/changa*', serveStatic({ root: dir('../node_modules/@fontsource-variable/changa/files'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  app.use('/fonts/red-hat*', serveStatic({ root: dir('../node_modules/@fontsource-variable/red-hat-display/files'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  app.use('/fonts/inter*', serveStatic({ root: dir('../node_modules/@fontsource-variable/inter/files'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  app.use('/fonts/Geist*', serveStatic({ root: dir('./fonts'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  app.use('/fonts/ibm*', serveStatic({ root: dir('../node_modules/@fontsource/ibm-plex-sans-arabic/files'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  app.use('/fonts/*', serveStatic({ root: dir('../node_modules/@fontsource-variable/readex-pro/files'), rewriteRequestPath: (p) => p.replace(/^\/fonts/, '') }))
  // Asked for again each time and sent only when changed. An old file next to a new one could leave a part of the page dead, such as the map.
  const fresh: MiddlewareHandler = async (c, next) => { await next(); c.header('cache-control', 'no-cache') }
  for (const f of ['/app.css', '/app.js', '/pick.js', '/guide.js', '/comments.js', '/calendar.js', '/scan.js', '/tour.js', '/edit.js', '/alerts.js', '/flow.js', '/icon.svg', '/sw.js', '/map.js', '/ask.js', '/ask.css', '/city.js', '/venue-kit.js', '/island.js', '/island.css', '/day.js', '/day.css', '/link.js', '/screen.js', '/link.css', '/look-pro.webp', '/look-night.webp', '/pin.js', '/spot.js', '/place.js', '/duels.js', '/duels.css', '/score.js', '/public-courts.js']) app.get(f, etag(), fresh, serveStatic({ root: dir('../public') }))
  for (const l of ['en', 'ar']) for (const shape of ['tall', 'wide', 'tall-still', 'wide-still']) app.get(`/film-${l}-${shape}.webp`, async (c, next) => { await next(); c.header('cache-control', 'public, max-age=86400') }, serveStatic({ root: dir('../public') }))
  for (const city of Object.keys(FRAMES)) for (const l of ['en', 'ar']) for (const look of ['light', 'dark']) for (const size of ['', '-small']) app.get(`/map-${city}-${l}-${look}${size}.webp`, async (c, next) => { await next(); c.header('cache-control', 'public, max-age=86400') }, serveStatic({ root: dir('../public') }))
  for (const n of [180, 192, 512]) { let icon: Promise<Uint8Array> | undefined; app.get(`/icon-${n}.png`, async (c) => c.body(new Uint8Array(await (icon ??= appIcon(n))), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' })) }
  // Browsers ask for this one by themselves, also for a page that names another icon.
  app.get('/favicon.ico', (c) => c.redirect('/icon-192.png', 301))
  // Put on the Home Screen of a phone, it opens where it was put there from: the counter, a venue's Home, or the front page.
  const START = new Map([['desk', '/desk'], ['venue', '/manage/home']])
  app.get('/app.webmanifest', (c) => c.json({ name: FULL_NAME, short_name: BRAND, id: START.get(c.req.query('at') ?? '') ?? '/', start_url: START.get(c.req.query('at') ?? '') ?? '/', display: 'standalone', background_color: cfg.players === false ? '#f4f4f4' : '#070a26', theme_color: cfg.players === false ? '#fcfcfc' : '#070a26', icons: [192, 512].map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })) }, 200, { 'content-type': 'application/manifest+json' }))
  for (const f of ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) app.get(`/map/${f}`, etag(), fresh, serveStatic({ path: dir(`../node_modules/maplibre-gl/dist/${f}`) }))
  app.route('/', tiles)
  app.get('/health', async (c) => { await cfg.db.one('select 1'); return c.text('ok') })
  // These are called by other software, not by a browser form, so they sit outside the web app's cookies and form checks.
  // Where assistants are "Coming soon" there is nothing to connect to, also for one that was let in before.
  if (cfg.assistants !== false) { for (const [at, place] of [['/mcp', 'all'], ['/mcp/venue', 'venue']] as const) app.all(at, mcpRoute(cfg.db, cfg.baseUrl, place, cfg.players, hasOf(cfg))); app.route('/', oauthApp(cfg.db, cfg.baseUrl, cfg.visitorHeader)) }
  else app.use(async (c, next) => (/^\/(mcp|oauth|\.well-known\/oauth-[\w-]+)(\/|$)/.test(c.req.path) ? c.text('Not found', 404) : next()))
  const wa = cfg.whatsapp
  if (wa) app.get('/whatsapp', (c) => { const said = greet(wa, (k) => c.req.query(k)); return said ? c.text(said) : c.text('no', 403) })
  if (wa) app.post('/whatsapp', async (c) => { const raw = await c.req.text(); if (!signed(wa, raw, c.req.header('x-hub-signature-256'))) return c.text('no', 401); await receive(cfg.db, wa, raw, replies(cfg.baseUrl)); return c.text('ok') })
  app.route('/', webApp(cfg))
  return app
}

/** Settings problems are for the person starting the app, so they get the message without the stack. */
function start<T>(f: () => T): T { try { return f() } catch (e) { console.error((e as Error).message); process.exit(1) } }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { search, visitorHeader, env, signIn, samples, tryout, tryUrl, hostCookie, port, hostname, baseUrl, database, outside, contact, hostedIn, tax: taxes, messages, whatsapp: wa, adminKey, assistants } = start(() => readSettings(process.env))
  const db = await openDb(database)
  await claimDatabase(db, env).catch((e) => start(() => { throw e }))
  useAppKey(adminKey)
  // Production had a key from its first day, so a plain value there is not an old one, and stays shut.
  const sealed = env === 'production' ? 0 : await sealOld(db)
  if (sealed) console.log(`Sealed ${sealed} authenticator secrets that were stored before there was a key.`)
  await loadPlaces(db, samples)
  const duels = env === 'dev' && process.env.DUELS !== '0'; if (duels) await loadPublic(db, samples)
  if (samples) await seedDemo(db)
  if (samples && duels) await seedDuels(db)
  // No payment company is connected, so this is practice, and only on somebody's own computer.
  const shares = env === 'dev' ? 'practice' as const : undefined, wallets = shares
  if (samples && shares) await db.all(`update venues set pay_to='CliQ: PRACTICE' where is_sample and demo_until is null and pay_to=''`)
  if (env !== 'production') await openAdded(db)
  if (signIn === 'invite' && !(await db.one('select 1 from users where is_admin'))) {
    // Whoever reads this log owns the server, so this is how the first admin gets in.
    console.log(`First admin, open this once: ${baseUrl}/join/${await createInvite(db, 'admin', {})}`)
  }
  if (env === 'test') for (const c of await comments(db)) if (!c.done) console.log(logLine(c))
  const tax: Tax | undefined = taxes === 'off' ? undefined : taxes === 'practice' ? practiceTax : { live: true, send: jofotara(), key: taxes.key }
  const account = typeof wa === 'object' ? wa : undefined, post = account ? whatsapp(account) : wa === 'practice' ? practicePost : undefined, write = letters(baseUrl), limits = { month: account?.month ?? 0 }
  const cfg: Config = { db, env, wallets, assistants, whatsapp: account, messages: post && { live: post.live, month: limits.month, only: post.only }, search, visitorHeader, tax, sender: account ? { live: true, send: async (_to, _text, { b, lang }) => ({ ok: await sendReminder(db, post!, write, limits, b, lang) }) } : messages === 'practice' ? practiceSender : undefined, signIn, checkPhones: signIn === 'demo', waPractice: signIn === 'demo' && env === 'dev', samples, tryout, tryUrl, hostCookie, baseUrl, contact, hostedIn, players: process.env.PLAYERS === '1', duels, shares, outsideStats: !!outside, adminPhones: signIn === 'demo' ? ['+962790000003'] : [] }
  const sync = () => Promise.all([syncAll(db), runOpenHours(db)]).catch((e) => console.error(e))
  sync()
  setInterval(sync, 10 * 60_000).unref()
  // Before anybody comes in, because the test site sleeps while nobody is there.
  await closeEnded(db)
  await addDue(db).catch((e) => console.error(e))
  setInterval(() => addDue(db).catch((e) => console.error(e)), 10 * 60_000).unref()
  setInterval(() => giveFree(db).catch((e) => console.error(e)), 10 * 60_000).unref()
  await closeTries(db).catch((e) => console.error(e))
  setInterval(() => closeTries(db).catch((e) => console.error(e)), 60 * 60_000).unref()
  setInterval(() => closeEnded(db).catch((e) => console.error(e)), 10 * 60_000).unref()
  if (duels) setInterval(() => countLate(db).catch((e) => console.error(e)), 10 * 60_000).unref()
  setInterval(() => runQueues(db).catch((e) => console.error(e)), 60_000).unref()
  let reminding = false
  setInterval(async () => {
    if (reminding) return
    reminding = true
    // Games first, so whoever hears about their game is not told again about its court.
    await remind(db).catch((e) => console.error(e))
    await runReminders(db, cfg.sender, remindText(baseUrl)).catch((e) => console.error(e))
    reminding = false
  }, 60_000).unref()
  let telling = false
  setInterval(async () => {
    if (telling) return
    telling = true
    await tellLate(db).catch((e) => console.error(e))
    await sendMessages(db, post, write, limits).catch((e) => console.error(e))
    telling = false
  }, 5_000).unref()
  let stood = '', known = ''
  const learn = () => account && learnNumber(db, account).then(() => 'WhatsApp knows the number we send from.', (e) => (e as Error).message).then((now) => { if (now !== known) console.log(known = now) })
  const hand = () => account && handIn(db, account, templates(baseUrl)).then((texts) => {
    const refused = Object.entries(texts).filter(([, s]) => /^RE(FUS|JECT)ED/.test(s)), n = Object.values(texts).filter((s) => s.startsWith('APPROVED')).length
    const now = [`WhatsApp has ${Object.keys(texts).length - refused.length} of ${Object.keys(texts).length} texts, ${n} approved.`, ...refused.map(([k, s]) => `${k}: ${s}`)].join('\n')
    if (now !== stood) console.log(stood = now)
  }).catch((e) => console.error((e as Error).message))
  hand()
  let listening = false
  const listen = () => { if (account && !listening) subscribe(account, baseUrl).then((apps) => { listening = true; console.log(`WhatsApp sends its news to: ${apps.join(', ') || 'nobody'}.`) }).catch((e) => console.error((e as Error).message)) }
  learn()
  // WhatsApp calls back while we ask, so the site has to be up by then.
  if (account) for (const s of [20, 90, 300]) setTimeout(listen, s * 1000).unref()
  if (account) setInterval(() => { hand(); learn(); listen() }, 30 * 60_000).unref()
  setInterval(() => forgetOld(db).then(() => forgetClients(db)).catch((e) => console.error(e)), 24 * 3_600_000).unref()
  // Numbers only, for the agent that learns from how people use the site. On the owner's own computer nobody reads the log.
  if (env !== 'dev') {
    const news = usageLog(db), tell = () => news().then((l) => l.forEach((x) => console.log(x))).catch((e) => console.error('usage', e))
    // After the open comments, because the host passes on only so much at a time.
    setTimeout(tell, 20_000).unref()
    setInterval(tell, 5 * 60_000).unref()
  }
  let invoicing = false
  if (tax) setInterval(async () => {
    if (invoicing) return
    invoicing = true
    await runInvoices(db, tax).catch((e) => console.error(e))
    invoicing = false
  }, 60_000).unref()
  let copying = false
  if (outside) setInterval(async () => {
    if (copying) return
    copying = true
    await sendOutside(db, { ...outside, env }).catch((e) => console.error(e))
    copying = false
  }, 30_000).unref()
  const send = sender(await pushKeys(db), baseUrl)
  let sending = false
  setInterval(async () => {
    if (sending) return
    sending = true
    await pushNew(db, alertWords, send).catch((e) => console.error(e))
    sending = false
  }, 5_000).unref()
  // The dev environment answers this computer only, because in the demo anyone can sign in as anyone.
  if (signIn === 'demo') cfg.phone = phoneDoor(port + 1, (at) => buildApp({ ...cfg, phone: undefined, noAdmin: true, baseUrl: at }))
  const server = serve({ fetch: site(cfg).fetch, port, hostname }, () => console.log(`Running at ${baseUrl} (${env})`))
  // A host stops the app this way. As the first program in a container, Node would not listen to it by itself.
  process.once('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5_000).unref() })
}
