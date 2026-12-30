/** Dev on a real phone. It stays shut until someone at the computer opens it, answers one Wi-Fi network only, and lets in only phones that opened a private code. */
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono, type Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import ipaddr from 'ipaddr.js'

/** The computer's own address on its network, and the range the network covers. */
export interface Lan { address: string; cidr: string }
type Nets = ReturnType<typeof networkInterfaces>

/** Wi-Fi or cable only. Never an address the internet can reach, and never a VPN or a virtual machine. */
export function lan(nets: Nets = networkInterfaces()): Lan | undefined {
  for (const name of Object.keys(nets).filter((n) => /^(en|eth|wl|wi-?fi)/i.test(n)).sort()) {
    const at = nets[name]!.find((a) => a.family === 'IPv4' && !a.internal && a.cidr && ipaddr.parse(a.address).range() === 'private')
    if (at) return { address: at.address, cidr: at.cidr! }
  }
}

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
const inside = (ip: string, cidr: string) => { try { const a = ipaddr.process(ip); return a.kind() === 'ipv4' && a.match(ipaddr.parseCIDR(cidr)) } catch { return false } }
const remote = (c: Context) => getConnInfo(c).remote.address ?? ''
const SHUT = `<!doctype html><meta name="viewport" content="width=device-width"><title>Closed</title><body style="font:18px system-ui;padding:24px;background:#121212;color:#f3f3f3"><p>Scan the code on the computer again. It changes every few minutes.<p dir="rtl">امسح الرمز الظاهر على الكمبيوتر مرة أخرى. يتغير كل بضع دقائق.`
const CODE_MS = 10 * 60_000, OPEN_MS = 3 * 3_600_000

/** Everything the phone asks for passes here first. */
export function gate(app: { fetch: Hono['fetch'] }, net: Lan, port: number, from: (c: Context) => string = remote) {
  const pass = randomBytes(32).toString('base64url'), codes: { code: string; until: number }[] = []
  let phones = 0
  const door = new Hono()
  door.use(async (c, next) => {
    if (c.req.header('host') === `${net.address}:${port}` && inside(from(c), net.cidr)) return next()
    return c.text('Closed', 403)
  })
  door.get('/open/:code', (c) => {
    const now = Date.now(), code = c.req.param('code')
    if (!codes.some((k) => k.until > now && same(k.code, code))) return c.html(SHUT, 403)
    if (!same(getCookie(c, 'phone') ?? '', pass)) phones++
    setCookie(c, 'phone', pass, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: OPEN_MS / 1000 })
    c.header('referrer-policy', 'no-referrer')
    return c.redirect('/login?switch=1')
  })
  door.all('*', (c) => (same(getCookie(c, 'phone') ?? '', pass) ? app.fetch(c.req.raw, c.env) : c.html(SHUT, 403)))
  return {
    fetch: door.fetch, request: door.request, phones: () => phones,
    /** A code works for ten minutes. The page on the computer gets a new one halfway, so the one on screen always works. */
    link() {
      const now = Date.now()
      while (codes[0] && codes[0].until <= now) codes.shift()
      if (!codes.length || codes.at(-1)!.until - now < CODE_MS / 2) codes.push({ code: randomBytes(16).toString('base64url'), until: now + CODE_MS })
      return `http://${net.address}:${port}/open/${codes.at(-1)!.code}`
    },
  }
}

export interface Phone { state(): { open: boolean; link?: string; phones: number; until?: Date }; open(): Promise<boolean>; close(): void }

/** build makes the same site under the address the phone uses. */
export function phoneDoor(port: number, build: (baseUrl: string) => { fetch: Hono['fetch'] }, find = lan): Phone {
  let on: { net: Lan; gate: ReturnType<typeof gate>; server: ReturnType<typeof serve>; timer: NodeJS.Timeout; until: Date } | undefined
  const close = () => {
    if (!on) return
    clearTimeout(on.timer); on.server.close()
    if ('closeAllConnections' in on.server) on.server.closeAllConnections()
    on = undefined
  }
  return {
    close,
    state() {
      // On another network the old address no longer leads here.
      if (on && find()?.address !== on.net.address) close()
      return on ? { open: true, link: on.gate.link(), phones: on.gate.phones(), until: on.until } : { open: false, phones: 0 }
    },
    async open() {
      const net = find()
      if (!net) return false
      close()
      const g = gate(build(`http://${net.address}:${port}`), net, port)
      const server = serve({ fetch: g.fetch, port, hostname: net.address })
      if (!(await new Promise<boolean>((done) => { server.once('listening', () => done(true)); server.once('error', (e) => { console.error(e); done(false) }) }))) return false
      on = { net, gate: g, server, until: new Date(Date.now() + OPEN_MS), timer: setTimeout(close, OPEN_MS).unref() }
      return true
    },
  }
}
