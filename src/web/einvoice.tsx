/** Tax: what the venue sets and sends in its settings, and the invoice a customer can open. */
import { raw } from 'hono/html'
import { renderSVG } from 'uqr'
import { AppError } from '../core/base.ts'
import * as E from '../core/einvoice.ts'
import { split } from '../core/jofotara.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Group, Rule, settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

const PORTAL = 'https://portal.jofotara.gov.jo/ar/login'

const Details = ({ x, v, a, live }: { x: C.Ctx; v: V.Venue; a?: E.Account; live: boolean }) => { const { t } = x; return <form class="f" method="post" action={`/manage/${v.slug}/invoices/connect`} autocomplete="off">
  <label><span>{t('tx_name')} <span class="soft">({t('tx_name_hint')})</span></span><input name="legal_name" dir="auto" maxlength={200} value={a?.legal_name} required /></label>
  <div class="cols"><label>{t('tx_number')}<input name="tax_number" inputmode="numeric" dir="ltr" maxlength={20} value={a?.tax_number} required /></label><label>{t('tx_source')}<input name="income_source" inputmode="numeric" dir="ltr" maxlength={20} value={a?.income_source} required /></label></div>
  {live && <><label>{t('tx_client')}<input name="client_id" dir="ltr" maxlength={200} value={a?.client_id ?? ''} required /></label>
    <label><span>{t('tx_secret')} <span class="soft">({t(a?.secret_sealed ? 'tx_secret_kept' : 'tx_secret_safe')})</span></span><input name="secret" type="password" dir="ltr" autocomplete="new-password" maxlength={4000} required={!a?.secret_sealed} /></label></>}
  <button class="btn">{t(a?.connected ? 'save' : 'tx_connect_btn')}</button></form> }

const Where = ({ x }: { x: C.Ctx }) => { const { t } = x; return <details><summary>{t('tx_how')}</summary><div class="f-more stack"><ol class="steps">{[1, 2, 3, 4].map((n) => <li>{t(`tx_s${n}`)}</li>)}</ol><p class="soft small">{t('tx_help')}</p><p><a class="btn quiet" href={PORTAL} target="_blank" rel="noopener noreferrer">{t('tx_portal')}</a></p></div></details> }

