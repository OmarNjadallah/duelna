/** Proving a number on WhatsApp: signing in with it, the page behind the link we answer with, whose account it is, and the admin's switches. The rules are in core/proofs.ts. */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { renderSVG } from 'uqr'
import { BRAND } from '../brand.ts'
import { AppError, normalPhone, secret } from '../core/base.ts'
import * as P from '../core/proofs.ts'
import * as U from '../core/users.ts'
import { waitingClaims } from '../core/venues.ts'
import type { Reply } from '../core/whatsapp.ts'
import { safeNext, type App, type Ctx, type Kit } from './app.tsx'
import { translator } from './i18n.ts'
import { waLink } from './link.tsx'
import * as C from './ui.tsx'

/** What somebody sends us: the address that opens WhatsApp with the message in it. */
export interface Send { href: string }
export type Proofs = ReturnType<typeof proofKit>

/** What we answer in the chat. */
export const replies = (base: string): Reply => (why, lang, token) => {
  const t = translator(lang), n = { b: BRAND, n: P.MINUTES }
  return token ? { body: t(`pr_back_${why}`, n), button: { text: t(`pr_btn_${why}`), url: `${base}/login/whatsapp/${token}` } } : { body: t('pr_hidden', n) }
}

const HOUR = 3600
export function proofKit({ db, cfg }: Pick<Kit, 'db' | 'cfg'>) {
  const opts = { httpOnly: true, sameSite: 'Lax', path: '/', secure: cfg.baseUrl.startsWith('https:') } as const, a = cfg.whatsapp
  /** In Dev a page stands in for the phone. Its switch is on from the start, so the way in can be seen. */
  const practice = !!cfg.waPractice && !a
  const state = async () => {
    const s = await P.switches(db, a?.phoneId), able = practice || (!!a && !!s.number && s.heard)
    return { ...s, able, signIn: able && (s.signIn || practice), guests: able && s.guests, managers: able && s.managers }
  }
  return {
    practice, state,
    /** The message for this browser. The key stays here, and only a browser that has it can use the link or the code it leads to without being asked. */
    async start(c: Ctx, why: P.Why, next: string, name = ''): Promise<Send> {
      const old = getCookie(c, 'wa'), key = old && /^[\w-]{32}$/.test(old) ? old : secret(24), x = c.get('x'), text = x.t(`pr_msg_${why}`, { b: BRAND, w: P.wordOf(key, why) })
      setCookie(c, 'wa', key, { ...opts, maxAge: HOUR }); setCookie(c, `wa_${why}`, JSON.stringify([safeNext(next), name.slice(0, 60)]), { ...opts, maxAge: HOUR })
      c.header('cache-control', 'private, no-store')
      return { href: practice ? `/login/practice?${new URLSearchParams({ text })}` : waLink(text, (await P.switches(db, a?.phoneId)).number) }
    },
    /** The message was shown here. */
    began: (c: Ctx, p: P.Proof) => { const key = getCookie(c, 'wa'); return !!key && P.wordOf(key, p.why) === p.word },
    where: (c: Ctx, why: P.Why): [next: string, name: string] => { try { const [next, name] = JSON.parse(getCookie(c, `wa_${why}`) ?? ''); return [safeNext(next), typeof name === 'string' ? name : ''] } catch { return ['/', ''] } },
    code: (c: Ctx, why: P.Why, typed: string) => P.takeCode(db, getCookie(c, 'wa'), why, typed),
    done: (c: Ctx, why: P.Why) => { deleteCookie(c, 'wa', opts); deleteCookie(c, `wa_${why}`, opts) },
    /** From now on this browser is known by a number that was proven. */
    async know(c: Ctx, name: string, phone: string) { setCookie(c, 'known', await U.rememberPhone(db, { name, phone }, getCookie(c, 'known')), { ...opts, maxAge: U.KNOWN_DAYS * 86_400 }) },
  }
}

