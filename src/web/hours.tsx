/** When the venue is open: the normal hours, days of the week that differ, and periods such as Ramadan, which can be told to customers. */
import type { Child } from 'hono/jsx'
import { addDays, hhmm, today } from '../core/base.ts'
import { MAX_DAYS } from '../core/bookings.ts'
import * as R from '../core/rules.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'
import type { App, Kit } from './app.tsx'
import { CourtTag } from './court.tsx'
import { Effects, Guide, Sum, type Now } from './guide.tsx'
import { dayNames } from './i18n.ts'
import { bookLink, waLink } from './link.tsx'
import { Facts } from './manage.tsx'
import { Pills } from './pick.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

export const clock = (x: C.Ctx, min: number) => C.fmtTime(new Date(Date.UTC(2026, 0, 1, 0, min)), x.lang, 'UTC')
export const span = (x: C.Ctx, from: string, to: string) => (from === to ? C.fmtDay(from, x.lang, 'UTC') : `${C.fmtDay(from, x.lang, 'UTC')} – ${C.fmtDay(to, x.lang, 'UTC')}`)
/** When something is open: from and until, or that it never closes. */
export const openText = (x: C.Ctx, open: number, close: number) => close - open >= 1440 ? x.t('hr_24') : `${clock(x, open)} – ${clock(x, close)}`
/** The choice for a court that never closes. While it is on, the two times next to it are not asked. */
export const Around = ({ x, name, on }: { x: C.Ctx; name: string; on: boolean }) => <label class="around"><input type="checkbox" name={name} value="1" checked={on} /><span>{x.t('hr_24_l')}</span></label>
/** What was chosen, as two times. Midnight to midnight is the whole day. */
export const timesOf = (f: Partial<Record<string, string>>, k = '') => f[`around${k}`] === '1' ? { open: '00:00', close: '00:00' } : { open: f[`open${k}`]!, close: f[`close${k}`]! }
/** The normal hours in a few words: one pair when every court has the same. */
export const usualHours = (x: C.Ctx, courts: V.Court[]) => { const all = new Set(courts.map((c) => openText(x, c.open_min, c.close_min))); return all.size === 1 ? [...all][0]! : x.t('hr_each') }

/** Two times, or closed. The times stay where they are when the day is closed. */
const Times = ({ x, court }: { x: C.Ctx; court: V.Court }) => <div class="openor">
  <Pills name="closed" legend={x.t('hr_what')} bare value="0" options={[['0', x.t('hr_open')], ['1', x.t('hr_closed')]]} />
  <div class="stack timed"><Around x={x} name="around" on={V.nonstop(court)} /><div class="cols half"><C.TimeInput x={x} label={x.t('hr_from')} name="open" value={hhmm(court.open_min)} /><C.TimeInput x={x} label={x.t('hr_until')} name="close" value={hhmm(court.close_min)} /></div></div></div>
/** What a day or a period has of its own. Prices made here before still count, so they are named. */
const Says = ({ x, v, r }: { x: C.Ctx; v: V.Venue; r: R.Rule }) => { const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency)
  return <Facts items={[...(r.closed ? [[t('cf_open'), t('closed')]] : r.open !== null ? [[t('cf_open'), openText(x, r.open, r.close!)]] : []), ...(r.price !== null && !r.closed ? [[t(r.peak === null ? 'p_allday' : 'p_day'), cash(r.price)]] : []), ...(r.peak !== null && !r.closed ? [[t('cf_from', { t: clock(x, r.peak_from!) }), cash(r.peak)]] : []), ...(r.all ? [] : [[t('hr_only'), r.courts.join(x.comma)]])] as [string, Child][]} /> }

