/** WhatsApp's own sending service (the Cloud API), without a company in between. https://developers.facebook.com/documentation/business-messaging/whatsapp */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Db } from '../db.ts'
import { hearWord, setHeard, setNumber, switches, type Why } from './proofs.ts'
import { heard, wrote, type Letter, type Post, type Sent } from './messages.ts'

const API = 'https://graph.facebook.com/v26.0'
export interface Account { token: string; /** The number it sends from, and the account the texts belong to, both as WhatsApp numbers them. */ phoneId: string; accountId: string; /** Proves that what reaches our address comes from WhatsApp. */ appSecret: string; /** Typed at WhatsApp too, when our address is entered there. */ verify: string; /** Outside production, the only numbers that get anything. */ only?: string[]; month: number }
/** A text as it is handed in for approval: {{1}} and so on stand for what changes. */
export interface Template { name: string; language: string; body: string; footer: string; examples: string[]; button?: { text: string; url: string; example: string } }

/** Too much at once, or WhatsApp itself has trouble: nothing went out, and a minute later it may work. */
const AGAIN = [2, 4, 80007, 130429, 131016, 131056, 133004]
type Fetch = typeof fetch
const call = async (a: Account, path: string, body: unknown, f: Fetch) => {
  const r = await f(`${API}/${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${a.token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) })
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) as any }
}
/** What WhatsApp says about a mistake, without anybody's number and without a key it repeats. */
const mask = (s: string) => s.replace(/[\w|-]{25,}/g, '…').replace(/[+(]*\p{Nd}(?:[\s().\-–]*\p{Nd}){7,}/gu, '…')
const why = (a: Account, e: any) => [...new Set([e?.code, ...[e?.title ?? e?.message, e?.error_user_msg ?? e?.error_data?.details].map((s) => mask(a.token.length > 5 ? String(s ?? '').replaceAll(a.token, '…') : String(s ?? ''))), e?.error_subcode && `(${e.error_subcode})`])].filter(Boolean).join(' ') || 'unknown'

export const whatsapp = (a: Account, f: Fetch = fetch): Post => ({
  live: true, only: a.only,
  async send(to: string, l: Letter, id: number): Promise<Sent> {
    const text = (t: string) => ({ type: 'text', text: t }), asked = new Date()
    const r = await call(a, `${a.phoneId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/\D/g, ''), type: 'template', biz_opaque_callback_data: String(id), template: { name: l.template, language: { code: l.lang }, components: [
      { type: 'body', parameters: l.params.map(text) }, ...(l.path ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [text(l.path)] }] : [])] } }, f)
    const mid = r.data?.messages?.[0]?.id
    console.log(`WhatsApp message ${id}: asked ${asked.toISOString()}, ${r.ok && mid ? 'taken' : 'refused'} after ${Date.now() - +asked} ms.`)
    if (r.ok && mid) return { ok: true, id: mid }
    return { ok: false, again: !r.ok && (AGAIN.includes(r.data?.error?.code) || r.status === 429), reason: why(a, r.data?.error) }
  },
})

/** Asks WhatsApp to send our app what becomes of messages and what people write back: an address that passed its check alone brings nothing. Each site names its own address, because one app of WhatsApp's serves several, and WhatsApp calls it at once to check it. Asking again changes nothing. Says which apps get the account's news. */
export async function subscribe(a: Account, base: string, f: Fetch = fetch): Promise<string[]> {
  const r = await call(a, `${a.accountId}/subscribed_apps`, { override_callback_uri: `${base}/whatsapp`, verify_token: a.verify }, f)
  if (!r.ok || !r.data?.success) throw new Error(`WhatsApp did not take us as a listener: ${why(a, r.data?.error)}`)
  const l = await call(a, `${a.accountId}/subscribed_apps`, undefined, f)
  if (!l.ok) throw new Error(`WhatsApp did not list its listeners: ${why(a, l.data?.error)}`)
  return (l.data?.data ?? []).map((d: any) => mask(String(d?.whatsapp_business_api_data?.name ?? '?')))
}

