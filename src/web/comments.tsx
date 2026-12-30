/** Commenting on the pages themselves, and the list of what was said. On the dev environment for everybody, on the test site for admins and testers, never on production. */
import { deleteCookie, setCookie } from 'hono/cookie'
import { AppError } from '../core/base.ts'
import * as M from '../core/comments.ts'
import { device } from '../core/feedback.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { WALK } from './commentbar.tsx'
import type { T } from './i18n.ts'
import * as C from './ui.tsx'

/** What people call a page. */
export const pageName = (t: T, page: string) => { const w = WALK.find((s) => s[1] === page); return w ? t(`cm_p_${w[0]}`) : /^\/r(\/|$)/.test(page) ? t('ts_p_r') : /\/bookings\/\d+$/.test(page) ? t('ts_p_one') : page }
/** Where an admin finds the comments made on the pages. */
const OWN = '/admin/feedback?show=own'
/** Every comment, page by page: the open ones, then the answered ones. */
export const Said = ({ x, all }: { x: C.Ctx; all: M.Comment[] }) => {
  const { t } = x, open = all.filter((m) => !m.done), done = all.filter((m) => m.done)
  const pages = (list: M.Comment[]) => [...new Set([...WALK.map((w) => w[1] as string), ...list.map((m) => m.page)])].map((p) => [p, list.filter((m) => m.page === p)] as const).filter(([, l]) => l.length)
  const list = (l: M.Comment[]) => pages(l).map(([p, notes]) => <div class="stack tight"><h3><a href={p}>{pageName(t, p)}</a></h3><ul class="list">{notes.map((m) => <li><div class="stack tight"><p class="note-text" dir="auto">{m.note}</p>
    {m.label && <p class="small soft">{t('cm_about')} <bdi>«{m.label}»</bdi></p>}{m.answer && <p class="small" dir="auto">{m.answer}</p>}</div>
    <C.Post to={`/comments/${m.id}`} fields={{ do: m.done ? 'reopen' : 'delete' }} cls="quiet sm" label={t(m.done ? 'cm_reopen' : 'cm_delete')} /></li>)}</ul></div>)
  return <><section class="panel stack"><h2>{t('cm_open')} <span class="num soft">{open.length}</span></h2>{open.length ? list(open) : <p class="soft">{t('cm_none')}</p>}</section>
    {done.length > 0 && <details class="panel"><summary>{t('cm_answered')} <span class="num soft">{done.length}</span></summary><div class="stack">{list(done)}</div></details>}</>
}
export function registerComments(app: App, { db, cfg, id, form, go }: Kit) {
  const dev = (c: Ctx) => { if (!c.get('x').comments) throw new AppError('err_not_found', 404); return c.get('x') }
  app.get('/walk/:n{[0-9]+}', (c) => {
    dev(c)
    const n = id(c, 'n'), page = WALK[n - 1]
    if (!page) throw new AppError('err_not_found', 404)
    setCookie(c, 'walk', String(n), { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 14 * 86_400 })
    return c.redirect(page[1])
  })
  app.get('/comments', async (c) => {
    const x = dev(c), { t } = x
    if (c.req.query('end')) { deleteCookie(c, 'walk', { path: '/' }); return c.redirect('/comments') }
    if (x.comments!.tester) return c.redirect('/test/tasks')
    // An admin has them beside everything else that was said, under the same menu.
    if (x.user?.is_admin) return c.redirect(OWN)
    const said = await M.comments(db), all = said.filter((m) => m.tester_id === null), others = said.length - all.length, open = all.filter((m) => !m.done)
    return c.html(<C.Page x={x} title={t('cm_title')} narrow venue={{}}><h1>{t('cm_title')}</h1><p>{t('cm_intro')}</p>
      <section class="panel stack"><h2>{t('ts_title')}</h2><p>{t('ts_about')}</p><div class="row"><a class="btn" href="/test">{t('ts_start')}</a><a class="btn quiet" href="/test/report">{t('ts_report')}{others > 0 && <> <span class="num">({others})</span></>}</a></div></section>
      {cfg.signIn === 'demo' ? <C.Post to="/demo/as" fields={{ who: 'venue', next: '/walk/1' }} cls="go full" label={t('cm_walk', { n: WALK.length })} /> : <a class="btn go full" href="/walk/1">{t('cm_walk', { n: WALK.length })}</a>}
      <details class="panel"><summary>{t('cm_pages')}</summary><ol class="stack">{WALK.map((w, i) => { const n = open.filter((m) => m.page === w[1]).length; return <li><a href={`/walk/${i + 1}`}>{t(`cm_p_${w[0]}`)}</a>{n > 0 && <> <span class="tag">{n}</span></>}</li> })}</ol></details>
      <Said x={x} all={all} /></C.Page>)
  })
  app.get('/comments.json', async (c) => { const x = dev(c); return c.json({ comments: await M.comments(db, c.req.query('page'), x.comments!.tester?.id) }) })
  app.post('/comments', async (c) => {
    const x = dev(c), made = await M.addComment(db, x.user, await form(c), device(c.req.header('user-agent')), x.lang, x.comments!.tester?.id)
    if (cfg.env === 'test') console.log(M.logLine(made))
    return c.json(made)
  })
  app.post('/comments/:id{[0-9]+}', async (c) => {
    const x = dev(c)
    await M.changeComment(db, id(c), await form(c), x.comments!.tester?.id)
    return c.req.header('accept') === 'application/json' ? c.json({ ok: true }) : go(c, x.user?.is_admin && !x.comments!.tester ? OWN : '/comments', 'saved')
  })
}
