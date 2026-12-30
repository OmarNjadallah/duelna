/** An assistant that signs in over the real addresses and calls the tools, for the tests about assistants. */
import { createHash } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Db } from '../src/db.ts'
import type { buildApp } from '../src/server.ts'
import { startSession } from '../src/core/users.ts'
import { liveVenue, tomorrow } from './helpers.ts'

export const BASE = 'http://localhost:3000', callback = 'https://claude.ai/api/mcp/auth_callback'
const verifier = 'v'.repeat(50)
/** The owner's tools with a big side to them. assistants-owner.test.ts asks each for its question. */
export const OWNER_BIG = ['venue_edit_booking', 'venue_edit_customer', 'venue_save_court', 'venue_join_courts', 'venue_separate_courts', 'venue_court_in_service', 'venue_connect_calendar', 'venue_set_rules', 'venue_period_notice', 'venue_undo_price_change', 'venue_whatsapp_news', 'venue_managers', 'venue_front_desk_staff', 'venue_front_desk_off', 'venue_ask_deposit', 'venue_invoice', 'venue_remove_waiting', 'venue_count_cash', 'venue_add_expense', 'venue_change_expense', 'venue_upkeep_task']

export function assistantKit(db: () => Db, app: () => ReturnType<typeof buildApp>) {
  const req = (path: string, cookie: string, form?: Record<string, string>) => app().request(BASE + path, { method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie, ...(form ? { origin: BASE } : {}) } })
  const signedIn = async (u: { id: number }) => `session=${await startSession(db(), u.id)}`
  async function letIn(cookie: string, may: Record<string, string> = {}, resource = `${BASE}/mcp/venue`) {
    const { client_id } = await (await app().request(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Helper', redirect_uris: [callback] }) })).json() as any
    const q = { client_id, redirect_uri: callback, response_type: 'code', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource }
    const r = await req('/oauth/authorize', cookie, { ...q, ok: '1', ...may })
    const back = new URL(r.headers.get('location')!)
    return ((await (await app().request(`${BASE}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id, code: back.searchParams.get('code')!, redirect_uri: callback, code_verifier: verifier }) })).json()) as any).access_token as string
  }
  async function use(access: string, path = '/mcp/venue') {
    const c = new Client({ name: 'test', version: '1' })
    await c.connect(new StreamableHTTPClientTransport(new URL(BASE + path), { fetch: (async (u: any, i: any) => app().request(u, i)) as any, requestInit: { headers: { authorization: `Bearer ${access}` } } }))
    const call = async (name: string, args: Record<string, unknown> = {}) => { const r: any = await c.callTool({ name, arguments: args }); if (r.isError) return { error: r.content[0].text }; return JSON.parse(r.content[0].text) }
    return { names: (await c.listTools()).tools.map((t) => t.name), call }
  }
  const setup = async (slug: string, may: Record<string, string> = {}) => { const v = await liveVenue(db(), slug), cookie = await signedIn(v.staff), a = await use(await letIn(cookie, may)); return { ...v, cookie, ...a } }
  const add = (v: Awaited<ReturnType<typeof setup>>, name: string, start: string, phone = '0791112233') => v.call('venue_add_booking', { venue: v.venue.slug, court_id: v.court.id, date: tomorrow(), start, minutes: 60, customer: name, phone })
  const only = async (v: { venue: { id: number } }) => (await db().one(`select b.id, b.status, b.price_minor, b.paid_minor from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 order by b.id desc limit 1`, [v.venue.id]))!
  return { req, signedIn, letIn, use, setup, add, only }
}
