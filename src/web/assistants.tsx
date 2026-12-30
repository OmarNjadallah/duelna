/** The drawer where an owner lets an assistant in, decides what it may do, and answers what it asks. */
import * as As from '../core/assistants.ts'
import { AppError, type User } from '../core/base.ts'
import type { Db } from '../db.ts'
import { assistantDesks, letAssistants } from '../core/desk.ts'
import { getVenue } from '../core/venues.ts'
import * as O from '../oauth.ts'
import { hasOf } from '../mcp-owner.ts'
import { runAsked } from '../mcp.ts'
import type { App, Kit } from './app.tsx'
import { explain, type Explained } from './explain.ts'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

/** The same choice when connecting and later. */
export const Access = ({ x, level = 'ask', phones = false, desk }: { x: C.Ctx; level?: As.Level; phones?: boolean; /** Front desk staff, whose assistant never sees numbers. */ desk?: boolean }) => <>
  <C.Radios name="level" value={level} legend={x.t('as_may')} options={As.LEVELS.map((l) => [l, x.t(`as_${l}`)])} />
  {!desk && <label class="check"><input type="checkbox" name="phones" value="1" checked={phones} /><span>{x.t('as_phones')}<small class="soft"> {x.t('as_phones_s')}</small></span></label>}</>
/** Anything unexpected falls back to asking first. */
export const readAccess = (f: Record<string, string>) => ({ level: As.isLevel(f.level) ? f.level : 'ask' as const, phones: f.phones === '1' })

/** What the drawer needs: who is connected, and what each request would do. */
export async function assistantState(db: Db, x: C.Ctx, user: User) {
  const apps = await O.grants(db, user), all = await As.asks(db, user)
  const read = async (a: As.Ask): Promise<Explained | undefined> => { try { return await explain(db, x, user, a.tool, a.args) } catch (e) { if (e instanceof AppError) return; throw e } }
  return { apps, open: await Promise.all(all.filter((a) => a.status === 'waiting').map(async (a) => ({ a, e: await read(a) }))), past: all.filter((a) => a.status !== 'waiting').slice(0, 8) }
}
export type AssistantState = Awaited<ReturnType<typeof assistantState>>
/** The assistant's drawer. It is one for all venues, and `at` is the venue whose settings it was opened from. */
const Address = ({ x, url }: { x: C.Ctx; url: string }) => <><div class="copy" data-copy><input readonly dir="ltr" aria-label={x.t('as_address')} value={url} /><button type="button" class="btn js" hidden data-done={x.t('bl_copied')}>{x.t('bl_copy')}</button></div>{!url.startsWith('https:') && <p class="note">{x.t('as_local')}</p>}</>
/** How to connect one kind of assistant. */
const How = ({ x, k, steps = [], note }: { x: C.Ctx; k: string; steps?: string[]; note?: string }) => <details class="fold"><summary><span><b dir="auto">{x.t(`as_${k}`)}</b><small class="soft">{x.t(`as_${k}_s`)}</small></span></summary><div class="f-more stack">{steps.length > 0 && <ol class="plain-list">{steps.map((s) => <li>{x.t(s)}</li>)}</ol>}<p class="soft hint">{x.t(note ?? `as_${k}_n`)}</p></div></details>
/** What an assistant asked for, each with its yes and no. */
const Asks = ({ x, open, to, at = '', name }: { x: C.Ctx; open: AssistantState['open']; to: string; at?: string; name?: boolean }) => <section class="stack asks"><h4>{x.t('as_yes_title')}</h4><ul class="list">{open.map(({ a, e }) => <li id={`ask${a.id}`}>
  <div><h3>{e?.title ?? x.t('as_gone')}</h3>{e?.lines.map((l) => <p class="num">{l}</p>)}<p class="soft hint">{[e && name && C.venueName(x, e.venue), x.t('as_from', { n: a.app }), `${C.fmtDay(a.at, x.lang, x.city.tz, x.t)} ${C.fmtTime(a.at, x.lang, x.city.tz)}`].filter(Boolean).join(x.comma)}</p></div>
  <div class="row">{e && <C.Post to={`${to}/${a.id}`} fields={{ yes: 1, at }} label={x.t('as_yes')} cls="" />}<C.Post to={`${to}/${a.id}`} fields={{ yes: 0, at }} label={x.t('as_no')} /></div></li>)}</ul></section>
