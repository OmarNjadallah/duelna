/** Telling us what broke or what is missing, and the one page where all of it lands. */
import { AppError, isPage } from '../core/base.ts'
import type { Child } from 'hono/jsx'
import * as As from '../core/assistants.ts'
import * as M from '../core/comments.ts'
import * as F from '../core/feedback.ts'
import * as T from '../core/testers.ts'
import type { App, Kit } from './app.tsx'
import { pageName, Said } from './comments.tsx'
import { hasKey } from './i18n.ts'
import { Facts } from './manage.tsx'
import * as C from './ui.tsx'

const TONE: Record<F.Kind, string> = { bug: 'bad', idea: 'live', praise: 'ok' }
export function registerFeedback(app: App, { db, cfg, me, id, form, go, visit }: Kit) {
  app.get('/feedback', (c) => {
    const x = c.get('x'), { t } = x
    let page = ''
    try { const r = new URL(c.req.header('referer') ?? ''); if (r.origin === new URL(cfg.baseUrl).origin && r.pathname !== '/feedback') page = r.pathname } catch { /* opened directly */ }
    return c.html(<C.Page x={x} title={t('fb_title')} narrow><div class="stack"><h1>{t('fb_title')}</h1><p class="soft">{t('fb_text')}</p></div>
      <form class="f panel" method="post" action="/feedback"><input type="hidden" name="page" value={page} />
        <C.Radios name="kind" value={c.req.query('kind') === 'idea' ? 'idea' : 'bug'} legend={t('fb_kind')} options={F.KINDS.map((k) => [k, t(`fb_${k}`)])} />
        <label>{t('fb_note')}<textarea name="note" rows={5} minlength={3} maxlength={2000} dir="auto" required autofocus placeholder={t('fb_hint')}></textarea></label>
        <button class="btn go full">{t('fb_send')}</button><a class="btn quiet full" href={isPage(page) ? page : '/'}>{t('fb_back')}</a><p class="soft small">{t(x.user ? 'fb_with' : 'fb_with0')}</p></form></C.Page>)
  })
  app.post('/feedback', async (c) => {
    const f = await form(c), x = c.get('x'), { t } = x
    if (!x.user) await visit(c, 'feedback')
    await F.sendFeedback(db, x.user, { kind: f.kind, note: f.note, page: f.page, device: F.device(c.req.header('user-agent')), lang: x.lang })
    return c.html(<C.Page x={x} title={t('fb_thanks')} narrow><h1>{t('fb_thanks')}</h1><p>{t('fb_thanks_text')}</p><div class="row"><a class="btn" href={isPage(f.page) ? f.page : '/'}>{t('fb_back')}</a><a class="btn quiet" href="/feedback">{t('fb_again')}</a></div></C.Page>)
  })
  app.get('/admin/feedback', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, old = c.req.query('done') === '1'
    if (!user.is_admin) throw new AppError('err_not_found', 404)
    const show = !x.comments ? 'site' : c.req.query('show') === 'site' || old ? 'site' : c.req.query('show') === 'own' ? 'own' : 'testers', list = await F.listFeedback(db, user, old), told = await As.reports(db, user, old), no = old ? [] : await As.refused(db, user)
    const said = x.comments ? await M.comments(db) : [], own = said.filter((m) => m.tester_id === null && !m.done).length, theirs = said.filter((m) => m.tester_id !== null && !m.done)
    const waits = old ? await F.waiting(db) + (await As.reports(db, user)).length : list.length + told.length
    const Tabs = () => !x.comments ? null : <nav class="chips wraps"><a href="/admin/feedback?show=testers" aria-current={show === 'testers' ? 'true' : undefined}>{t('ff_testers')} <span class="num">{theirs.length}</span></a><a href="/admin/feedback?show=site" aria-current={show === 'site' ? 'true' : undefined}>{t('ff_site')} <span class="num">{waits}</span></a><a href="/admin/feedback?show=own" aria-current={show === 'own' ? 'true' : undefined}>{t('ff_pages')} <span class="num">{own}</span></a></nav>
    if (show === 'testers') return c.html(<Testing x={x} r={await T.report(db)} wait={await T.waiting(db)} open={theirs} tabs={<Tabs />} />)
    if (show === 'own') return c.html(<C.Page x={x} title={t('ff_pages')} admin="feedback"><Head x={x} report={false} /><Tabs /><Said x={x} all={said.filter((m) => m.tester_id === null)} /></C.Page>)
    return c.html(<C.Page x={x} title={t('fb_admin')} admin="feedback">{x.comments ? <Head x={x} report={false} /> : <h1>{t('fb_admin')}</h1>}<Tabs />
      <nav class="chips"><a href="/admin/feedback?show=site" aria-current={old ? undefined : 'true'}>{t('fb_open')}</a><a href="/admin/feedback?done=1" aria-current={old ? 'true' : undefined}>{t('done')}</a></nav>
      {list.length ? <ul class="list panel">{list.map((n) => <li class="fbk"><div class="stack tight"><p class="row"><span class={`tag ${TONE[n.kind]}`}>{t(`fb_${n.kind}`)}</span><span class="soft small">{C.fmtDay(n.at, x.lang, x.city.tz, t)} {C.fmtTime(n.at, x.lang, x.city.tz)}</span></p>
        <p dir="auto" class="note-text">{n.note}</p>
        <p class="soft small">{[n.name ? `${n.name}${n.venues ? ` (${n.venues})` : ''}` : t('fb_anon'), n.device, n.lang === 'ar' ? 'العربية' : 'English'].filter(Boolean).join(x.comma)}{n.page && <>{x.comma}{isPage(n.page) ? <a href={n.page} dir="ltr">{n.page}</a> : <span dir="ltr">{n.page}</span>}</>}</p></div>
        <C.Post to={`/admin/feedback/${n.id}`} label={t(old ? 'fb_reopen' : 'close_it')} fields={{ done: old ? 0 : 1 }} /></li>)}</ul> : <p class="panel soft">{t('fb_none')}</p>}
      <section class="stack wide" id="assistants"><div class="stack tight"><h2>{t('ar_title')}</h2><p class="soft">{t('ar_text')}</p></div>
        {told.length ? <ul class="list panel">{told.map((r) => <li class="fbk"><div class="stack tight"><p class="note-text" dir="auto">{r.wanted}</p>{r.missing && <p class="small" dir="auto">{t('ar_missing')} {r.missing}</p>}
          <p class="soft small">{[r.app, r.name, `${C.fmtDay(r.at, x.lang, x.city.tz, t)} ${C.fmtTime(r.at, x.lang, x.city.tz)}`, r.got_around && t('ar_around')].filter(Boolean).join(x.comma)}</p></div>
          <C.Post to={`/admin/assistant-reports/${r.id}`} label={t(old ? 'fb_reopen' : 'close_it')} fields={{ done: old ? 0 : 1 }} /></li>)}</ul> : <p class="panel soft">{t('ar_none')}</p>}
        {no.length > 0 && <><h3>{t('ar_refused')}</h3><ul class="list panel small">{no.map((r) => <li><span><code dir="ltr">{r.tool || '?'}</code> {hasKey(`ar_${r.outcome}`) ? t(`ar_${r.outcome}`) : t(r.outcome)}</span><b class="num">{t('ar_times', { n: r.n })}</b></li>)}</ul></>}</section></C.Page>)
  })
  // A tester's comment is dealt with. It stays in the report.
  app.post('/admin/feedback/said/:id', async (c) => { if (!me(c).is_admin || !c.get('x').comments) throw new AppError('err_not_found', 404); await M.changeComment(db, id(c), { do: 'answer', answer: '' }); return go(c, '/admin/feedback?show=testers', 'saved') })
  app.post('/admin/assistant-reports/:id', async (c) => { const done = (await form(c)).done === '1'; await As.settleReport(db, me(c), id(c), done); return go(c, `/admin/feedback${done ? '?show=site' : '?done=1'}#assistants`, 'saved') })
  app.post('/admin/feedback/:id', async (c) => { const done = (await form(c)).done === '1'; await F.settle(db, me(c), id(c), done); return go(c, `/admin/feedback${done ? '?show=site' : '?done=1'}`, 'saved') })
}