export type TaxState = Awaited<ReturnType<typeof E.overview>>
/** How the connection to a tax department stands, said as it is. */
const standing = (o: TaxState | undefined, live: boolean): [string, string] => !o ? ['tc_off', ''] : !o.account?.connected ? [live ? 'tc_ready' : 'tc_practice', live ? '' : 'wait'] : live ? ['tc_on', 'ok'] : ['tc_practice', 'wait']
/** Both things about tax in one place: how much is in the prices, and the official invoices that say so. `o` is there when this venue can send them, and `soon` where this site can't yet. */
export const TaxBox = ({ x, v, o, live, base, soon }: { soon: boolean; x: C.Ctx; v: V.Venue; o?: TaxState; live: boolean; base: string }) => {
  const { t } = x, jo = standing(o, live)
  return <><Group icon="percent" title={t('tx_own')}><form class="f" method="post" action={`/manage/${v.slug}/settings`}><div class="rules bare"><Rule x={x} icon="percent" k="ru_tax" name="tax" of="percent" n={v.tax_percent} by={1} max={50} /></div><button class="btn">{t('save')}</button></form></Group>
    <Group icon="cash" title={t('tx_two')}>{soon ? <p class="soft">{t('coming')}</p> : <><p class="soft hint">{v.tax_percent ? t('tx_same', { n: `${v.tax_percent}%` }) : t('tx_same0')}</p>
      <ul class="list lands"><li><span><b>JoFotara</b><small>{t('tc_jo')}</small></span><span class={`tag ${jo[1]}`}>{t(jo[0])}</span></li><li><span><b>ZATCA (Fatoora)</b><small>{t('tc_sa')}</small></span><span class="tag">{t('tc_soon')}</span></li><li><span><b>{t('tc_more')}</b><small>{t('tc_more_s')}</small></span><span class="tag">{t('tc_soon')}</span></li></ul>
      {o && <Overview x={x} v={v} o={o} live={live} base={base} />}</>}</Group></>
}
const Overview = ({ x, v, o, live, base }: { x: C.Ctx; v: V.Venue; o: TaxState; live: boolean; base: string }) => {
  const { t } = x, a = o.account, on = a?.connected, cash = (n: number) => C.money(x.lang, n, v.currency), path = `/manage/${v.slug}/invoices`
  const when = (d: Date) => `${C.fmtDay(d, x.lang, v.tz, t)} ${C.fmtTime(d, x.lang, v.tz)}`
  const row = (b: E.State, label: string, owed = false) => <li><div><h3>{b.customer_name || t('ti_cash')}</h3><p class="soft small">{b.court}{x.comma}{when(b.starts)}</p>
    <p class="num">{b.has > 0 ? <>{t('tx_was', { a: cash(b.has) })}{x.comma}{t('tx_now', { a: b.want ? cash(b.want) : t('p_free') })}</> : cash(b.want || b.price_minor)}</p></div><C.Post to={`${path}/send`} label={label} fields={{ booking: b.id, ...(owed ? { owed: 1 } : {}) }} cls={owed ? 'quiet sm' : 'sm'} /></li>
  // Bookings paid before the venue connected may have their invoices already, made by hand on the tax site.
  const before = (b: E.State) => !b.last_id && !!a && !!b.last_in && b.last_in < a.started_at, old = o.todo.filter(before)
  // On automatic, whatever is still fresh takes care of itself.
  const now = o.todo.filter((b) => !before(b) && !(a?.automatic && b.last_paid && Date.now() - b.last_paid.getTime() < 3_600_000))
  const pick = [...now, ...old]
  return <div class="slim jo">
    {!live && <p class="note">{t('tx_practice')}</p>}
    {!on && <details class="unfold"><summary class="btn">{t('tx_connect')}</summary><div class="stack wide jform"><Details x={x} v={v} a={a} live={live} /><Where x={x} /></div></details>}
    {on && <>
      {a.problem && <section class="note stack" role="alert"><h4>{t('tx_problem')}</h4><p>{t('tx_problem_text')}</p></section>}
      {!o.accepted ? <section class="stack wide sub"><h4>{t('tx_first')}</h4>{pick.length ? <><p class="soft">{t('tx_first_text')}</p><ul class="list">{pick.slice(0, 5).map((b) => row(b, t('tx_send')))}</ul></> : <p class="soft">{t('tx_first_none')}</p>}</section>
        : <><section class={`onoff sub ${a.automatic ? 'on' : ''}`}><div><h4>{t(a.automatic ? 'tx_auto_on' : 'tx_auto_off')}</h4><p class="soft">{t(a.automatic ? 'tx_auto_on_text' : 'tx_auto_off_text')}</p></div><C.Post to={`${path}/automatic`} label={t(a.automatic ? 'tx_auto_turn_off' : 'tx_auto_turn_on')} cls={a.automatic ? 'quiet' : 'go'} fields={{ on: a.automatic ? 0 : 1 }} /></section>
          {now.length > 0 && <section class="stack wide sub"><h4>{t('tx_todo')}</h4><ul class="list">{now.map((b) => row(b, t(!b.has ? 'tx_send' : b.want ? 'tx_fix' : 'tx_cancel')))}</ul></section>}
          {old.length > 0 && <details><summary>{t('tx_old', { n: old.length })}</summary><div class="f-more stack"><p class="soft small">{t('tx_old_text')}</p><ul class="list">{old.map((b) => row(b, t('tx_send')))}</ul></div></details>}</>}
      {o.owed.length > 0 && <details><summary>{t('tx_owed', { n: o.owed.length })}</summary><div class="f-more stack"><p class="soft small">{t('tx_owed_text')}</p><ul class="list">{o.owed.map((b) => row(b, t('tx_send'), true))}</ul></div></details>}
    </>}
    {a && <section class="stack wide sub"><h4>{t('tx_list')}</h4>{o.invoices.length ? <ul class="list bills">{o.invoices.map((e) => { const state = e.returned ? 'returned' : e.status, link = `${base}/invoice/${e.token}`; return <li id={`i${e.id}`}><div class="stack">
      <div class="row between"><div><h3>{e.buyer_name || e.customer_name || t('ti_cash')}</h3><p class="soft small"><bdi dir="ltr" class="num">{e.number}</bdi>{x.comma}{C.fmtDay(e.issue_date, x.lang, v.tz)}</p></div><div class="row"><span class={`tag ${{ accepted: 'ok', waiting: 'wait', refused: 'bad', returned: '' }[state as 'accepted']}`}>{t(`tx_is_${state}`)}</span>{e.kind === 'return' && <span class="tag">{t('tx_return')}</span>}<b class="num">{e.kind === 'return' ? '−' : ''}{cash(e.total_minor)}</b></div></div>
      {e.error && <p>{t(`tx_e_${e.error}`)}</p>}
      {e.error_detail && <details><summary class="small">{t('tx_why')}</summary><p class="small soft note-text" dir="auto">{e.error_detail}</p></details>}
      {on && (e.status === 'refused' || (e.status === 'waiting' && e.error && !a.problem)) && <div class="row"><C.Post to={`${path}/${e.id}/again`} label={t('tx_again')} cls="sm" /></div>}
      {e.status === 'accepted' && <div class="row"><a class="btn quiet sm" href={`/invoice/${e.token}`}>{t('tx_open')}</a>{!e.returned && e.kind === 'invoice' && <a class="btn quiet sm" href={`https://wa.me/?text=${encodeURIComponent(t('tx_share_text', { v: C.venueName(x, v), u: link }))}`} target="_blank" rel="noopener noreferrer">{t('tx_share')}</a>}</div>}
      {on && e.status === 'accepted' && e.kind === 'invoice' && !e.returned && e.booking_id && <details><summary class="small">{t('tx_company')}</summary><form class="f f-more" method="post" action={`${path}/send`}><input type="hidden" name="booking" value={String(e.booking_id)} /><p class="soft small">{t('tx_company_text')}</p><div class="cols"><label>{t('tx_buyer')}<input name="buyer" maxlength={100} dir="auto" required /></label><label><span>{t('tx_buyer_number')} <span class="soft">({t('optional')})</span></span><input name="buyer_number" inputmode="numeric" dir="ltr" maxlength={20} /></label></div><button class="btn sm">{t('tx_replace')}</button></form></details>}
    </div></li> })}</ul> : <p class="soft">{t('tx_none')}</p>}</section>}
    {on && <><details id="details" open={!!a.problem}><summary>{t('tx_details')}</summary><div class="f-more stack"><Details x={x} v={v} a={a} live={live} /><p class="soft small">{t('tx_off_text')}</p><C.Post to={`${path}/disconnect`} label={t('tx_off_btn')} cls="bad sm" /></div></details>{live && <Where x={x} />}</>}
  </div>
}

