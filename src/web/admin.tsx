/** The dashboard of whoever runs the site: what waits for them, the venues they talk to, people, weekly emails, numbers and costs. Every page is for admins only. */
import type { Child } from 'hono/jsx'
import * as A from '../core/account.ts'
import { safety } from '../core/admin-login.ts'
import { openAsks } from '../core/asks.ts'
import { AppError, addDays, major, today } from '../core/base.ts'
import { comments } from '../core/comments.ts'
import * as K from '../core/costs.ts'
import * as F from '../core/feedback.ts'
import * as O from '../core/outreach.ts'
import { hello } from './i18n-try.ts'
import * as R from '../core/running.ts'
import * as T from '../core/testers.ts'
import * as S from '../core/usage.ts'
import * as U from '../core/users.ts'
import * as V from '../core/venues.ts'
import * as W from '../core/weekly.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Columns } from './chart.tsx'
import { hasKey, translator, weekSpan, dayNames, type Lang } from './i18n.ts'
import { AskList } from './doors.tsx'
import { Testers } from './feedback.tsx'
import { Facts } from './manage.tsx'
import { nearLimit } from './messages.tsx'
import { nearFull } from '../core/proofs.ts'
import { Box, Row } from './setup.tsx'
import * as C from './ui.tsx'
import { weekStart } from './venues.tsx'

const TZ = 'Asia/Amman', PAGE = 30
const TONE: Partial<Record<O.Stage, string>> = { interested: 'ok', joined: 'ok', visit: 'wait', talked: 'wait', no: 'soft', wrong: 'soft', new: 'soft' }
const city = (t: C.Ctx['t'], c: string) => (hasKey(`city_${c}`) ? t(`city_${c}`) : c)
const day = (x: C.Ctx, d: string | Date): string => typeof d === 'string' ? new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: d.slice(0, 4) === today(TZ).slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' }).format(new Date(d)) : day(x, today(TZ, d))
/** Games on the courts in each of the last weeks. */
const Weeks = ({ x, weeks }: { x: C.Ctx; weeks: R.Running['weeks'] }) => { const { t } = x, most = Math.max(...weeks.map((w) => w.n)); return <Columns x={x} label={t('st_weeks')} high={130} cols={weeks.map((w, i) => ({ value: w.n, name: i === weeks.length - 1 ? t('st_now') : i === 0 ? day(x, w.from) : undefined, cap: w.n === most && most > 0 && weeks.findIndex((o) => o.n === most) === i ? String(w.n) : undefined, tip: [t('st_week_of', { d: day(x, w.from) }), t('st_games_n', { n: w.n })] }))} /> }
/** One thing that waits, with one button. */
const Line = ({ title, text, to, label }: { title: string; text: Child; to: string; label: string }) => <div class="nd line"><h3>{title}</h3><p><span>{text}</span></p><a class="btn sm quiet" href={to} aria-label={`${label}: ${title}`}>{label}</a></div>
const Opts = ({ list, on }: { list: (readonly [string, string])[]; on?: string }) => <>{list.map(([v, l]) => <option value={v} selected={v === on}>{l}</option>)}</>