/** The same title over all three tabs, so changing the tab changes only what is under it. */
const Head = ({ x, report }: { x: C.Ctx; report: boolean }) => <div class="row between"><h1>{x.t('ff_title')}</h1><div class="row">{x.env !== 'Test' && <a class="btn" href="/test">{x.t('ff_t_new')}</a>}{report && <a class="btn quiet" href="/test/report">{x.t('ff_t_full')}</a>}</div></div>

/** The round of testing at a glance: who tried it, where they got stuck, and what they said, page by page, until it is dealt with. */
const Testing = ({ x, r, wait, open, tabs }: { x: C.Ctx; r: T.Report; wait: T.Tester[]; open: M.Comment[]; tabs: Child }) => {
  const { t } = x, stuck = r.tasks.filter((k) => k.stuck.length).sort((a, b) => b.stuck.length - a.stuck.length), pages = [...Map.groupBy(open, (m) => T.kindOf(m.page))].sort((a, b) => b[1].length - a[1].length)
  return <C.Page x={x} title={t('ff_testers')} admin="feedback"><Head x={x} report={r.testers.length > 0} />{tabs}
    {r.summary && <section class="panel stack"><h2>{t('ts_short')}</h2><p dir="auto" class="ts-said">{r.summary.text}</p><p class="soft small">{t('ts_written', { d: C.fmtDay(new Date(r.summary.at), x.lang, x.city.tz) })}</p></section>}
    {x.env === 'Test' && <NewTester x={x} />}
    <section class="panel stack"><h2>{t('ff_who')}</h2><Testers x={x} r={r} wait={wait} /></section>
    {stuck.length > 0 && <section class="panel stack"><h2>{t('ff_stuck')}</h2><ul class="list">{stuck.map((k) => <li><div><p>{t(`tk_${k.task}`)}</p><p class="soft small">{k.stuck.join(x.comma)}</p></div><b class="num bad">{k.stuck.length} / {k.tried}</b></li>)}</ul></section>}
    <section class="panel stack"><h2>{t('ff_open')}</h2>{pages.length ? pages.map(([page, l]) => <div class="stack tight"><h3>{pageName(t, page)}</h3><ul class="list">{l.map((m) => <li><div><p dir="auto" class="ts-said">“{m.note}”</p><p class="soft small"><bdi>{m.tester}</bdi>{m.label && <>{x.comma}{t('cm_about')} <bdi>«{m.label}»</bdi></>}{m.device && <>{x.comma}{m.device}</>}</p></div><C.Post to={`/admin/feedback/said/${m.id}`} label={t('close_it')} /></li>)}</ul></div>) : <p class="soft">{t('ff_none')}</p>}</section></C.Page>
}

