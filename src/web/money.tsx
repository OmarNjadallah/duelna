/** Money: what came in next to last month, where from, who still owes, what went out, and the file for the accountant. For all venues or one. */
import type { Child } from 'hono/jsx'
import { AppError, addDays, parseMoney, today, type User } from '../core/base.ts'
import * as A from '../core/accounts.ts'
import * as B from '../core/bookings.ts'
import { canInvoice } from '../core/einvoice.ts'
import * as O from '../core/owner.ts'
import { emptyHours, type Week } from '../core/empty.ts'
import { owedCoaches } from '../core/coaches.ts'
import * as V from '../core/venues.ts'
import type { Row } from '../db.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Meter, Ranks, share } from './chart.tsx'
import { CourtTag, courtColors } from './court.tsx'
import { fmtMonth, loc } from './i18n.ts'
import { PaidBar } from './till.tsx'
import { Months } from './pictures.tsx'
import { settingUrl } from './setup.tsx'
import { CoachesOwed } from './coaches.tsx'
import { Busy } from './empty.tsx'
import * as C from './ui.tsx'
import { Logo, VenueBar } from './venuebar.tsx'

/** Where the page is: a month, and one venue or all of them. Every form carries it, so a press comes back to the same place. */
interface At { month?: string; venue?: string }
export const moneyAt = (o: At & { paid?: string; gone?: number; stopped?: number }) => { const q = new URLSearchParams(Object.entries(o).flatMap(([k, v]) => (v ? [[k, String(v)]] : []))); return `/manage/money${q.size ? `?${q}` : ''}` }
const Here = ({ here }: { here: At }) => <>{here.month && <input type="hidden" name="month" value={here.month} />}{here.venue && <input type="hidden" name="venue" value={here.venue} />}</>
/** "24 November", and "November" alone. */
const shortDay = (x: C.Ctx, d: string) => new Intl.DateTimeFormat(loc(x.lang), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d))
const monthName = (x: C.Ctx, m: string) => new Intl.DateTimeFormat(loc(x.lang), { month: 'long', timeZone: 'UTC' }).format(new Date(`${m}-01`))
const ago = (x: C.Ctx, tz: string, d: Date) => { const n = Math.round((Date.parse(today(tz)) - Date.parse(today(tz, d))) / 864e5); return n < 1 ? x.t('today') : n === 1 ? x.t('cl_ago1') : x.t('cl_ago', { n }) }
/** In the middle of a sentence. */
const small = (x: C.Ctx, s: string) => (x.lang === 'en' ? s.toLowerCase() : s)