export function registerAdmin(app: App, { db, cfg, me, id, form, go }: Kit) {
  /** Somebody who is not an admin is told there is no such page. */
  const boss = (c: Ctx) => { const user = me(c); if (!user.is_admin) throw new AppError('err_not_found', 404); return user }
  const Dev = ({ x }: { x: C.Ctx }) => cfg.env === 'dev' ? <p class="note">{x.t('ad_dev')}</p> : null

  // ---- Today ----
  app.get('/admin', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, real = await R.real(db)
    const claims = await V.pendingClaims(db), unrun = await V.unrunVenues(db), wanted = await openAsks(db, user, x.city), asks = wanted.filter((a) => a.kind !== 'link'), links = wanted.filter((a) => a.kind === 'link'), reports = await V.openReports(db), changes = await U.genderRequests(db), msgs = await F.waiting(db), n = await A.numbers(db), s = await R.running(db, user, 7, !real && cfg.samples), out = await O.totals(db, user), k = await K.costs(db, user), near = await nearLimit(db, cfg), full = await nearFull(db)
    const said = x.comments ? (await comments(db)).filter((m) => m.tester_id !== null && !m.done).length : 0, due = out.reduce((a, o) => a + o.due, 0), mails = real ? await unsent(user) : 0, made = s.made.online + s.made.venue + s.made.assistant
    const all = out.reduce((a, o) => a + o.all, 0), talked = all - out.reduce((a, o) => a + o.by.new, 0), keys = x.button ? undefined : await safety(db, user), wait = [claims.length, unrun.length, asks.length, links.length, reports.length, changes.length, due, mails, said, msgs, k.due.length, near || full ? 1 : 0].some(Boolean)
    const open = t('ad_open')
    return c.html(<C.Page x={x} title={t('ad_home')} admin="today"><h1 class="sr">{t('ad_home')}</h1>
      {keys && keys.set_at.getTime() > Date.now() - 7 * 86_400_000 && <p class="note">{t('akey_new', { d: C.fmtDay(keys.set_at, x.lang, x.city.tz, t), t: C.fmtTime(keys.set_at, x.lang, x.city.tz) })} <a href="/admin/account">{t('ain_mine')}</a></p>}
      <section class="panel needbox"><h2>{t(wait ? 'ad_need' : 'ad_need0')}</h2>
        {links.length > 0 && <Line title={t('ad_links')} text={<><b class="num">{links.length}</b> {t('ad_links_s')}</>} to="#links" label={open} />}
        {claims.length + asks.length > 0 && <Line title={t('ad_asks')} text={<><b class="num">{claims.length + asks.length}</b> {t('ad_asks_s')}</>} to="#asks" label={open} />}
        {unrun.length > 0 && <Line title={t('ad_unrun')} text={<><b class="num">{unrun.length}</b> {unrun.slice(0, 3).map((v) => C.venueName(x, v)).join(x.comma)}</>} to={`/manage/${unrun[0]!.slug}/setup?open=people#people`} label={open} />}
        {reports.length > 0 && <Line title={t('ad_wrong')} text={<b class="num">{reports.length}</b>} to="#reports" label={open} />}
        {changes.length > 0 && <Line title={t('ad_gender')} text={<b class="num">{changes.length}</b>} to="#gender" label={open} />}
        {due > 0 && <Line title={t('ad_due')} text={<><b class="num">{due}</b> {t('ad_due_s')}</>} to={`/admin/outreach?city=${out.find((o) => o.due)!.city}&due=1`} label={open} />}
        {mails > 0 && <Line title={t('ad_mail')} text={<><b class="num">{mails}</b> {t('ad_mail_s')}</>} to="/admin/weekly" label={open} />}
        {said > 0 && <Line title={t('ad_said')} text={<><b class="num">{said}</b> {t('ad_said_s')}</>} to="/admin/feedback?show=testers" label={open} />}
        {msgs > 0 && <Line title={t('ad_msgs')} text={<><b class="num">{msgs}</b> {t('ad_msgs_s')}</>} to="/admin/feedback?show=site" label={open} />}
        {near && <Line title={t('mg_near', near)} text={t('mg_near_s')} to="/admin/messages" label={open} />}
        {full && <Line title={t('px_near', full)} text={t('px_near_s')} to="/admin/messages" label={open} />}
        {k.due.length > 0 && <Line title={t('ad_bill')} text={<><b class="num">{k.due.length}</b> {t('ad_bill_s')}</>} to="/admin/costs" label={open} />}</section>
      <section class="stack"><h2>{t('ad_going')}</h2>{s.samples && s.joined > 0 && <p class="soft">{t('ad_samples')}</p>}
        <dl class="figures num adfig">{([['stats', 'ad_n_joined', s.joined, ''], ['stats?days=7', 'ad_n_made', made, s.before ? t('ad_was', { n: s.before }) : ''], ['people', 'ad_n_here', n.this_week, ''], ['outreach', 'ad_n_talk', talked, all ? t('ad_of', { n: all }) : ''], ['costs', 'ad_n_spent', C.money(x.lang, k.month, 'USD'), '']] as [string, string, Child, string][]).map(([to, name, v, small]) => <div><dt><a href={`/admin/${to}`}>{t(name)}</a></dt><dd>{v}{small && <small class="soft">{small}</small>}</dd></div>)}</dl></section>
      <div class="two even">{x.comments && <section class="panel stack"><div class="row between"><h2>{t('ad_testers')}</h2><a class="btn sm quiet" href="/admin/feedback?show=testers">{t('ad_all_t')}</a></div><Testers x={x} r={await T.report(db)} wait={await T.waiting(db)} most={5} /></section>}
        <section class="panel stack adweeks"><div class="row between"><h2>{t('st_weeks')}</h2><a class="btn sm quiet" href="/admin/stats">{t('ad_all_s')}</a></div><Weeks x={x} weeks={s.weeks} /></section></div>
      {reports.length > 0 && <section class="panel stack" id="reports"><h2>{t('reports')}</h2><ul class="list">{reports.map((r) => <li><div><h3><a href={`/venues/${r.slug}`}>{r.name_en}</a></h3><p dir="auto">{r.note}</p>{r.contact && <p class="soft small">{r.contact}</p>}</div><div class="row"><C.Post to={`/admin/reports/${r.id}`} label={t('close_it')} fields={{ hide: 0 }} /><C.Post to={`/admin/reports/${r.id}`} label={t('hide_venue')} cls="bad sm" fields={{ hide: 1 }} /></div></li>)}</ul></section>}
      {changes.length > 0 && <section class="panel stack" id="gender"><h2>{t('gender_admin')}</h2><ul class="list">{changes.map((r) => <li><div><h3>{r.name}</h3><p>{t('gender_change', { a: t(r.gender ?? 'no_say'), b: t(r.wanted) })}</p></div><div class="row"><C.Post to={`/admin/gender/${r.id}`} label={t('approve')} cls="sm" fields={{ approve: 1 }} /><C.Post to={`/admin/gender/${r.id}`} label={t('reject')} cls="bad sm" fields={{ approve: 0 }} /></div></li>)}</ul></section>}
      {links.length > 0 && <section class="panel stack" id="links"><h2>{t('ad_links')}</h2><p>{t('ad_links_h')}</p><AskList x={x} list={links} /></section>}
      {claims.length + asks.length > 0 && <section class="panel stack" id="asks"><h2>{t('ak_title')}</h2><p>{t('ak_hint')}</p><AskList x={x} list={asks} /><ul class="list">{claims.map((r) => <li><div><h3><a href={`/venues/${r.slug}`}>{r.name_en}</a></h3><p>{r.name}, <bdi dir="ltr">{r.phone}</bdi> {!r.checked && <span class="wait">{t('unchecked')}</span>}</p><p class="soft small" dir="auto">{r.note}</p>{r.ran && <p class="note">{t('ak_ran')}</p>}<p class="small">{t('call')}: <bdi dir="ltr">{r.venue_phones.join(', ')}</bdi></p></div><div class="row"><C.Post to={`/admin/claims/${r.id}`} label={t('approve')} cls="sm" fields={{ approve: 1 }} /><C.Post to={`/admin/claims/${r.id}`} label={t('reject')} cls="bad sm" fields={{ approve: 0 }} /></div></li>)}</ul></section>}
      <Lists x={x} /></C.Page>)
  })
  /** Reach-out and costs as one file, out and in. */
  const Lists = ({ x }: { x: C.Ctx }) => { const { t } = x; return <details class="panel" id="lists"><summary>{t('ad_data')}</summary><div class="f-more"><p class="soft">{t('ad_data_s')}</p>
    <form class="inline" method="post" action="/admin/load" enctype="multipart/form-data" data-still><label>{t('ad_file')}<input type="file" name="file" accept=".json,application/json" required /></label><button class="btn">{t('ad_load')}</button></form><p><a href="/admin/lists.json" download>{t('ad_save')}</a></p></div></details> }
  app.get('/admin/lists.json', async (c) => {
    const user = boss(c)
    c.header('cache-control', 'no-store'); c.header('content-disposition', `attachment; filename="dashboard-${today(TZ)}.json"`)
    return c.json({ outreach: await O.dump(db, user), costs: await K.dump(db, user) })
  })
  app.post('/admin/load', async (c) => {
    const user = boss(c), file = (await c.req.parseBody()).file
    let data: any
    try { data = JSON.parse(typeof file === 'string' ? file : await file!.text()) } catch { throw new AppError('err_file') }
    if (!data || typeof data !== 'object' || (!data.outreach && !data.costs)) throw new AppError('err_file')
    const n = data.outreach ? await O.load(db, user, data.outreach) : 0, m = data.costs ? await K.load(db, user, data.costs) : 0
    return go(c, n ? '/admin/outreach' : '/admin/costs', 'ad_loaded', { n, m })
  })
  app.post('/admin/gender/:id', async (c) => { await U.decideGender(db, me(c), id(c), (await form(c)).approve === '1'); return go(c, '/admin', 'saved') })
  app.post('/admin/reports/:id', async (c) => { await V.closeReport(db, me(c), id(c), (await form(c)).hide === '1'); return go(c, '/admin', 'saved') })
  app.post('/admin/claims/:id', async (c) => { await V.decideClaim(db, me(c), id(c), (await form(c)).approve === '1'); return go(c, '/admin', 'saved') })

  // ---- Reach-out ----
  const asked = (q: Record<string, string | undefined>, cities: string[]) => ({ city: cities.includes(q.city ?? '') ? q.city! : cities[0] ?? 'amman', stage: O.isStage(q.stage) ? q.stage : undefined, tier: ['A', 'B', 'C'].includes(q.tier ?? '') ? q.tier : undefined, named: q.named === '1', due: q.due === '1', q: q.q ?? '' })
  const back = (f: O.Asked, more: Record<string, string | undefined> = {}) => { const q = new URLSearchParams(Object.entries({ city: f.city, stage: f.stage, tier: f.tier, named: f.named ? '1' : undefined, due: f.due ? '1' : undefined, q: f.q || undefined, ...more }).filter((e): e is [string, string] => !!e[1])); return `/admin/outreach?${q}` }
  app.get('/admin/outreach', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, all = await O.totals(db, user), f = asked(c.req.query(), all.map((o) => o.city)), here = all.find((o) => o.city === f.city), most = Math.min(600, Math.max(PAGE, Math.floor(Number(c.req.query('most'))) || PAGE)), now = today(TZ)
    if (!here) return c.html(<C.Page x={x} title={t('ad_outreach')} admin="outreach"><div class="stack"><h1>{t('or_none')}</h1><p>{t('or_none_s')}</p></div><Lists x={x} /><Add x={x} at="amman" /></C.Page>)
    const { list, all: found } = await O.contacts(db, user, f, most), steps = await O.steps(db, user, list.map((r) => r.id)), open = Number(c.req.query('open')), here_ = back(f, most > PAGE ? { most: String(most) } : {})
    const chip = (label: string, n: number, more: Record<string, string | undefined>, on: boolean) => <a href={back({ ...f, stage: undefined, due: false }, more)} aria-current={on ? 'true' : undefined}>{label} <span class="num">{n}</span></a>
    return c.html(<C.Page x={x} title={t('ad_outreach')} admin="outreach"><div class="stack"><div class="row between"><h1>{t('or_title', { n: here.all - here.by.new, m: here.all })}</h1>
      {all.length > 1 && <nav class="chips" aria-label={t('or_city')}>{all.map((o) => <a href={`/admin/outreach?city=${o.city}`} aria-current={o.city === f.city ? 'true' : undefined}>{city(t, o.city)}</a>)}</nav>}</div><p class="soft">{t('or_s')}</p><Dev x={x} /></div>
      <section class="stack"><nav class="chips wraps" aria-label={t('or_stage')}>{chip(t('or_all'), here.all, {}, !f.stage && !f.due)}{here.due > 0 && chip(t('or_due'), here.due, { due: '1' }, !!f.due)}{O.STAGES.map((s) => (here.by[s] > 0 || f.stage === s) && chip(t(`or_${s}`), here.by[s], { stage: s }, f.stage === s))}</nav>
        <form class="inline orfind" method="get" action="/admin/outreach"><input type="hidden" name="city" value={f.city} />{f.stage && <input type="hidden" name="stage" value={f.stage} />}{f.due && <input type="hidden" name="due" value="1" />}<label class="wide">{t('or_find')}<input type="search" name="q" maxlength={60} value={f.q} /></label><label>{t('or_tier')}<select name="tier"><Opts list={[['', t('or_any')], ['A', t('or_A')], ['B', t('or_B')], ['C', t('or_C')]]} on={f.tier ?? ''} /></select></label><label class="check"><input type="checkbox" name="named" value="1" checked={f.named} />{t('or_named')}</label><button class="btn quiet">{t('or_go')}</button></form></section>
      {list.length ? <section class="panel srows orlist">{list.map((r) => <Venue x={x} r={r} log={steps.get(r.id) ?? []} now={now} back={here_} open={r.id === open} />)}</section> : <p class="panel soft">{t('or_nobody')}</p>}
      {found > list.length && <p><a class="btn quiet" data-soft href={back(f, { most: String(most + PAGE) })}>{t('or_more', { n: Math.min(PAGE, found - list.length) })}</a></p>}
      <Add x={x} at={f.city} /></C.Page>)
  })
  const Venue = ({ x, r, log, now, back, open }: { x: C.Ctx; r: O.Contact; log: O.Step[]; now: string; back: string; open: boolean }) => {
    const { t } = x, k = r.facts, late = !!r.next_on && r.next_on <= now, web = (u: string, l: string) => u ? <a href={u} target="_blank" rel="noopener noreferrer">{l}</a> : null
    return <Row id={`c${r.id}`} open={open} face={<span class="sname"><b><bdi>{k.name}</bdi></b><small>{k.who ? <><bdi>{k.who}</bdi>{k.role && <>{x.comma}<bdi>{k.role}</bdi></>}</> : t('or_who0')}</small></span>}
      facts={[[t('or_stage'), <span class={TONE[r.on_site ? 'joined' : r.stage]}>{t(`or_${r.on_site ? 'joined' : r.stage}`)}</span>], [t('or_next'), r.next_on ? <span class={late ? 'bad' : ''}>{day(x, r.next_on)}</span> : r.stage === 'new' ? cfg.tryUrl && O.greets(r) ? t('he_first') : t('or_first', { h: t(`or_${k.how}`) }) : t('or_noday')]]}>
      <div class="stack tight"><p>{[k.area, k.sports.map((s) => C.sportName(t, s)).join(x.comma), t(`or_${r.tier}`)].filter(Boolean).join(' · ')}</p>{r.on_site && <p class="ok">{t('or_site')}</p>}{k.who && k.conf && <p class="soft">{t(`or_${k.conf}`)}</p>}</div>
      {k.phones.length ? <ul class="orphones">{k.phones.map((p) => <li><bdi dir="ltr" class="num">{p}</bdi><a class="btn quiet sm say" href={`tel:${p}`}><C.Icon name="phone" />{t('call')}</a>{/^\+(9627|9665|9715)/.test(p) && <a class="btn quiet sm say" href={`https://wa.me/${p.slice(1)}`} target="_blank" rel="noopener noreferrer"><C.Icon name="chat" />{t('whatsapp')}</a>}</li>)}</ul> : <p class="soft">{t('or_nophone')}</p>}
      <p class="row orlinks">{k.email && <a href={`mailto:${k.email}`}>{k.email}</a>}{web(k.plink, t('or_prof'))}{web(k.ig, 'Instagram')}{web(k.fb, 'Facebook')}{web(k.web, t('or_web'))}{web(k.map, t('or_map'))}{k.src !== k.plink && web(k.src, t('or_src'))}</p>
      {k.sites.length > 0 && <p class="soft"><bdi>{t('or_also', { l: k.sites.map((s) => s.name).join(x.comma) })}</bdi></p>}{(k.pnote || k.note) && <p class="soft" dir="auto">{[k.pnote, k.note].filter(Boolean).join(' ')}</p>}
      <Hello x={x} r={r} back={back} />
      <form class="f" method="post" action={`/admin/outreach/${r.id}`}><input type="hidden" name="back" value={back} /><C.Radios name="stage" legend={t('or_stage')} value={r.stage} options={O.STAGES.map((s) => [s, t(`or_${s}`)])} />
        <label>{t('or_what')}<textarea name="note" rows={2} maxlength={2000} dir="auto" placeholder={t('or_what_s')}></textarea></label><label class="half">{t('or_when')}<input type="date" name="next_on" value={r.next_on ?? ''} /></label><div class="row"><button class="btn">{t('save')}</button></div></form>
      {log.length > 0 && <div class="stack"><h3>{t('or_log')}</h3><ul class="list">{log.map((s) => <li><div><p><b>{t(`or_${s.stage}`)}</b> <span class="soft">{day(x, s.at)}</span></p>{s.note && <p dir="auto" class="note-text">{s.note}</p>}</div></li>)}</ul></div>}
      <details><summary>{t('or_rm')}</summary><div class="f-more"><p class="soft">{t('or_rm_s')}</p><C.Post to={`/admin/outreach/${r.id}/remove`} fields={{ back }} cls="bad sm" label={t('or_rm')} /></div></details></Row>
  }
  /** The first message to a venue. Nothing here sends it: it opens in the admin's own mail or WhatsApp. */
  const Hello = ({ x, r, back }: { x: C.Ctx; r: O.Contact; back: string }) => {
    const { t } = x, k = r.facts, asked = new URLSearchParams(x.path.split('?')[1]), here = asked.get('open') === String(r.id), lang = here && asked.get('hello') === 'en' ? 'en' : 'ar'
    if (r.on_site || !['new', 'no_answer'].includes(r.stage) || r.hellos >= O.HELLO_MOST) return null
    if (!O.greets(r)) return <p class="soft">{t('he_wait')}</p>
    if (!cfg.tryUrl) return <p class="soft">{t('he_nolink')}</p>
    // Only a name we are sure of, and only in the letters of the message.
    const latin = /^[\u0000-\u024f’]+$/.test(k.who), who = k.conf === 'High' && latin === (lang === 'en') ? k.who : '', me = x.user!.name
    const m = hello(lang, { venue: lang === 'ar' ? k.ar || k.name : k.name, who, from: me, link: cfg.tryUrl, again: r.hellos > 0 }), mobile = k.phones.filter((p) => /^\+9627/.test(p)), other = lang === 'ar' ? 'en' : 'ar', q = new URLSearchParams(back.split('?')[1]); q.set('open', String(r.id)); q.set('hello', other)
    const hidden = (by: string) => <><input type="hidden" name="back" value={back} /><input type="hidden" name="by" value={by} /></>
    return <details open={here && asked.has('hello')}><summary>{t(r.hellos ? 'he_again' : 'he_open')}</summary><div class="stack f-more"><p><a href={`/admin/outreach?${q}#c${r.id}`}>{t(`he_${other}`)}</a></p>
      {k.email && <form class="f" method="post" action={`/admin/outreach/${r.id}/hello`} data-mail>{hidden('email')}<label>{t('he_mail')}<input type="email" name="email" dir="ltr" value={k.email} maxlength={120} required /></label><label>{t('wk_subject')}<input name="subject" value={m.subject} dir="auto" lang={lang} /></label>
        <label>{t('wk_text')}<textarea name="body" rows={18} maxlength={1800} dir="auto" lang={lang}>{m.body}</textarea></label><div class="row"><a class="btn" data-mailto href={`mailto:${k.email}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body.replaceAll('\n', '\r\n'))}`}>{t('wk_open')}</a><button class="btn quiet">{t('he_sent')}</button></div></form>}
      {(mobile.length > 0 || k.ig || !k.email) && <form class="f" method="post" action={`/admin/outreach/${r.id}/hello`}>{hidden('chat')}<div class="stack tight"><label for={`h${r.id}`}>{t('he_short')}</label><div class="stack" data-copy><textarea id={`h${r.id}`} name="body" rows={6} readonly dir="auto" lang={lang}>{m.short}</textarea><button type="button" class="btn quiet sm js selfstart" hidden data-done={t('bl_copied')}>{t('wk_copy')}</button></div><p class="soft">{t('he_short_s')}</p></div>
        <div class="row">{mobile[0] && <a class="btn say" href={`https://wa.me/${mobile[0].slice(1)}?text=${encodeURIComponent(m.short)}`} target="_blank" rel="noopener noreferrer"><C.Icon name="chat" />{t('he_wa')}</a>}{k.ig && <a class="btn quiet" href={k.ig} target="_blank" rel="noopener noreferrer">{t('he_ig')}</a>}<button class="btn quiet">{t('he_sent')}</button></div></form>}</div></details>
  }
  const Add = ({ x, at }: { x: C.Ctx; at: string }) => { const { t } = x; return <details class="panel"><summary>{t('or_add')}</summary><form class="f f-more" method="post" action="/admin/outreach"><div class="cols"><label>{t('or_vname')}<input name="name" minlength={2} maxlength={160} required /></label><label>{t('or_city')}<select name="city"><Opts list={['amman', 'riyadh', 'jeddah', 'dammam', 'dubai', 'abu-dhabi'].map((k) => [k, city(t, k)] as const)} on={at} /></select></label><label>{t('phone')}<input name="phone" type="tel" dir="ltr" maxlength={40} /></label><label>{t('or_person')}<input name="who" maxlength={120} /></label></div><button class="btn">{t('or_add')}</button></form></details> }
  /** Only ever back to this list. */
  const listed = (s?: string) => (/^\/admin\/outreach\?[^\s#\\]*$/.test(s ?? '') ? s! : '/admin/outreach')
  app.post('/admin/outreach', async (c) => { const user = boss(c), f = await form(c), n = await O.add(db, user, { city: f.city, name: f.name, phone: f.phone, who: f.who }); return go(c, `/admin/outreach?city=${encodeURIComponent(f.city ?? '')}&open=${n}#c${n}`, 'or_added') })
  app.post('/admin/outreach/:id', async (c) => { const user = boss(c), f = await form(c), n = id(c); await O.step(db, user, n, { stage: f.stage, note: f.note, next_on: f.next_on }); return go(c, `${listed(f.back)}#c${n}`, 'or_saved') })
  app.post('/admin/outreach/:id/hello', async (c) => { const user = boss(c), x = c.get('x'), f = await form(c), n = id(c), mail = f.by === 'email'; const d = await O.greeted(db, user, n, { note: x.t(mail ? 'he_log_email' : 'he_log_chat'), body: f.body, email: mail ? f.email : '' }); return go(c, `${listed(f.back)}#c${n}`, 'he_done', { d: day(x, d) }) })
  app.post('/admin/outreach/:id/remove', async (c) => { const user = boss(c), f = await form(c); await O.remove(db, user, id(c)); return go(c, listed(f.back), 'or_gone') })

  // ---- People ----
  app.get('/admin/people', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, q = c.req.query('q') ?? '', group = A.PEOPLE.find((g) => g === c.req.query('show')) ?? 'all', list = await A.people(db, user, q, group), links = await A.openInvites(db, user), all = list[0]?.of_all ?? 0
    const url = (g: string) => `/admin/people?${new URLSearchParams({ ...(g === 'all' ? {} : { show: g }), ...(q ? { q } : {}) })}`
    return c.html(<C.Page x={x} title={t('people')} admin="people"><h1>{t('people')}</h1>
      <section class="panel stack"><h2>{t('pp_inv')}</h2><p class="soft">{t('pp_inv_s')}</p><form class="inline" method="post" action="/admin/invites"><label>{t('invite_for')}<input name="label" maxlength={60} required /></label><button class="btn">{t('new_invite')}</button></form>
        {links.length > 0 && <div class="stack tight"><h3>{t('pp_wait')}</h3><ul class="list">{links.map((i) => <li><span><b dir="auto">{i.label}</b> <span class="soft">{t('pp_until', { d: day(x, i.expires_at) })}</span></span><C.Post to={`/admin/invites/${i.id}/stop`} label={t('pp_stop')} /></li>)}</ul></div>}</section>
      <section class="stack"><nav class="chips wraps">{A.PEOPLE.filter((g) => g !== 'tester' || x.comments).map((g) => <a href={url(g)} aria-current={g === group ? 'true' : undefined}>{t(`pp_${g}`)}</a>)}</nav>
        <form class="inline" method="get">{group !== 'all' && <input type="hidden" name="show" value={group} />}<label>{t('people_find')}<input name="q" type="search" maxlength={60} value={q} /></label><button class="btn quiet">{t('people_go')}</button></form></section>
      {list.length ? <section class="panel srows">{list.map((p) => <Row id={`p${p.id}`} face={<span class="sname"><b><bdi>{p.name || t('pp_unnamed')}</bdi></b><small>{p.is_admin ? t('people_admin') : p.tester ? t('pp_one_t') : p.venues ?? t('pp_one')}</small></span>}
        facts={[[t('pp_seen'), p.seen ? day(x, p.seen) : t('pp_never')], [t('pp_since'), day(x, p.created_at)]]}>
        <Facts tall items={[[t('phone'), <><bdi dir="ltr">{p.phone}</bdi>{!p.checked && <> <span class="wait">{t('unchecked')}</span></>}</>], [t('pp_devices'), p.devices ? t(p.devices === 1 ? 'pp_dev_1' : 'pp_dev_n', { n: p.devices }) : t('pp_none')], [t('pp_books'), p.bookings], ...(p.venues ? [[t('pp_venue'), p.venues] as [string, Child]] : [])]} />
        <div class="row"><C.Post to={`/admin/people/${p.id}/link`} label={t('people_link')} />{p.id !== user.id && <C.Post to={`/admin/people/${p.id}/sign-out`} label={t('people_out')} cls="bad sm" />}</div></Row>)}</section> : <p class="panel soft">{t('people_none')}</p>}
      {all > list.length && <p class="soft">{t('pp_more', { n: list.length, m: all })}</p>}</C.Page>)
  })
  app.post('/admin/people/:id/link', async (c) => {
    const user = boss(c), x = c.get('x'), p = await U.userById(db, id(c))
    if (!p) throw new AppError('err_not_found', 404)
    const link = `${cfg.baseUrl}/join/${await A.createInvite(db, 'device', { by: user, userId: p.id })}`
    c.header('cache-control', 'no-store')
    return c.html(<C.Page x={x} title={x.t('people_link')} narrow admin="people"><h1>{x.t('people_link')}</h1><div class="panel stack"><p>{x.t(p.id === user.id ? 'other_device_text' : 'people_link_text', { n: p.name })}</p><Copy x={x} link={link} /><a href="/admin/people">{x.t('back')}</a></div></C.Page>)
  })
  const Copy = ({ x, link }: { x: C.Ctx; link: string }) => <div class="copy" data-copy><input readonly dir="ltr" aria-label={x.t('link')} value={link} /><button type="button" class="btn js" hidden data-done={x.t('bl_copied')}>{x.t('bl_copy')}</button></div>
  app.post('/admin/people/:id/sign-out', async (c) => { await A.signOutPerson(db, me(c), id(c)); return go(c, '/admin/people', 'people_out_done') })
  app.post('/admin/invites', async (c) => {
    const user = boss(c), x = c.get('x'), label = (await form(c)).label ?? ''
    const link = `${cfg.baseUrl}/join/${await A.createInvite(db, 'new', { by: user, label, dial: x.city.dial })}`
    c.header('cache-control', 'no-store')
    return c.html(<C.Page x={x} title={x.t('invites')} narrow admin="people"><h1>{x.t('invites')}</h1><div class="panel stack"><p>{x.t('invite_ready', { n: label })}</p><Copy x={x} link={link} /><a href="/admin/people">{x.t('back')}</a></div></C.Page>)
  })
  app.post('/admin/invites/:id/stop', async (c) => { await A.stopInvite(db, boss(c), id(c)); return go(c, '/admin/people', 'pp_stopped') })

  // ---- Weekly emails ----
  /** Venues whose last week is over and whose email has not gone out. One without bookings has nothing to say. */
  async function unsent(user: ReturnType<typeof me>) {
    let n = 0
    for (const v of await W.readers(db, user, false)) { if (v.off) continue; const from = W.lastWeek(v.tz, weekStart(v.country)); if (!(await W.sent(db, from)).some((s) => s.venue_id === v.id) && (await W.week(db, user, v, from)).games) n++ }
    return n
  }
  app.get('/admin/weekly', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, real = await R.real(db), list = await W.readers(db, user, !real && cfg.samples), ago = Math.min(12, Math.max(0, Math.floor(Number(c.req.query('ago'))) || 0)), open = c.req.query('open')
    const rows = await Promise.all(list.map(async (v) => { const from = addDays(W.lastWeek(v.tz, weekStart(v.country)), -7 * ago); return { v, w: await W.week(db, user, v, from), sent: (await W.sent(db, from)).find((s) => s.venue_id === v.id) } })), first = rows[0]?.w ?? { from: addDays(W.lastWeek(TZ, 0), -7 * ago), to: addDays(W.lastWeek(TZ, 0), 6 - 7 * ago) }
    const at = (n: number) => `/admin/weekly${n ? `?ago=${n}` : ''}`
    return c.html(<C.Page x={x} title={t('ad_mail')} admin="weekly"><div class="stack"><div class="row between"><h1>{t('wk_title', { s: weekSpan(first.from, first.to, x.lang) })}</h1><nav class="chips">{ago < 12 && <a href={at(ago + 1)}>{t('wk_prev')}</a>}{ago > 0 && <a href={at(ago - 1)}>{t('wk_next')}</a>}</nav></div><p class="soft">{t('wk_s')}</p>{!real && list.length > 0 && <p class="note">{t('wk_samples')}</p>}</div>
      {rows.length ? <section class="panel srows">{rows.map(({ v, w, sent }) => <Row id={v.slug} open={open === v.slug} face={<span class="sname"><b>{C.venueName(x, v)}</b>{v.owner && <small><bdi>{v.owner}</bdi></small>}</span>}
        facts={[[t('wk_f_games'), w.games], [t('wk_f_money'), C.money(x.lang, w.money, v.currency)], [t('wk_f_state'), v.off ? t('wk_off') : sent ? <span class="ok">{t('wk_done', { d: day(x, sent.at) })}</span> : <span class="wait">{t('wk_todo')}</span>]]}>
        {v.off ? <C.Post to={`/admin/weekly/${v.slug}/off`} fields={{ off: 0, ago }} label={t('wk_start')} /> : sent ? <><p>{t('wk_as', { e: sent.email })}</p><p class="note-text" dir="auto">{sent.body}</p><C.Post to={`/admin/weekly/${v.slug}/unsend`} fields={{ week: w.from, ago }} label={t('wk_unsend')} /></>
          : <Mail x={x} v={v} w={w} from={user.name} ago={ago} />}</Row>)}</section> : <p class="panel soft">{t('wk_none')}</p>}</C.Page>)
  })
  const Mail = ({ x, v, w, from, ago }: { x: C.Ctx; v: Awaited<ReturnType<typeof W.readers>>[number]; w: W.Week; from: string; ago: number }) => {
    const { t } = x, lang = v.lang === 'ar' ? 'ar' : 'en', { subject, body } = mailText(lang, v, w, from, cfg.baseUrl), to = v.email
    return <><form class="f" method="post" action={`/admin/weekly/${v.slug}`} data-mail><input type="hidden" name="week" value={w.from} /><input type="hidden" name="ago" value={ago} /><input type="hidden" name="lang" value={lang} />
      <label>{t('wk_to')}<input type="email" name="email" dir="ltr" value={to} maxlength={160} required /></label>{!to && <p class="soft">{v.hint ? t('wk_hint', { e: v.hint }) : t('wk_nohint')}</p>}
      <label>{t('wk_subject')}<input name="subject" value={subject} dir="auto" /></label>
      <div class="stack tight"><label for={`b-${v.slug}`}>{t('wk_text')}</label><div class="stack" data-copy><textarea id={`b-${v.slug}`} name="body" rows={21} maxlength={8000} dir="auto" lang={lang}>{body}</textarea><button type="button" class="btn quiet sm js selfstart" hidden data-done={t('bl_copied')}>{t('wk_copy')}</button></div></div>
      <div class="row"><a class="btn" data-mailto href={`mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replaceAll('\n', '\r\n'))}`}>{t('wk_open')}</a><button class="btn quiet">{t('wk_sent')}</button></div></form>
      <div class="row"><C.Post to={`/admin/weekly/${v.slug}/lang`} fields={{ lang: lang === 'ar' ? 'en' : 'ar', ago }} label={t(lang === 'ar' ? 'wk_lang_en' : 'wk_lang_ar')} /><C.Post to={`/admin/weekly/${v.slug}/off`} fields={{ off: 1, ago }} label={t('wk_stop')} /></div></>
  }
  const weeks = (f: Record<string, string>, open?: string) => { const q = new URLSearchParams({ ...(Number(f.ago) > 0 ? { ago: String(Number(f.ago)) } : {}), ...(open ? { open } : {}) }); return `/admin/weekly${q.size ? `?${q}` : ''}${open ? `#${open}` : ''}` }
  const slug = (c: Ctx) => c.req.param('slug')!
  app.post('/admin/weekly/:slug', async (c) => { const user = boss(c), f = await form(c); await W.markSent(db, user, slug(c), { week: f.week, email: f.email, body: `${f.subject}\n\n${f.body}`, lang: f.lang }); return go(c, weeks(f), 'wk_sent_ok') })
  app.post('/admin/weekly/:slug/unsend', async (c) => { const user = boss(c), f = await form(c); await W.unsend(db, user, slug(c), f.week ?? ''); return go(c, weeks(f, slug(c)), 'saved') })
  app.post('/admin/weekly/:slug/lang', async (c) => { const user = boss(c), f = await form(c); await W.setReader(db, user, slug(c), { lang: f.lang }); return go(c, weeks(f, slug(c))) })
  app.post('/admin/weekly/:slug/off', async (c) => { const user = boss(c), f = await form(c); await W.setReader(db, user, slug(c), { off: f.off === '1' }); return go(c, weeks(f), 'saved') })

  // ---- Stats ----
  app.get('/admin/stats', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, days = [7, 30, 90].find((n) => String(n) === c.req.query('days')) ?? 30, s = await S.stats(db, days), all = s.funnel.new_people, top = Math.max(1, ...s.days.map((d) => d.n)), r = await R.running(db, user, days, !(await R.real(db)) && cfg.samples), made = r.made.online + r.made.venue + r.made.assistant
    const label = (k: S.Stats['counts'][number]) => { const key = `${k.kind === 'page' ? 'pg' : 'ev'}_${k.name}`; return hasKey(key) ? t(key) : k.name.replaceAll('_', ' ') }
    const part = (kind: S.Kind, title: string) => { const list = s.counts.filter((k) => k.kind === kind); return <section class="panel stack"><h2>{t(title)}</h2>{list.length ? <ul class="list small">{list.map((k) => <li><span>{label(k)}{k.reason && <span class="soft"><br />{hasKey(k.reason) ? t(k.reason) : k.reason}</span>}</span><span class="num"><b>{k.n}</b>{k.people > 0 && <span class="soft"> {t('st_people', { n: k.people })}</span>}</span></li>)}</ul> : <p class="soft">{t('st_none')}</p>}</section> }
    const goal = (title: string, big: string | number, note: string) => <div class="goal"><h3>{t(title)}</h3><p class="big num">{big}</p><p class="soft small">{t(note)}</p></div>, of = (have: number, n: number) => (n ? t('st_of', { n: have, m: n }) : '–')
    const Bars = ({ list }: { list: [string, number][] }) => { const sum = Math.max(1, ...list.map((l) => l[1])); return <ul class="list steps">{list.map(([name, n]) => <li><span>{name}</span><C.Bar value={n / sum} label={name} /><b class="num">{n}</b></li>)}</ul> }
    return c.html(<C.Page x={x} title={t('st_title')} admin="stats"><div class="stack"><div class="row between"><h1>{t('st_title')}</h1><nav class="chips">{[7, 30, 90].map((n) => <a href={`/admin/stats?days=${n}`} aria-current={n === days ? 'true' : undefined}>{t(n === 7 ? 'st_week' : 'st_days', { n })}</a>)}</nav></div>{r.samples && r.joined > 0 && <p class="note">{t('ad_samples')}</p>}</div>
      <section class="two even">{goal('st_goal_v', of(r.taking, 10), 'st_goal_v_s')}{goal('st_goal_m', of(r.played, 300), 'st_goal_m_s')}</section>
      <section class="two"><div class="panel stack"><div class="stack tight"><h2>{t('st_made', { n: made, d: days })}</h2>{r.before > 0 && <p class="soft">{t('st_made_was', { n: r.before, d: days })}</p>}</div><Bars list={[[t('st_c_online'), r.made.online], [t('st_c_venue'), r.made.venue], [t('st_c_assistant'), r.made.assistant]]} />{r.channels.length > 0 && <><h3>{t('st_from')}</h3><Bars list={r.channels.map((k) => [t(`ch_${k.channel}`), k.n])} /></>}</div>
        <div class="panel stack adweeks"><h2>{t('st_weeks')}</h2><Weeks x={x} weeks={r.weeks} /></div></section>
      <section class="panel stack"><h2>{t('st_venues')}</h2>{r.venues.length ? <ul class="list advenues">{r.venues.map((v) => <li><b class="vn">{C.venueName(x, v)}{!v.live && <small class="wait">{t('st_v_off')}</small>}</b><Facts items={[[t('st_book'), <>{v.now}{v.before > 0 && <span class="soft"> {t('st_v_was', { n: v.before })}</span>}</>], [t('st_v_online'), v.online], [t('st_v_seen'), v.seen ? day(x, v.seen) : t('pp_never')]]} /></li>)}</ul> : <p class="soft">{t('st_v_none')}</p>}</section>
      <div class="stack tight"><h2>{t('st_use')}</h2><p class="soft">{t('st_who')}</p></div>
      <section class="panel stack"><h2>{t('st_daily')}</h2><div class="daily" role="img" aria-label={t('st_daily_l', { n: s.days.at(-1)!.n, m: top })}>{s.days.map((d) => <i style={`height:${Math.max(2, (d.n / top) * 100)}%`} class={d.n ? '' : 'none'} title={`${d.day}: ${d.n}`}></i>)}</div><div class="row between soft small"><span>{C.fmtDay(new Date(s.days[0]!.day), x.lang, 'UTC')}</span><span>{t('st_most', { n: s.days.some((d) => d.n) ? top : 0 })}</span><span>{C.fmtDay(new Date(s.days.at(-1)!.day), x.lang, 'UTC')}</span></div></section>
      <div class="two">{part('action', 'st_actions')}{part('page', 'st_pages')}</div><div class="two">{part('problem', 'st_problems')}{part('assistant', 'st_assistant')}</div>
      {x.players && <><h2>{t('st_players')}</h2><section class="two">{goal('st_fast', of(s.fast, all), 'st_fast_goal')}{goal('st_back', of(s.back_full_week, s.full_week), 'st_back_goal')}</section>
        <section class="panel stack"><h2>{t('st_funnel')}</h2><ul class="list steps">{Object.entries(s.funnel).map(([k, n]) => <li><span>{t('st_' + k)}</span><C.Bar value={all ? n / all : 0} label={t('st_' + k)} /><b class="num">{n}</b></li>)}</ul>{s.minutes !== null && <p class="soft">{t('st_minutes', { n: Math.max(1, Math.ceil(s.minutes)) })}</p>}</section></>}
    </C.Page>)
  })

  // ---- Costs ----
  app.get('/admin/costs', async (c) => {
    const user = boss(c), x = c.get('x'), { t } = x, k = await K.costs(db, user), usd = (n: number) => C.money(x.lang, Math.round(n), 'USD'), cash = (n: number, cur: string) => C.money(x.lang, n, cur), now = today(TZ), jod = (n: number) => cash(Math.round(K.fils(n) / 10) * 10, 'JOD')
    const kinds = K.KINDS.map((n) => [n, t(`cst_k_${n}`)] as const), curs = K.CURRENCIES.map((n) => [n, n] as const), kept = [...Map.groupBy(k.paid, (p) => p.category)].map(([n, l]) => [n, l.reduce((a, p) => a + K.cents(p.amount_minor, p.currency), 0)] as const).sort((a, b) => b[1] - a[1])
    const Pay = ({ s }: { s?: K.Subscription }) => <form class="f f-more" method="post" action="/admin/costs/paid">{s ? <><input type="hidden" name="what" value={s.what} /><input type="hidden" name="subscription" value={s.id} /><input type="hidden" name="category" value={s.category} /><input type="hidden" name="currency" value={s.currency} /></> : null}
      <div class="cols">{!s && <label>{t('cst_what')}<input name="what" maxlength={120} required /></label>}<label>{t('cst_amount')}{s && ` (${s.currency})`}<input name="amount" inputmode="decimal" dir="ltr" value={s?.price_minor ? major(s.price_minor, s.currency) : ''} required /></label>{!s && <label>{t('cst_cur')}<select name="currency"><Opts list={curs} /></select></label>}<label>{t('cst_on')}<input type="date" name="paid_on" max={now} value={s?.due ?? now} required /></label>{!s && <><label>{t('cst_kind')}<select name="category"><Opts list={kinds} /></select></label><label>{t('cst_sub')}<select name="subscription"><Opts list={[['', t('cst_nosub')], ...k.subs.map((s) => [String(s.id), s.what] as const)]} /></select></label><label>{t('cst_note')}<input name="note" maxlength={400} dir="auto" /></label></>}</div>
      <label class="check"><input type="checkbox" name="checked" value="1" />{t('cst_isbill')}</label><button class="btn">{t(s ? 'cst_write' : 'cst_add_paid')}</button></form>
    const Sub = ({ s }: { s?: K.Subscription }) => <form class="f f-more" method="post" action={`/admin/costs/subs${s ? `/${s.id}` : ''}`}><div class="cols"><label class="wide">{t('cst_what')}<input name="what" maxlength={120} value={s?.what} required /></label><label>{t('cst_price')}<input name="price" inputmode="decimal" dir="ltr" value={s && s.price_minor !== null ? major(s.price_minor, s.currency) : ''} /></label><label>{t('cst_cur')}<select name="currency"><Opts list={curs} on={s?.currency} /></select></label><label>{t('cst_every')}<select name="every"><Opts list={[['month', t('cst_each_month')], ['year', t('cst_each_year')]]} on={s?.every} /></select></label><label>{t('cst_status')}<select name="status"><Opts list={K.STATUSES.map((n) => [n, t(`cst_${n}`)] as const)} on={s?.status} /></select></label><label>{t('cst_since')}<input type="date" name="started_on" value={s?.started_on ?? ''} /></label><label>{t('cst_kind')}<select name="category"><Opts list={kinds} on={s?.category} /></select></label></div><label>{t('cst_note')}<input name="note" maxlength={400} dir="auto" value={s?.note} /></label><button class="btn">{t(s ? 'save' : 'cst_add_sub')}</button></form>
    const price = (s: K.Subscription) => s.price_minor === null ? t('cst_noprice') : t(s.every === 'year' ? 'cst_a_year' : 'cst_a_month', { p: cash(s.price_minor, s.currency) }), Gone = ({ what, n }: { what: string; n: number }) => <C.Post to={`/admin/costs/${what}/${n}/remove`} label={t('cst_rm')} />
    return c.html(<C.Page x={x} title={t('ad_costs')} admin="costs"><div class="stack"><h1>{t('cst_title', { p: usd(k.spent) })}</h1><p class="soft">{t('cst_jod', { p: jod(k.spent) })}</p><Dev x={x} /><p><a href="/admin/messages">{t('mg_h')}</a></p></div>
      {k.due.length > 0 && <section class="panel needbox"><h2>{t('ad_bill')}</h2>{k.due.map((s) => <div class="nd"><h3>{t('cst_due', { w: s.what, d: day(x, s.due!) })}</h3><p class="soft">{t('cst_due_s')}</p><Pay s={s} /></div>)}</section>}
      <dl class="figures num three-up"><div><dt>{t('cst_month')}</dt><dd>{usd(k.month)}</dd></div><div><dt>{t('cst_monthly')}</dt><dd>{usd(k.monthly)}{k.unpriced > 0 && <small class="wait">{t('cst_unpriced', { n: k.unpriced })}</small>}</dd></div><div><dt>{t('cst_checked')}</dt><dd>{usd(k.checked)}<small class="soft">{t('ad_of', { n: usd(k.spent) })}</small></dd></div></dl>
      <Box id="subs" title={t('cst_subs')} text={t('cst_subs_s')}>{k.subs.map((s) => <Row id={`s${s.id}`} face={<span class="sname"><b>{s.what}</b><small>{price(s)}</small></span>} facts={[[t('cst_status'), <span class={s.status === 'paying' ? 'ok' : 'soft'}>{t(`cst_${s.status}`)}</span>], [t('cst_kind'), t(`cst_k_${s.category}`)]]}>{s.note && <p class="soft" dir="auto">{s.note}</p>}<Sub s={s} /><Gone what="subs" n={s.id} /></Row>)}<Row id="s-new" icon="plus" name={t('cst_add_sub')} add><Sub /></Row></Box>
      <Box id="paid" title={t('cst_paid')} text={t('cst_paid_s')}>{k.paid.map((p) => <Row id={`p${p.id}`} face={<span class="sname"><b>{p.what}</b><small>{day(x, p.paid_on)}</small></span>} facts={[[t('cst_amount'), cash(p.amount_minor, p.currency)], [t('cst_kind'), t(`cst_k_${p.category}`)], [t('cst_status'), <span class={p.checked ? 'ok' : 'wait'}>{t(p.checked ? 'cst_real' : 'cst_listed')}</span>]]}>{p.note && <p class="soft" dir="auto">{p.note}</p>}
        {!p.checked && <form class="inline" method="post" action={`/admin/costs/paid/${p.id}`}><label class="half">{t('cst_check')} ({p.currency})<input name="amount" inputmode="decimal" dir="ltr" value={major(p.amount_minor, p.currency)} required /></label><button class="btn">{t('cst_check_go')}</button></form>}<Gone what="paid" n={p.id} /></Row>)}<Row id="p-new" icon="plus" name={t('cst_add_paid')} add><Pay /></Row></Box>
      {kept.length > 1 && <section class="panel stack"><h2>{t('cst_kinds')}</h2><ul class="list steps">{kept.map(([n, v]) => <li><span>{t(`cst_k_${n}`)}</span><C.Bar value={v / kept[0]![1]} label={t(`cst_k_${n}`)} /><b class="num">{usd(v)}</b></li>)}</ul></section>}
      <Box id="plan" title={t('cst_plan')} text={t('cst_plan_s', { p: usd(k.coming), n: k.open })}>{k.planned.map((p) => <Row id={`e${p.id}`} face={<span class="sname"><b>{p.what}</b><small>{p.amount_minor === null ? t('cst_noprice') : <>{t('cst_est')} <bdi>{cash(p.amount_minor, p.currency)}</bdi></>}</small></span>} facts={[[t('cst_by'), p.needed_by ? day(x, p.needed_by) : t('or_noday')]]}>{p.note && <p class="soft" dir="auto">{p.note}</p>}<Gone what="planned" n={p.id} /></Row>)}
        <Row id="e-new" icon="plus" name={t('cst_add_plan')} add><form class="f f-more" method="post" action="/admin/costs/planned"><div class="cols"><label>{t('cst_what')}<input name="what" maxlength={120} required /></label><label>{t('cst_est')}<input name="amount" inputmode="decimal" dir="ltr" /></label><label>{t('cst_cur')}<select name="currency"><Opts list={curs} /></select></label><label>{t('cst_by')}<input type="date" name="needed_by" /></label></div><label>{t('cst_note')}<input name="note" maxlength={400} dir="auto" /></label><button class="btn">{t('cst_add_plan')}</button></form></Row></Box></C.Page>)
  })
  const fields = async (c: Ctx, keys: string[]) => { const f = await form(c); return Object.fromEntries(keys.map((n) => [n, f[n]])) }
  app.post('/admin/costs/paid', async (c) => { const user = boss(c); await K.savePayment(db, user, await fields(c, ['what', 'amount', 'currency', 'paid_on', 'category', 'note', 'checked', 'subscription'])); return go(c, '/admin/costs', 'saved') })
  app.post('/admin/costs/paid/:id', async (c) => { const user = boss(c); await K.checkPayment(db, user, id(c), (await form(c)).amount ?? ''); return go(c, '/admin/costs#paid', 'saved') })
  app.post('/admin/costs/planned', async (c) => { const user = boss(c); await K.savePlanned(db, user, await fields(c, ['what', 'amount', 'currency', 'needed_by', 'note'])); return go(c, '/admin/costs#plan', 'saved') })
  for (const path of ['/admin/costs/subs', '/admin/costs/subs/:id']) app.post(path, async (c) => { const user = boss(c); await K.saveSubscription(db, user, await fields(c, ['what', 'price', 'currency', 'every', 'status', 'started_on', 'category', 'note']), c.req.param('id') ? id(c) : undefined); return go(c, '/admin/costs#subs', 'saved') })
  app.post('/admin/costs/:what/:id/remove', async (c) => { const user = boss(c), what = c.req.param('what')!; await K.removeCost(db, user, what, id(c)); return go(c, `/admin/costs#${what === 'planned' ? 'plan' : what}`, 'cst_gone') })
}

