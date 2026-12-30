/** The page on the computer that opens Dev for a phone on the same Wi-Fi. The phone itself never sees it. */
import { renderSVG } from 'uqr'
import { AppError } from '../core/base.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { fmtTime } from './i18n.ts'
import * as C from './ui.tsx'

export function registerPhone(app: App, { cfg, go }: Kit) {
  const phone = () => { if (!cfg.phone) throw new AppError('err_not_found', 404); return cfg.phone }
  app.get('/phone', (c: Ctx) => {
    const x = c.get('x'), { t } = x, s = phone().state()
    return c.html(<C.Page x={x} title={t('ph_title')} narrow venue={{}}><h1>{t('ph_title')}</h1><div class="stack">
      {s.open ? <>
        <ol class="panel stack how"><li>{t('ph_1')}</li><li>{t('ph_2')}</li><li>{t('ph_3')}</li></ol>
        <div data-live="phone" class="stack"><div class="qr big" role="img" aria-label={t('ph_code')} dangerouslySetInnerHTML={{ __html: renderSVG(s.link!, { border: 2 }) }}></div>
        <p role="status">{s.phones ? <b>{t('ph_on', { n: s.phones })}</b> : <span class="soft">{t('ph_wait')}</span>}</p>
        <p class="small soft">{t('ph_until', { t: fmtTime(s.until!, x.lang, x.city.tz) })}</p></div>
        <C.Post to="/phone" fields={{ do: 'close' }} label={t('ph_close')} />
        <details><summary>{t('ph_help')}</summary><ul class="stack small"><li>{t('ph_h1')}</li><li>{t('ph_h2')}</li><li>{t('ph_h3')}</li></ul></details>
      </> : <div data-live="phone" class="stack"><p>{t('ph_intro')}</p><C.Post to="/phone" fields={{ do: 'open' }} cls="go full" label={t('ph_open')} /><p class="small soft">{t('ph_safe')}</p></div>}
    </div></C.Page>)
  })
  app.post('/phone', async (c) => {
    const p = phone(), f = await c.req.parseBody()
    if (f.do === 'close') { p.close(); return go(c, '/phone', 'ph_closed') }
    if (!(await p.open())) throw new AppError('err_phone_net')
    return go(c, '/phone')
  })
}
