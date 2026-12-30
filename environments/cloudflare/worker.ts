/** Stands in front of the app on Cloudflare: starts its container when somebody visits, and passes every request on. The test site and production share it; wrangler.jsonc and production.jsonc say what differs. */
import { DurableObject } from 'cloudflare:workers'
import { closed, moved } from './closed.ts'

interface Env { APP: DurableObjectNamespace<App>; VERSION: WorkerVersionMetadata; DATABASE_URL: string; CONTACT: string; HOSTED_IN: string; /** Production needs it. The test site runs without one. */ ADMIN_APP_KEY?: string; SEARCH_ENGINES?: string; /** In production: on opens the AI assistants, which say "Coming soon" until then. */ ASSISTANTS?: string; ADMIN_LINK?: string; APP_ENV: 'test' | 'production'; /** The site's own address. The test site needs it because it answers at two. */ BASE_URL?: string; /** Booking news on WhatsApp, all of it or none: docs/how-it-works.md "Booking news on WhatsApp". */ WHATSAPP?: string; WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_ID?: string; WHATSAPP_ACCOUNT_ID?: string; WHATSAPP_APP_SECRET?: string; WHATSAPP_VERIFY?: string; WHATSAPP_ONLY?: string; WHATSAPP_MONTH?: string; /** On the test site: 1 opens the demo link /try. */ TRY?: string; /** The name people see, and whose app it is. */ BRAND_NAME?: string; BRAND_BY?: string; /** The address of that link, for the first message to a venue. */ TRY_URL?: string; /** Anything here keeps the site closed to people without an invite. */ CLOSED?: string }