export const Hours = ({ x, v, courts, rules, color }: { x: C.Ctx; v: V.Venue; courts: V.Court[]; rules: R.Rule[]; color: (id: number) => string }) => {
  const { t } = x, names = dayNames(x.lang, 'long'), week = rules.filter((r) => r.weekday !== null)
  return <><form class="f" method="post" action={`/manage/${v.slug}/hours/normal`}><div class="stack tight"><h4>{t('hr_normal')}</h4><p class="soft hint">{t('hr_normal_s')}</p></div>
    <ul class="list hrs">{V.nested(courts).map(({ c, depth }) => <li class={depth ? 'kid' : undefined} style={depth ? `--d:${depth}` : undefined}><CourtTag c={c} color={color(c.id)} /><span class="hrt timed"><Around x={x} name={`around${c.id}`} on={V.nonstop(c)} /><label><span>{t('hr_from')}</span><input type="time" name={`open${c.id}`} value={hhmm(c.open_min)} required /></label><label><span>{t('hr_until')}</span><input type="time" name={`close${c.id}`} value={hhmm(c.close_min)} required /></label></span></li>)}</ul>
    <button class="btn">{t('save')}</button></form>
    <section class="stack sub"><div class="stack tight"><h4>{t('hr_week')}</h4><p class="soft hint">{t(week.length ? 'hr_week_s' : 'hr_week0')}</p></div>
      {week.length > 0 && <ul class="list rul">{week.map((r) => <li><b>{names[r.weekday!]}</b><Says x={x} v={v} r={r} /><C.Post to={`/manage/${v.slug}/hours/remove`} fields={{ key: r.key }} label={t('hr_back')} /></li>)}</ul>}
      <details class="unfold"><summary class="btn quiet">{t('hr_week_add')}</summary><form class="f" method="post" action={`/manage/${v.slug}/hours`}><C.DayPicks x={x} /><Times x={x} court={courts[0]!} /><button class="btn">{t('save')}</button></form></details></section></>
}

/** What customers read about a period, on the booking page and in the message. */
const about = (x: C.Ctx, r: R.Rule) => { const { t } = x, one = r.from === r.to, w = { a: C.fmtDay(r.from!, x.lang, 'UTC'), b: C.fmtDay(r.to!, x.lang, 'UTC'), o: r.open === null ? '' : clock(x, r.open), c: r.open === null ? '' : clock(x, r.close!) }
  const what = r.closed ? 'shut' : r.open === null ? 'price' : r.close! - r.open >= 1440 ? '24' : 'open'
  return `${r.name ? `${r.name}: ` : ''}${r.all ? '' : `${r.courts.join(x.comma)}${x.comma}`}${t(`pn_${what}${one ? '1' : ''}`, w)}` }
/** On the booking page: what is different now or soon. */
export const Notices = async ({ x, db, v }: { x: C.Ctx; db: Db; v: V.Venue }) => { const list = await R.notices(db, v, addDays(today(v.tz), MAX_DAYS)); return list.length ? <div class="pnote" role="note"><C.Icon name="clock" /><ul>{list.map((r) => <li>{about(x, r)}</li>)}</ul></div> : null }

/** A new period, step by step: which days and why, then the hours, then where. */
export const PeriodForm = ({ x, T, list, to }: { x: C.Ctx; /** Today, where it is. */ T: string; list: { v: V.Venue; courts: V.Court[] }[]; to: string }) => { const { t } = x, court = list.flatMap((r) => r.courts)[0]!; return <Guide x={x} id="period" to={to} save={t('save')} steps={[
  { k: 'when', title: t('gd_when'), body: <><div class="cols half"><label>{t('hr_first')}<input type="date" name="from" min={T} max={addDays(T, 400)} required /></label><label>{t('hr_last')}<input type="date" name="to" min={T} max={addDays(T, 400)} required /></label></div><label class="gname">{t('hr_name')}<input name="name" maxlength={40} placeholder={t('hr_name_eg')} /></label></> },
  { k: 'open', title: t('gd_open'), body: <><Pills name="closed" legend={t('hr_what')} bare value="0" options={[['0', t('gd_other')], ['1', t('hr_closed')]]} /><div class="stack timed" data-if="closed=0"><div class="cols half"><C.TimeInput x={x} label={t('hr_from')} name="open" value={hhmm(court.open_min)} /><C.TimeInput x={x} label={t('hr_until')} name="close" value={hhmm(court.close_min)} /></div><Around x={x} name="around" on={V.nonstop(court)} /></div></> },
  { k: 'where', title: t(list.length > 1 ? 'gd_where' : 'gd_check'), body: <><Sum /><Effects x={x} list={list.map(({ v, courts }): Now => ({ v, says: new Set(courts.map((c) => `${c.open_min} ${c.close_min}`)).size === 1 ? usualHours(x, courts) : t('gd_usual') }))} />
    <label class="opt"><input class="sw" type="checkbox" role="switch" name="tell" value="1" checked /><span><b>{t('pn_tell')}</b><small>{t('pn_tell_s')}</small></span></label></> }]} /> }

