/** Settings: one page for a venue, where every setting is a row that opens in place, and one for all venues together. */
import { addDays, today, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as E from '../core/einvoice.ts'
import * as G from '../core/open.ts'
import * as M from '../core/managers.ts'
import * as R from '../core/rules.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'
import type { App, Kit } from './app.tsx'
import { AssistantBox, assistantState } from './assistants.tsx'
import { CourtTag, courtColors } from './court.tsx'
import { TaxBox } from './einvoice.tsx'
import { PeriodForm, Periods, openText, span } from './hours.tsx'
import { LinkBox } from './link.tsx'
import { Found, foundNow } from './found.tsx'
import { Facts, Frame } from './manage.tsx'
import { Details, NewVenue } from './owner.tsx'
import { Box, Deposit, Group, Later, People, PeopleAll, Row, Rules, TaxAll, Weekly, confirms, depositNow, ofCourts, rulesNow, settingUrl, taxNow } from './setup.tsx'
import { coaches } from '../core/coaches.ts'
import { Coaches } from './coaches.tsx'
import { items } from '../core/shop.ts'
import { Shop, shopNow } from './shop.tsx'
import { cashiers, deskState, type Cashier } from '../core/desk.ts'
import { DeskSettings, deskValue } from './desk.tsx'
import type { Child } from 'hono/jsx'
import * as C from './ui.tsx'
import { News, newsNow } from './messages.tsx'
import { BookLink, Logo, VenueBar } from './venuebar.tsx'

const Calendars = ({ x, v, courts, base, color }: { x: C.Ctx; v: V.Venue; courts: V.Court[]; base: string; color: (id: number) => string }) => { const { t } = x; return <>
  {courts.length > 0 && <Group icon="desk" title={t('cal_in')}><p class="soft hint">{t('cal_in_text')}</p>{courts.map((c) => <form class="inline" method="post" action={`/manage/${v.slug}/calendar`}><input type="hidden" name="court" value={String(c.id)} /><label><span><CourtTag c={c} color={color(c.id)} />{c.calendar_synced_at && <small class="soft"> {t('synced', { t: C.fmtTime(c.calendar_synced_at, x.lang, v.tz) })}</small>}</span><input name="url" dir="ltr" placeholder="https://…/calendar.ics" value={c.calendar_url ?? ''} /></label><button class="btn quiet">{t('connect')}</button>{c.calendar_error && c.calendar_url && <p class="tag bad wrap-t">{t(c.calendar_error)}</p>}</form>)}</Group>}
  <Group icon="link" title={t('cal_out')}><p class="soft hint">{t('cal_out_text')}</p>{v.feed_token && <input readonly dir="ltr" aria-label={t('link')} value={`${base}/calendar/${v.feed_token}.ics`} />}<div class="row"><C.Post to={`/manage/${v.slug}/feed`} label={t(v.feed_token ? 'new_link' : 'get_link')} />{v.feed_token && <C.Post to={`/manage/${v.slug}/feed`} label={t('turn_off')} cls="bad sm" fields={{ off: 1 }} />}</div></Group></> }


const load = async (db: Db, cfg: Kit['cfg'], x: C.Ctx, user: User, v: V.Venue) => { const people = await V.people(db, user, v.id), [courts, areas, rules, open, asked, stats, tax, assistant] = await Promise.all([V.courts(db, v.id, true), V.areas(db, v.city_id), R.listRules(db, v), G.listOpenHours(db, v.id), M.invites(db, user, v.id), B.linkStats(db, user, v), E.canInvoice(cfg.tax, v) ? E.overview(db, user, v) : undefined, cfg.assistants === false ? undefined : assistantState(db, x, user)])
  return { people, courts, areas, rules, open, asked, stats, tax, assistant, desk: await deskState(db, user, v), cashiers: await cashiers(db, user, v), coaches: await coaches(db, user, v), shop: await items(db, user, v) } }

const Setup = ({ x, v, d, open: on, base, taxLive, taxSoon, real, news }: { /** This site can't send tax invoices yet. */ taxSoon: boolean; /** Booking news on WhatsApp, when this site has it. */ news?: { live: boolean }; /** This is the site customers use, not a trial of it. */ real: boolean; x: C.Ctx; v: V.Venue; d: Awaited<ReturnType<typeof load>>; /** The drawer the address asks for. */ open?: string; base: string; taxLive: boolean }) => {
  const { t } = x, { courts: all, rules, tax } = d, live = v.status === 'live', used = all.filter((c) => c.active), color = courtColors(used, x.mine), at = (id: string) => ({ id, of: v.slug, open: on === id })
  const periods = rules.filter((r) => r.from), next = periods[0], came = d.stats.reduce((n, s) => n + s.n, 0), list = (a: (string | false | null | undefined)[]) => a.filter(Boolean).join(x.comma)
  return <Frame x={x} v={v} on="setup">
    {/* The only place where bookings are turned off. Off says what that means and what comes first. */}
    {live ? <section class="panel onoff" id="live"><div><h2>{t('s_live')}</h2><p class="soft">{t('vs_turn_off')}</p></div><C.Post to={`/manage/${v.slug}/live`} label={t('turn_off')} cls="quiet" fields={{ on: 0 }} /><BookLink x={x} v={v} />{v.lat === null && !x.practice && <a href={settingUrl(v.slug, 'about')}>{t('o_do_spot')}</a>}</section> : <section class="panel onoff" id="live"><div><h2>{t('s_off')}</h2><p class="soft">{t(used.length ? 's_off_text' : 's_need_court')}</p></div>{used.length > 0 ? <C.Post to={`/manage/${v.slug}/live`} label={t('s_turn_on')} cls="go" fields={{ on: 1 }} /> : <a class="btn go" href={settingUrl(v.slug, 'new-court')}>{t('o_do_court')}</a>}</section>}
    <Box id="venue" title={t('s_venue')}>
      {!x.practice && <Row {...at('about')} icon="venues" name={t('s_place')} value={list([v.area && C.areaName(x, v.area), v.phones[0] && `\u2066${v.phones[0]}\u2069`]) || t('cf_none')}>
        <form class="f" method="post" action={`/manage/${v.slug}/details`} enctype="multipart/form-data"><Details x={x} v={v} courts={all} areas={d.areas} /><div class="row"><button class="btn">{t('save')}</button><a class="btn quiet" href={live ? `/b/${v.slug}` : `/venues/${v.slug}`} target="_blank">{t('s_see')}</a></div></form></Row>}
      {used.length > 0 && <Row {...at('period')} icon="late" name={t('hr_periods')} value={next ? `${list([next.name, span(x, next.from!, next.to!)])}${periods.length > 1 ? ` +${periods.length - 1}` : ''}` : t('hr_periods0')}><Periods x={x} v={v} courts={used} rules={rules} base={base} /></Row>}</Box>
    <Box id="bookings" title={t('o_desk')}>
      <Row {...at('rules')} icon="check" name={t('s_rules')} value={t(`ru_c_${confirms(v)}`)}><Rules x={x} list={[v]} /></Row>
      {!x.practice && <><Row {...at('shop')} icon="bag" name={t('sh_title')} value={shopNow(x, d.shop)}><Shop x={x} v={v} list={d.shop} /></Row>
      <Row {...at('link')} icon="link" name={t('nv_link')} value={v.status !== 'live' ? t('s_off') : came ? t('bl_came', { n: came }) : t('nv_link_s')}><LinkBox x={x} v={v} base={base} stats={d.stats} /></Row>
      <Row {...at('found')} icon="globe" name={t('gf_row')} value={foundNow(x, v, used, d.stats)}><Found x={x} v={v} courts={used} base={base} stats={d.stats} real={real} /></Row></>}
      {x.players && <Row {...at('open')} icon="repeat" name={t('open_hours')} value={d.open.length ? t('og_n', { n: d.open.length }) : t('og_0')}><Weekly x={x} v={v} courts={all} list={d.open} color={color} /></Row>}
      {x.practice ? null : !news ? <Later x={x} icon="chat" name={t('wn_name')} /> : <Row {...at('news')} icon="chat" name={t('wn_name')} value={newsNow(x, v)}><News x={x} v={v} people={d.people} live={news.live} /></Row>}
      {!x.practice && <Row {...at('desk')} icon="bell" name={t('dk_name')} value={deskValue(x, d.desk)}><DeskSettings x={x} v={v} base={base} desk={d.desk} phones={d.cashiers.filter((k) => k.seen_at).length} /></Row>}</Box>
    <Box id="money" title={t('o_accounts')}>
      <Row {...at('deposit')} icon="coins" name={t('ru_deposit')} value={depositNow(x, v)}><Deposit x={x} list={[v]} /></Row>
      {!x.practice && <Row {...at('tax')} icon="percent" name={t('tx_row')} value={list([v.tax_percent ? t('tx_in', { n: `${v.tax_percent}%` }) : t('tx_in0'), tax && t(tax.account?.connected ? taxLive ? 'tx_jo_on' : 'tx_jo_try' : 'tx_jo_off')])}><TaxBox x={x} v={v} o={tax} live={taxLive} soon={taxSoon} base={base} /></Row>}</Box>
    {!x.practice && <Box id="access" title={t('s_access')}>
      <Row {...at('people')} icon="me" name={t('v_people')} value={`${d.people.slice(0, 2).map((p) => p.name).join(x.comma)}${d.people.length > 2 ? ` +${d.people.length - 2}` : ''}${d.cashiers.length ? `${x.comma}${t('ca_n', { n: d.cashiers.length })}` : ''}`}><People x={x} v={v} base={base} people={d.people} asked={d.asked} cashiers={d.cashiers} /></Row>
      <Row {...at('coaches')} icon="teams" name={t('co_title')} value={d.coaches.length ? `${d.coaches.slice(0, 3).map((k) => k.name).join(x.comma)}${d.coaches.length > 3 ? ` +${d.coaches.length - 3}` : ''}` : t('co_none')}><Coaches x={x} sports={[...new Set(d.courts.map((k) => k.sport))]} v={v} list={d.coaches} base={base} /></Row>
      <Assistant x={x} s={d.assistant} base={base} at={v.slug} open={on === 'assistant'} />
      <Row {...at('connections')} icon="plug" name={t('s_calendars')} value={list([used.some((c) => c.calendar_url) && t('cal_in'), v.feed_token && t('cal_out')]) || t('cn_off')}><Calendars x={x} v={v} courts={used} base={base} color={color} /></Row></Box>}
  </Frame> }
/** What is set once for every venue. A row says how it is now, or that the venues differ. */
const Shared = ({ x, rows, base, open: on, some, taxSoon }: { taxSoon: boolean; x: C.Ctx; rows: { v: V.Venue; courts: V.Court[]; periods: R.Rule[]; people: { id: number; name: string }[]; asked: M.Invite[]; cashiers: Cashier[]; jo: string }[]; base: string; open?: string; /** Not every venue, but these. */ some?: string }) => {
  const { t } = x, list = rows.map((r) => r.v), first = list[0]!, to = (what: string) => `/manage/settings/${what}${some ? `?venue=${some}` : ''}`, at = (id: string) => ({ id, open: on === id }), ready = rows.filter((r) => r.courts.length), soon = rows.flatMap((r) => r.periods.map((p) => p.name || t('hr_period')))
  /** One answer for all, or each venue with its own. */
  const now = (say: (v: V.Venue) => string) => { const all = rows.map(({ v }) => [C.venueName(x, v), say(v)] as const); return new Set(all.map(([, s]) => s)).size === 1 ? { value: all[0]![1] } : { value: t('s_differ'), each: all } }
  const Each = ({ each }: { each?: (readonly [string, string])[] }) => each ? <Facts items={each.map(([n, s]) => [n, s] as [string, string])} /> : null
  const rules = now((v) => rulesNow(x, v)), dep = now((v) => depositNow(x, v)), tax = now((v) => taxNow(x, v)), rem = now((v) => t(!v.remind_auto ? 'rm_off' : `rm_h${v.remind_hours}`)), auto = rows.every((r) => r.v.remind_auto)
  const who = [...new Set(rows.flatMap((r) => r.people.map((p) => p.name)))]
  return <>
    {!some && <Row {...at('people')} icon="teams" name={t('mg_all')} value={`${who.slice(0, 3).join(x.comma)}${who.length > 3 ? ` +${who.length - 3}` : ''}${rows.some((r) => r.cashiers.length) ? `${x.comma}${t('ca_n', { n: rows.reduce((n, r) => n + r.cashiers.length, 0) })}` : ''}`}><PeopleAll x={x} base={base} rows={rows} /></Row>}
    <Row {...at('rules')} icon="check" name={t('s_rules')} value={rules.value}><Rules x={x} list={list} to={to('rules')} /></Row>
    {ready.length > 0 && <Row {...at('period')} icon="late" name={t('hr_periods')} value={soon.length ? [...new Set(soon)].join(x.comma) : t('hr_periods0')}>{soon.length > 0 && <ul class="list lands">{rows.flatMap(({ v, periods }) => periods.map((p) => <li><span><b>{p.name || t('hr_period')}</b><small class="num">{span(x, p.from!, p.to!)}{x.comma}{C.venueName(x, v)}</small></span><a class="btn quiet sm" href={settingUrl(v.slug, 'period')}>{t('tx_open')}</a></li>))}</ul>}
      <details class="unfold" open={!soon.length}><summary class="btn quiet">{t('hr_period_add')}</summary><PeriodForm x={x} T={today(first.tz)} list={ready} to={to('period')} /></details></Row>}
    <Row {...at('remind')} icon="bell" name={t('rm_title')} value={rem.value}><Each each={rem.each} /><div class="row"><form class="seg" method="post" action={to('remind')}><input type="hidden" name="on" value="1" />{[1, 2].map((n) => <button name="hours" value={n} aria-pressed={auto && rows.every((r) => r.v.remind_hours === n) ? 'true' : 'false'}>{t(`rm_h${n}`)}</button>)}</form><C.Post to={to('remind')} label={t('turn_off')} fields={{ on: 0 }} cls="quiet" /></div></Row>
    <Row {...at('deposit')} icon="coins" name={t('ru_deposit')} value={dep.value}><Deposit x={x} list={list} to={to('deposit')} /></Row>
    <Row {...at('tax')} icon="percent" name={t('tx_row')} value={tax.value}><TaxAll x={x} list={list} to={to('tax')} state={taxSoon ? undefined : (v) => rows.find((r) => r.v.id === v.id)!.jo} /></Row></>
}
const Assistant = ({ x, s, base, at, open }: { x: C.Ctx; /** Left out where assistants can't connect yet. */ s?: Awaited<ReturnType<typeof assistantState>>; base: string; at?: string; open?: boolean }) => !s ? <Later x={x} icon="chat" name={x.t('nv_assist')} /> : <Row id="assistant" of={at} open={open} icon="chat" name={x.t('nv_assist')} value={s.open.length ? x.t(s.open.length === 1 ? 'as_wait1' : 'as_wait', { n: s.open.length }) : s.apps.length ? s.apps.map((a) => a.name).join(x.comma) : x.t('nv_assist0')}><AssistantBox x={x} s={s} base={base} at={at} /></Row>

export function registerSettings(app: App, { db, cfg, me }: Kit) {
  const taxLive = !!cfg.tax?.live, word = (s?: string) => (s && /^[\w-]+$/.test(s) ? s : undefined)
  for (const path of ['/manage/settings', `/manage/${C.SOME}/setup`]) app.get(path, async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, open = word(c.req.query('open')), list = C.someOf(x.mine, c.req.param('some')), some = C.namesOf(x.mine, list)
    if (!x.mine.length) return c.redirect('/manage')
    if (list.length === 1 && ofCourts(open)) return c.redirect(settingUrl(list[0]!.slug, open!))
    // With one venue this is that venue's own page.
    if (list.length === 1) return c.redirect(`/manage/${list[0]!.slug}/setup${open ? `?open=${open}` : ''}`)
    const rows = await Promise.all(list.map(async (m) => { const v = await V.getVenue(db, m.slug), courts = await V.courts(db, v.id), day = today(v.tz), now = (await R.onDates(db, courts, [day])).get(day) ?? []
      const jo = E.canInvoice(cfg.tax, v) ? (await E.overview(db, user, v)).account?.connected ? taxLive ? 'tx_jo_on' : 'tx_jo_try' : 'tx_jo_off' : 'gd_tx_no'
      return { v, courts, jo: t(jo), people: await V.people(db, user, v.id), asked: await M.invites(db, user, v.id), cashiers: await cashiers(db, user, v), periods: (await R.listRules(db, v)).filter((r) => r.from), open: now.filter((k) => k.close_min > k.open_min), missing: [!courts.length && ['s_no_court', 'new-court'], v.lat === null && ['s_no_spot', 'about'], !v.about && ['s_no_about', 'about'], !v.phones[0] && ['s_no_phone', 'about']].filter(Boolean) as [string, string][] } })), s = cfg.assistants === false ? undefined : await assistantState(db, x, user), areas = await V.areas(db, x.city.id)
    return c.html(<C.Page x={x} title={t('setup_s')} venue={{ on: 'setup' }}><h1 class="sr">{t('setup_s')}</h1><VenueBar x={x} on={some} all="/manage/settings" to={(k) => `/manage/${k}/setup`} />
      <Box id="all" title={t('s_all')} text={t('s_all_s')}>{rows.map(({ v, courts, open: up, missing }) => <a class="srow" href={`/manage/${v.slug}/setup`}><span class="sven"><Logo x={x} v={v} /><b>{C.venueName(x, v)}</b></span>
        <Facts items={[[t('vs_label'), v.status === 'live' ? <span class="yes">{t('s_on')}</span> : <span class="no">{t('s_offed')}</span>], [t('courts'), courts.length], [t('s_today'), up.length ? openText(x, Math.min(...up.map((k) => k.open_min)), Math.max(...up.map((k) => k.close_min))) : courts.length ? t('closed') : '–'], [t('s_missing'), missing.length ? <span class="no">{missing.map(([k]) => t(k)).join(x.comma)}</span> : t('s_nothing')]]} /><i class="sgo" aria-hidden="true"><C.Icon name="down" /></i></a>)}
        <Row id="new-venue" add open={open === 'new-venue'} icon="plus" name={t('o_add')} value={t('o_add_text')}><NewVenue x={x} areas={areas} quick /></Row></Box>
      <Box id="shared" title={some ? t('s_some', { n: list.length }) : t('s_shared')} text={t(some ? 's_some_s' : 's_shared_s')}><Shared x={x} rows={rows} base={cfg.baseUrl} open={open} some={some} taxSoon={!cfg.tax} />{!some && <Assistant x={x} s={s} base={cfg.baseUrl} open={open === 'assistant'} />}</Box></C.Page>)
  })
  app.get('/manage/:slug/setup', async (c) => { const user = me(c), v = await V.getVenue(db, c.req.param('slug')), x = c.get('x'), open = word(c.req.query('open')); if (ofCourts(open)) { await V.requireStaff(db, user, v.id); return c.redirect(settingUrl(v.slug, open!)) } return c.html(<Setup x={x} v={v} d={await load(db, cfg, x, user, v)} open={open} base={cfg.baseUrl} taxLive={taxLive} taxSoon={!cfg.tax} real={cfg.env === 'production'} news={cfg.messages} />) })
  // These were pages of their own. What was sent, saved or printed with their address still arrives.
  for (const [old, key] of [['hours', 'hours'], ['map', 'map'], ['link', 'link'], ['invoices', 'tax']] as const) app.get(`/manage/:slug/${old}`, async (c) => { const v = await V.getVenue(db, c.req.param('slug')); await V.requireStaff(db, me(c), v.id); return c.redirect(ofCourts(key) ? settingUrl(v.slug, key) : `/manage/${v.slug}/setup?open=${key}`) })
}