/** Everybody who got a link, how far they are, and who never opened it. */
export const Testers = ({ x, r, wait, most = 1000 }: { x: C.Ctx; r: T.Report; wait: T.Tester[]; most?: number }) => {
  const { t } = x, list = r.testers.slice(-most).reverse(), tasks = (p: T.Tester) => `${Object.values(p.tasks).filter((h) => h === 'done').length} / ${T.TASKS[p.role].length}`
  return <>{list.length + wait.length ? <ul class="list advenues">{list.map((p) => <li><b class="vn"><bdi>{p.name}</bdi><small>{t(`ts_r_${p.role}`)}</small></b><Facts items={[[t('ff_tasks'), tasks(p)], [t('ff_notes'), p.notes.length], [t('ff_ease'), p.ease ?? '–'], [t('cst_status'), t(p.ended_at ? 'ff_ended' : 'ff_still')]]} /></li>)}{wait.map((p) => <li><b class="vn"><bdi>{p.name}</bdi><small>{t(`ts_r_${p.role}`)}</small></b><span class="wait">{t('ff_unopened')}</span></li>)}</ul> : <p class="soft">{t('ff_nobody')}</p>}</>
}
/** A link for one tester. The page after it has the link, ready to send. */
export const NewTester = ({ x }: { x: C.Ctx }) => { const { t } = x; return <details class="panel"><summary>{t('ff_t_new')}</summary><form class="f f-more" method="post" action="/test"><label>{t('ts_who')}<input name="name" autocomplete="off" maxlength={40} required /></label><button class="btn">{t('new_invite')}</button></form></details> }