const Paper = ({ x, e, live }: { x: C.Ctx; e: Awaited<ReturnType<typeof E.byToken>>; live: boolean }) => {
  const { t } = x, sales = e.type_name[2] === '2', s = split(e.total_minor, sales ? e.tax_rate : 0), cash = (n: number) => C.money(x.lang, n, 'JOD')
  const title = t(e.kind === 'return' ? 'ti_return' : sales ? 'ti_invoice' : 'ti_income')
  return <C.Page x={x} title={`${title} ${e.number}`} narrow lean><article class="paper">
    {!live && <p class="paper-note">{t('ti_practice')}</p>}{e.replaced && <p class="paper-note">{t('ti_off')}</p>}
    <header><div><h1>{title}</h1><p><bdi>{e.legal_name}</bdi></p><p>{t('tx_number')}: <bdi dir="ltr">{e.tax_number}</bdi></p></div>
      <div class="qr" role="img" aria-label={t('ti_qr')}>{raw(renderSVG(e.qr!, { ecc: 'L', border: 2 }))}</div></header>
    <dl><dt>{t('ti_no')}</dt><dd><bdi dir="ltr">{e.number}</bdi></dd><dt>{t('ti_date')}</dt><dd><bdi dir="ltr">{e.issue_date}</bdi></dd><dt>{t('ti_for')}</dt><dd><bdi>{e.buyer_name || t('ti_cash')}</bdi>{e.buyer_tax_number && <> (<bdi dir="ltr">{e.buyer_tax_number}</bdi>)</>}</dd>
      {e.original_number ? <><dt>{t('tx_return')}</dt><dd>{t('ti_of', { n: e.original_number })}{x.comma}<bdi>{e.reason}</bdi></dd></> : <><dt>{t('ti_pay')}</dt><dd>{t(e.type_name[1] === '1' ? 'ti_paid' : 'ti_owed')}</dd></>}</dl>
    <p class="item" dir="auto">{e.item}</p>
    <dl class="num">{sales && <><dt>{t('ti_before')}</dt><dd>{cash(Math.round(s.net / 1000))}</dd><dt>{t('ti_tax', { p: e.tax_rate })}</dt><dd>{cash(e.total_minor - Math.round(s.net / 1000))}</dd></>}<dt class="sum">{t('ti_total')}</dt><dd class="sum">{cash(e.total_minor)}</dd></dl>
    <footer><bdi dir="ltr">{e.uuid}</bdi></footer>
  </article><button type="button" class="btn quiet js" hidden data-print>{t('ti_print')}</button></C.Page>
}

