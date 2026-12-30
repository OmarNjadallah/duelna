/** Where whoever runs the site signs in, sets a password and an authenticator app, and sees who was in. */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { renderSVG } from 'uqr'
import * as L from '../core/admin-login.ts'
import { AppError, isPage } from '../core/base.ts'
import { isShared } from '../core/users.ts'
import { BRAND } from '../brand.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Facts } from './manage.tsx'
import * as C from './ui.tsx'

/** The only pages an admin's session acts on. */
export const ADMIN_PAGES = /^\/(admin|test|comments(\.json)?)(\/|$)/
/** Browsers send these only to this site and only when the page before was this site's too. With https their name makes sure that nobody but this address can set them. */
export const adminCookies = (baseUrl: string) => { const secure = baseUrl.startsWith('https:'), pre = secure ? '__Host-' : ''; return { session: `${pre}admin`, browser: `${pre}admin-known`, opts: { httpOnly: true, sameSite: 'Strict', path: '/', secure } as const } }
const DAYS = 86_400

export function registerAdminLogin(app: App, { db, cfg, me, form, go, flash, enter, visitor }: Kit) {
  const keys = adminCookies(cfg.baseUrl)
  const nextOf = (s: unknown) => (isPage(s) && ADMIN_PAGES.test(s.split(/[?#]/)[0]!) && !/^\/admin\/(login|set)/.test(s) ? s : '/admin')
  const remember = (c: Ctx, browser: string) => setCookie(c, keys.browser, browser, { ...keys.opts, maxAge: 365 * DAYS })
  /** In the demo a button does all this. */
  const real = (c: Ctx) => { if (c.get('x').button) throw new AppError('err_not_found', 404); c.header('cache-control', 'no-store'); return c.get('x') }
  const Pass = ({ label, name = 'password', fresh, focus }: { label: string; name?: string; fresh?: boolean; focus?: boolean }) => <label>{label}<input name={name} type="password" dir="ltr" autocomplete={fresh ? 'new-password' : 'current-password'} minlength={fresh ? L.MIN_LENGTH : undefined} maxlength={200} required autofocus={focus} /></label>
  const Code = ({ x, recovery }: { x: C.Ctx; recovery?: boolean }) => <label>{x.t('ain_code')}<input class="num" name="code" dir="ltr" inputmode={recovery ? undefined : 'numeric'} autocomplete="one-time-code" autocapitalize="off" spellcheck={false} maxlength={20} required /></label>

  // A link from a chat or a mail comes without the cookie, because another site sent it. Asked for once more from here, it comes along.
  app.use('/admin/*', async (c, next) => {
    if (c.req.method !== 'GET' || c.get('user') || c.get('x').button || c.req.header('sec-fetch-site') !== 'cross-site' || /^\/admin\/set/.test(c.req.path)) return next()
    return c.html(<html><head><meta http-equiv="refresh" content={`0;url=${c.get('x').path}`} /><title>{c.get('x').t('ad_home')}</title></head><body></body></html>)
  })

  // ---- Signing in ----
  const Login = ({ x, next, phone, focus }: { x: C.Ctx; next: string; phone?: string; focus?: boolean }) => { const { t } = x; return <C.Page x={x} title={t('ain_title')} narrow lean><h1>{t('ain_title')}</h1>
    <form class="f panel" method="post" action="/admin/login"><input type="hidden" name="next" value={next} />
      <label>{t('cq_phone')}<input name="phone" type="tel" autocomplete="username" inputmode="tel" dir="ltr" placeholder="079 123 4567" value={phone} required autofocus={!focus} /></label><Pass label={t('ain_pass')} focus={focus} /><Code x={x} recovery />
      <button class="btn full">{t('sign_in')}</button></form>
    <details class="panel"><summary>{t('ain_lost')}</summary><div class="f-more stack"><p>{t('ain_lost_app')}</p><p>{t('ain_lost_pass')}</p></div></details>
    <p><a href="/login">{t('ain_other')}</a></p></C.Page> }
  /** A counter that others share: nobody needs the admin's pages there, and they would stay open for whoever comes next. Its front desk says so when it is no counter any more. */
  const shared = (c: Ctx) => isShared(getCookie(c, 'counter'))
  const Shared = ({ x }: { x: C.Ctx }) => <C.Page x={x} title={x.t('ain_title')} narrow lean><h1>{x.t('ain_title')}</h1><p>{x.t('err_counter')}</p><p><a class="btn" href="/desk">{x.t('dk_name')}</a></p></C.Page>
  app.get('/admin/login', (c) => { const x = real(c), next = nextOf(c.req.query('next')); if (!x.user && shared(c)) return c.html(<Shared x={x} />, 403); return x.user ? c.redirect(next) : c.html(<Login x={x} next={next} />) })
  app.post('/admin/login', async (c) => {
    const x = real(c), f = await form(c), next = nextOf(f.next), old = getCookie(c, keys.session)
    if (shared(c)) return c.html(<Shared x={x} />, 403)
    try {
      const s = await L.signIn(db, { phone: f.phone ?? '', password: f.password ?? '', code: f.code ?? '', browser: getCookie(c, keys.browser), visitor: await visitor(c) }, x.city.dial)
      if (old) await L.signOut(db, old)
      setCookie(c, keys.session, s.token, { ...keys.opts, maxAge: L.MOST_DAYS * DAYS }); remember(c, s.browser)
      if (s.wrong) flash(c, 'ain_wrong', { n: s.wrong })
      return c.redirect(next, 303)
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      return c.html(<Login x={{ ...x, flash: { text: x.t(e.key), bad: true } }} next={next} phone={f.phone} focus />, e.status)
    }
  })

  // ---- A new password and app ----
  const Setup = ({ x, l, token }: { x: C.Ctx; l: L.Link; token: string }) => {
    const { t } = x, name = x.env ? `${BRAND} ${x.env}` : BRAND, uri = L.appUri(l.app_secret, name)
    return <C.Page x={x} title={t('aset_title')} narrow lean><h1>{t('aset_title')}</h1><p>{t('aset_text', { n: L.LINK_MIN })}</p>
      <form class="f panel" method="post" action={`/admin/set/${token}`}>
        <h2>{t('aset_1')}</h2><label>{t('aset_number')}<input name="phone" dir="ltr" autocomplete="username" value={l.phone} readonly /></label><Pass label={t('aset_pass')} fresh focus /><p class="soft">{t('aset_rule', { n: L.MIN_LENGTH })}</p><Pass label={t('aset_again')} name="again" fresh />
        <h2>{t('aset_2')}</h2><p>{t('aset_app')}</p><div class="qr" role="img" aria-label={t('aset_qr')} dangerouslySetInnerHTML={{ __html: renderSVG(uri, { border: 2 }) }}></div>
        <p><a class="btn quiet" href={uri}>{t('aset_here')}</a></p><details><summary>{t('aset_hand')}</summary><p class="f-more"><code dir="ltr">{l.app_secret.replace(/(.{4})(?=.)/g, '$1 ')}</code></p></details>
        <h2>{t('aset_3')}</h2><Code x={x} /><button class="btn full">{t('aset_save')}</button></form></C.Page>
  }
  app.get('/admin/set/:token', async (c) => { const x = real(c), token = c.req.param('token'); return c.html(<Setup x={x} l={await L.findLink(db, token)} token={token} />) })
  app.post('/admin/set/:token', async (c) => {
    const x = real(c), { t } = x, token = c.req.param('token'), f = await form(c)
    try {
      const done = await L.setKeys(db, token, { password: f.password ?? '', again: f.again ?? '', code: f.code ?? '' })
      deleteCookie(c, keys.session, keys.opts); remember(c, done.browser)
      return c.html(<C.Page x={x} title={t('aset_done')} narrow lean><h1>{t('aset_done')}</h1><section class="panel stack"><h2>{t('aset_codes')}</h2><p>{t('aset_codes_s')}</p>
        <ul class="reco num" dir="ltr">{done.codes.map((k) => <li>{k}</li>)}</ul><div class="copy" data-copy><input readonly dir="ltr" aria-label={t('aset_codes')} value={done.codes.join(' ')} /><button type="button" class="btn quiet js" hidden data-done={t('bl_copied')}>{t('bl_copy')}</button></div></section>
        <p>{t('aset_then')}</p><p><a class="btn full" href="/admin/login">{t('sign_in')}</a></p></C.Page>)
    } catch (e) {
      if (!(e instanceof AppError) || e.key === 'err_admin_link') throw e
      return c.html(<Setup x={{ ...x, flash: { text: t(e.key, { n: L.MIN_LENGTH }), bad: true } }} l={await L.findLink(db, token)} token={token} />, e.status)
    }
  })

  // ---- The sign-in itself, for the admin who is in ----
  app.get('/admin/account', async (c) => {
    const x = real(c), user = me(c), { t } = x, s = (await L.safety(db, user))!, when = (d: Date) => `${C.fmtDay(d, x.lang, x.city.tz, t)}${x.comma}${C.fmtTime(d, x.lang, x.city.tz)}`
    return c.html(<C.Page x={x} title={t('ain_mine')} narrow admin="none" nav="me"><h1>{t('ain_mine')}</h1>
      <section class="panel stack"><Facts tall items={[[t('aset_number'), <bdi dir="ltr">{user.phone}</bdi>], [t('akey_set'), when(s.set_at)], [t('aset_codes'), t('akey_left', { n: s.codes, m: L.RECOVERY })], [t('akey_others'), s.others], [t('akey_wrong'), s.wrong ? `${s.wrong}${x.comma}${t('akey_last', { d: when(s.last_wrong!) })}` : 0]]} />
        <div class="row"><C.Post to="/admin/logout" label={t('sign_out')} />{s.others > 0 && <C.Post to="/admin/logout" label={t('out_all_btn')} fields={{ others: 1 }} />}</div></section>
      <details class="panel"><summary>{t('akey_change')}</summary><form class="f f-more" method="post" action="/admin/account"><p>{t('akey_change_s')}</p><input type="hidden" name="username" autocomplete="username" value={user.phone} /><Pass label={t('ain_pass')} /><Code x={x} recovery /><button class="btn">{t('ain_next')}</button></form></details>
      <section class="panel stack"><h2>{t('akey_log')}</h2><ul class="list">{s.log.map((l) => <li><span>{t(`akey_l_${l.what}`)}</span><span class="soft num">{when(l.at)}</span></li>)}</ul></section></C.Page>)
  })
  app.post('/admin/account', async (c) => {
    real(c); const user = me(c), f = await form(c)
    return go(c, `/admin/set/${await L.changeLink(db, user, { password: f.password ?? '', code: f.code ?? '', browser: getCookie(c, keys.browser), visitor: await visitor(c) })}`)
  })
  app.post('/admin/logout', async (c) => {
    real(c); const user = me(c), token = getCookie(c, keys.session)!
    if ((await form(c)).others) { await L.signOutOthers(db, user, token, getCookie(c, keys.browser)); return go(c, '/admin/account', 'out_done') }
    await L.signOut(db, token); deleteCookie(c, keys.session, keys.opts)
    return go(c, '/admin/login', 'ain_out')
  })
  /** The admin's own venues open with their ordinary account, which has no rights of an admin. */
  app.post('/admin/venue', async (c) => {
    real(c); const user = me(c)
    if (!c.get('x').mine.length) throw new AppError('err_not_found', 404)
    deleteCookie(c, 'tester', { path: '/' }); await enter(c, user.id)
    return go(c, '/manage/home')
  })
}