/** The answer to "did I make money", in one sentence, one sum and one picture. */
const Answer = ({ x, b, month }: { x: C.Ctx; b: O.Books; month: string }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, b.currency), m = monthName(x, month), more = b.income - b.then, end = b.whole ? monthName(x, b.last) : shortDay(x, b.days.findLast((d) => d.came !== undefined)?.last ?? `${b.last}-01`)
  const which = b.running ? 'now' : 'past', seen = b.known || b.income !== 0
  const say = b.income > 0 ? t(`mo_in_${which}`, { p: cash(b.income), m }) : b.income < 0 ? t(`mo_back_${which}`, { p: cash(-b.income), m }) : b.first ? t(`mo_none_${which}`, { m }) : t('mo_new')
  const than = b.known ? t(`mo_${more > 0 ? 'more' : more < 0 ? 'less' : 'same'}${b.whole ? '_m' : ''}`, { p: cash(Math.abs(more)), d: end }) : b.first && b.income > 0 ? t('mo_first', { d: shortDay(x, today(b.list[0]!.venue.tz, b.first)) }) : ''
  /** The same days of both months, so a running month is never held against a whole one. */
  const upTo = (key: string, day: string) => (b.whole ? monthName(x, key) : `${monthName(x, key)}${x.comma}${t('mo_upto', { d: Number(day.slice(8)) })}`), here = b.days.findLast((d) => d.day && d.now !== undefined), then = b.days.findLast((d) => d.now !== undefined && d.last)
  /** The day that is running, the last one with a sum. */
  const day = b.days.findLast((d) => d.came !== undefined)
  return <section class={`panel mo-answer ${seen ? '' : 'plain'}`} data-live={`sum-${b.currency}`}>
    <div class="mo-say"><h2 class="num">{say}</h2>{than && <C.Than up={b.known ? Math.sign(more) : 0}>{than}</C.Than>}
      {b.running && day?.came !== undefined && seen && <p class="mo-day num">{t('mo_day')} <b>{cash(day.came)}</b></p>}
      {!b.first && <><p>{t('mo_new_s')}</p><p><a class="btn" href={b.list.length === 1 ? `/manage/${b.list[0]!.venue.slug}` : '/manage'}>{t('mo_to_book')}</a></p></>}
      {(seen || b.spent > 0) && <div class="stack tight"><dl class={`mo-sum num ${b.spent > 0 && b.income > 0 ? 'keyed' : ''}`}><div><dt><a href="#out">{t('money_out')}</a></dt><dd>{b.spent > 0 && <span aria-hidden="true">− </span>}{cash(b.spent)}</dd></div><div class="total"><dt>{t('left_over')}</dt><dd>{cash(b.left)}</dd></div></dl>{b.spent > 0 && b.income > 0 && <Meter x={x} part={share(b.left, b.income)} />}</div>}</div>
    {seen && b.days.some((d) => d.now !== undefined) && <Months x={x} label={t('mo_chart')} days={b.days.map((d, i, all) => ({ now: d.now, was: b.known ? d.was : undefined, name: String(i + 1), tip: [shortDay(x, d.day ?? d.last!), ...(d.now === undefined ? [] : [cash(d.now)]), ...(b.known && d.last ? [`${shortDay(x, d.last)}${x.comma}${cash(b.running && d.now !== undefined && all[i + 1]?.now === undefined ? b.then : d.was)}`] : [])] as [string, ...string[]] }))}
      keys={[{ name: upTo(month, here?.day ?? `${month}-01`), say: cash(b.income) }, ...(b.known ? [{ name: upTo(b.last, then?.last ?? `${b.last}-01`), say: cash(b.then), quiet: true }] : [])]} />}
  </section>
}
/** Which venue or court, and how it was paid. */
const Sources = ({ x, b, month, only, color, stats }: { x: C.Ctx; b: O.Books; month: string; only: boolean; color: (id: number) => string; stats?: Row[] }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, b.currency), ways = Object.entries(b.byMethod).filter(([, n]) => n !== 0).sort((a, c) => c[1] - a[1])
  if (!ways.length && !stats?.length) return null
  const venues = [...b.list].sort((a, c) => c.r.income - a.r.income), courts = b.list[0]!.r.courts.filter((c) => c.n !== 0).sort((a, c) => c.n - a.n)
  /** The courts that brought in most, of all venues. */
  const best = b.list.flatMap(({ venue: v, r }) => r.courts.filter((c) => c.n >= 0).map((c) => ({ v, c }))).sort((a, c) => c.c.n - a.c.n).slice(0, 6)
  return <><div class="mo-two">{ways.length > 0 && <><section class="panel stack" data-fold="where"><h2>{t(only ? 'mo_where' : 'mo_where_v')}</h2><Ranks x={x} whole rows={only ? [...courts.map((c) => ({ name: <CourtTag c={c} color={color(c.id)} />, n: c.n, say: cash(c.n) })), ...(b.list[0]!.r.shop ? [{ name: <span class="mo-shop"><C.Icon name="bag" />{t('sh_title')}</span>, n: b.list[0]!.r.shop, say: cash(b.list[0]!.r.shop) }] : [])].sort((a, c) => c.n - a.n)
    : venues.map(({ venue: v, r }) => ({ name: <a class="plain" href={moneyAt({ month, venue: v.slug })}><Logo x={x} v={x.mine.find((k) => k.id === v.id) ?? v} />{C.venueName(x, v)}</a>, n: r.income, say: cash(r.income) }))} />
      {b.running && <p class="row counts">{b.list.map(({ venue: v }) => <a class="btn quiet sm" href={`/manage/${v.slug}/cash`}><C.Icon name="cash" />{t('cc_title')}{!only && <>{x.comma}{C.venueName(x, v)}</>}</a>)}</p>}</section>
    <section class="panel stack" data-fold="how"><h2>{t('mo_how')}</h2><Ranks x={x} whole rows={ways.map(([k, n]) => ({ name: t(k), n, say: cash(n) }))} />{b.refunded > 0 && <p class="soft num">{t('mo_refunded', { p: cash(b.refunded) })}</p>}</section></>}
      {!only && best.length > 1 && <section class="panel stack wide2" data-fold="best"><h2>{t('mo_best')}</h2><Ranks x={x} rows={best.map(({ v, c }) => ({ name: <span class="mo-court"><CourtTag c={c} color={color(c.id)} /><small class="soft">{C.venueName(x, v)}</small></span>, n: c.n, say: cash(c.n) }))} /></section>}</div>
    {!!stats?.length && <details class="mo-stats panel"><summary>{t('mo_days')}</summary><div class="scroll f-more"><table class="num"><thead><tr>{['court', 'full_pct', 'collected', 'outstanding', 'no_shows'].map((k) => <th>{t(k)}</th>)}</tr></thead><tbody>{stats.map((s) => <tr><td>{s.name}</td><td>{s.full}%</td><td>{cash(s.paid)}</td><td>{cash(s.unpaid)}</td><td>{s.no_shows}</td></tr>)}</tbody></table></div></details>}</>
}

