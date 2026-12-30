/**
 * OAuth 2.1 sign-in for AI assistants: dynamic client registration, authorization
 * code with PKCE, and rotating refresh tokens. Claude's requirements for this are at
 * https://claude.com/docs/connectors/building/authentication
 */
import { FULL_NAME } from './brand.ts'
import { Hono } from 'hono'
import { createHash } from 'node:crypto'
import type { Db, Q } from './db.ts'
import type { Grant, Level, Place } from './core/assistants.ts'
import { AppError, DAY, clip, secret, sha256, type User } from './core/base.ts'
import { userById } from './core/users.ts'
import { countUp, visitorKey } from './core/visitors.ts'

const HOUR = 3_600_000
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']

function validRedirect(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 500) return false
  try { const u = new URL(raw); return !u.hash && !u.username && (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.includes(u.hostname))) } catch { return false }
}
/** Exact match, except that an app on the person's own computer may use any port (RFC 8252). */
function sameRedirect(registered: string, asked: string) {
  if (registered === asked) return true
  const a = new URL(registered), b = new URL(asked)
  return LOOPBACK.includes(a.hostname) && a.protocol === b.protocol && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search
}

export async function checkRequest(db: Db, q: Record<string, string | undefined>) {
  const client = await db.one<{ id: string; name: string; redirect_uris: string[] }>(`select * from oauth_clients where id=$1`, [q.client_id ?? ''])
  if (!client || !validRedirect(q.redirect_uri) || !client.redirect_uris.some((r) => sameRedirect(r, q.redirect_uri!))) throw new AppError('err_not_found', 404)
  if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge ?? '')) throw new AppError('err_input')
  placeOf(q.resource)
  return client
}
/** Which of our two addresses the assistant wants to use. Older ones don't say, and mean the first. */
export function placeOf(resource: string | undefined): Place {
  if (!resource) return 'all'
  const path = URL.canParse(resource) ? new URL(resource).pathname.replace(/\/$/, '') : ''
  if (path === '/mcp/venue') return 'venue'
  if (path === '/mcp' || path === '') return 'all'
  throw new AppError('err_input')
}

const addToken = async (q: Q, kind: string, grant: number, ttl: number, extra: { redirect?: string; challenge?: string } = {}) => {
  const token = secret()
  await q.all(`insert into oauth_tokens (token_hash,kind,grant_id,redirect_uri,challenge,expires_at) values ($1,$2,$3,$4,$5,$6)`,
    [sha256(token), kind, grant, extra.redirect ?? null, extra.challenge ?? null, new Date(Date.now() + ttl)])
  return token
}
export const issueCode = (db: Db, user: User, clientId: string, redirect: string, challenge: string, may: { level: Level; phones: boolean; place: Place }) => db.tx(async (q) => {
  const g = await q.one(`insert into oauth_grants (client_id,user_id,level,phones,place) values ($1,$2,$3,$4,$5) returning id`, [clientId, user.id, may.level, may.phones, may.place])
  return addToken(q, 'code', g!.id, 5 * 60_000, { redirect, challenge })
})

export async function tokenGrant(db: Db, token: string, place: Place): Promise<{ user: User; grant: Grant } | undefined> {
  const g = await db.one<Grant>(`select g.id, g.user_id, g.level, g.phones, g.place, g.used_at, c.name from oauth_tokens t join oauth_grants g on g.id=t.grant_id join oauth_clients c on c.id=g.client_id where t.token_hash=$1 and t.kind='access' and t.expires_at > now() and not g.revoked and g.place=$2`, [sha256(token), place])
  const user = g && await userById(db, g.user_id)
  return user && { user, grant: g }
}
export const grants = (db: Db, user: User) =>
  db.all<Grant>(`select g.id, g.user_id, g.level, g.phones, g.place, g.used_at, c.name from oauth_grants g join oauth_clients c on c.id=g.client_id where g.user_id=$1 and not g.revoked
           and exists (select 1 from oauth_tokens t where t.grant_id=g.id and t.kind='refresh' and not t.used and t.expires_at > now()) order by g.id desc`, [user.id])
