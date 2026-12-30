/** The groups that play every week: one of the calendar's views. */
import { AppError, localTime, major, parseMoney, parseTime, weekday } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as R from '../core/regulars.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { dayNames, fmtMonth, isLang, translator } from './i18n.ts'
import { cardStep } from './calendar.tsx'
import { waLink } from './link.tsx'
import { unit } from './prices.tsx'
import { CourtTag } from './court.tsx'
import { CourtPick, Pills } from './pick.tsx'
import * as C from './ui.tsx'
import { deskOf } from './venuebar.tsx'

/** One venue's groups, and the courts they can move to. */
export interface Groups { v: V.Venue; list: R.Regular[]; courts: V.Court[] }
/** One group as a line. What can be done with it opens under the line, so nobody leaves the calendar for it. */
const One = ({ x, v, r, courts, color, home, site }: { color: (id: number) => string; x: C.Ctx; v: V.Venue; r: R.Regular; courts: V.Court[]; home?: string; site?: string }) => {
  const { t } = x, names = dayNames(x.lang), k = r.now, len = (+k.ends - +k.starts) / 60_000, day = (d: string) => C.fmtDay(d, x.lang, 'UTC'), cash = (n: number) => C.money(x.lang, n, v.currency), id = `s${r.series}`, name = r.kind === 'block' ? [t('closed'), r.name].filter(Boolean).join(': ') : r.name, owes = r.owed.reduce((n, o) => n + o.minor, 0), miss = r.missed, paid = r.coming.filter((k) => k.paid_minor > 0)
  const Hidden = ({ act }: { act: string }) => <><input type="hidden" name="series" value={r.series} /><input type="hidden" name="action" value={act} />{home && <input type="hidden" name="back" value={home} />}</>
  const Form = ({ act, children }: { act: string; children?: any }) => <form class="f f-more" method="post" action={`/manage/${v.slug}/regulars`}><Hidden act={act} />{children}</form>
  const From = () => <label>{t('rg_from')}<select name="from">{r.coming.map((b) => <option value={b.id}>{day(b.day)}</option>)}</select></label>
  return <li><details class="wk" id={id} data-c={k.court_id} style={`--c:${color(k.court_id)}`}><summary><span class="wk-when num"><b>{names[weekday(k.day)]}</b>{x.comma}{C.fmtTime(k.starts, x.lang, v.tz)}</span><span class="wk-court"><CourtTag c={{ name: k.court, sport: k.sport }} color={color(k.court_id)} /></span><span class="wk-name"><b>{name}</b>{site && <small class="soft">{site}</small>}{miss && <small class="wait num">{t('ms_row', { k: miss.days.length, m: miss.of })}</small>}</span>
      <span class="wk-end num">{r.ends_soon ? <b class="wait">{t(r.coming.length ? 'rg_soon' : 'rg_over')}</b> : t('rg_until', { d: day(r.last.day) })}{owes > 0 && <small class="soft">{t('unpaid', { p: cash(owes) })}</small>}</span><span class="wk-price num">{r.kind === 'booking' && (B.courtPrice(k) ? cash(B.courtPrice(k)) : t('p_free'))}</span><C.Icon name="down" /></summary>
    <div class="wk-in f-more"><p class="num row">{r.coming.length > 0 && <a data-peek href={`/manage/${v.slug}/bookings/${k.id}`}>{t('rg_next', { d: day(k.day) })}</a>}<span>{t('minutes', { n: len })}</span><span class="soft">{t('rg_last', { d: day(r.last.day), n: r.coming.length })}</span>{r.phone && <a href={`tel:${r.phone}`} dir="ltr">{r.phone}</a>}</p>
      {r.owed.map((o) => <form class="payby" method="post" action={`/manage/${v.slug}/regulars`}><Hidden act="pay" /><input type="hidden" name="month" value={o.month} /><input type="hidden" name="seen" value={String(o.minor)} />
        <span class="pl num">{t('rg_owes', { m: fmtMonth(o.month, x.lang), p: cash(o.minor) })}</span><span class="seg">{(['cash', 'cliq', 'card'] as const).map((m) => <button name="by" value={m}>{t(m)}</button>)}</span></form>)}
      <div class="wk-do"><details name={id}><summary>{t('rg_more')}</summary><Form act="renew"><div class="inline"><Pills name="weeks" legend={t('rg_more')} bare value={4} options={[4, 8, 12, 26].map((n) => [n, t('rg_weeks', { n })])} /><button class="btn">{t('rg_renew')}</button></div></Form></details>
      {r.coming.length > 0 && <>
        <details name={id}><summary>{t('rg_change')}</summary><Form act="change">
          <From /><Pills name="weekday" legend={t('day_l')} value={weekday(k.day)} options={names.map((n, i) => [i, n])} />
          <div class="cols"><C.TimeInput x={x} value={localTime(k.starts, v.tz)} /><C.LengthSelect x={x} value={len} options={[...new Set([30, 60, 90, 120, 180, 240, len])].sort((a, b) => a - b)} /></div>
          <CourtPick label={t('court')} courts={courts.filter((c) => r.kind === 'block' || c.sport === k.sport)} value={k.court_id} color={color} />{r.kind === 'booking' && <label>{t('amount', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" placeholder={major(B.courtPrice(k), v.currency)} /></label>}
          <p class="soft small">{r.kind === 'booking' && <>{t('mv_rule2')} </>}{t('rg_one')}</p><button class="btn">{t('rg_change_btn')}</button></Form></details>
        <details name={id}><summary>{t('rg_stop')}</summary><Form act="stop"><From /><details class="sure"><summary class="btn bad">{t('rg_stop_btn')}</summary><div class="stack"><p>{paid.length > 0 ? t('rg_stop_paid', { n: paid.length, p: cash(paid.reduce((n, k) => n + k.paid_minor, 0)) }) : t('cx_series')}</p><div class="row"><button class="btn bad">{t('cx_yes')}</button><button type="button" class="btn quiet js" hidden data-shut>{t('cx_no')}</button></div></div></details></Form></details></>}</div>
      {miss && <div class="wk-miss"><p class="num"><b>{t('ms_said', { d: new Intl.ListFormat(x.lang === 'ar' ? 'ar' : 'en-GB').format(miss.days.map(day)) })}</b></p><ul>
        {r.phone && <li><form method="post" action={`/manage/${v.slug}/regulars`} target="_blank"><Hidden act="write" /><button class="btn sm say"><C.Icon name="chat" />{t('ms_write')}</button></form></li>}
        {r.coming.length > 0 && r.kind === 'booking' && B.courtPrice(k) > 0 && <li><form method="post" action={`/manage/${v.slug}/regulars`} class="inline"><Hidden act="deposit" /><label class="num">{t('ms_dep')} <input name="amount" inputmode="decimal" autocomplete="off" size={5} value={major(B.depositFor(B.courtPrice(k), 50, v.currency), v.currency)} aria-label={t('amount', { c: v.currency })} required /> <span>{unit(x, v.currency).name}</span></label><button class="btn quiet sm">{t('ms_dep_btn')}</button></form></li>}
        {r.coming.length > 0 && <li><details><summary class="btn bad sm">{t('ms_free')}</summary><form class="f-more row" method="post" action={`/manage/${v.slug}/regulars`}><Hidden act="stop" /><input type="hidden" name="from" value={k.id} />{paid.length > 0 && <p>{t('rg_stop_paid', { n: paid.length, p: cash(paid.reduce((n, o) => n + o.paid_minor, 0)) })}</p>}<button class="btn bad sm">{t('ms_free_yes', { d: day(k.day) })}</button></form></details></li>}
        <li><form method="post" action={`/manage/${v.slug}/regulars`}><Hidden act="leave" /><button class="aslink">{t('ms_leave')}</button></form></li></ul></div>}</div></details></li>
}
/** The calendar's view: every booking that repeats, one line each, in the order of the week. */
export const Weekly = ({ x, groups, only, color, many, home }: { /** Several venues: what a press comes back to. */ home?: string; x: C.Ctx; groups: Groups[]; /** Courts shown. Empty means all of them. */ only: number[]; color: (id: number) => string; many: boolean }) => {
  const rows = groups.flatMap(({ v, list, courts }) => list.filter((r) => !only.length || only.includes(r.now.court_id)).map((r) => ({ v, r, courts }))).sort((a, b) => weekday(a.r.now.day) - weekday(b.r.now.day) || localTime(a.r.now.starts, a.v.tz).localeCompare(localTime(b.r.now.starts, b.v.tz)))
  return <div class="rowset wkbox">{!rows.length && <p class="soft">{x.t('rg_none')}</p>}{rows.length > 0 && <ul class="wks">{rows.map(({ v, r, courts }) => <One x={x} v={v} r={r} courts={courts} color={color} home={home} site={many ? C.venueName(x, v) : undefined} />)}</ul>}</div>
}

export function registerRegulars(app: App, { db, me, form, go }: Kit) {
  // The page this used to be. It is a way to look at the calendar now, and the browser keeps the part after #.
  app.get('/manage/:slug/regulars', async (c) => { me(c); return c.redirect(`/manage/${(await V.getVenue(db, c.req.param('slug'))).slug}?view=weekly`) })
  app.post('/manage/:slug/regulars', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')), s = f.series ?? '', to = `${deskOf(f.back, v)}?view=weekly`
    if (f.action === 'pay' && f.by === 'card' && !f.typed) return c.redirect(cardStep(v.slug, { series: s, month: f.month, seen: f.seen, back: f.back }), 303)
    if (f.action === 'pay') return go(c, to, 'rg_paid', { n: await R.payMonth(db, user, v, s, f.month ?? '', f.by ?? '', Number(f.seen)) })
    if (f.action === 'renew') { const r = await R.renew(db, user, v, s, f.weeks); return r.clashes.length ? go(c, to, 'clashes', { d: r.clashes.join(', ') }) : go(c, to, 'added_n', { n: r.booked.length }) }
    if (f.action === 'change') { const r = await R.changeFrom(db, user, v, s, { from: Number(f.from), weekday: f.weekday, court_id: Number(f.court), start_min: parseTime(f.time ?? ''), minutes: Number(f.minutes), price_minor: f.amount ? parseMoney(f.amount, v.currency) : undefined }); return r.clashes.length ? go(c, to, 'rg_clash', { d: r.clashes.join(', ') }) : go(c, to, 'rg_moved', { n: r.moved }) }
    if (f.action === 'write') {
      const { r, lang: l } = await R.answerMissed(db, user, v, s, 'write'), lang = isLang(l) ? l : c.get('lang'), t = translator(lang), k = r.now
      return c.redirect(waLink(t('wa_missed', { n: r.name, v: C.venueName({ lang } as C.Ctx, v), d: C.fmtDay(r.missed!.days.at(-1)!, lang, 'UTC'), w: `${dayNames(lang)[weekday(k.day)]} ${C.fmtTime(k.starts, lang, v.tz)}` }), r.phone!), 303)
    }
    if (f.action === 'leave') { await R.answerMissed(db, user, v, s, 'leave'); return go(c, to, 'ms_left') }
    if (f.action === 'deposit') {
      const r = (await R.regulars(db, user, v)).find((k) => k.series === s), next = r?.coming[0]
      if (!next) throw new AppError('err_not_found', 404)
      await B.askDeposit(db, user, next.id, parseMoney(f.amount ?? '', v.currency))
      return go(c, `/manage/${v.slug}/bookings/${next.id}`, 'ms_dep_ok')
    }
    if (f.action !== 'stop') throw new AppError('err_input')
    // Only a booking of this group, at this venue.
    if (!(await R.regulars(db, user, v)).some((r) => r.series === s && r.coming.some((b) => b.id === Number(f.from)))) throw new AppError('err_not_found', 404)
    await B.updateByVenue(db, user, Number(f.from), 'cancel_series')
    return go(c, to, 'saved')
  })
}