/** The way in: on a phone it opens WhatsApp at once, on a computer the page with the code to scan. */
export const WaButton = ({ x, send, next }: { x: C.Ctx; send: Send; next: string }) => <div class="wa-go"><a class="btn full wa-phone" href={send.href}><C.Icon name="chat" />{x.t('pr_go')}</a><p class="soft wa-phone">{x.t('pr_how')}</p><a class="btn full wa-desk" href={`/login/whatsapp?next=${encodeURIComponent(next)}`}><C.Icon name="chat" />{x.t('pr_go')}</a></div>
/** Above a place for the code: a phone gets a button that opens the message, a computer a picture to scan with the phone. */
export const Ways = ({ x, send, says }: { x: C.Ctx; send: Send; says?: string }) => <><div class="wa-phone wa-go"><p>{says ?? x.t('pr_how')}</p><a class="btn full" href={send.href}><C.Icon name="chat" />{x.t('pr_open')}</a><p class="soft">{x.t('pr_or')}</p></div><div class="wa-desk wa-scan"><p><b>{x.t('pr_scan')}</b> {x.t('pr_scan_s')}</p><div class="qr" role="img" aria-label={x.t('pr_qr')} dangerouslySetInnerHTML={{ __html: renderSVG(new URL(send.href, new URL(x.url).origin).href, { border: 2 }) }}></div><a href={send.href} target="_blank" rel="noopener">{x.t('pr_here')}</a></div></>
export const CodeField = ({ x }: { x: C.Ctx }) => <input class="code num" name="code" data-full="6" inputmode="numeric" autocomplete="one-time-code" maxlength={6} dir="ltr" required aria-label={x.t('code')} />