export function registerInvoices(app: App, { db, cfg, me, id, form, go, flash }: Kit) {
  const tax = cfg.tax
  if (!tax) return
  const venue = async (c: Ctx) => { const v = await V.getVenue(db, c.req.param('slug')!); if (!E.canInvoice(tax, v)) throw new AppError('err_not_found', 404); return v }
  const done = (c: Ctx, v: V.Venue, r: string) => { flash(c, `tx_r_${r}`, {}, r === 'refused' || r === 'keys'); return go(c, settingUrl(v.slug, 'tax')) }

  app.post('/manage/:slug/invoices/connect', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c), had = (await E.overview(db, user, v)).account?.connected
    await E.connect(db, tax, user, v, { taxpayer: v.tax_percent ? 'sales' : 'income', tax_number: f.tax_number, legal_name: f.legal_name, income_source: f.income_source, rate: String(v.tax_percent), client_id: f.client_id, secret: f.secret })
    return go(c, settingUrl(v.slug, 'tax'), had ? 'tx_updated' : 'tx_saved')
  })
  app.post('/manage/:slug/invoices/disconnect', async (c) => { const v = await venue(c); await E.disconnect(db, me(c), v); return go(c, settingUrl(v.slug, 'tax'), 'tx_gone') })
  app.post('/manage/:slug/invoices/automatic', async (c) => { const f = await form(c), v = await venue(c); await E.setAutomatic(db, me(c), v, f.on === '1'); return go(c, settingUrl(v.slug, 'tax'), 'tx_updated') })
  app.post('/manage/:slug/invoices/send', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c)
    return done(c, v, await E.invoiceBooking(db, tax, user, v, Number(f.booking) || 0, { owed: f.owed === '1', buyer: f.buyer || f.buyer_number ? { name: f.buyer ?? null, tax_number: f.buyer_number ?? null } : undefined }))
  })
  app.post('/manage/:slug/invoices/:id/again', async (c) => { const v = await venue(c); return done(c, v, await E.tryAgain(db, tax, me(c), v, id(c))) })
  app.get('/invoice/:token', async (c) => {
    const e = await E.byToken(db, c.req.param('token'))
    c.header('x-robots-tag', 'noindex, nofollow'); c.header('referrer-policy', 'no-referrer'); c.header('cache-control', 'private, no-store')
    return c.html(<Paper x={c.get('x')} e={e} live={tax.live} />)
  })
}