export const revoke = (db: Db, user: User, grantId: number) => db.all(`update oauth_grants set revoked=true where id=$1 and user_id=$2`, [grantId, user.id])

/**
 * Anybody may register a connection, that is how assistants work. A company's assistants all come from the same few computers, so one
 * address gets many in an hour. What nobody ever signed in with goes after a month, and earlier when it piles up, so a flood can't fill
 * the database or shut the door for others.
 */
export const CLIENTS = { hourly: 60, days: 30, unused: 5000 }
const UNUSED = 'not exists (select 1 from oauth_grants g where g.client_id=c.id)'
export async function forgetClients(db: Db) {
  await db.all(`delete from oauth_clients c where ${UNUSED} and created_at < now() - interval '${CLIENTS.days} days'`)
  await db.all(`delete from oauth_clients where id in (select id from oauth_clients c where ${UNUSED} order by created_at desc offset $1)`, [CLIENTS.unused])
}

export function oauthApp(db: Db, baseUrl: string, visitorHeader?: string) {
  const app = new Hono()
  let made = 0
  const resource = (path: string) => ({ resource: baseUrl + path, authorization_servers: [baseUrl], bearer_methods_supported: ['header'], resource_name: FULL_NAME })
  for (const path of ['/mcp', '/mcp/venue']) app.get(`/.well-known/oauth-protected-resource${path}`, (c) => c.json(resource(path)))
  app.get('/.well-known/oauth-protected-resource', (c) => c.json(resource('/mcp')))
  app.get('/.well-known/oauth-authorization-server', (c) => c.json({
    issuer: baseUrl, authorization_endpoint: `${baseUrl}/oauth/authorize`, token_endpoint: `${baseUrl}/oauth/token`, registration_endpoint: `${baseUrl}/oauth/register`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true,
  }))

  app.post('/oauth/register', async (c) => {
    const b: any = await c.req.json().catch(() => null)
    const uris = b?.redirect_uris
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) return c.json({ error: 'invalid_redirect_uri' }, 400)
    const from = await visitorKey(db, visitorHeader ? c.req.header(visitorHeader) : undefined)
    if (from) try { await countUp(db, 'register', from, [[CLIENTS.hourly, 60]], 'err_visitor') } catch (e) { if (e instanceof AppError) return c.json({ error: 'temporarily_unavailable' }, 429); throw e }
    const id = secret(16), name = clip(b.client_name, 60) || 'AI assistant'
    await db.all(`insert into oauth_clients (id,name,redirect_uris) values ($1,$2,$3)`, [id, name, uris])
    if (++made % 100 === 0) await forgetClients(db)
    return c.json({ client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201)
  })

  app.post('/oauth/token', async (c) => {
    c.header('Cache-Control', 'no-store')
    const f = await c.req.parseBody() as Record<string, string>
    const bad = (error: string) => c.json({ error }, 400)
    const kind = f.grant_type === 'authorization_code' ? 'code' : f.grant_type === 'refresh_token' ? 'refresh' : null
    if (!kind) return bad('unsupported_grant_type')
    const given = String((kind === 'code' ? f.code : f.refresh_token) ?? '')
    const out = await db.tx(async (q) => {
      const t = await q.one(`select t.*, g.client_id, g.revoked from oauth_tokens t join oauth_grants g on g.id=t.grant_id where token_hash=$1 and kind=$2 for update of t`, [sha256(given), kind])
      if (!t || t.revoked || t.client_id !== f.client_id) return null
      if (t.used) {
        // Someone is replaying a token that was already spent, so end the whole connection.
        await q.all(`update oauth_grants set revoked=true where id=$1`, [t.grant_id])
        return null
      }
      if (t.expires_at <= new Date()) return null
      if (kind === 'code' && (t.redirect_uri !== f.redirect_uri || createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== t.challenge)) return null
      await q.all(`update oauth_tokens set used=true where token_hash=$1`, [t.token_hash])
      return { access_token: await addToken(q, 'access', t.grant_id, HOUR), refresh_token: await addToken(q, 'refresh', t.grant_id, 60 * DAY) }
    })
    return out ? c.json({ ...out, token_type: 'Bearer', expires_in: HOUR / 1000 }) : bad('invalid_grant')
  })
  return app
}