export function registerProof(app: App, { db, cfg, form, go, flash, me, proofs, settle }: Kit) {
  const early = (c: Ctx) => c.req.method !== 'GET' || /prefetch/.test(c.req.header('sec-purpose') ?? c.req.header('purpose') ?? '')
  const quiet = (c: Ctx) => { c.header('cache-control', 'private, no-store'); c.header('referrer-policy', 'same-origin') }
  /** The admin, who is signed in beside the ordinary account, when the number is theirs. It goes before the ordinary account, which may have another number. */
  const own = (c: Ctx, phone: string) => { const a = c.get('x').admin; return a?.phone === phone ? a : undefined }
  const enter = (c: Ctx, phone: string, next: string) => U.enterProven(db, phone, { lang: c.get('lang'), adminPhones: cfg.adminPhones, cityId: c.get('x').city.id, now: own(c, phone) ?? c.get('user') }).then((r) => settle(c, r, next))

  /** With only the managers' switch on, this is for somebody who is signed in and confirms their own number. */
  const may = async (c: Ctx) => { const s = await proofs.state(); return s.signIn || (s.managers && !!(c.get('user') ?? c.get('x').admin)) }
  // ---- On a computer ----
  const page = async (c: Ctx, next: string, wrong?: string) => {
    const x0 = c.get('x'), x = wrong ? { ...x0, flash: { text: x0.t(wrong), bad: true } } : x0, { t } = x, send = await proofs.start(c, 'D', next)
    return c.html(<C.Page x={x} title={t('sign_in')} narrow><h1>{t('pr_sent')}</h1><form class="f panel" method="post" action="/login/whatsapp"><Ways x={x} send={send} /><input type="hidden" name="next" value={next} /><label>{t('code')}<CodeField x={x} /></label><button class="btn full">{t('enter')}</button></form></C.Page>, wrong ? 400 : 200)
  }
  app.get('/login/whatsapp', async (c) => { const next = safeNext(c.req.query('next')); return await may(c) ? page(c, next) : c.redirect(`/login?next=${encodeURIComponent(next)}`) })
  app.post('/login/whatsapp', async (c) => {
    const f = await form(c), next = safeNext(f.next), user = c.get('user')
    if (!await may(c)) throw new AppError('err_forbidden', 403)
    try {
      const phone = await proofs.code(c, 'D', f.code ?? '')
      // Somebody who is signed in confirms their own number here. Another one never swaps the account without a word.
      if (!own(c, phone) && (user ? user.phone !== phone : !(await proofs.state()).signIn)) throw new AppError('err_wrote_other')
      proofs.done(c, 'D')
      return await enter(c, phone, next)
    } catch (e) { if (!(e instanceof AppError)) throw e; c.set('problem', e.key); return page(c, next, e.key) }
  })

  // ---- The link in our answer ----
  /** What a link may do now. A switch that is turned off stops the links that were already sent too, and the managers' switch only confirms the number of whoever is signed in. */
  const open = async (p: P.Proof, user?: { phone: string }) => { const s = await proofs.state(), all = p.why === 'D' ? s.signIn : s.guests; return { any: all || (p.why === 'D' && s.managers), enters: all || (s.managers && user?.phone === p.phone) } }
  const over = (c: Ctx) => { const x = c.get('x'), { t } = x; return c.html(<C.Page x={x} title={t('pr_over')} narrow><h1>{t('pr_over')}</h1><section class="panel stack wide"><p>{t('pr_over_s', { n: P.MINUTES })}</p><a class="btn full" href="/login">{t('pr_again')}</a></section></C.Page>, 410) }
  app.get('/login/whatsapp/:token{[\\w-]{32}}', async (c) => {
    quiet(c)
    const token = c.req.param('token'), p = await P.lookProof(db, token), x = c.get('x'), { t } = x, user = c.get('user')
    if (!p) return over(c)
    const can = await open(p, own(c, p.phone) ?? user)
    if (!can.any) return over(c)
    // It was opened in the browser it began in, so nothing is left to ask.
    if (proofs.began(c, p) && !early(c)) {
      const [next, name] = proofs.where(c, p.why)
      if (p.why === 'B') {
        if (!await P.takeProof(db, token)) return over(c)
        await proofs.know(c, name, p.phone); proofs.done(c, 'B')
        // The form they come back to shows the number, and a message would lie over its button.
        return /[?&]last=1/.test(next) ? c.redirect(next, 303) : go(c, next, 'pr_done')
      }
      if (can.enters && (!user || user.phone === p.phone)) {
        if (!await P.takeProof(db, token)) return over(c)
        proofs.done(c, 'D')
        return enter(c, p.phone, next)
      }
    }
    return c.html(<C.Page x={x} title={t('pr_code')} narrow lean><h1>{t('pr_code')}</h1><section class="panel stack wide"><b class="code num" dir="ltr">{P.codeOf(token)}</b><p>{t(`pr_code_${p.why}`)}</p><p class="soft">{t(p.why === 'B' ? 'pr_never_B' : 'pr_never')}</p></section>
      {p.why === 'D' && can.enters && <section class="stack">{user && user.phone !== p.phone && <p class="soft">{t('pr_other', { n: `\u2068${user.name || t('demo_new')}\u2069` })}</p>}<C.Post to={`/login/whatsapp/${token}`} label={t('pr_this')} cls="quiet full" /></section>}</C.Page>)
  })
  app.post('/login/whatsapp/:token{[\\w-]{32}}', async (c) => {
    quiet(c)
    const token = c.req.param('token'), seen = await P.lookProof(db, token)
    if (!seen || seen.why !== 'D' || !(await open(seen, own(c, seen.phone) ?? c.get('user'))).enters || !await P.takeProof(db, token)) return over(c)
    const next = proofs.began(c, seen) ? proofs.where(c, 'D')[0] : '/'
    proofs.done(c, 'D')
    return enter(c, seen.phone, next)
  })

  // ---- An account with this number that nobody ever proved ----
  const whose = { httpOnly: true, sameSite: 'Lax', path: '/login', secure: cfg.baseUrl.startsWith('https:') } as const
  app.get('/login/yours', async (c) => {
    quiet(c)
    const x = c.get('x'), { t } = x, ask = getCookie(c, 'whose'), next = safeNext(c.req.query('next'))
    if (!ask || !await U.isAsked(db, ask)) return c.redirect('/login')
    const Answer = ({ yours, label, cls }: { yours: string; label: string; cls: string }) => <C.Post to="/login/yours" fields={{ yours, next }} label={label} cls={cls} />
    return c.html(<C.Page x={x} title={t('wh_title')} narrow lean><h1>{t('wh_title')}</h1><section class="panel stack wide"><p>{t('wh_text')}</p><Answer yours="1" label={t('wh_yes')} cls="full" /><Answer yours="0" label={t('wh_no')} cls="quiet full" /><p class="soft">{t('wh_no_s')}</p></section></C.Page>)
  })
  app.post('/login/yours', async (c) => {
    const f = await form(c), ask = getCookie(c, 'whose')
    if (f.yours !== '1' && f.yours !== '0') throw new AppError('err_input')
    if (!ask || !await U.isAsked(db, ask)) { deleteCookie(c, 'whose', whose); flash(c, 'err_whose', {}, true); return c.redirect('/login', 303) }
    const r = await U.sayWhose(db, ask, f.yours === '1', { lang: c.get('lang'), adminPhones: cfg.adminPhones, cityId: c.get('x').city.id })
    deleteCookie(c, 'whose', whose)
    return settle(c, r, r.waits ? '/login/venue' : safeNext(f.next))
  })
  /** Somebody ran a venue before their number was proven. They hear at once why it isn't here, and that it is on its way back. */
  app.get('/login/venue', async (c) => {
    quiet(c)
    const user = me(c), x = c.get('x'), { t } = x, waits = await waitingClaims(db, user)
    if (!waits.length) return c.redirect('/')
    return c.html(<C.Page x={x} title={t('wv_title')} narrow lean><h1>{t('wv_title')}</h1><section class="panel stack wide">{waits.map((v) => <p><b>{C.venueName(x, v)}</b></p>)}<p>{t('wv_text')}</p><a class="btn full" href="/">{t('wv_go')}</a></section></C.Page>)
  })

  // ---- The admin's switches ----
  app.post('/admin/messages/proof', async (c) => {
    const user = me(c), f = await form(c), which = (['managers', 'signIn', 'guests'] as const).find((k) => k === f.which)
    if (!user.is_admin) throw new AppError('err_not_found', 404)
    if (!which) throw new AppError('err_input')
    if (f.on === '1' && !(await proofs.state()).able) throw new AppError('err_not_ready')
    await P.setSwitch(db, which, f.on === '1')
    return go(c, '/admin/messages#proof', 'saved')
  })

  // ---- Dev only: this page is the phone ----
  if (!proofs.practice) return
  const Phone = ({ x, text, from, back }: { x: C.Ctx; text: string; from?: string; back?: ReturnType<Reply> }) => { const { t } = x; return <C.Page x={x} title={t('pp_title')} narrow><h1>{t('pp_title')}</h1><p class="soft">{t('pp_text')}</p><section class="panel stack wide"><p class="wmb" dir="auto">{text}</p>
    {back ? <><p class="wmb" dir="auto">{back.body}</p>{back.button && <a class="btn full" href={new URL(back.button.url).pathname}>{back.button.text}</a>}</> : <form class="f" method="post" action="/login/practice"><input type="hidden" name="text" value={text} /><label>{t('pp_from')}<input name="phone" type="tel" dir="ltr" value={from ?? ''} placeholder="079 123 4567" required /></label><button class="btn full">{t('pp_send')}</button></form>}</section></C.Page> }
  app.get('/login/practice', (c) => c.html(<Phone x={c.get('x')} text={c.req.query('text') ?? ''} from={c.get('user')?.phone} />))
  app.post('/login/practice', async (c) => {
    const f = await form(c), x = c.get('x'), text = f.text ?? '', said = await P.hearWord(db, { from: normalPhone(f.phone ?? '', x.city.dial).slice(1), text, id: `practice-${secret(12)}` }, { on: { ...await proofs.state(), heard: true } })
    if (!said) throw new AppError('err_visitor', 429)
    return c.html(<Phone x={x} text={text} back={replies(cfg.baseUrl)(said.why, said.lang, said.token)} />)
  })
}