/** Hands in every text WhatsApp doesn't have yet, and says how each one stands. Runs at the start and now and then, so nobody types them in by hand. */
export async function handIn(db: Db, a: Account, list: Template[], f: Fetch = fetch) {
  // Without a limit of our own: WhatsApp refuses one that is too high, and doesn't say what it allows.
  const there = new Map<string, string>()
  for (let after = '', page = 1; ; page++) {
    // Whoever goes on with half a list hands in what is already there.
    if (page > 20) throw new Error('WhatsApp has more than 20 pages of texts, so none were handed in.')
    const r = await call(a, `${a.accountId}/message_templates?fields=name,language,status,category${after && `&after=${encodeURIComponent(after)}`}`, undefined, f)
    if (!r.ok) throw new Error(`WhatsApp did not list the texts: ${why(a, r.data?.error)}`)
    // A text WhatsApp moved to another category costs several times as much, so the admin has to see it.
    for (const t of r.data.data ?? []) there.set(`${t.name}/${t.language}`, t.category && t.category !== 'UTILITY' ? `${t.status}, ${t.category}` : t.status)
    const next = r.data.paging?.next ? r.data.paging.cursors?.after ?? '' : ''
    // The same place again is the end, too.
    if (!next || next === after) break
    after = next
  }
  const state: Record<string, string> = {}
  for (const t of list) {
    const key = `${t.name}/${t.language}`
    if (!there.has(key)) {
      const r = await call(a, `${a.accountId}/message_templates`, { name: t.name, language: t.language, category: 'UTILITY', components: [
        { type: 'BODY', text: t.body, example: { body_text: [t.examples] } }, { type: 'FOOTER', text: t.footer },
        ...(t.button ? [{ type: 'BUTTONS', buttons: [{ type: 'URL', text: t.button.text, url: t.button.url, example: [t.button.example] }] }] : [])] }, f)
      there.set(key, r.ok ? r.data.status ?? 'PENDING' : `REFUSED ${why(a, r.data?.error)}`)
    }
    state[key] = there.get(key)!
  }
  await db.all(`insert into settings values ('message_texts',$1) on conflict (key) do update set value=excluded.value`, [JSON.stringify(state)])
  return state
}
/** How the texts stood when we last looked. */
export const texts = async (db: Db) => JSON.parse((await db.one(`select value from settings where key='message_texts'`))?.value ?? '{}') as Record<string, string>

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }
/** WhatsApp asks once whether this address is ours. */
export const greet = (a: Account, q: (k: string) => string | undefined) => (q('hub.mode') === 'subscribe' && same(q('hub.verify_token') ?? '', a.verify) ? q('hub.challenge') : undefined)
export const signed = (a: Account, raw: string, header = '') => same(header, `sha256=${createHmac('sha256', a.appSecret).update(raw).digest('hex')}`)
/** Our answer to somebody who wrote to prove their number, in the same chat: a text and a button. It needs no approval, because they wrote first. */
export type Reply = (why: Why, lang: 'en' | 'ar', /** Missing when their number is hidden from us. */ token?: string) => { body: string; button?: { text: string; url: string } }
async function answer(a: Account, to: { to: string } | { recipient: string }, r: ReturnType<Reply>, f: Fetch) {
  const what = r.button ? { type: 'interactive', interactive: { type: 'cta_url', body: { text: r.body }, action: { name: 'cta_url', parameters: { display_text: r.button.text, url: r.button.url } } } } : { type: 'text', text: { body: r.body } }
  const s = await call(a, `${a.phoneId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', ...to, ...what }, f)
  if (!s.ok) console.error(`WhatsApp did not take the answer to somebody who proves their number: ${why(a, s.data?.error)}`)
}
/** Which number people write to. WhatsApp tells us, so nobody has to type it in, and it shows that our settings fit. */
export async function learnNumber(db: Db, a: Account, f: Fetch = fetch) {
  const r = await call(a, `${a.phoneId}?fields=display_phone_number`, undefined, f), number = String(r.data?.display_phone_number ?? '').replace(/\D/g, '')
  if (!r.ok || !number) throw new Error(`WhatsApp does not say which number we send from: ${why(a, r.data?.error)}`)
  await setNumber(db, a.phoneId, number)
  return number
}
/** News about messages, and what people wrote back. Only for our own number: one address can serve several. */
export async function receive(db: Db, a: Account, raw: string, reply?: Reply, f: Fetch = fetch) {
  let said: any
  try { said = JSON.parse(raw) } catch { return }
  const each = (k: unknown): any[] => (Array.isArray(k) ? k.filter((o) => o && typeof o === 'object') : [])
  for (const e of each(said?.entry)) for (const { value: v } of each(e.changes)) {
    if (v?.metadata?.phone_number_id !== a.phoneId) continue
    for (const s of each(v.statuses)) if (/^\d{1,15}$/.test(s.biz_opaque_callback_data ?? '')) {
      // How long each step takes. Numbers and words stay out of the log.
      if (/^(sent|delivered|read|failed)$/.test(s.status) && /^\d{1,11}$/.test(s.timestamp ?? '')) console.log(`WhatsApp message ${s.biz_opaque_callback_data}: ${s.status} ${new Date(Number(s.timestamp) * 1000).toISOString()}.`)
      await heard(db, Number(s.biz_opaque_callback_data), String(s.status), s.errors?.[0] ? why(a, s.errors[0]) : '')
    }
    for (const m of each(v.messages)) if (m.type === 'text') {
      const text = String(m.text?.body ?? ''), at = /^\d{1,11}$/.test(m.timestamp ?? '') ? new Date(Number(m.timestamp) * 1000) : undefined, on = await switches(db, a.phoneId)
      if (!on.heard) { await setHeard(db, a.phoneId); console.log('WhatsApp brought the first message from a person.') }
      if (m.from) await wrote(db, String(m.from), text, at)
      const said = reply && m.id ? await hearWord(db, { from: m.from ? String(m.from) : undefined, hidden: m.from_user_id ? String(m.from_user_id) : undefined, text, id: String(m.id), at }, { on, only: a.only }) : undefined
      if (said) await answer(a, said.phone ? { to: said.phone.slice(1) } : { recipient: String(m.from_user_id) }, reply!(said.why, said.lang, said.token), f).catch((e) => console.error(`WhatsApp could not be reached with the answer. ${(e as Error).name}`))
    }
  }
}
