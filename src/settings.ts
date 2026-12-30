/** Everything that differs between environments. Wrong or missing settings stop the app before it opens a database. */
import type { Db } from './db.ts'
import type { Account } from './core/whatsapp.ts'

export const ENVIRONMENTS = ['dev', 'test', 'production'] as const
export type Environment = (typeof ENVIRONMENTS)[number]
export interface Settings {
  /** Which header carries the visitor's address. Only set it where the server in front writes that header itself. */ visitorHeader?: string
  /** Search engines are welcome. Off until somebody switches it on, and only in production. */ search: boolean
  env: Environment; signIn: 'demo' | 'invite'; samples: boolean; /** The demo link: everybody who opens /try gets a practice venue. */ tryout: boolean; /** Where the first message to a venue leads. */ tryUrl?: string; /** Production's sign-in cookie can only be set by its own host. */ hostCookie: boolean; port: number; hostname: string; baseUrl: string
  database: { url?: string; dir?: string }; contact?: string; hostedIn?: string; outside?: { key: string; host: string }
  /** How tax invoices go out. In dev and test they go to a stand-in, never to the tax department. */ tax: 'off' | 'practice' | { key: Buffer }
  /** Seals the secret of the admins' authenticator apps in the database. */ adminKey?: Buffer
  /** Messages to customers that go out by themselves. Only the demo's made-up customers get them, and only as practice. */ messages: 'off' | 'practice'
  /** Booking news on WhatsApp. In practice it is only written down, which is how it stays until an account is connected by name. */ whatsapp: 'off' | 'practice' | Account
  /** AI assistants may connect. Everywhere but in production, where they say "Coming soon" until they are switched on by name. */ assistants: boolean
}
const HERE = ['localhost', '127.0.0.1']