/** On the admin's page of WhatsApp messages: what works, and the two switches. */
export const ProofBox = ({ x, state, live, only, unproven, me }: { /** The admin still has to confirm their own number. */ me: boolean; /** Managers whose number nobody proved. */ unproven: number; x: C.Ctx; state: Awaited<ReturnType<Proofs['state']>>; live: boolean; only: boolean }) => { const { t } = x
  return <section class="panel stack" id="proof"><h2>{t('px_title')}</h2>
    {live && <><p>{state.number ? <>{t('px_number')}: <bdi dir="ltr" class="num">+{state.number}</bdi></> : t('px_no_number')}</p><p>{t(state.heard ? 'px_heard' : 'px_not_heard')}</p>{only && <p class="soft">{t('px_only')}</p>}</>}
    {(['managers', 'signIn', 'guests'] as const).map((k) => <div class="row between"><div><b>{t(`px_${k}`)}</b>{k !== 'signIn' && <p class="soft">{t(`px_${k}_s`)}</p>}</div>{state[k] || state.able ? <C.Post to="/admin/messages/proof" fields={{ which: k, on: state[k] ? 0 : 1 }} label={t(state[k] ? 'px_turn_off' : 'px_turn_on')} cls={state[k] ? 'quiet sm' : 'sm'} /> : <span class="soft">{t('px_off')}</span>}</div>)}{me && (state.managers || state.signIn) && <div class="row between"><b>{t('px_me')}</b><a class="btn sm" href="/login/whatsapp?next=/admin/messages">{t('pr_check_go')}</a></div>}{unproven > 0 && <p class="note">{t('px_unproven', { n: unproven })}</p>}</section> }