/** The email in the owner's language, as plain text, so it reads the same in every mail app. One tip at most, the most useful one. */
export function mailText(lang: Lang, v: V.Venue & { owner: string | null }, w: W.Week, from: string, base: string) {
  const t = translator(lang), name = (lang === 'ar' && v.name_ar) || v.name_en, s = weekSpan(w.from, w.to, lang), who = (v.owner ?? '').replace(/\s*\(sample\)$/, ''), cash = (n: number) => C.money(lang, n, v.currency).replace(/\u00a0/g, ' ')
  const than = (now: number, was: number, say: (n: number) => string | number) => !was ? '' : ` ${now === was ? t('wm_same') : t(now > was ? 'wm_more' : 'wm_less', { n: say(Math.abs(now - was)) })}`, top = Math.max(...w.days), busy = w.days.indexOf(top)
  const tip = w.ran_out ? t('wm_t_ran', { n: w.ran_out }) : w.owed_n ? t('wm_t_owed', { p: cash(w.owed), n: w.owed_n }) : w.missed > 1 ? t('wm_t_missed', { n: w.missed }) : w.games && !w.online ? t('wm_t_link') : ''
  const lines = [t('wm_games', { n: w.games }) + than(w.games, w.before, (n) => n), t('wm_hours', { n: Math.round(w.minutes / 6) / 10 }), t('wm_online', { n: w.online }), t('wm_money', { p: cash(w.money) }) + than(w.money, w.money_before, cash), ...(w.fresh ? [t('wm_fresh', { n: w.fresh })] : []), ...(top > 1 && w.days.filter((n) => n === top).length === 1 ? [t('wm_busy', { d: dayNames(lang, 'long')[new Date(addDays(w.from, busy)).getUTCDay()]!, n: top })] : []), t('wm_next', { n: w.next })]
  return { subject: t('wm_subject', { v: name, s }), body: [who ? t('wm_hello', { n: who }) : t('wm_hello0'), '', t('wm_intro', { v: name, s }), '', ...lines, ...(tip ? ['', t('wm_tip'), tip] : []), '', t('wm_see', { u: `${base}/manage/${v.slug}` }), '', t('wm_reply'), '', from.replace(/\s*\(sample\)$/, '')].join('\n') }
}
