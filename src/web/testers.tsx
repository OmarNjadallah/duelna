/** Trying the site for us: a name, a list of tasks, one question at the end, and the report. In the dev environment they sit at this computer; on the test site they get a link. */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { AppError, addDays, today } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as T from '../core/testers.ts'
import { sessionUser } from '../core/users.ts'
import { getVenue } from '../core/venues.ts'
import { sessionCookie, type App, type Ctx, type Kit } from './app.tsx'
import { pageName } from './comments.tsx'
import { carryBookings } from './mine.ts'
import { hasKey, type T as Words } from './i18n.ts'
import * as C from './ui.tsx'

const VENUE = 'sample-racket-club', FIRST = { venue: '/manage/home', customer: `/b/${VENUE}` } as const

export function registerTesters(app: App, { db, cfg, id, form, go, enter, out }: Kit) {
  const links = cfg.env === 'test'
  const dev = (c: Ctx) => { const x = c.get('x'); if (!x.comments) throw new AppError('err_not_found', 404); return x }
  /** The report holds what everybody said, so a tester doesn't see it. */
  const ours = (c: Ctx) => { const x = dev(c); if (x.comments!.tester) throw new AppError('err_not_found', 404); return x }
  const trying = (c: Ctx) => dev(c).comments!.tester
  const cookie = { path: '/', httpOnly: true, sameSite: 'Lax', secure: cfg.baseUrl.startsWith('https:') } as const

  app.get('/test', async (c) => {
    const x = dev(c), { t } = x
    if (trying(c)) return c.redirect('/test/tasks')
    if (links) return c.html(await invitePage(x))
    return c.html(<C.Page x={x} title={t('ts_hello')} narrow lean><h1>{t('ts_hello')}</h1><p>{t('ts_hello_s')}</p>
      <form class="f panel" method="post" action="/test"><label>{t('ts_name')}<input name="name" autocomplete="off" maxlength={40} required /></label>
        <button class="btn go full">{t('ts_go')}</button><p class="soft small">{t('ts_privacy')}</p></form></C.Page>)
  })
  app.post('/test', async (c) => {
    const x = ours(c), f = await form(c), key = await T.addTester(db, { name: f.name, role: f.role || 'all' })
    return links ? c.html(await invitePage(x, { name: f.name!.trim(), url: `${cfg.baseUrl}/test/join/${key}` })) : start(c, key)
  })
  /** From here on this browser is that tester. */
  async function start(c: Ctx, key: string) {
    const who = await T.testerOf(db, key)
    if (!who) throw new AppError('err_invite', 404)
    const x = c.get('x'), here = getCookie(c, sessionCookie(cfg)), keep = !!x.user && !!here && !x.comments?.tester
    // Whoever is signed in here comes back to their own account when the test is over.
    if (keep) setCookie(c, 'before', here!, { ...cookie, maxAge: 86_400 * T.TESTER_DAYS })
    setCookie(c, 'tester', key, { ...cookie, maxAge: 86_400 * (links ? T.TESTER_DAYS : 1) }); deleteCookie(c, 'walk', { path: '/' })
    // Whoever goes through every kind of user starts as somebody nobody knows.
    if (who.user_id && who.role !== 'all') await enter(c, who.user_id, keep); else await out(c, keep)
    if (await T.startTester(db, who) && who.role === 'venue') await ask()
    // What to try comes first. What we want to know comes at the end, and nothing on this page looks like a question.
    return go(c, '/test/tasks?start=1')
  }
  const invitePage = async (x: C.Ctx, made?: { name: string; url: string }) => {
    const { t } = x, wait = await T.waiting(db)
    return <C.Page x={x} title={t('ts_title')} narrow><C.Way to="/admin/feedback" name={t('ad_testers')} /><h1>{t('ts_title')}</h1><p>{t('ts_about')}</p>
      {made && <section class="panel stack"><p>{t('ts_link', { n: made.name, d: T.TESTER_DAYS })}</p><div class="copy" data-copy><input readonly dir="ltr" aria-label={t('link')} value={made.url} /><button type="button" class="btn js" hidden data-done={t('bl_copied')}>{t('bl_copy')}</button></div>
        <a class="btn quiet" href={`https://wa.me/?text=${encodeURIComponent(t('ts_message', { n: made.name, u: made.url }))}`} target="_blank" rel="noopener">{t('whatsapp')}</a></section>}
      <form class="f panel" method="post" action="/test"><label>{t('ts_who')}<input name="name" autocomplete="off" maxlength={40} required /></label><button class="btn full">{t('new_invite')}</button></form>
      {wait.length > 0 && <section class="stack"><h2>{t('ts_unopened')}</h2><ul class="list panel">{wait.map((p) => <li><span>{p.name}{x.comma}{t(`ts_r_${p.role}`)}</span><C.Post to={`/test/people/${p.id}`} cls="quiet sm" label={t('remove')} /></li>)}</ul></section>}
      <p><a href="/test/report">{t('ts_report')}</a></p></C.Page>
  }
  // The link of one tester. A chat app opens every link to draw a preview, so opening it changes nothing until Start is pressed.
  const joining = async (c: Ctx) => {
    const who = links && cfg.samples ? await T.testerOf(db, c.req.param('key')!) : undefined
    if (!who) throw new AppError('err_invite', 404)
    return who
  }
  app.get('/test/join/:key', async (c) => {
    const who = await joining(c), x = c.get('x'), { t } = x
    // Starting would sign the admin out of this browser, and only the server can let them back in.
    if (x.admin) return c.html(<C.Page x={x} title={t('ts_title')} narrow><h1>{t('ts_title')}</h1><p class="panel">{t('ts_admin', { n: who.name })}</p></C.Page>)
    return c.html(<C.Page x={x} title={t('ts_hello')} narrow lean><h1>{t('ts_hi', { n: who.name })}</h1><p>{t('ts_hello_s')}</p>{x.user && !x.comments?.tester && <p class="note">{t('ts_back', { n: x.user.name })}</p>}
      <form class="f panel" method="post" action={`/test/join/${c.req.param('key')}`}><button class="btn go full">{t('ts_go')}</button><p class="soft small">{t('ts_privacy')} <a href="/privacy">{t('privacy_read')}</a></p></form></C.Page>)
  })
  app.post('/test/join/:key', async (c) => { await joining(c); if (c.get('x').admin) throw new AppError('err_forbidden', 403); return start(c, c.req.param('key')) })
  /** Something for the venue to accept. When there is no room tomorrow, the tester meets whatever is waiting already. */
  async function ask() {
    const v = await getVenue(db, VENUE), date = addDays(today(v.tz), 1), hit = (await B.availability(db, v, date, 60)).find((k) => k.slots.length)
    if (hit) await B.book(db, { guest: true, name: 'Lina (sample)', phone: `+96279${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, lang: 'en' }, { court_id: hit.court.id, date, start_min: hit.slots.at(-1)!.start_min, minutes: 60, source: 'web', channel: 'whatsapp' }).catch((e) => { if (!(e instanceof AppError)) throw e })
    await T.evening(db, VENUE)
  }
  /** What to try. How it is done stays closed, so we still see whether people find it by themselves. The buttons have the names they have on the page. */
  const Tasks = ({ x, of }: { x: C.Ctx; of: readonly string[] }) => { const { t } = x
    const said = (line: string) => line.split(/(\{=\w+\})/).map((p) => { const k = /^\{=(\w+)\}$/.exec(p)?.[1]; return k ? <b>{t(k, { c: '' }).replace(/ ?\(\)/, '')}</b> : p })
    return <ol class="ts-tasks panel">{of.map((k) => <li>{t(`tk_${k}`)}{hasKey(`th_${k}`) && <details data-how={k}><summary>{t('th_open')}</summary><ul>{t(`th_${k}`).split('\n').map((l) => <li>{said(l)}</li>)}</ul></details>}</li>)}</ol> }
  app.post('/test/how', async (c) => { const me = trying(c); if (!me) throw new AppError('err_not_found', 404); await T.setSeen(db, me, (await form(c)).task ?? ''); return c.body(null, 204) })
  /** One kind of user at a time: who they are now, what to try, and one press that makes them that person. */
  const stepPage = (x: C.Ctx, me: T.Tester, asked: number) => {
    const { t } = x, all = T.STEPS.length, n = T.STEPS[asked - 1] ? asked : Math.max(1, me.step), s = T.STEPS[n - 1]!, been = me.step >= n
    return <C.Page x={x} title={t(`tg_${s.key}`)} narrow lean><div class="stack tight"><p class="soft num">{t('tg_step', { n, all })}</p><h1>{t(`tg_${s.key}`)}</h1><p>{t(`tg_${s.key}_s`)}</p></div>
      <Tasks x={x} of={s.tasks} />
      {s.key === 'book' && <p class="note">{t('tg_fake', { p: `\u2066${T.madeUp(me)}\u2069` })}</p>}{n === 1 && !been && <p class="soft">{t('tg_say')}</p>}
      <div class="row">{been && (n < all ? <a class="btn go" href={`/test/tasks?step=${n + 1}`}>{t('tg_next')}</a> : <a class="btn go" href="/test/end">{t('ts_done')}</a>)}
        <C.Post to={`/test/step/${n}`} cls={been ? 'quiet' : 'go'} label={t(been ? 'tg_again' : 'ts_go')} /></div>
      {n > 1 && <p><a href={`/test/tasks?step=${n - 1}`}>{t('back')}</a></p>}</C.Page>
  }
  // From here on they are that person: nobody, a customer, the cashier or the manager. No signing out by hand and no PIN.
  app.post('/test/step/:n{[1-4]}', async (c) => {
    const me = trying(c), n = Number(c.req.param('n')), s = T.STEPS[n - 1]!, user = c.get('x').user
    if (!me || me.role !== 'all') throw new AppError('err_not_found', 404)
    // Opening a step they are in brings them back to where they were, and an account they made themselves on the way stays signed in as a customer.
    if (s.key === 'run') { if (user?.id !== me.user_id) await enter(c, me.user_id!) } else if (user && (s.key === 'desk' || user.id === me.user_id)) await out(c)
    if (s.key === 'desk') {
      const { secret, first } = await T.deskOf(db, me, VENUE)
      setCookie(c, 'desk', secret, { ...cookie, path: '/desk', maxAge: 86_400 * T.TESTER_DAYS })
      if (first) await ask()
    } else { deleteCookie(c, 'desk', { path: '/desk' }); deleteCookie(c, 'counter', { path: '/' }) }
    carryBookings(c, cookie.secure)
    await T.setStep(db, me, n)
    return c.redirect(s.at, 303)
  })
  app.get('/test/tasks', (c) => {
    const x = dev(c), { t } = x, me = trying(c)
    if (!me) return c.redirect('/test')
    if (me.role === 'all') return c.html(stepPage(x, me, Number(c.req.query('step'))))
    return c.html(<C.Page x={x} title={t('ts_tasks')} narrow lean><h1>{t('ts_tasks')}</h1><p>{t('ts_tasks_s')}</p>{me.role === 'customer' && <p class="note">{t('ts_fake', { p: `\u2066${T.madeUp(me)}\u2069` })}</p>}
      <Tasks x={x} of={T.TASKS[me.role]} />
      <div class="row"><a class="btn go" href={FIRST[me.role as keyof typeof FIRST]}>{t('ts_open')}</a>{!c.req.query('start') && <a class="btn quiet" href="/test/end">{t('ts_done')}</a>}</div></C.Page>)
  })
  // One tester closed the sample venue, and the next one needs it.
  app.post('/test/reopen', async (c) => { if (!links || !trying(c)) throw new AppError('err_not_found', 404); await T.reopen(db, VENUE); return go(c, `/b/${VENUE}`) })
  app.post('/test/tasks', async (c) => { const me = trying(c), f = await form(c); if (me) for (const k of T.TASKS[me.role]) if (f[k]) await T.setTask(db, me, k, f[k]!); return go(c, '/test/end?last=1') })
  app.get('/test/end', (c) => {
    const x = c.get('x'), { t } = x
    // They are nobody again by now, and still get their thank you.
    if (!x.comments && !(links && cfg.samples)) throw new AppError('err_not_found', 404)
    if (!x.comments?.tester) return c.html(<C.Page x={x} title={t('ts_thanks')} narrow lean><h1>{t('ts_thanks')}</h1><p>{t('ts_thanks_s')}</p>{x.comments && <p><a class="btn quiet" href="/test">{t('ts_next')}</a></p>}</C.Page>)
    const me = x.comments.tester
    if (!c.req.query('last')) return c.html(<C.Page x={x} title={t('ts_went')} narrow lean><h1>{t('ts_went')}</h1><p>{t('ts_went_s')}</p>
      <form class="f panel" method="post" action="/test/tasks">{(me.role === 'all' ? T.STEPS : [{ key: '', tasks: T.TASKS[me.role] }]).map((s) => <>{s.key && <h2>{t(`tg_${s.key}`)}</h2>}{s.tasks.map((k) => <C.Radios legend={t(`tk_${k}`)} name={k} value={me.tasks[k] ?? ''} options={[['done', t('ts_did')], ['stuck', t('ts_stuck')]]} />)}</>)}<button class="btn go full">{t('gd_next')}</button></form><p><a href="/test/tasks">{t('back')}</a></p></C.Page>)
    return c.html(<C.Page x={x} title={t('ts_last')} narrow lean><h1>{t('ts_last')}</h1>
      <form class="f panel" method="post" action="/test/end"><C.Radios legend={t('ts_ease')} name="ease" value="" options={[1, 2, 3, 4, 5].map((n) => [String(n), String(n)] as [string, string])} /><p class="soft small">{t('ts_ease_s')}</p>
        <label>{t('ts_stops')}<textarea name="stops" rows={4} maxlength={2000} dir="auto"></textarea></label><button class="btn go full">{t('ts_send')}</button></form><p><a href="/test/end">{t('back')}</a></p></C.Page>)
  })
  app.post('/test/end', async (c) => {
    const me = trying(c), f = await form(c)
    if (me) { await T.endTester(db, me, f); deleteCookie(c, 'tester', { path: '/' }); await out(c)
      const before = getCookie(c, 'before'); deleteCookie(c, 'before', { path: '/' })
      if (before && await sessionUser(db, before)) setCookie(c, sessionCookie(cfg), before, { ...cookie, maxAge: 60 * 86_400 })
    }
    return go(c, '/test/end')
  })

  app.get('/test/report', async (c) => {
    const x = ours(c), { t } = x, r = await T.report(db)
    const Said = ({ list, by }: { list: T.Report['testers'][number]['notes']; by?: boolean }) => <ul class="list">{list.map((n) => <li><div><p dir="auto" class="ts-said">“{n.note}”</p><p class="soft small">{by ? n.tester : pageName(t, n.page)}{n.label && <>{x.comma}{t('cm_about')} <bdi>«{n.label}»</bdi></>}</p></div></li>)}</ul>
    return c.html(<C.Page x={x} title={t('ts_report')} narrow>{x.user?.is_admin && <C.Way to="/admin/feedback" name={t('ad_testers')} />}<div class="stack"><h1>{t('ts_report')}</h1>
      {r.testers.length ? <><dl class="figures num"><div><dt>{t('ts_people')}</dt><dd>{r.testers.length}</dd></div><div><dt>{t('ts_notes')}</dt><dd>{r.notes}</dd></div>{r.ease !== null && <div><dt>{t('ts_ease_n')}</dt><dd>{r.ease.toFixed(1)} / 5</dd></div>}</dl>
        <div class="row"><a class="btn quiet sm" href="/test/report.txt">{t('ts_text')}</a><button type="button" class="btn quiet sm js" hidden data-print>{t('ts_print')}</button></div></> : <p>{t('ts_nobody')}</p>}</div>
      {r.testers.length > 0 && <section class="panel stack"><h2>{t('ts_short')}</h2>{r.summary ? <><p dir="auto" class="ts-said">{r.summary.text}</p><p class="soft small">{t('ts_written', { d: C.fmtDay(new Date(r.summary.at), x.lang, x.city.tz) })}</p></> : <p class="soft">{t('ts_nosum')}</p>}</section>}
      {r.tasks.length > 0 && <section class="stack"><h2>{t('ts_how')}</h2><ul class="list">{r.tasks.map((k) => <li><div><p>{t(`tk_${k.task}`)}</p>{k.stuck.length > 0 && <p class="small bad">{t('ts_got_stuck', { n: k.stuck.join(x.comma) })}</p>}{k.seen.length > 0 && <p class="small soft">{t('th_seen', { n: k.seen.join(x.comma) })}</p>}</div>{k.tried > 0 && <b class="num">{k.done}/{k.tried}</b>}</li>)}</ul></section>}
      {r.shared.length > 0 && <section class="stack"><h2>{t('ts_shared')}</h2>{r.shared.map((p) => <section class="panel stack"><h3>{pageName(t, p.page)} <span class="tag wait">{t('ts_n_people', { n: p.people.length })}</span></h3><Said list={p.notes} by /></section>)}</section>}
      {r.testers.length > 0 && <section class="stack"><h2>{t('ts_each')}</h2>{r.testers.map((p) => <details class="panel" open={r.testers.length < 4}><summary><b>{p.name}</b>{x.comma}{t(`ts_r_${p.role}`)}{p.ease && <>{x.comma}<span class="num">{p.ease}/5</span></>}{!p.ended_at && <> <span class="tag">{t('ts_still')}</span></>}</summary><div class="stack f-more">
        {p.stops && <p dir="auto"><b>{t('ts_stops')}</b><br /><span class="ts-said">“{p.stops}”</span></p>}{p.notes.length ? <Said list={p.notes} /> : <p class="soft">{t('ts_quiet')}</p>}
        <details><summary>{t('ts_remove')}</summary><div class="f-more"><C.Post to={`/test/people/${p.id}`} cls="bad sm" label={t('ts_remove_yes', { n: p.name })} /></div></details></div></details>)}</section>}
    </C.Page>)
  })
  app.get('/test/report.txt', async (c) => { const x = ours(c); return c.text(asText(x.t, await T.report(db)), 200, { 'content-disposition': 'attachment; filename="testers.txt"' }) })
  app.get('/test/report.json', async (c) => { ours(c); return c.json(await T.report(db)) })
  app.post('/test/report', async (c) => { ours(c); await T.setSummary(db, (await form(c)).text); return go(c, '/test/report', 'saved') })
  app.post('/test/people/:id{[0-9]+}', async (c) => { ours(c); await T.removeTester(db, id(c)); return go(c, '/test/report', 'saved') })
}

/** The same report as plain text, to send to somebody. */
function asText(t: Words, r: T.Report) {
  const part = (title: string, lines: string[]) => (lines.length ? ['', title.toUpperCase(), ...lines] : []), said = (n: string) => `"${n.replace(/\s+/g, ' ')}"`
  return [t('ts_report'), `${t('ts_people')}: ${r.testers.length}. ${t('ts_notes')}: ${r.notes}.${r.ease === null ? '' : ` ${t('ts_ease_n')}: ${r.ease.toFixed(1)}/5.`}`,
    ...part(t('ts_short'), r.summary ? [r.summary.text] : []),
    ...part(t('ts_how'), r.tasks.map((k) => `- ${t(`tk_${k.task}`)}${k.tried ? ` ${k.done}/${k.tried}` : ''}${k.stuck.length ? ` (${t('ts_got_stuck', { n: k.stuck.join(', ') })})` : ''}${k.seen.length ? ` (${t('th_seen', { n: k.seen.join(', ') })})` : ''}`)),
    ...part(t('ts_shared'), r.shared.flatMap((p) => [`${pageName(t, p.page)} (${t('ts_n_people', { n: p.people.length })})`, ...p.notes.map((n) => `- ${n.tester}: ${said(n.note)}`)])),
    ...part(t('ts_each'), r.testers.flatMap((p) => [`${p.name}, ${t(`ts_r_${p.role}`)}${p.ease ? `, ${p.ease}/5` : ''}`, ...(p.stops ? [`- ${t('ts_stops')} ${said(p.stops)}`] : []), ...p.notes.map((n) => `- ${pageName(t, n.page)}: ${said(n.note)}`)])), ''].join('\n')
}
