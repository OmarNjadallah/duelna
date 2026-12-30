/** The demo link we send to venues: one press, and they run a practice venue of their own. */
import { AppError } from '../core/base.ts'
import { startTry, TRY_DAYS } from '../core/tryout.ts'
import type { App, Ctx, Kit } from './app.tsx'
import * as C from './ui.tsx'

export function registerTry(app: App, { db, cfg, enter, visit }: Kit) {
  const open = (c: Ctx) => { if (!cfg.tryout || !cfg.samples) throw new AppError('err_not_found', 404); return c.get('x') }
  // A mail or chat app opens links by itself to draw a preview, so nothing is made until Start is pressed.
  app.get('/try', (c) => {
    if (cfg.tries === 'there') return c.redirect(cfg.tryUrl!)
    const x = open(c), { t } = x, v = x.trying
    if (!v) return c.html(<C.Page x={x} title={t('tr_title')} desc={t('tr_s')} narrow lean><h1>{t('tr_h')}</h1>{x.admin ? <p class="panel">{t('tr_admin')}</p> : <><p>{t('tr_s')}</p>
      <form class="f panel" method="post" action="/try"><button class="btn go full">{t('tr_go')}</button><p class="soft small">{t('tr_keep', { n: TRY_DAYS })} <a href="/privacy">{t('privacy_read')}</a></p></form></>}</C.Page>)
    const steps = [['tr_1', `/b/${v.slug}`], ['tr_2', '/desk/open'], ['tr_3', '/manage/home']] as const
    return c.html(<C.Page x={x} title={t('tr_hub')} narrow lean><div class="stack tight"><h1>{t('tr_hub')}</h1><p class="soft">{t('tr_until', { d: C.fmtDay(v.demo_until!, x.lang, v.tz) })}</p></div>
      <ul class="list panel tries">{steps.map(([k, to]) => <li><div><p><b>{t(k)}</b></p><p class="soft">{t(`${k}s`)}</p></div>{to === '/desk/open' ? <C.Post to={to} label={t('ad_open')} cls="" fields={{ venue: v.slug }} /> : <a class="btn" href={to} aria-label={t(k)}>{t('ad_open')}</a>}</li>)}</ul>
      {cfg.contact && <p>{t('tr_want')} <a href={`mailto:${cfg.contact}`} dir="ltr">{cfg.contact}</a></p>}</C.Page>)
  })
  app.post('/try', async (c) => {
    const x = open(c)
    if (cfg.tries === 'there') return c.redirect(cfg.tryUrl!, 303)
    if (x.admin) throw new AppError('err_forbidden', 403)
    if (!x.trying) { await visit(c, 'try'); await enter(c, await startTry(db, x.lang)) }
    return c.redirect('/try', 303)
  })
}