export function readSettings(e: Record<string, string | undefined>): Settings {
  const wrong: string[] = [], env = (e.APP_ENV || 'dev') as Environment, dev = env === 'dev'
  if (!ENVIRONMENTS.includes(env)) throw new Error(`APP_ENV is "${env}". Use dev, test or production.`)
  const port = Number(e.PORT || 3000), demo = e.DEMO === '1', samples = demo || e.SAMPLES === '1'
  const baseUrl = (e.BASE_URL || (dev ? `http://localhost:${port}` : '')).replace(/\/$/, ''), at = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined
  if (dev) {
    if (!at || !HERE.includes(at.hostname)) wrong.push('BASE_URL is a public address, but this is the dev environment. Set APP_ENV to test or production.')
    if (demo && e.DATABASE_URL) wrong.push('DEMO=1 fills the database with made-up people, so it does not run on DATABASE_URL.')
  } else {
    // The demo lets anyone sign in as anyone.
    if (e.DEMO) wrong.push('DEMO only works in the dev environment. Take it out.')
    if (!e.DATABASE_URL) wrong.push('DATABASE_URL is missing.')
    if (at?.protocol !== 'https:' || HERE.includes(at.hostname)) wrong.push('BASE_URL has to be the public https address.')
  }
  if (!dev && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.CONTACT ?? '')) wrong.push('CONTACT has to be the email address people write to about their data. It is shown on the privacy page.')
  if (!dev && !e.HOSTED_IN) wrong.push('HOSTED_IN is missing. It is the country the data is kept in, and it is shown on the privacy page.')
  if (env === 'production' && samples) wrong.push('SAMPLES adds made-up people, so it does not run in production.')
  if (e.TRY && (e.TRY !== '1' || !samples)) wrong.push('TRY can only be "1", and only where SAMPLES=1 or DEMO=1.')
  if (e.TRY_URL && !/^https:\/\/[^\s"<>]+$/.test(e.TRY_URL)) wrong.push('TRY_URL has to be the https address of the demo link.')
  if (!Number.isInteger(port) || port < 1 || port > 65535) wrong.push('PORT has to be a port number.')
  // JoFotara has no test address: whatever reaches it is a real tax record. So only the public site can switch it on, and only by name.
  if (e.SEARCH_ENGINES && (e.SEARCH_ENGINES !== 'on' || env !== 'production')) wrong.push('SEARCH_ENGINES can only be "on", and only in production.')
  if (e.ASSISTANTS && e.ASSISTANTS !== 'on') wrong.push('ASSISTANTS can only be "on". Leave it out in production to keep AI assistants closed.')
  const live = e.JOFOTARA === 'live', key = Buffer.from(e.JOFOTARA_KEY ?? '', 'base64')
  if (e.JOFOTARA && !live) wrong.push('JOFOTARA can only be "live". Leave it out to keep tax invoices off.')
  if (live && env !== 'production') wrong.push('JOFOTARA=live sends real tax invoices, so it only works in production.')
  if (live && key.length !== 32) wrong.push('JOFOTARA_KEY has to be 32 random bytes in base64. Make one with: openssl rand -base64 32')
  const sealing = e.ADMIN_APP_KEY ?? '', adminKey = /^[A-Za-z0-9+/]{43}=$/.test(sealing) ? Buffer.from(sealing, 'base64') : undefined
  if (!adminKey && (sealing || env === 'production')) wrong.push('ADMIN_APP_KEY has to be 32 random bytes in base64. Make one with: openssl rand -base64 32')
  // A message can't be taken back and costs money, so it takes the word "live", a full account, and outside production a list of numbers.
  // Pasted by hand, often with a space or a line break at the end, which must not keep the site from starting.
  const w = (k: string) => (e[k] ?? '').trim(), wa = w('WHATSAPP') === 'live', month = Number(w('WHATSAPP_MONTH') || 5000), only = w('WHATSAPP_ONLY').split(/[\s,]+/).filter(Boolean)
  if (w('WHATSAPP') && !wa) wrong.push('WHATSAPP can only be "live". Leave it out to send nothing.')
  if (wa && dev) wrong.push('WHATSAPP=live sends real messages, so it does not work in the dev environment.')
  if (wa) for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_ACCOUNT_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY']) if (!w(k)) wrong.push(`${k} is missing, and WHATSAPP=live needs it.`)
  if (wa && env === 'test' && !only.length) wrong.push('WHATSAPP_ONLY is missing. On the test site only the numbers listed there get messages, because testers type made-up ones.')
  if (only.some((n) => !/^\+\d{9,15}$/.test(n))) wrong.push('WHATSAPP_ONLY has to be numbers like +962790000000, with commas between them.')
  if (!Number.isInteger(month) || month < 0) wrong.push('WHATSAPP_MONTH has to be a whole number: the most messages in a month.')
  if (wrong.length) throw new Error(`The ${env} environment cannot start:\n${wrong.map((w) => `- ${w}`).join('\n')}`)
  return {
    search: e.SEARCH_ENGINES === 'on', visitorHeader: e.VISITOR_HEADER || undefined, env, signIn: demo ? 'demo' : 'invite', samples, tryout: demo || e.TRY === '1', tryUrl: e.TRY_URL || (demo || e.TRY === '1' ? `${baseUrl}/try` : undefined), hostCookie: env === 'production' && baseUrl.startsWith('https:'), port, baseUrl, contact: e.CONTACT || undefined, hostedIn: e.HOSTED_IN || undefined,
    hostname: dev ? '127.0.0.1' : '0.0.0.0',
    database: e.DATABASE_URL ? { url: e.DATABASE_URL } : { dir: e.DATA_DIR || (demo ? 'data/demo' : 'data/live') },
    outside: e.POSTHOG_KEY && !dev ? { key: e.POSTHOG_KEY, host: (e.POSTHOG_HOST || 'https://eu.i.posthog.com').replace(/\/$/, '') } : undefined,
    tax: live ? { key } : env === 'production' ? 'off' : 'practice', messages: dev && samples ? 'practice' : 'off', adminKey, assistants: env !== 'production' || e.ASSISTANTS === 'on',
    whatsapp: wa ? { token: w('WHATSAPP_TOKEN'), phoneId: w('WHATSAPP_PHONE_ID'), accountId: w('WHATSAPP_ACCOUNT_ID'), appSecret: w('WHATSAPP_APP_SECRET'), verify: w('WHATSAPP_VERIFY'), only: only.length ? only : undefined, month } : env === 'production' ? 'off' : 'practice',
  }
}

/** The first start marks the database with its environment. After that, no other environment can open it by mistake. */
export async function claimDatabase(db: Db, env: Environment) {
  await db.all(`update settings set value='dev' where key='environment' and value='local'`) // its name until 23 December 2026
  await db.all(`insert into settings values ('environment',$1) on conflict do nothing`, [env])
  const owner = (await db.one(`select value from settings where key='environment'`))!.value
  if (owner !== env) throw new Error(`This database belongs to the ${owner} environment, and this is ${env}. Check DATABASE_URL.`)
}