export const Periods = ({ x, v, courts, rules, base }: { x: C.Ctx; v: V.Venue; courts: V.Court[]; rules: R.Rule[]; base: string }) => {
  const { t } = x, T = today(v.tz), list = rules.filter((r) => r.from), last = addDays(T, MAX_DAYS)
  const One = ({ r }: { r: R.Rule }) => { const text = t('pn_message', { v: C.venueName(x, v), s: about(x, r), u: bookLink(base, v.slug, 'whatsapp') }), id = `tell-${r.key.replace(/\W/g, '')}`
    return <li class="period"><div class="phead"><div><h4>{r.name || t('hr_period')}</h4><p class="num">{span(x, r.from!, r.to!)}{r.from! <= T && <span class="tag ok">{t('hr_now')}</span>}</p></div><Says x={x} v={v} r={r} /><C.Post to={`/manage/${v.slug}/hours/remove`} fields={{ key: r.key }} label={t('remove')} cls="bad sm" /></div>
      <div class="ptell"><div class="ptold"><form method="post" action={`/manage/${v.slug}/hours/tell`}><input type="hidden" name="key" value={r.key} /><button class="switch" role="switch" name="on" value={r.tell ? '0' : '1'} aria-checked={r.tell ? 'true' : 'false'} aria-labelledby={id} aria-describedby={`${id}s`}><i></i></button></form>
        <div><b id={id}>{t('pn_tell')}</b><p class="soft hint" id={`${id}s`}>{!r.tell ? t('pn_off') : v.status !== 'live' ? t('pn_wait') : r.from! <= last ? t('pn_on') : t('pn_later', { d: C.fmtDay(addDays(r.from!, -MAX_DAYS), x.lang, 'UTC') })}</p></div></div>
        <div class="pmsg" data-copy><textarea readonly rows={3} dir="auto" aria-label={t('pn_msg')}>{text}</textarea><a class="btn say" href={waLink(text)} target="_blank" rel="noopener"><C.Icon name="chat" />{t('bl_send')}</a><button type="button" class="btn quiet js" hidden data-done={t('bl_copied')}>{t('bl_copy')}</button></div></div></li> }
  return <><p class="soft">{t('hr_period0')}</p>
    {list.length > 0 && <ul class="periods">{list.map((r) => <One r={r} />)}</ul>}
    <details class="unfold" open={!list.length}><summary class="btn quiet">{t('hr_period_add')}</summary><PeriodForm x={x} T={T} list={[{ v, courts }]} to={`/manage/${v.slug}/hours`} /></details>
    <p class="soft hint">{t('hr_prices')} <a href={`/manage/prices?venue=${v.slug}`}>{t('o_prices')}</a></p></>
}

export function registerHours(app: App, { db, me, form, go }: Kit) {
  const mine = async (slug: string) => V.getVenue(db, slug)
  app.post('/manage/:slug/hours', async (c) => {
    const user = me(c), v = await mine(c.req.param('slug')), b = await c.req.parseBody({ all: true }), f = await form(c), at = f.from || f.to ? 'period' : 'hours'
    const n = await R.addRule(db, user, v, { weekdays: [b.days ?? []].flat().map(Number), from: f.from, to: f.to, name: f.name, closed: f.closed === '1', ...timesOf(f), tell: f.tell === '1', keep_price: true })
    return n ? go(c, settingUrl(v.slug, at), 'hr_outside', { n }) : go(c, settingUrl(v.slug, at), 'saved')
  })
  app.post('/manage/:slug/hours/normal', async (c) => {
    const user = me(c), v = await mine(c.req.param('slug')), f = await form(c), list = (await V.courts(db, v.id)).filter((k) => f[`open${k.id}`]).map((k) => ({ id: k.id, ...timesOf(f, String(k.id)) }))
    const n = await R.setHours(db, user, v, list)
    return n ? go(c, settingUrl(v.slug, 'hours'), 'hr_outside', { n }) : go(c, settingUrl(v.slug, 'hours'), 'saved')
  })
  app.post('/manage/:slug/hours/tell', async (c) => { const v = await mine(c.req.param('slug')), f = await form(c), on = f.on === '1'; await R.tellCustomers(db, me(c), v, f.key ?? '', on); return go(c, settingUrl(v.slug, 'period'), on ? 'pn_told' : 'pn_untold') })
  app.post('/manage/:slug/hours/remove', async (c) => { const v = await mine(c.req.param('slug')), key = (await form(c)).key ?? ''; await R.removeRule(db, me(c), v, key); return go(c, settingUrl(v.slug, key.endsWith('.') ? 'period' : 'hours'), 'saved') })
}