interface Due { v: V.Venue; d: A.Debt }
/** Cash, CliQ or card: one press, and it is paid. */
const Paid = ({ x, v, here, games, label }: { x: C.Ctx; v: V.Venue; here: At; games: A.Owing[]; label: string }) => <form class="payby" method="post" action={`/manage/${v.slug}/owed`}><Here here={here} /><input type="hidden" name="ids" value={games.map((g) => g.id).join(',')} /><input type="hidden" name="seen" value={String(games.reduce((n, g) => n + g.owed, 0))} />
  <span class="pl">{x.t('cl_by')}</span><span class="seg" role="group" aria-label={`${x.t('cl_by')}: ${label}`}>{(['cash', 'cliq', 'card'] as const).map((m) => <button name="by" value={m}>{x.t(m)}</button>)}</span></form>
/** After so many people the rest waits behind a button. */
const FEW = 5
const Owed = ({ x, list, many, here, done, color }: { x: C.Ctx; list: Due[]; many: boolean; here: At; done: Awaited<ReturnType<typeof A.undoable>>; color: (id: number) => string }) => {
  const { t } = x, total = O.sum(list.map(({ v, d }) => ({ currency: v.currency, n: d.owed }))), slug = (n: number) => x.mine.find((v) => v.id === n)?.slug ?? list.find((l) => l.v.id === n)?.v.slug ?? here.venue
  const people = new Set(list.map(({ d }) => (d.known ? d.phone ?? d.name.trim().toLowerCase() : d.ref))).size
  const cur = (n: number) => (x.mine.find((v) => v.id === n) ?? list.find((l) => l.v.id === n)?.v)?.currency ?? x.city.currency
  return <section class="mo-part panel" id="owed" data-fold="owed" data-live="owed"><div class="mo-head"><div><h2 class="num">{list.length ? t('mo_owed', { p: [...total].map(([c, n]) => C.money(x.lang, n, c)).join(x.comma) }) : t('mo_owed0')}</h2><p class="soft">{list.length ? `${t(people === 1 ? 'mo_owed_1' : 'mo_owed_n', { n: people })} ${t('mo_ask_s')}` : t('mo_owed0_s')}</p></div></div>
    {done.length > 0 && [...Map.groupBy(done, (p) => p.venue_id)].map(([v, l]) => <form class="mo-undo" method="post" action={`/manage/${slug(v)}/owed/undo`}><Here here={here} /><input type="hidden" name="ids" value={l.map((p) => p.id).join(',')} /><span class="ok"><C.Icon name="check" /></span><span class="num">{t('mo_did', { n: l[0]!.name || t('mo_nobody'), p: C.money(x.lang, l.reduce((n, p) => n + p.amount_minor, 0), cur(v)) })}{x.comma}{t(l[0]!.method)}</span><button class="btn quiet sm">{t('cl_undo')}</button></form>)}
    {list.length > 0 && <ul class={`mo-rows ${list.length > FEW + 1 ? 'few' : ''}`}>{list.map(({ v, d }) => { const one = d.games.length === 1 ? d.games[0]! : undefined, old = d.games[0]!, name = d.name || t('mo_nobody'), pop = `games-${d.ref}`, cash = (n: number) => C.money(x.lang, n, v.currency)
      return <li id={`owes-${d.ref}`}><div class="mo-who"><h3>{d.known ? <a class="plain" href={`/manage/${v.slug}/customers/${d.ref}`}>{name}</a> : name}</h3>
          <p class="soft num">{many && <>{C.venueName(x, v)}{x.comma}</>}{one ? <a href={`/manage/${v.slug}/bookings/${one.id}`}>{C.fmtDay(one.starts, x.lang, v.tz)}{x.comma}{t(one.paid_minor > 0 ? 'bl_take' : 'pp_btn')}</a> : <><span class="mo-tie"><button type="button" class="aslink" popovertarget={pop}>{t('mo_games', { n: d.games.length })}</button>{x.comma.trim()}</span> {t('mo_oldest', { d: small(x, ago(x, v.tz, old.starts)) })}</>}{d.asked && <>{x.comma}{t('mo_asked', { d: small(x, ago(x, v.tz, d.asked)) })}</>}</p></div>
        <p class="mo-sumof num"><b class="wait">{cash(d.owed)}</b>{one && one.paid_minor > 0 && <small class="soft">{t('pp_of', { p: cash(one.price_minor) })}<PaidBar b={one} /></small>}</p>
        <form class="mo-ask" method="post" action={d.known ? `/manage/${v.slug}/customers/${d.ref}/message` : `/manage/${v.slug}/bookings/${d.ref}/message`} target="_blank"><button class="btn quiet sm say" name="what" value={d.known ? 'owe' : 'pay'} title={t('say_opens')} aria-label={`${t('say_pay')}: ${name}`}><C.Icon name="chat" />{t('say_pay')}</button></form>
        <button type="button" class="btn quiet sm say mo-got" popovertarget={`paid-${d.ref}`} aria-label={`${t('collect')}: ${name}`}><C.Icon name="check" />{t('collect')}</button>
        <div class="pop mo-paid" id={`paid-${d.ref}`} popover="auto"><h3>{name}{x.comma}<span class="num">{cash(d.owed)}</span></h3><Paid x={x} v={v} here={here} games={d.games} label={name} /></div>
        {!one && <div class="pop mo-games" id={pop} popover="auto"><h3>{name}{x.comma}<span class="num">{cash(d.owed)}</span></h3><p class="soft">{t('mo_each')}</p><ul class="list">{d.games.map((g) => <li><div><a class="plain num" href={`/manage/${v.slug}/bookings/${g.id}`}><b>{C.fmtDay(g.starts, x.lang, v.tz)}</b></a><p class="mo-game num"><CourtTag c={{ name: g.court, sport: g.sport }} color={color(g.court_id)} /><b>{cash(g.owed)}</b></p></div><Paid x={x} v={v} here={here} games={[g]} label={`${name}${x.comma}${C.fmtDay(g.starts, x.lang, v.tz)}`} /></li>)}</ul></div>}</li> })}</ul>}
    {list.length > FEW + 1 && <label class="showall btn quiet sm"><input type="checkbox" class="sr" /><span>{t('mo_all')}</span><span>{t('bl_less')}</span></label>}</section>
}