const PORT = 3000, MINUTE = 60_000
/** How long it stays awake after the last visit. Once production is open, its own clock visits it, so it never sleeps. */
const AWAKE = 15 * MINUTE
/** Memory is paid for while it is awake, processor time only when it is used. */
const SIZE = { vcpu: 1, memoryMib: 1024, diskMb: 4000 }
/** How long a visitor waits for the start before being told about it. */
const PATIENCE = 20_000
const WHATSAPP = ['WHATSAPP', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_ACCOUNT_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY', 'WHATSAPP_ONLY', 'WHATSAPP_MONTH'] as const
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Cloudflare doesn't keep what this kind of container prints, so the app writes it here and log() passes it on. */
const LOG = '/tmp/app.log'

/** Carries the version of the Worker that a visit came through. */
const NEWEST = 'x-worker-version'
/** The address a visit comes from, as Cloudflare sees it. Whatever the visitor wrote there is replaced. */
const VISITOR = 'x-visitor-address'
const starting = (request: Request) => new Response('The site is starting. Try again in a moment.\nالموقع قيد التشغيل. حاول مرة أخرى بعد لحظات.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '5', ...(request.method === 'GET' && { refresh: '5' }), 'cache-control': 'no-store' } })

/** The database's address out of whatever was copied from PlanetScale: the bare address, a whole DATABASE_URL='…' line, or its host=… user=… form. Never says the value itself. */
export function address(typed: string) {
  const url = typed.match(/postgres(?:ql)?:\/\/[^\s'"`]+/)?.[0]
  if (url && URL.canParse(url)) return url
  const part = (names: string) => typed.match(new RegExp(`(?<![a-z])(?:${names})["']?\\s*[=:]\\s*["']?([^\\s'",;]+)`, 'i'))?.[1]
  const host = part('host'), user = part('user|username'), password = part('password'), name = part('dbname|database') ?? 'postgres'
  if (host && user && password) return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:5432/${name}?sslmode=verify-full`
  const has = Object.entries({ 'postgresql://': url, host, user, password }).filter(([, v]) => v).map(([k]) => k)
  throw new Error(`DATABASE_URL is not a database address. It has ${typed.length} characters and ${has.length ? `only ${has.join(', ')}` : 'neither an address nor a host, user and password'}.`)
}

export class App extends DurableObject<Env> {
  private ready?: Promise<void>
  private explained = false
  private read = { bytes: 0, at: 0 }

  async fetch(request: Request): Promise<Response> {
    const box = this.ctx.container!, url = new URL(request.url)
    // Cloudflare keeps this object on the old version for as long as people keep visiting. The first visit that comes through a newer one ends it.
    if ((request.headers.get(NEWEST) ?? '') > this.env.VERSION.timestamp) {
      this.ctx.waitUntil((box.running ? this.stop() : Promise.resolve()).finally(() => this.ctx.abort('A newer version is out.')))
      return starting(request)
    }
    try {
      // Everybody who comes while it starts waits for the same start.
      this.ready ??= this.wake(url.origin)
      // Mostly 10 seconds. When Cloudflare needs longer for a new version, people see why instead of an empty page.
      let bell: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<boolean>((done) => { bell = setTimeout(() => done(true), PATIENCE) })
      if (await Promise.race([this.ready.then(() => false), late]).finally(() => clearTimeout(bell))) return starting(request)
      if (Date.now() > this.read.at + MINUTE) this.ctx.waitUntil(this.log())
      url.protocol = 'http:'
      return await box.getTcpPort(PORT).fetch(new Request(url, request))
    } catch (e) {
      console.error(`The app did not answer. ${e}`)
      this.ready = undefined
      if (!box.running && !this.explained) {
        this.explained = true
        this.ctx.waitUntil(this.explain(url.origin).catch((why) => console.error('Its last words could not be read.', why)))
      }
      return starting(request)
    }
  }

  private async wake(origin: string) {
    const box = this.ctx.container!, version = this.env.VERSION.id, from = Date.now()
    // A new version, or a changed setting, reaches the app only when its container starts again.
    if (box.running && (await box.inspect())?.labels.version !== version) await this.stop()
    if (!box.running) {
      box.start({
        image: box.images.app!, instance: SIZE, enableInternet: true, labels: { version }, env: this.settings(origin),
        // "exec" leaves the app as the first program, which is the one that is told to stop.
        entrypoint: ['sh', '-c', `exec node --import tsx src/server.ts > ${LOG} 2>&1`],
      })
      this.read.bytes = 0
    }
    await box.setInactivityTimeout(AWAKE)
    this.ctx.waitUntil(box.monitor().catch((e) => console.error('The app stopped.', e)).finally(() => { this.ready = undefined }))
    for (const end = Date.now() + MINUTE; Date.now() < end; await wait(250)) {
      if (!box.running) throw new Error('The app stopped while starting. Its log says why.')
      const ok = await box.getTcpPort(PORT).fetch('http://app/health', { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false)
      if (ok) console.log(`The app is up after ${Math.round((Date.now() - from) / 1000)} seconds.`)
      if (ok) return void this.ctx.waitUntil(this.log().then(() => this.adminLink(origin)))
    }
    throw new Error('The app did not start within a minute.')
  }

  /** Puts what the app wrote since the last time into the Worker's log: at the start, then with a visit, once a minute at most. Reading it by the clock would keep the container awake. */
  private async log() {
    this.read.at = Date.now()
    try {
      const { stdout } = await (await this.ctx.container!.exec(['tail', '-c', `+${this.read.bytes + 1}`, LOG], { stderr: 'ignore' })).output()
      this.read.bytes += stdout.byteLength
      if (stdout.byteLength) console.log(`The app says:\n${new TextDecoder().decode(stdout).trim().slice(-20_000)}`)
    } catch (e) { console.error(`The app's log could not be read. ${e}`) }
  }

  /** The way back in for an admin who is locked out: add a secret called ADMIN_LINK (1, the admin's number, or the word invite or checks), visit the site, read the log, and take the secret out again. */
  private async adminLink(origin: string) {
    if (!this.env.ADMIN_LINK) return
    const { stdout } = await (await this.ctx.container!.exec(['node', '--import', 'tsx', 'src/admin-link.ts', ...(this.env.ADMIN_LINK === '1' ? [] : [this.env.ADMIN_LINK])], { cwd: '/app', env: this.settings(origin), stderr: 'combined' })).output()
    console.log(`ADMIN_LINK: ${new TextDecoder().decode(stdout).trim()}`)
  }

  private settings(origin: string) {
    return { APP_ENV: this.env.APP_ENV, ...(this.env.APP_ENV === 'test' && { SAMPLES: '1' }), BASE_URL: this.env.BASE_URL ?? origin, DATABASE_URL: address(this.env.DATABASE_URL), CONTACT: this.env.CONTACT, HOSTED_IN: this.env.HOSTED_IN, ...(this.env.ADMIN_APP_KEY && { ADMIN_APP_KEY: this.env.ADMIN_APP_KEY.trim() }), ...(this.env.SEARCH_ENGINES && { SEARCH_ENGINES: this.env.SEARCH_ENGINES }), ...(this.env.ASSISTANTS && { ASSISTANTS: this.env.ASSISTANTS.trim() }), ...(this.env.BRAND_NAME && { BRAND_NAME: this.env.BRAND_NAME }), ...(this.env.BRAND_BY && { BRAND_BY: this.env.BRAND_BY }), ...(this.env.TRY && { TRY: this.env.TRY }), ...(this.env.TRY_URL && { TRY_URL: this.env.TRY_URL }), ...Object.fromEntries(WHATSAPP.flatMap((k) => (this.env[k]?.trim() ? [[k, this.env[k]!.trim()]] : []))), VISITOR_HEADER: VISITOR }
  }

  /** An app that stops takes its log with it. This runs it once more inside a container that stays up, and logs what it says. */
  private async explain(origin: string) {
    const box = this.ctx.container!, env = this.settings(origin)
    box.start({ image: box.images.app!, instance: SIZE, enableInternet: true, labels: { version: 'explain' }, env, entrypoint: ['sleep', '60'] })
    const app = await box.exec(['node', '--import', 'tsx', 'src/server.ts'], { cwd: '/app', env, stderr: 'combined', signal: AbortSignal.timeout(20_000) })
    const { stdout, exitCode } = await app.output()
    const said = new TextDecoder().decode(stdout).replaceAll(env.DATABASE_URL, '(DATABASE_URL)').replaceAll(this.env.WHATSAPP_TOKEN?.trim() || env.DATABASE_URL, '(WHATSAPP_TOKEN)').replaceAll(this.env.WHATSAPP_APP_SECRET?.trim() || env.DATABASE_URL, '(WHATSAPP_APP_SECRET)').replaceAll(this.env.WHATSAPP_VERIFY?.trim() || env.DATABASE_URL, '(WHATSAPP_VERIFY)').replaceAll(env.ADMIN_APP_KEY || env.DATABASE_URL, '(ADMIN_APP_KEY)').replace(/\/\/[^@\s/]+@/g, '//(hidden)@').replace(/pscale_pw_\w+/g, '(hidden)')
    console.error(`The app stops at the start with code ${exitCode}. It says:\n${said.slice(-3000)}`)
    await box.destroy()
  }

  /** Lets it finish what it is doing. */
  private async stop() {
    const box = this.ctx.container!
    box.signal(15)
    await Promise.race([box.monitor().catch(() => {}), wait(10_000)])
    if (box.running) await box.destroy()
  }
}

// One copy only, in the European Union. Reminders and matchmaking are written for one.
const pass = (request: Request, env: Env) => {
  const visit = new Request(request)
  visit.headers.set(NEWEST, env.VERSION.timestamp)
  visit.headers.set(VISITOR, request.headers.get('cf-connecting-ip') ?? '')
  return env.APP.jurisdiction('eu').getByName('app').fetch(visit)
}

export default {
  fetch: (request, env) => (env.BASE_URL && moved(request, env.BASE_URL, env.TRY && env.TRY_URL)) || (env.CLOSED && closed(request)) || pass(request, env),
  // Production's clock: keeps the app awake for reminders, and starts it again if it ever stopped.
  scheduled: async (_, env) => {
    const answer = await pass(new Request(new URL('/health', env.BASE_URL)), env)
    if (!answer.ok) console.error(`The app is not up: ${answer.status}.`)
  },
} satisfies ExportedHandler<Env>