export const AssistantBox = ({ x, s: { apps, open, past }, base, at = '' }: { x: C.Ctx; s: AssistantState; base: string; at?: string }) => {
  const { t } = x, url = `${base}/mcp/venue`, of = (k: string) => [1, 2, 3, 4].map((n) => `as_${k}${n}`), desk = x.mine.find((v) => v.slug === at) ?? (x.mine.length === 1 ? x.mine[0] : undefined)
  return <><p class="soft">{t('as_text')}{x.mine.length > 1 && ` ${t('as_all')}`}</p>
    {open.length > 0 && <Asks x={x} open={open} to="/manage/assistants/asks" at={at} name={x.mine.length > 1} />}
    {apps.length > 0 && <section class="stack"><h4>{t('connected')}</h4>{apps.map((a) => <details class="fold"><summary><span><b>{a.name}</b><small class="soft">{t(`as_${a.level}`)}{x.comma}{a.used_at ? t('as_used', { d: C.fmtDay(a.used_at, x.lang, x.city.tz, t) }) : t('as_unused')}</small></span></summary>
      <div class="f-more stack"><form class="f" method="post" action={`/manage/assistants/${a.id}`}><input type="hidden" name="at" value={at} /><Access x={x} level={a.level} phones={a.phones} /><button class="btn">{t('save')}</button></form><C.Post to={`/manage/assistants/${a.id}/off`} label={t('disconnect')} fields={{ at }} cls="bad" /></div></details>)}
      <p><a href="/manage/history">{t('as_history')}</a></p></section>}
    <section class={`stack ${open.length + apps.length ? 'sub' : ''}`}><h4>{t('as_connect')}</h4><p>{t('as_address')}</p><Address x={x} url={url} /><div><How x={x} k="claude" steps={of('claude')} /><How x={x} k="gpt" steps={of('gpt')} /><How x={x} k="maw" /></div></section>
    {desk && <section class="stack sub"><h4>{t('f_desk_assistants')}</h4><p class="soft">{t('as_desk_s')}</p><C.Post to="/manage/assistants/desk" fields={{ venue: desk.slug, on: desk.desk_assistants ? 0 : 1, at }} label={t(desk.desk_assistants ? 'turn_off' : 's_turn_on')} cls="quiet" /></section>}
    {past.length > 0 && <section class="stack sub"><h4>{t('as_past')}</h4><ul class="list">{past.map((a) => <li><span>{t(`at_${a.tool}`)}{a.reason && <small class="soft">{x.comma}{t(a.reason)}</small>}</span><span class={`tag ${a.status === 'done' ? 'ok' : a.status === 'failed' ? 'bad' : ''}`}>{t(`as_s_${a.status}`)}</span></li>)}</ul></section>}</>
}

export function registerAssistants(app: App, { db, cfg, me, id, form, go }: Kit) {
  // An assistant's link ends in #ask and a number, which a browser keeps across this step.
  app.get('/manage/assistants', (c) => { me(c); const at = c.req.query('venue'); return c.redirect(at && /^[\w-]+$/.test(at) ? `/manage/${at}/setup?open=assistant` : '/manage/settings?open=assistant') })
  /** Back to the drawer the press came from. */
  const back = (f: Record<string, string>) => /^[\w-]+$/.test(f.at ?? '') ? settingUrl(f.at!, 'assistant') : '/manage/settings?open=assistant#assistant'
  app.post('/manage/assistants/asks/:id', async (c) => {
    const user = me(c), f = await form(c), yes = f.yes === '1'
    await As.answer(db, user, id(c), yes, (a) => runAsked(db, cfg.baseUrl, user, a, hasOf(cfg)))
    return go(c, back(f), yes ? 'as_done' : 'as_not')
  })
  app.post('/manage/assistants/desk', async (c) => { const f = await form(c); await letAssistants(db, me(c), await getVenue(db, f.venue ?? ''), f.on === '1'); return go(c, back(f), 'saved') })
  app.post('/manage/assistants/:id', async (c) => { const f = await form(c), a = readAccess(f); await As.setAccess(db, me(c), id(c), a.level, a.phones); return go(c, back(f), 'saved') })
  app.post('/manage/assistants/:id/off', async (c) => { await O.revoke(db, me(c), id(c)); return go(c, back(await form(c)), 'as_off') })

  // ---- For everybody: customers, and front desk staff with an account of their own ----
  app.get('/assistant', async (c) => {
    const x = c.get('x'), { t } = x, user = x.user, desks = user ? await assistantDesks(db, user) : [], s = user && await assistantState(db, x, user)
    // An owner answers for the venue in Settings. Here is only what belongs to the desk.
    const open = s ? s.open.filter(({ a }) => a.tool.startsWith('desk_')) : [], sign = ['as_c_sign', 'as_c_try']
    return c.html(<C.Page x={x} title={t('as_c_title')} desc={t('as_c_text')} narrow nav={user ? 'me' : undefined}><div class="stack tight"><h1>{t('as_c_title')}</h1><p class="soft">{t('as_c_text')}</p></div>
      {open.length > 0 && <div class="panel"><Asks x={x} open={open} to="/assistant/asks" name={desks.length > 1} /></div>}
      <section class="panel stack wide"><h2>{t('as_connect')}</h2><p>{t('as_address')}</p><Address x={x} url={`${cfg.baseUrl}/mcp`} />
        <div class="aiways"><How x={x} k="claude" steps={['as_claude1', 'as_claude2', ...sign]} note="as_c_claude_n" /><How x={x} k="gpt" steps={['as_gpt1', 'as_gpt2', ...sign]} /><How x={x} k="more" steps={['as_more1', ...sign]} /><How x={x} k="none" /></div></section>
      {desks.length > 0 && <section class="panel stack wide"><h2>{t('as_d_title')}</h2><p class="soft">{t('as_d_text', { v: desks.map((d) => C.venueName(x, d)).join(x.comma) })}</p><Address x={x} url={`${cfg.baseUrl}/mcp/venue`} /></section>}
      {s && s.apps.length > 0 && <section class="panel stack wide"><h2>{t('connected')}</h2><ul class="list">{s.apps.map((a) => <li><div><h3>{a.name}</h3><p class="soft">{a.used_at ? t('as_used', { d: C.fmtDay(a.used_at, x.lang, x.city.tz, t) }) : t('as_unused')}</p></div><C.Post to={`/me/assistants/${a.id}/disconnect`} label={t('disconnect')} fields={{ back: 1 }} cls="bad" /></li>)}</ul></section>}</C.Page>)
  })
  app.post('/assistant/asks/:id', async (c) => {
    const user = me(c), yes = (await form(c)).yes === '1'
    await As.answer(db, user, id(c), yes, (a) => runAsked(db, cfg.baseUrl, user, a, hasOf(cfg)))
    return go(c, '/assistant', yes ? 'as_done' : 'as_not')
  })
}