/** Nothing is chosen beforehand, so a wrong one is never saved by accident. */
const Choose = ({ name, legend, options }: { name: string; legend: string; options: [string, string][] }) => <fieldset><legend>{legend}</legend><div class="pick">{options.map(([v, l]) => <label><input type="radio" name={name} value={v} required /><span>{l}</span></label>)}</div></fieldset>
const Out = ({ x, venues, rows, month, here, spent, gone, monthly, off }: { x: C.Ctx; /** What comes back every month. */ monthly: { v: V.Venue; r: A.Recurring }[]; /** Stopped a moment ago. */ off?: { v: V.Venue; r: A.Recurring }; venues: V.Venue[]; rows: { v: V.Venue; e: Row }[]; month: string; here: At; spent: O.Sums; gone?: { v: V.Venue; id: number; data: Row } }) => {
  const { t } = x, m = monthName(x, month), T = today(venues[0]!.tz), end = addDays(`${A.nextMonth(month)}-01`, -1), curs = [...new Set(venues.map((v) => v.currency))]
  return <section class="mo-part panel" id="out" data-fold="out"><div class="mo-head"><div><h2 class="num">{rows.length ? t('mo_out', { p: [...spent].filter(([, n]) => n).map(([c, n]) => C.money(x.lang, n, c)).join(x.comma), m }) : t('mo_out0', { m })}</h2>{!rows.length && <p class="soft">{t('mo_out0_s')}</p>}</div><button type="button" class="btn quiet say" popovertarget="spend"><C.Icon name="plus" />{t('add_expense')}</button></div>
    {gone && <form class="mo-undo" method="post" action={`/manage/${gone.v.slug}/expenses/back`}><Here here={here} /><input type="hidden" name="entry" value={String(gone.id)} /><span class="soft"><C.Icon name="undo" /></span><span class="num">{t(gone.data.ended ? 'mo_gone_rep' : 'mo_gone_n', { c: t(gone.data.category), p: C.money(x.lang, gone.data.amount, gone.v.currency) })}</span><button class="btn quiet sm">{t('mo_put')}</button></form>}
    {curs.map((c) => [...Map.groupBy(rows.filter(({ v }) => v.currency === c), ({ e }) => e.category as string)].map(([k, l]) => ({ name: t(k), n: l.reduce((n, { e }) => n + e.amount_minor, 0) })).sort((a, b) => b.n - a.n)).map((l, i) => l.length > 1 && <Ranks x={x} whole label={t('mo_for')} rows={l.map((r) => ({ ...r, say: C.money(x.lang, r.n, curs[i]!) }))} />)}
    {rows.length > 0 && <details class="mo-every" open={rows.length < 4}><summary>{t('bl_all', { n: rows.length })}</summary><ul class={`mo-rows mo-spent `}>{rows.map(({ v, e }) => <li id={`spent-${e.id}`}><div class="mo-who"><h3>{t(e.category)}{e.note && <span class="soft">{x.comma}{e.note}</span>}</h3><p class="soft num">{venues.length > 1 && <>{C.venueName(x, v)}{x.comma}</>}{C.fmtDay(e.spent_on, x.lang, v.tz)}{e.repeats && <>{x.comma}{t('mo_rep_row')}</>}</p></div><p class="mo-sumof num"><b>{C.money(x.lang, e.amount_minor, v.currency)}</b></p>
      <div class="mo-acts">{!e.repeats && <form method="post" action={`/manage/${v.slug}/expenses/${e.id}/repeat`}><Here here={here} /><button class="aslink" aria-label={`${t('mo_rep_go')}: ${t(e.category)}${x.comma}${C.money(x.lang, e.amount_minor, v.currency)}`}>{t('mo_rep_go')}</button></form>}<form method="post" action={`/manage/${v.slug}/expenses/${e.id}/remove`}><Here here={here} /><button class="aslink off" aria-label={`${t('remove')}: ${t(e.category)}${x.comma}${C.money(x.lang, e.amount_minor, v.currency)}`}>{t('remove')}</button></form></div></li>)}</ul></details>}
    {(off || monthly.length > 0) && <div class="mo-monthly" id="monthly" data-land>{off && <form class="mo-undo" method="post" action={`/manage/${off.v.slug}/recurring/${off.r.id}/back`}><Here here={here} /><span class="soft"><C.Icon name="undo" /></span><span class="num">{t('mo_rep_off_n', { c: t(off.r.category), p: C.money(x.lang, off.r.amount_minor, off.v.currency) })}</span><button class="btn quiet sm">{t('cl_undo')}</button></form>}
      {monthly.length > 0 && <><h3 class="num">{t('mo_rep_h', { p: [...O.sum(monthly.map(({ v, r }) => ({ currency: v.currency, n: r.amount_minor })))].map(([c, n]) => C.money(x.lang, n, c)).join(x.comma) })}</h3><ul class="mo-rows mo-spent">{monthly.map(({ v, r }) => <li id={`monthly-${r.id}`}><div class="mo-who"><h4>{t(r.category)}{r.note && <span class="soft">{x.comma}{r.note}</span>}</h4><p class="soft num">{venues.length > 1 && <>{C.venueName(x, v)}{x.comma}</>}{t('mo_rep_next', { d: C.fmtDay(r.next_on, x.lang, v.tz) })}</p></div><p class="mo-sumof num"><b>{C.money(x.lang, r.amount_minor, v.currency)}</b></p>
      <form method="post" action={`/manage/${v.slug}/recurring/${r.id}/stop`}><Here here={here} /><button class="aslink off" aria-label={`${t('mo_rep_stop')}: ${t(r.category)}${x.comma}${C.money(x.lang, r.amount_minor, v.currency)}`}>{t('mo_rep_stop')}</button></form></li>)}</ul></>}</div>}
    <div class="pop mo-spend" id="spend" popover="auto"><h2>{t('add_expense')}</h2><form class="f" method="post" action="/manage/expenses">{here.venue && <input type="hidden" name="back" value={here.venue} />}
      <Choose name="category" legend={t('mo_for')} options={A.CATEGORIES.map((k) => [k, t(k)])} />
      {venues.length > 1 ? <Choose name="venue" legend={t('venue_l')} options={venues.map((v) => [v.slug, C.venueName(x, v)])} /> : <input type="hidden" name="venue" value={venues[0]!.slug} />}
      <div class="cols"><label>{t('amount', { c: curs.join(' / ') })}<input name="amount" inputmode="decimal" autocomplete="off" required /></label><label>{t('mo_paid_on')}<input type="date" name="date" value={end < T ? end : T} max={T} required /></label></div>
      <label><span>{t('note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={200} /></label><label class="opt"><input class="sw" type="checkbox" role="switch" name="monthly" value="1" /><span><b>{t('mo_rep')}</b><small>{t('mo_rep_s')}</small></span></label><button class="btn full">{t('add_expense')}</button></form></div></section>
}

interface Look { /** Coaches who are owed for their lessons, up to today. */ coaches: Parameters<typeof CoachesOwed>[0]['rows']; month: string; now: string; only?: V.Venue; /** The venues in the address. */ asked?: string; venues: V.Venue[]; books: O.Books[]; owed: Due[]; done: Awaited<ReturnType<typeof A.undoable>>; gone?: { v: V.Venue; id: number; data: Row }; monthly: { v: V.Venue; r: A.Recurring }[]; off?: { v: V.Venue; r: A.Recurring }; courts: V.Court[]; stats?: Row[]; tax: V.Venue[]; /** How full each hour of the week was, venue by venue. */ hours: Week[] }
const Money = ({ x, k }: { x: C.Ctx; k: Look }) => {
  const { t } = x, { month, now, only, venues, books } = k, asked = only?.slug ?? k.asked, here: At = { month: month === now ? undefined : month, venue: asked }, color = courtColors(k.courts, x.mine), m = monthName(x, month), many = venues.length > 1
  const arrow = (to: string | undefined, key: string, d: string) => { const icon = <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={d} /></svg>; return to ? <a class="btn quiet arrow" data-soft href={moneyAt({ ...here, month: to === now ? undefined : to })} aria-label={t(key)}>{icon}</a> : <span class="btn quiet arrow off" aria-hidden="true">{icon}</span> }
  const facts = books.flatMap((b) => [b.tax > 0 && t('mo_tax', { p: C.money(x.lang, b.tax, b.currency) }), b.given > 0 && t('mo_given', { p: C.money(x.lang, b.given, b.currency) })]).filter(Boolean), begun = books.some((b) => b.first || b.spent > 0)
  return <C.Page x={x} title={t('o_accounts')} venue={{ on: 'accounts' }}>
    <h1 class="sr">{t('o_accounts')}</h1>
    <VenueBar x={x} on={asked} all={moneyAt({ month: here.month })} to={(s) => moneyAt({ month: here.month, venue: s })} /><div class="mo">
      <form class="mo-when dayrow" method="get" data-auto>{asked && <input type="hidden" name="venue" value={asked} />}<a class="btn nowbtn" data-soft href={moneyAt({ venue: asked })} aria-current={month === now ? 'date' : undefined}>{t('mo_now')}</a><span class="steps2">{arrow(A.lastMonth(month), 'mo_prev', 'M12.5 4l-6 6 6 6')}{arrow(month < now ? A.nextMonth(month) : undefined, 'mo_next', 'M7.5 4l6 6-6 6')}</span>
        <label class="datepick"><b>{fmtMonth(month, x.lang)}</b><C.Icon name="down" /><input type="month" name="month" value={month} max={now} aria-label={t('mo_pick')} required /></label></form>
      {books.map((b) => <><Answer x={x} b={b} month={month} /><Sources x={x} b={b} month={month} only={!many} color={color} stats={k.stats} /></>)}
      <Busy x={x} venues={venues} hours={k.hours} one={only?.slug} />
      {(k.owed.length > 0 || k.done.length > 0 || begun) && <Owed x={x} list={k.owed} many={many} here={here} done={k.done} color={color} />}
      <CoachesOwed x={x} rows={k.coaches} back={moneyAt(here).slice('/manage/'.length)} />
      <Out x={x} venues={venues} month={month} here={here} gone={k.gone} monthly={k.monthly} off={k.off} spent={O.sum(books.map((b) => ({ currency: b.currency, n: b.spent })))} rows={books.flatMap((b) => b.list.flatMap(({ venue: v, r }) => r.expenses.map((e) => ({ v, e })))).sort((a, b) => b.e.spent_on.localeCompare(a.e.spent_on) || b.e.id - a.e.id)} />
      {(begun || k.tax.length > 0) && <section class="mo-part panel mo-acc" data-fold="acc"><div class="mo-head"><div><h2>{t('mo_acc')}</h2><p class="soft num">{[t('mo_acc_s', { m }), ...facts].join(' ')}</p>
        {k.tax.length > 1 && <p class="mo-tax">{t('tx_title')}: {k.tax.map((v, i) => <>{i > 0 && x.comma}<a href={settingUrl(v.slug, 'tax')}>{C.venueName(x, v)}</a></>)}</p>}</div>
        <div class="row">{k.tax.length === 1 && <a class="btn quiet" href={settingUrl(k.tax[0]!.slug, 'tax')}>{t('tx_title')}</a>}<a class="btn quiet" href={`/manage/money.csv?${new URLSearchParams({ month, ...(asked ? { venue: asked } : {}) })}`}>{t('download')}</a></div></div></section>}
    </div>
  </C.Page>
}

export function registerMoney(app: App, { db, cfg, me, id, form, go, none }: Kit & { none: (c: Ctx) => Response | Promise<Response> }) {
  const ids = (s: string | undefined) => (s ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 200), venue = (c: Ctx) => V.getVenue(db, c.req.param('slug') ?? '')
  /** All of mine, or the one in the address. */
  const scope = async (c: Ctx, user: User) => { const slug = c.req.query('venue'); if (!slug || slug.includes(',')) return C.someOf(c.get('x').mine, slug); const v = await V.getVenue(db, slug); await V.requireStaff(db, user, v.id); return [v] }
  /** Only a month and the name of a venue go back into an address. */
  const back = (f: Record<string, string | undefined>, more: { paid?: string; gone?: number; stopped?: number } = {}) => moneyAt({ month: A.isMonth(f.month) ? f.month : undefined, venue: f.venue, ...more })
  app.get('/manage/money', async (c) => {
    const user = me(c), x = c.get('x'), venues = await scope(c, user), q = c.req.query()
    if (!venues.length) return none(c)
    const now = today(venues[0]!.tz).slice(0, 7), month = A.isMonth(q.month) && q.month <= now ? q.month : now, own = venues.map((v) => v.id), one = venues.length === 1 ? venues[0]! : undefined, gone = Number(q.gone) > 0 ? await A.removed(db, own, Number(q.gone)) : undefined, off = Number(q.stopped) > 0 ? await A.stopped(db, own, Number(q.stopped)) : undefined
    const owed = (await Promise.all(venues.map(async (v) => (await A.debts(db, user, v)).map((d) => ({ v, d }))))).flat().sort((a, b) => a.v.currency.localeCompare(b.v.currency) || b.d.owed - a.d.owed)
    return c.html(<Money x={x} k={{ month, now, only: q.venue ? one : undefined, asked: q.venue && C.namesOf(x.mine, venues), venues, books: await O.books(db, user, venues, month), owed, done: q.paid ? await A.undoable(db, own, ids(q.paid)) : [], gone: gone && { ...gone, v: venues.find((v) => v.id === gone.venue_id)! }, off: off && { r: off, v: venues.find((v) => v.id === off.venue_id)! },
      coaches: (await Promise.all(venues.map(async (v) => (await owedCoaches(db, user, v)).map((c) => ({ v, c }))))).flat(),
      monthly: (await Promise.all(venues.map(async (v) => (await A.recurring(db, user, v)).map((r) => ({ v, r }))))).flat().sort((a, b) => a.r.next_on.localeCompare(b.r.next_on) || a.r.id - b.r.id),
      courts: (await Promise.all(venues.map((v) => V.courts(db, v.id, true)))).flat(), stats: one && (await B.venueStats(db, user, one)).filter((s) => s.minutes || s.paid || s.unpaid || s.no_shows), tax: venues.filter((v) => canInvoice(cfg.tax, v)), hours: month === now ? await Promise.all(venues.map((v) => emptyHours(db, user, v))) : [] }} />)
  })
  app.get('/manage/money.csv', async (c) => {
    const user = me(c), venues = await scope(c, user), month = c.req.query('month') ?? ''
    if (!venues.length) throw new AppError('err_not_found', 404)
    const list = await Promise.all(venues.map(async (venue) => ({ venue, r: await A.month(db, user, venue, month) })))
    return c.body(A.toCsv(list), 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${venues.length > 1 ? 'money' : venues[0]!.slug}-${month}.csv"` })
  })
  // The page this used to be, for whoever kept its address.
  app.get('/manage/:slug/accounts', (c) => { me(c); return c.redirect(back({ month: c.req.query('month'), venue: c.req.param('slug') })) })
  app.get('/manage/:slug/accounts.csv', (c) => { me(c); return c.redirect(`/manage/money.csv?${new URLSearchParams({ month: c.req.query('month') ?? '', venue: c.req.param('slug') })}`) })

  app.post('/manage/:slug/owed', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c)
    await V.requireStaff(db, user, v.id)
    if (f.by === 'card' && !f.typed) return c.redirect(`/manage/${v.slug}/card?${new URLSearchParams({ owed: f.ids ?? '', seen: f.seen ?? '', month: f.month ?? '', venue: f.venue ?? '' })}`, 303)
    return go(c, back(f, { paid: (await A.settle(db, user, v, ids(f.ids), f.by ?? '', Number(f.seen))).join(',') }) + (f.typed ? '#owed' : ''), 'mo_settled')
  })
  app.post('/manage/:slug/owed/undo', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await A.unsettle(db, user, v, ids(f.ids)); return go(c, back(f), 'cl_undone') })
  app.post('/manage/expenses', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, f.venue ?? '')
    await A.addExpense(db, user, v, { date: f.date ?? '', category: f.category ?? '', minor: parseMoney(f.amount ?? '', v.currency), note: f.note, monthly: f.monthly === '1' })
    const month = f.date!.slice(0, 7)
    return go(c, back({ venue: f.back, month: month === today(v.tz).slice(0, 7) ? undefined : month }), f.monthly === '1' ? 'mo_rep_added' : 'mo_added')
  })
  app.post('/manage/:slug/expenses/back', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await A.restoreExpense(db, user, v, Number(f.entry) || 0); return go(c, back(f), 'mo_put_done') })
  app.post('/manage/:slug/expenses/:id/repeat', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await A.repeatExpense(db, user, v, id(c)); return go(c, back(f) + '#monthly', 'mo_rep_on') })
  app.post('/manage/:slug/recurring/:id/stop', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await A.stopRecurring(db, user, v, id(c)); return go(c, back(f, { stopped: id(c) }) + '#monthly', 'mo_rep_off') })
  app.post('/manage/:slug/recurring/:id/back', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await A.restartRecurring(db, user, v, id(c)); return go(c, back(f) + '#monthly', 'mo_rep_on') })
  app.post('/manage/:slug/expenses/:id/remove', async (c) => { const user = me(c), f = await form(c), v = await venue(c); return go(c, back(f, { gone: await A.removeExpense(db, user, v, id(c)) }), 'mo_gone') })
}
