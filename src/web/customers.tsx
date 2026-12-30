/** Who books at a venue, and counting the cash at the end of the day. */
import type { Child } from 'hono/jsx'
import { AppError, addDays, at, clip, hhmm, major, parseMoney, today } from '../core/base.ts'
import * as K from '../core/customers.ts'
import * as P from '../core/passes.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Columns, Meter, Ranks, percents, share } from './chart.tsx'
import { isLang, translator } from './i18n.ts'
import { bookLink, waLink } from './link.tsx'
import * as B from '../core/bookings.ts'
import { glance, type Glance, type Sums } from '../core/owner.ts'
import { CashCount, TookOut, resultOf } from './count.tsx'
import { Frame } from './manage.tsx'
import { describe } from './owner.tsx'
import { Holds, PackageBox, packOf } from './packages.tsx'
import { CardAt } from './loyalty.tsx'
import { cardOf, ruleOf } from '../core/loyalty.ts'
import { unit } from './prices.tsx'
import * as C from './ui.tsx'
import { homeAt, Logo, VenueBar, along } from './venuebar.tsx'

const base = (v: V.Venue) => `/manage/${v.slug}/customers`
/** "Thursdays 8:00 PM, Padel 1" */
const habit = (x: C.Ctx, v: V.Venue, p: K.Customer) => p.weekday === null ? null : `${x.t('cu_usual', { d: new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar' : 'en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 1 + p.weekday))), t: C.fmtTime(at('2026-01-05', p.start_min!, v.tz), x.lang, v.tz) })}${x.comma}${p.court}`
const often = (x: C.Ctx, p: Pick<K.Customer, 'every' | 'visits'>) => p.every !== null && p.visits > 2 ? x.t(p.every === 1 ? 'cu_every1' : p.every === 2 ? 'cu_every2' : 'cu_every', { n: p.every }) : null
const ago = (x: C.Ctx, v: V.Venue, d: Date) => { const n = Math.round((Date.parse(today(v.tz)) - Date.parse(today(v.tz, d))) / 864e5); return n < 1 ? x.t('today') : n === 1 ? x.t('cl_ago1') : x.t('cl_ago', { n }) }
const Write = ({ x, v, p, what, cls = 'btn sm' }: { x: C.Ctx; v: V.Venue; p: K.Customer; what: K.Write; cls?: string }) => <form method="post" action={`${base(v)}/${p.ref}/message`} target="_blank"><button class={`${cls} say`} name="what" value={what} title={x.t('say_opens')}><C.Icon name="chat" />{x.t(what === 'invite' && p.state !== 'gone' && p.weekday !== null ? 'cw_usual' : `cw_${what}`)}</button></form>
const Ring = ({ x, p, cls = 'btn quiet sm' }: { x: C.Ctx; p: K.Customer; cls?: string }) => p.phone ? <a class={`${cls} say`} href={`tel:${p.phone}`} aria-label={`${x.t('call')}: ${p.name}`}><C.Icon name="phone" />{x.t('call')}</a> : null
/** In a list, only the one thing that matters most about somebody. The rest is on their own page. */
const Chief = ({ x, owes, missed, state, show }: { x: C.Ctx; owes?: string; missed: number; state: K.Customer['state']; /** In the list of no-shows, those come first. */ show?: K.Show[] }) => owes && !(missed && String(show) === 'missed') ? <span class="mk wait">{x.t('cu_owes_p', { p: owes })}</span>
  : missed > 0 ? <span class="mk">{x.t(missed === 1 ? 'cu_missed1' : 'cu_missed_n', { n: missed })}</span> : state !== 'some' ? <span class={`mk is-${state}`}>{x.t(`cs_${state}`)}</span> : null

/** Their number, or a small field to add it. */
const Phone = ({ x, v, p }: { x: C.Ctx; v: V.Venue; p: K.Customer }) => p.phone ? <a class="tel num" href={`tel:${p.phone}`} dir="ltr"><C.Icon name="phone" />{p.phone}</a>
  : <details class="addnum"><summary class="tel"><C.Icon name="phone" />{x.t('num_add')}</summary><form class="inline" method="post" action={`${base(v)}/${p.ref}/phone`}><input name="phone" type="tel" dir="ltr" maxlength={30} aria-label={`${x.t('phone')}: ${p.name}`} required /><button class="btn sm">{x.t('save')}</button></form></details>

type Weeks = Awaited<ReturnType<typeof K.weeks>>
/** Money of one or more currencies, never added together. */
const sums = (x: C.Ctx, s: Sums) => [...s].map(([cur, n]) => C.money(x.lang, n, cur)).join(' + ')
/** The numbers of one venue in the shape of those for all venues. */
const alone = (g: K.Groups, cur: string): K.AllGroups => { const m = (n: number): Sums => new Map(n ? [[cur, n]] : []); return { ...g, spent: m(g.spent), regular_spent: m(g.regular_spent), fresh_spent: m(g.fresh_spent), owed: m(g.owed) } }
/** The point in one sentence, who brings the money as a picture, how the weeks went, then one line for each thing worth doing. Every group is a filter of the list below. */
const Mix = ({ x, home, g, w, show }: { x: C.Ctx; /** The address of this page without a filter. */ home: string; g: K.AllGroups; w: { ago: number; visits: number; paid: Sums }[]; show?: K.Show[] }) => {
  const { t } = x, curs = [...g.spent.keys()], cur = curs.length === 1 ? curs[0]! : undefined, all = cur ? g.spent.get(cur)! : 0, minus = (s: Sums, ...less: Sums[]): Sums => new Map([...s].flatMap(([c, n]) => { const left = less.reduce((m, l) => m - (l.get(c) ?? 0), n); return left ? [[c, left]] : [] }))
  const others = g.all - g.regular - g.fresh, last = w.at(-1)?.visits ?? 0, more = last - (w.at(-2)?.visits ?? 0), part = (s: Sums) => (cur ? s.get(cur) ?? 0 : 0)
  // Pressed again, the filter goes.
  const on = (k: K.Show) => !!show?.includes(k), link = (k: K.Show) => ({ href: on(k) ? home : `${home}?show=${k}#who`, 'aria-current': on(k) ? 'true' as const : undefined, 'data-soft': true })
  const groups = ([['regular', g.regular, g.regular_spent, 'mx_people'], ['some', others, minus(g.spent, g.regular_spent, g.fresh_spent), 'mx_rest_n'], ['fresh', g.fresh, g.fresh_spent, 'mx_new']] as const).filter(([, n]) => n > 0)
  const todo = ([['idle', g.regular_idle], ['gone', g.gone], ['owe', g.owe], ['missed', g.missed]] as const).filter(([, n]) => n > 0), ago = (n: number) => t(['mw_now', 'ch_before', 'mw_ago2'][n] ?? 'mw_ago', { n }), visits = (n: number) => t(n === 1 ? 'mw_visit1' : 'mw_visits', { n })
  return <section class="panel stack crowd" data-fold="crowd"><div class={`crowd-two ${w.length > 1 ? '' : 'one'}`}>
    <div class="stack"><h2><small>{t(!g.spent.size ? 'mx_unpaid' : g.regular ? 'mx_90' : 'mx_lead0_s')}</small>{!g.regular ? t('mx_lead0') : cur ? t(g.regular === 1 ? 'mx_lead1' : 'mx_lead', { n: g.regular, p: percents(groups.map(([, , s]) => part(s)))[0]! }) : t(g.regular === 1 ? 'mx_people1' : 'mx_people', { n: g.regular })}</h2>
      <Ranks x={x} whole={!!cur} rows={groups.map(([k, n, spent, word]) => { const say = t(n === 1 && word !== 'mx_new' ? `${word}1` : word, { n }); return { name: k === 'some' ? say : <a {...link(k)}>{say}</a>, n: cur ? part(spent) : n, say: cur ? C.money(x.lang, part(spent), cur) : sums(x, spent) || n } })} /></div>
    {w.length > 1 && <div class="stack"><h3>{more ? t(more > 0 ? 'mw_more' : 'mw_less', { n: last, m: Math.abs(more) }) : t('mw_same', { n: last })}</h3>
      <Columns x={x} label={t('mw_label')} cols={w.map((k, i) => ({ value: k.visits, cap: i >= w.length - 2 ? String(k.visits) : undefined, tip: [ago(k.ago), visits(k.visits), ...(k.paid.size ? [sums(x, k.paid)] : [])] }))} />
      <p class="ends soft" aria-hidden="true"><span>{ago(w[0]!.ago)}</span><span>{t('mw_now')}</span></p></div>}</div>
    {todo.length > 0 && <ul class="crowd-list" aria-label={t('mx_do')}>{todo.map(([k, n]) => <li><a {...link(k)}><b class="num">{n}<small class="soft"> / {k === 'idle' ? g.regular : g.all}</small></b><Meter x={x} part={share(n, k === 'idle' ? g.regular : g.all)} /><span>{t(`ml_${k}${n === 1 ? '1' : ''}`, { p: sums(x, g.owed) })}</span><i>{on(k) ? <><C.Icon name="check" />{t('wh_on')}</> : t('mx_see')}</i></a></li>)}</ul>}</section>
}
/** The head of the list. It always says who is in it, and looks chosen while that is not everybody. */
const Who = ({ x, home, g, n, q, show, children }: { x: C.Ctx; home: string; g: Counts; /** How many the filter or the search leaves. */ n: number; q: string; show?: K.Show[]; children?: Child }) => { const { t } = x, some = !!show || !!q, name = !show ? t('wh_all') : show.length > 1 ? t('wh_groups', { n: show.length }) : t(`cg_${show[0]}`), all = g.all
  /** A press adds a group to the ones already chosen, or takes it out again, like the courts in the calendar. */
  const to = (k?: K.Show) => { const next = !k ? [] : show?.includes(k) ? show.filter((s) => s !== k) : K.SHOW.filter((s) => s === k || show?.includes(s)), p = new URLSearchParams({ ...(next.length ? { show: next.join(',') } : {}), ...(q ? { q } : {}) }); return `${home}${p.size ? `?${p.toString().replaceAll('%2C', ',')}` : ''}` }
  return <section class={`panel whobox ${some ? 'some' : ''}`} id="who" aria-labelledby="who-h"><div class="whohead"><div class="stack tight"><h2 id="who-h" class="num">{name}{q && <>{x.comma}{t('wh_q', { q })}</>}{': '}{some ? t('wh_of', { n, m: all }) : all}</h2><p class="soft">{t(!show ? 'cgs_all' : show.length > 1 ? 'cgs_any' : `cgs_${show[0]}`)}</p></div>
    <form class="cfind" method="get" action={home}>{show && <input type="hidden" name="show" value={show.join(',')} />}<input name="q" type="search" value={q} maxlength={60} dir="auto" autocomplete="off" placeholder={t('cu_find')} aria-label={t('cu_find')} /><button class="btn quiet">{t('search_btn')}</button></form>
      <nav class="chips whopick" aria-label={t('wh_pick')}><a data-soft href={to()} aria-current={show ? undefined : 'true'}>{t('wh_all')} <span class="num">{all}</span></a>{(['owe', 'gone', 'idle', 'regular', 'fresh', 'missed'] as const).map((k) => [k, inGroup(g, k)] as const).filter(([k, n]) => n > 0 || show?.includes(k)).map(([k, n]) => <a data-soft href={to(k)} aria-current={show?.includes(k) ? 'true' : undefined}>{t(`cg_${k}`)} <span class="num">{n}</span></a>)}</nav></div>
    <div data-live="people">{children}</div></section> }

const offersAt = (v: V.Venue, show?: K.Show[]) => `/manage/${v.slug}/offers${show ? `?show=${show.join(',')}` : ''}`
/** The way from the customers to an offer. */
const OfferBox = ({ x: { t }, children }: { x: C.Ctx; children?: Child }) => <section class="panel" id="offer"><div class="row between"><div class="stack tight"><h2>{t('of_title')}</h2><p class="soft">{t('of_lead')}</p></div>{children}</div></section>

type Packs = Parameters<typeof PackageBox>[0]

const List = ({ x, v, q, show, r, g, w, packs }: { packs?: Packs; w: Weeks; x: C.Ctx; v: V.Venue; q: string; show?: K.Show[]; r: Awaited<ReturnType<typeof K.customers>>; g: K.Groups }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), one = alone(g, v.currency)
  return <Frame x={x} v={v} on="customers">
    {g.all > 0 && <Mix x={x} home={base(v)} g={one} w={w.map((k) => ({ ...k, paid: new Map(k.paid ? [[v.currency, k.paid]] : []) }))} show={show} />}
    {g.all > 0 && !x.practice && <OfferBox x={x}><a class="btn say" href={offersAt(v, show)}><C.Icon name="chat" />{t('of_btn')}</a></OfferBox>}
    {packs && <PackageBox {...packs} />}
    <Who x={x} home={base(v)} g={g} q={q} show={show} n={r.found}>
      {r.list.length ? <ul class="list people brief1">{r.list.map((p) => { const what = K.nextStep(p); return <li>
        <div class="who"><h3><a class="plain" href={`${base(v)}/${p.ref}`}>{p.name}</a></h3><Phone x={x} v={v} p={p} /></div>
        <p class="marks"><Chief x={x} owes={p.owed > 0 ? cash(p.owed) : undefined} missed={p.missed} state={p.state} show={show} /></p>
        <div class="habit"><p class="num">{p.next ? t('cu_next', { d: C.fmtDay(p.next, x.lang, v.tz, t), t: C.fmtTime(p.next, x.lang, v.tz) }) : p.last_visit ? t('cu_here', { d: ago(x, v, p.last_visit) }) : ''}</p></div>
        <div class="worth num"><b>{cash(p.spent)}</b><small class="soft">{t(p.visits === 1 ? 'cu_n1' : 'cu_n', { n: p.visits })}</small></div>
        <div class="row end">{wroteLately(p) ? <span class="tag">{t('cu_wrote', { d: ago(x, v, p.wrote!) })}</span> : what && <Write x={x} v={v} p={p} what={what} cls={show && !(show.length === 1 && show[0] === 'missed') ? 'btn sm' : 'btn quiet sm'} />}</div></li> })}</ul>
        : <p class="soft">{t(q || show ? 'cu_no_match' : 'cu_none')}</p>}
      {r.more && <p class="soft">{t('cu_more', { n: r.list.length })}</p>}</Who>
  </Frame>
}
type Counts = Omit<K.Groups, 'spent' | 'regular_spent' | 'fresh_spent' | 'owed'>
const inGroup = (g: Counts, k: K.Show) => ({ regular: g.regular, idle: g.regular_idle, gone: g.gone, fresh: g.fresh, owe: g.owe, missed: g.missed })[k]

type Everybody = Awaited<ReturnType<typeof K.everywhere>>
type AtOne = K.Everywhere['at'][number]
/** The logos of the venues somebody plays at. */
const Plays = ({ x, at: some }: { x: C.Ctx; at: AtOne[] }) => { const place = (a: AtOne) => x.mine.findIndex((m) => m.id === a.venue.id), at = [...some].sort((a, b) => place(a) - place(b)), few = at.length > 2 ? 1 : 2; return <span class="plays"><span class="sr">{x.t('wh_plays', { v: at.map((a) => C.venueName(x, a.venue)).join(x.comma) })}</span>{at.slice(0, few).map(({ venue: v }) => <span title={C.venueName(x, v)}><Logo x={x} v={x.mine.find((m) => m.id === v.id) ?? v} /></span>)}{at.length > few && <b class="num" aria-hidden="true">+{at.length - few}</b>}</span> }
const AllMarks = ({ x, p }: { x: C.Ctx; p: K.Everywhere }) => <>
  {p.state !== 'some' && <span class={`mk is-${p.state}`}>{x.t(`cs_${p.state}`)}</span>}
  {p.owed.size > 0 && <span class="mk wait">{x.t('cu_owes_p', { p: sums(x, p.owed) })}</span>}
  {p.missed > 0 && <span class="mk">{x.t(p.missed === 1 ? 'cu_missed1' : 'cu_missed_n', { n: p.missed })}</span>}</>
const wroteLately = (p: Pick<K.Customer, 'wrote'>) => !!p.wrote && Date.now() - +p.wrote < 7 * 864e5
/** A message goes out in the name of one venue. With one that has a reason to write, that is the one; with more, the person picks. */
const reasons = (p: K.Everywhere) => { const all = p.at.map((a) => ({ ...a, what: K.nextStep(a.p) })).filter((a): a is AtOne & { what: K.Write } => !!a.what && !wroteLately(a.p)), owe = all.filter((a) => a.what === 'owe')
  // Somebody who has a game at one venue is not asked back by the other.
  return owe.length ? owe : p.next ? [] : all.filter((a) => a.what === all[0]!.what) }
const Say = ({ x, p, cls }: { x: C.Ctx; p: K.Everywhere; cls: string }) => { const { t } = x, from = reasons(p), id = `say-${p.ref}`
  if (from.length < 2) return from[0] ? <Write x={x} v={from[0].venue} p={from[0].p} what={from[0].what} cls={cls} /> : null
  return <><button type="button" class={`${cls} say`} popovertarget={id}><C.Icon name="chat" />{t(`cw_${from[0]!.what}`)}</button>
    <div class="pop fromwhere" id={id} popover="auto"><div class="stack tight"><h2>{t('wh_from')}</h2><p class="soft">{t('wh_from_s', { n: p.name })}</p></div><ul class="list">{from.map(({ venue: v, p: c, what }) => <li><span class="named"><Logo x={x} v={x.mine.find((m) => m.id === v.id) ?? v} /><span><b>{C.venueName(x, v)}</b>{what === 'owe' && <small class="num">{t('cu_owes_p', { p: C.money(x.lang, c.owed, v.currency) })}</small>}</span></span><Write x={x} v={v} p={c} what={what} cls="btn sm" /></li>)}</ul></div></>
}
const ALL = '/manage/customers'
const Bar = ({ x, deep, on }: { x: C.Ctx; deep?: boolean; on?: string }) => { const q = deep ? '' : along(x, 'show', 'q'); return <VenueBar x={x} on={on} all={ALL + q} to={(s) => `/manage/${s}/customers${q}`} /> }
/** Everybody at every venue of this owner, or at some of them, each person once. */
const AllList = ({ x, r, w, q, show, venues, packs }: { packs?: Packs; x: C.Ctx; venues: C.Ctx['mine']; r: Everybody; w: Map<number, { visits: number; paid: Sums }>; q: string; show?: K.Show[] }) => {
  const { t } = x, g = r.groups, first = Math.max(-1, ...w.keys()), on = C.namesOf(x.mine, venues), home = on ? `/manage/${on}/customers` : ALL, title = `${t('cu_tab')}${x.comma}${on ? venues.map((v) => C.venueName(x, v)).join(x.comma) : t('o_all')}`
  return <C.Page x={x} title={title} venue={{ on: 'customers' }}><h1 class="sr">{title}</h1><Bar x={x} on={on} />
    {g.all > 0 && <Mix x={x} home={home} g={g} w={Array.from({ length: first + 1 }, (_, k) => ({ ago: first - k, visits: 0, paid: new Map(), ...w.get(first - k) }))} show={show} />}
    {g.all > 0 && !x.practice && <OfferBox x={x}><button type="button" class="btn say" popovertarget="offer-from"><C.Icon name="chat" />{t('of_btn')}</button>
      <div class="pop fromwhere" id="offer-from" popover="auto"><div class="stack tight"><h2>{t('wh_from')}</h2><p class="soft">{t('wh_offer_s')}</p></div><ul class="vpicks">{venues.map((v) => <li><a href={offersAt(v, show)}><Logo x={x} v={v} /><b>{C.venueName(x, v)}</b></a></li>)}</ul></div></OfferBox>}
    {packs && <PackageBox {...packs} />}
    <Who x={x} home={home} g={g} q={q} show={show} n={r.found}>
      {r.list.length ? <ul class="list people everywhere brief1">{r.list.map((p) => { const near = p.next ? p.at.find((a) => +(a.p.next ?? 0) === +p.next!)!.venue : p.at[0]!.venue; return <li>
        <Plays x={x} at={p.at} />
        <div class="who"><h3><a class="plain" href={`${ALL}/${p.ref}`}>{p.name}</a></h3>{p.phone ? <a class="tel num" href={`tel:${p.phone}`} dir="ltr"><C.Icon name="phone" />{p.phone}</a> : <Phone x={x} v={p.at[0]!.venue} p={p.at[0]!.p} />}</div>
        <p class="marks"><Chief x={x} owes={p.owed.size > 0 ? sums(x, p.owed) : undefined} missed={p.missed} state={p.state} show={show} /></p>
        <div class="habit"><p class="num">{p.next ? t('cu_next', { d: C.fmtDay(p.next, x.lang, near.tz, t), t: C.fmtTime(p.next, x.lang, near.tz) }) : p.last_visit ? t('cu_here', { d: ago(x, near, p.last_visit) }) : ''}</p></div>
        <div class="worth num"><b>{sums(x, p.spent) || C.money(x.lang, 0, p.at[0]!.venue.currency)}</b><small class="soft">{t(p.visits === 1 ? 'cu_n1' : 'cu_n', { n: p.visits })}</small></div>
        <div class="row end">{reasons(p).length ? <Say x={x} p={p} cls={show && !(show.length === 1 && show[0] === 'missed') ? 'btn sm' : 'btn quiet sm'} /> : wroteLately(p) && <span class="tag">{t('cu_wrote', { d: ago(x, near, p.wrote!) })}</span>}</div></li> })}</ul>
        : <p class="soft">{t(q || show ? 'cu_no_match' : 'cu_none')}</p>}
      {r.more && <p class="soft">{t('cu_more', { n: r.list.length })}</p>}</Who>
  </C.Page>
}
/** Somebody who plays at several venues: together on top, then one line for each venue, which leads to their games there. */
const AllOne = ({ x, p }: { x: C.Ctx; p: K.Everywhere }) => { const { t } = x, tz = p.at[0]!.venue.tz
  return <C.Page x={x} title={p.name} venue={{ on: 'customers' }}><Bar x={x} deep /><C.Way to={ALL} name={t('cu_tab')} />
    <div class="row between"><div class="stack tight"><h1 class="upper0">{p.name}</h1><div class="row">{p.phone && <a class="tel num" href={`tel:${p.phone}`} dir="ltr"><C.Icon name="phone" />{p.phone}</a>}<AllMarks x={x} p={p} /></div></div>
      {p.phone && <div class="row"><a class="btn quiet say" href={`tel:${p.phone}`}><C.Icon name="phone" />{t('call')}</a><a class="btn quiet say" href={waLink('', p.phone)} rel="noopener" target="_blank"><C.Icon name="chat" />{t('whatsapp')}</a></div>}</div>
    <dl class="figures num three-up"><div class="main"><dt>{t('cu_spent')}</dt><dd>{sums(x, p.spent) || C.money(x.lang, 0, p.at[0]!.venue.currency)}</dd></div><div><dt>{t('cu_visits')}</dt><dd>{p.visits}</dd>{p.first_visit && <small class="soft">{t('cu_since', { d: C.fmtDay(p.first_visit, x.lang, tz) })}</small>}</div><div><dt>{t('cu_miss')}</dt><dd>{p.missed ? t('st_of', { n: p.missed, m: p.missed + p.visits }) : '0'}</dd></div></dl>
    <section class="panel stack"><h2>{t('wh_where')}</h2><ul class="list people perhouse">{p.at.map(({ venue: v, p: c }) => { const what = K.nextStep(c); return <li>
      <a class="named plain" href={`${base(v)}/${c.ref}`}><Logo x={x} v={x.mine.find((m) => m.id === v.id) ?? v} /><b>{C.venueName(x, v)}</b></a>
      <div class="habit"><p>{habit(x, v, c) ?? often(x, c) ?? t(c.visits || c.missed ? 'cu_nohabit' : 'cu_first')}</p><p class="soft num">{c.next ? t('cu_next', { d: C.fmtDay(c.next, x.lang, v.tz, t), t: C.fmtTime(c.next, x.lang, v.tz) }) : c.last_visit ? t('cu_here', { d: ago(x, v, c.last_visit) }) : ''}</p></div>
      <div class="worth num"><b>{C.money(x.lang, c.spent, v.currency)}</b><small class="soft">{t(c.visits === 1 ? 'cu_n1' : 'cu_n', { n: c.visits })}</small></div>
      <div class="row end">{c.owed > 0 && <span class="mk wait">{t('cu_owes_p', { p: C.money(x.lang, c.owed, v.currency) })}</span>}{what && !wroteLately(c) && <Write x={x} v={v} p={c} what={what} cls="btn quiet sm" />}<a class="btn quiet sm" href={`${base(v)}/${c.ref}`} aria-label={`${t('wh_games')}: ${C.venueName(x, v)}`}>{t('wh_games')}</a></div></li> })}</ul></section>
  </C.Page>
}

/** Keeps a line of Arabic running from the right when it starts with a court's English name, also in WhatsApp. */
const RTL = '\u200f'
const ABOUT = ['today', 'tomorrow', 'own'] as const
type About = (typeof ABOUT)[number]
/** Groups that can be ticked at once. `all` is everybody in the list. */
const GROUPS = ['all', 'regular', 'idle', 'gone', 'fresh'] as const
type Group = (typeof GROUPS)[number]
const belongs = (p: K.Customer, g: Group) => g === 'all' || (g === 'idle' ? K.idle(p) : p.state === g)
interface OfferData { about: About; texts: Record<About, string | null>; can: K.Customer[]; /** The groups it starts with, and everybody who is ticked. */ groups: Group[]; ticked: Set<number>; bare: number; mute: number; more: boolean }
const LIMIT = 200
/** What, who and the words, each already chosen. The people are in a panel that opens from their line. app.js keeps the groups, the people, that line and the button in step. */
const Offer = ({ x, v, o }: { x: C.Ctx; v: V.Venue; o: OfferData }) => {
  const { t } = x, on = o.can.filter((p) => o.ticked.has(p.ref)), named = (g: Group) => t(g === 'all' ? 'of_all' : `cg_${g}`), left = [o.bare > 0 && t('of_bare', { n: o.bare }), o.mute > 0 && t('of_mute', { n: o.mute }), o.more && t('of_first', { n: LIMIT })].filter(Boolean).map((s) => <p class="soft">{s}</p>)
  if (!o.can.length) return <section class="panel stack"><p>{t('of_nobody')}</p>{left}</section>
  return <form class="panel offer" method="post" action={`/manage/${v.slug}/offers/send`} data-offer>
    <fieldset><legend>{t('of_about')}</legend><div class="tabs2">{ABOUT.map((k) => <label><input type="radio" name="about" value={k} checked={k === o.about} disabled={o.texts[k] === null} /><span>{t(`of_${k}`)}{o.texts[k] === null && <small>{t('of_full')}</small>}</span></label>)}</div></fieldset>
    <fieldset><legend>{t('of_to')}</legend>
      <button type="button" class="of-who" popovertarget="of-pick" aria-haspopup="dialog"><b><span data-who data-own={t('of_picked')} data-none={t('of_go0')} data-comma={x.comma}>{o.groups.map(named).join(x.comma) || t(on.length ? 'of_picked' : 'of_go0')}</span> <span class="num" data-n>{on.length || ''}</span></b><i>{t('tl_change')}</i><span class="soft" data-names>{on.map((p) => p.name).join(x.comma)}</span></button></fieldset>
    <fieldset class="of-text"><legend>{t('of_text')}</legend>
      <div class="letter"><p>{t('of_hi', { n: '\0' }).split('\0').flatMap((s, i) => i ? [<i>{t('of_name')}</i>, s] : [s])}</p><div class="of-each">{ABOUT.map((k) => o.texts[k] !== null && <textarea data-for={k} name={`text_${k}`} rows={k === 'own' ? 4 : o.texts[k]!.split('\n').length + 1} maxlength={900} dir="auto" aria-label={`${t('of_text')}: ${t(`of_${k}`)}`}>{o.texts[k]}</textarea>)}</div></div>
      <div class="of-each">{(['today', 'tomorrow'] as const).map((k) => o.texts[k] !== null && <p class="soft" data-for={k}>{t('of_change')} <a href={`/manage/prices?venue=${v.slug}&when=${k === 'today' ? today(v.tz) : addDays(today(v.tz), 1)}`}>{t('of_prices')}</a></p>)}</div></fieldset>
    <div class="stack of-end"><button class="btn say full" data-send data-one={t('of_go1')} data-many={t('of_go_n', { n: '{n}' })} data-none={t('of_go0')}>{t('of_go')}</button><p class="soft">{t('of_how')}</p></div>
    <div class="pop" id="of-pick" popover="auto" role="dialog" aria-labelledby="of-pick-h"><h2 id="of-pick-h">{t('of_to')}</h2>
      <div class="of-groups" role="group" aria-label={t('of_groups')}>{GROUPS.map((g) => [g, o.can.filter((p) => belongs(p, g)).length] as const).filter(([, n]) => n > 0).map(([g, n]) => <label class="opt"><input type="checkbox" name="group" value={g} autocomplete="off" /><span>{named(g)}</span><span class="num soft">{n}</span></label>)}</div>
      <details open={!o.groups.length}><summary>{t('of_people')}</summary>
        <input class="js" hidden type="search" data-find=".tickers li" placeholder={t('of_find')} aria-label={t('of_find')} autocomplete="off" />
        <ul class="tickers">{o.can.map((p) => <li><label class="opt"><input type="checkbox" name="to" value={p.ref} checked={o.ticked.has(p.ref)} data-in={GROUPS.filter((g) => belongs(p, g)).join(' ')} /><span><bdi>{p.name}</bdi>{wroteLately(p) && <small>{t('cu_wrote', { d: ago(x, v, p.wrote!) })}</small>}</span></label></li>)}</ul></details>
      {left}<button type="button" class="btn full" popovertarget="of-pick" popovertargetaction="hide">{t('cal_ok')}</button></div></form>
}
const Offers = ({ x, v, o }: { x: C.Ctx; v: V.Venue; o: OfferData }) => <Frame x={x} v={v} on="customers" way={{ title: x.t('of_title') }}><Offer x={x} v={v} o={o} /></Frame>

/** One person after the other. The address holds who was chosen and who was skipped, so a phone that drops the page while WhatsApp is open finds its place again. */
interface Turn { people: Awaited<ReturnType<typeof K.picked>>; skip: number[]; since: number; text: string; now?: number }
const Send = ({ x, v, o }: { x: C.Ctx; v: V.Venue; o: Turn }) => {
  const { t } = x, done = (p: K.Customer) => !!p.wrote && +p.wrote >= o.since, open = o.people.filter((p) => !done(p)), cur = open.find((p) => p.asked === o.now) ?? open.find((p) => !o.skip.includes(p.asked)), skipped = open.filter((p) => p !== cur && o.skip.includes(p.asked))
  const to = (i: { skip: number[]; now?: number }) => sendUrl(v, { to: o.people.map((p) => p.asked), text: o.text, since: o.since, ...i })
  return <Frame x={x} v={v} on="customers" way={{ to: `/manage/${v.slug}/offers?${new URLSearchParams({ about: 'own', to: o.people.map((p) => p.asked).join('.'), text: o.text })}`, name: t('of_edit'), title: t('of_title') }}>
    <section class="panel sender">
      <div class="stack"><Meter x={x} part={share(o.people.filter((p) => p !== cur && (done(p) || o.skip.includes(p.asked))).length, o.people.length)} />
        <div role="status">{cur ? <h2><bdi>{cur.name}</bdi>{x.comma}<span class="num">{t('of_at', { i: o.people.indexOf(cur) + 1, m: o.people.length })}</span></h2> : <><h2>{t('of_done')}</h2><p>{t('of_done_s', { n: o.people.length - open.length, k: skipped.length })}</p></>}</div>
        {cur ? <div class="row"><form method="post" action={`/manage/${v.slug}/offers`} target="_blank" data-next><input type="hidden" name="text" value={o.text} /><button class="btn say full" name="to" value={cur.ref} aria-label={`${t('of_open')}: ${cur.name}`}><C.Icon name="chat" />{t('of_open')}</button></form>
          <a class="btn quiet" data-soft href={to({ skip: [...new Set([...o.skip, cur.asked])] })}><span class="js" hidden>{t('of_skip')}</span><noscript>{t('of_next')}</noscript></a></div>
          : <p><a class="btn" href={base(v)}>{t('cu_back')}</a></p>}</div>
      <ol class="turns">{o.people.map((p) => <li class={done(p) ? 'done' : undefined} aria-current={p === cur ? 'step' : undefined}>{done(p) ? <><span>{p.name}</span><small><C.Icon name="check" />{t('of_opened')}</small></> : p === cur ? <><span>{p.name}</span><small>{t('of_now')}</small></>
        : <a data-soft href={to({ skip: o.skip.filter((n) => n !== p.asked), now: p.asked })} aria-label={`${t('of_write')}: ${p.name}`}><span>{p.name}</span>{o.skip.includes(p.asked) && <small>{t('of_skipped')}</small>}</a>}</li>)}</ol>
      {cur && <p class="letter sent" dir="auto">{t('of_hi', { n: cur.name })}{'\n'}{o.text}</p>}</section>
  </Frame>
}
const numbers = (s: string | undefined) => [...new Set((s ?? '').split('.').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, LIMIT)
const sendUrl = (v: V.Venue, i: { to: number[]; skip?: number[]; now?: number; text: string; since: number }) => `/manage/${v.slug}/offers/send?${new URLSearchParams({ to: i.to.join('.'), ...(i.skip?.length ? { skip: i.skip.join('.') } : {}), ...(i.now ? { now: String(i.now) } : {}), since: String(i.since), text: i.text })}`

const One = ({ x, v, r: { person: p, visits }, usual, holds, loyal }: { loyal?: Pick<Parameters<typeof CardAt>[0], 'card' | 'on' | 'base'>; holds: P.Pass[]; x: C.Ctx; v: V.Venue; r: Awaited<ReturnType<typeof K.customer>>; usual: Awaited<ReturnType<typeof K.usualFree>> }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), others = p.names.filter((n: string) => n.trim().toLowerCase() !== p.name.trim().toLowerCase()), what = K.nextStep(p), coming = visits.filter((b) => +b.ends > Date.now() && ['pending', 'confirmed'].includes(b.status)).reverse(), before = visits.filter((b) => !coming.includes(b))
  const Visit = ({ b }: { b: K.Visit }) => { const left = b.price_minor - b.paid_minor, over = +b.ends <= Date.now(); return <li>
    <div><h3 class="num"><a class="plain" href={`/manage/${v.slug}/bookings/${b.id}`}>{C.fmtDay(b.starts, x.lang, v.tz, t)}</a></h3><p class="soft small num">{C.fmtTime(b.starts, x.lang, v.tz)}{x.comma}{b.court}{b.note && <>{x.comma}{b.note}</>}</p>{b.customer_note && <C.Wish x={x} b={b} />}</div>
    <p class="row">{!(over && ['confirmed', 'completed'].includes(b.status)) && <C.Status x={x} b={b} />}{['confirmed', 'completed'].includes(b.status) && over && (left > 0 ? <span class="tag wait">{t('cu_owes_p', { p: cash(left) })}</span> : <span class="tag ok">{t(b.price_minor ? 'paid' : 'p_free')}</span>)}</p></li> }
  const add = (date?: string, court?: number, time?: number) => `/manage/${v.slug}?${new URLSearchParams({ ...(date ? { date } : {}), ...(court ? { court: String(court) } : {}), ...(time !== undefined ? { time: hhmm(time % 1440) } : {}), ...(usual && date ? { minutes: String(usual.minutes) } : {}), for: String(p.ref), add: '1' })}#add`
  // A late game is booked on the day after midnight, because the form asks for the clock.
  const slot = usual && (usual.start_min >= 1440 ? { date: addDays(usual.date, 1), min: usual.start_min - 1440 } : { date: usual.date, min: usual.start_min })
  return <Frame x={x} v={v} on="customers" way={{ title: p.name, own: true }}>
    <div class="row between"><div class="stack tight"><h1 class="upper0">{p.name}</h1><div class="row"><Phone x={x} v={v} p={p} />{p.state !== 'some' && <span class={`mk is-${p.state}`}>{t(`cs_${p.state}`)}</span>}</div>{p.phone && others.length > 0 && <p class="soft small">{t('cu_names', { n: others.join(x.comma) })}</p>}</div>
      <div class="row one-do"><Ring x={x} p={p} cls="btn quiet" />{p.phone && <a class="btn quiet say" href={waLink('', p.phone)} rel="noopener" target="_blank"><C.Icon name="chat" />{t('whatsapp')}</a>}<a class="btn" href={add()}>{t('cu_book')}</a></div></div>
    <section class="panel onebox">{(what || slot) && <div class="stack nextstep"><h3>{t(what ? `cn_${what}` : 'cn_usual')}</h3><p class="soft">{what === 'owe' ? t(p.owed_n === 1 ? 'cn_owe_1' : 'cn_owe_s', { n: p.owed_n, p: cash(p.owed) }) : usual ? t('cn_free', { d: C.fmtDay(usual.at, x.lang, v.tz, t), t: C.fmtTime(usual.at, x.lang, v.tz), c: usual.court }) : t('cn_plain')}</p>
      <div class="row">{what && <Write x={x} v={v} p={p} what={what} cls="btn" />}{slot && <a class="btn quiet" href={add(slot.date, usual!.court_id, slot.min)}>{t('cu_book_usual')}</a>}{p.wrote && <span class="soft small">{t('cu_wrote', { d: ago(x, v, p.wrote) })}</span>}</div></div>}
    <dl class="figures num four"><div class="main"><dt>{t('cu_spent')}</dt><dd>{cash(p.spent)}</dd></div><div><dt>{t('cu_visits')}</dt><dd>{p.visits}</dd>{p.first_visit && <small class="soft">{t('cu_since', { d: C.fmtDay(p.first_visit, x.lang, v.tz) })}</small>}</div><div><dt>{t('cu_usually')}</dt><dd class="words">{habit(x, v, p) ?? t('cu_nohabit')}</dd>{often(x, p) && <small class="soft">{often(x, p)}</small>}</div><div><dt>{t('cu_miss')}</dt><dd>{p.missed ? t('st_of', { n: p.missed, m: p.missed + p.visits }) : '0'}</dd></div></dl></section>
    <Holds x={x} v={v} list={holds} />
    {loyal && (loyal.card || loyal.on) && <section class="panel"><CardAt x={x} v={v} {...loyal} to={`/manage/${v.slug}/loyalty/card`} fields={{ phone: p.phone!, name: p.name, ref: p.ref }} /></section>}
    {coming.length > 0 && <section class="stack"><h2>{t('cu_coming')}</h2><ul class="list panel">{coming.map((b) => <Visit b={b} />)}</ul></section>}
    {before.length > 0 && <section class="stack"><div><h2>{t('cu_before_n', { n: p.name })}</h2><p class="soft small">{t('cu_before_s', { v: C.venueName(x, v) })}</p></div><ul class="list panel">{before.slice(0, 8).map((b) => <Visit b={b} />)}{before.length > 8 && <li><details class="rest"><summary>{t('show_all', { n: before.length })}</summary><ul class="list">{before.slice(8).map((b) => <Visit b={b} />)}</ul></details></li>}</ul></section>}
    {p.phone && <section class="row between"><p class="soft small">{t(p.quiet ? 'of_quiet_on' : 'of_quiet_off')}</p><C.Post to={`${base(v)}/${p.ref}/quiet`} fields={{ on: p.quiet ? 0 : 1 }} label={t(p.quiet ? 'of_again' : 'of_stop')} /></section>}
  </Frame>
}

/** The day for the owner, once the cash is counted: what came in, how full it was, what is open. */
const dayText = (x: C.Ctx, v: V.Venue, r: Awaited<ReturnType<typeof K.cash>>, g: Glance, next: number) => { const { t } = x, d = g.week.days.at(-1)!, cash = (n: number) => C.money(x.lang, n, v.currency), k = r.counts[0]!, hours = (min: number) => Math.round(min / 30) / 2
  return [`${C.venueName(x, v)}${x.comma}${C.fmtDay(d.day, x.lang, 'UTC')}`, t('dy_in', { p: cash(d.income) }), ...(d.open_minutes ? [t('dy_hours', { n: hours(d.minutes), m: hours(d.open_minutes) })] : []), `${t('cc_title')}: ${k.difference === 0 ? t('cc_ok') : t(k.difference < 0 ? 'cc_short' : 'cc_over', { p: cash(Math.abs(k.difference)) })}`, g.unpaid.n ? t('dy_due', { n: g.unpaid.n, p: cash(g.unpaid.minor) }) : t('dy_paid'), t('dy_next', { n: next })].join('\n') }
const Cash = ({ x, v, r, text, cut, games }: { /** Paid from a package at the front desk. */ games: K.PassGame[]; /** Cancelled or made cheaper at the front desk. */ cut: K.Cut[]; x: C.Ctx; v: V.Venue; r: Awaited<ReturnType<typeof K.cash>>; text?: string }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), cur = { c: unit(x, v.currency).name }, when = (d: Date) => `${C.fmtDay(d, x.lang, v.tz, t)}${x.comma}${C.fmtTime(d, x.lang, v.tz)}`
  const cutN = new Set(cut.map((e) => e.booking_id)).size, verdict = (n: number) => n === 0 ? t('cc_ok') : t(n < 0 ? 'cc_short' : 'cc_over', { p: cash(Math.abs(n)) })
  return <Frame x={x} v={v} on="desk" page="/cash" way={{ to: homeAt(v.slug), name: t('hm_home'), title: t('cc_title') }}>
    <div class="two"><section class="panel stack">
      <CashCount x={x} v={v} to={`/manage/${v.slug}/cash`} till={r} />
      {r.rows.length > 0 && <details><summary>{t('cc_list', { n: r.rows.length })}</summary><ul class="list f-more">{r.rows.map((p) => <li><span>{C.called(x, p)}{x.comma}<span class="soft num">{C.fmtTime(p.created_at, x.lang, v.tz)}</span></span><b class="num">{cash(p.amount_minor)}</b></li>)}</ul></details>}
      {cut.length > 0 && <details id="cut"><summary>{t(cutN === 1 ? 'cc_cut1' : 'cc_cut', { n: cutN })}</summary><ul class="list f-more">{cut.map((e) => { const d = describe(x, e); return <li><div class="stack tight"><h3>{d.title}</h3>{d.rows.map((k) => <p class="num">{k.label && <span class="soft">{k.label}: </span>}<s><span class="sr">{t('h_from')} </span>{k.from}</s> <span class="sr">{t('h_to')}</span><b>{k.to}</b></p>)}<p class="num">{d.notes}</p>
        <p class={`num ${e.paid || e.back ? 'wait' : 'soft'}`}>{[e.paid > 0 && t('cc_cut_paid', { p: cash(e.paid) }), e.back > 0 && t('cc_cut_back', { p: cash(e.back) })].filter(Boolean).join(x.comma) || t('cc_cut_none')}</p><p class="soft small num">{when(e.at)}{x.comma}{d.who}</p></div></li> })}</ul></details>}
      {games.length > 0 && <details id="games"><summary>{t(games.length === 1 ? 'cc_pass1' : 'cc_pass', { n: games.length })}</summary><ul class="list f-more">{games.map((e) => <li><div class="stack tight"><h3><bdi>{e.customer}</bdi></h3><p class={e.other ? 'wait' : 'soft'}>{t('cc_pass_of', { n: e.holder })}</p><p class="soft small num">{when(e.at)}{x.comma}{describe(x, e).who}</p></div></li>)}</ul></details>}
    </section>
    {text && <section class="panel stack"><div><h2>{t('dy_title')}</h2><p class="soft">{t('dy_s')}</p></div><p class="daytext num">{text}</p><p><a class="btn" href={waLink(text)} target="_blank" rel="noopener"><C.Icon name="chat" />{t('dy_send')}</a></p></section>}
    {r.counts.length > 0 && <section class="panel stack"><h2>{t('cc_before')}</h2><ul class="list">{r.counts.map((k, i) => <li><div><h3 class="num">{cash(k.counted_minor)}</h3><p class="soft small num">{when(k.at)}{k.who && <>{x.comma}{k.who}</>}{k.out_minor > 0 && <>{x.comma}{t('cq_was', { p: cash(k.out_minor) })}</>}{k.note && <>{x.comma}{k.note}</>}</p>{i === 0 && <TookOut x={x} v={v} to={`/manage/${v.slug}/cash`} k={k} />}</div>
      <div class="row"><span class={`tag ${k.difference === 0 ? 'ok' : k.difference < 0 ? 'bad' : 'wait'}`}>{k.first && !k.difference && !k.out_minor ? t('cq_set') : verdict(k.difference)}</span>{i === 0 && <C.Post to={`/manage/${v.slug}/cash`} fields={{ undo: k.id }} label={t('cc_undo')} />}</div></li>)}</ul></section>}</div>
  </Frame>
}

export function registerCustomers(app: App, { db, cfg, me, id, form, go }: Kit) {
  /** What is sold ahead, venue by venue. A practice venue has none of it. */
  const packs = async (x: C.Ctx, user: Parameters<typeof K.customers>[1], venues: V.Venue[], c: Ctx): Promise<Packs | undefined> => x.practice ? undefined : { x, open: c.req.query('packs') === '1', rows: await Promise.all(venues.map((v) => packOf(db, user, v, (c.req.query('pq') ?? '').slice(0, 60), !!cfg.wallets))) }
  const offerData = async (x: C.Ctx, user: Parameters<typeof K.customers>[1], v: V.Venue, q: { show?: string; about?: string; to?: string; text?: string }): Promise<OfferData> => {
    const { t } = x, r = await K.customers(db, user, v, { limit: LIMIT }), can = r.list.filter((p) => p.phone && !p.quiet), link = v.status === 'live' && t('cx_book', { u: bookLink(cfg.baseUrl, v.slug, 'whatsapp') }), name = { v: C.venueName(x, v) }
    const or = new Intl.ListFormat(x.lang === 'ar' ? 'ar' : 'en-GB', { type: 'disjunction' }), cost = (f: { price: number; top: number }) => t(f.price === f.top ? 'of_price' : 'of_from', { p: C.money(x.lang, f.price, v.currency) })
    const mark = x.lang === 'ar' ? RTL : ''
    const times = async (k: 'today' | 'tomorrow') => {
      const free = await K.freeTimes(db, v, addDays(today(v.tz), k === 'today' ? 0 : 1)), same = new Set(free.map(cost)).size === 1
      if (!free.length) return null
      return [t(`of_${k}_text`, name), '', ...free.map((f) => `${mark}${f.court}${mark}: ${or.format(f.times.map((d) => C.fmtTime(d, x.lang, v.tz)))}${same ? '' : `${x.comma}${cost(f)}`}`), ...(same ? [cost(free[0]!)] : []), '', link].filter((s) => s !== false).join('\n')
    }
    const texts = { today: await times('today'), tomorrow: await times('tomorrow'), own: clip(q.text, 900) || [t('of_own_text', name), link].filter(Boolean).join('\n') }
    // People stay ticked when somebody comes back to change the words, also those past the limit of the list. Otherwise it starts with the group most worth telling: one that has nothing booked, and that was not all written to this week.
    const back = q.to ? await K.picked(db, user, v, numbers(q.to)) : undefined, many = [...can, ...(back ?? []).filter((p) => !can.some((k) => k.ref === p.ref))], of = (g: Group) => can.filter((p) => belongs(p, g)), some = (['idle', 'gone', 'fresh', 'regular', 'all'] as const).filter((g) => of(g).length), asked = some.filter((g) => q.show?.split(',').includes(g)), groups: Group[] = back ? [] : asked.length ? asked : [some.find((g) => !of(g).every(wroteLately)) ?? some[0]].filter((g) => !!g)
    return { texts, can: many, groups, about: ABOUT.find((k) => k === q.about && texts[k] !== null) ?? ABOUT.find((k) => texts[k] !== null)!, ticked: new Set((back ?? groups.flatMap(of)).map((p) => p.ref)), bare: r.list.filter((p) => !p.phone).length, mute: r.list.filter((p) => p.quiet).length, more: r.more }
  }
  // With one venue, all venues and that venue are the same page.
  for (const path of ['/manage/customers', `/manage/${C.SOME}/customers`]) app.get(path, async (c) => {
    const user = me(c), x = c.get('x'), venues = C.someOf(x.mine, c.req.param('some')), q = (c.req.query('q') ?? '').slice(0, 60), show = K.readShow(c.req.query('show'))
    if (venues.length < 2) return c.redirect(venues[0] ? `${base(venues[0])}${new URL(c.req.url).search}` : '/manage')
    const w = new Map<number, { visits: number; paid: Sums }>()
    for (const [i, list] of (await Promise.all(venues.map((v) => K.weeks(db, user, v)))).entries()) for (const k of list) { const o = w.get(k.ago) ?? { visits: 0, paid: new Map() }, cur = venues[i]!.currency; o.visits += k.visits; if (k.paid) o.paid.set(cur, (o.paid.get(cur) ?? 0) + k.paid); w.set(k.ago, o) }
    return c.html(<AllList x={x} venues={venues} q={q} show={show} w={w} r={await K.everywhere(db, user, venues, { q, show })} packs={await packs(x, user, venues, c)} />)
  })
  app.get('/manage/customers/:id', async (c) => { const user = me(c), x = c.get('x'), p = await K.somebody(db, user, x.mine, id(c)); return p.at.length === 1 ? c.redirect(`${base(p.at[0]!.venue)}/${p.at[0]!.p.ref}`) : c.html(<AllOne x={x} p={p} />) })
  app.get('/manage/:slug/customers', async (c) => {
    const user = me(c), x = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), q = (c.req.query('q') ?? '').slice(0, 60), show = K.readShow(c.req.query('show'))
    return c.html(<List x={x} v={v} q={q} show={show} r={await K.customers(db, user, v, { q, show })} g={await K.groups(db, user, v)} w={await K.weeks(db, user, v)} packs={await packs(x, user, [v], c)} />)
  })
  app.get('/manage/:slug/customers/:id', async (c) => { const user = me(c), v = await V.getVenue(db, c.req.param('slug')), r = await K.customer(db, user, v, id(c)); return c.html(<One x={c.get('x')} v={v} r={r} usual={r.person.next ? null : await K.usualFree(db, v, r.person)} loyal={r.person.phone && !c.get('x').practice ? { card: await cardOf(db, v.id, r.person.phone), on: !!(await ruleOf(db, v.id))?.on, base: cfg.baseUrl } : undefined} holds={r.person.phone ? await P.passesOf(db, v.id, r.person.phone, today(v.tz)) : []} />) })
  app.post('/manage/:slug/customers/:id/phone', async (c) => { const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await K.addNumber(db, user, v, id(c), f.phone ?? ''); return go(c, base(v), 'num_done') })
  app.post('/manage/:slug/customers/:id/quiet', async (c) => { const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await K.setQuiet(db, user, v, id(c), f.on === '1'); return go(c, `${base(v)}/${id(c)}`, 'saved') })
  app.get('/manage/:slug/offers', async (c) => { const user = me(c), x = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), q = c.req.query(); return c.html(<Offers x={x} v={v} o={await offerData(x, user, v, q)} />) })
  // Who was ticked goes into the address of the next page. Nothing is written or sent here.
  app.post('/manage/:slug/offers/send', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')), raw = await c.req.parseBody({ all: true }), many = (k: string) => [raw[k] ?? []].flat().map(String)
    const text = clip(f[`text_${ABOUT.find((k) => k === f.about) ?? 'own'}`], 900), groups = GROUPS.filter((g) => many('group').includes(g)), all = groups.length ? (await K.customers(db, user, v, { limit: LIMIT })).list.filter((p) => groups.some((g) => belongs(p, g))).map((p) => p.ref) : []
    if (!text) throw new AppError('err_input')
    const people = await K.picked(db, user, v, numbers([...all, ...many('to')].join('.')))
    if (!people.length) throw new AppError('of_none')
    return go(c, sendUrl(v, { to: people.map((p) => p.asked), text, since: await K.clock(db) }))
  })
  app.get('/manage/:slug/offers/send', async (c) => {
    const user = me(c), v = await V.getVenue(db, c.req.param('slug')), q = c.req.query(), text = clip(q.text, 900), people = await K.picked(db, user, v, numbers(q.to))
    if (!text || !people.length) return go(c, `/manage/${v.slug}/offers`)
    return c.html(<Send x={c.get('x')} v={v} o={{ people, text, skip: numbers(q.skip), since: Number(q.since) || await K.clock(db), now: Number(q.now) || undefined }} />)
  })
  app.post('/manage/:slug/offers', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')), text = clip(f.text, 900)
    if (!text) throw new AppError('err_input')
    const { person: p } = await K.writeTo(db, user, v, Number(f.to), 'offer')
    return c.redirect(waLink(`${c.get('x').t('of_hi', { n: p.name })}\n${text}`, p.phone!), 303)
  })
  // Opens in WhatsApp in the customer's language. The venue presses send.
  app.post('/manage/:slug/customers/:id/message', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug')), what = K.WRITE.find((w) => w === f.what && w !== 'offer')
    if (!what) throw new AppError('err_input')
    const { person: p, lang: said, usual } = await K.writeTo(db, user, v, id(c), what), x = c.get('x'), lang = isLang(said) ? said : x.lang, t = translator(lang), px = { ...x, lang, t, comma: lang === 'ar' ? '، ' : ', ' }
    const w = { n: p.name, v: C.venueName(px, v) }, link = v.status === 'live' && t('cx_book', { u: bookLink(cfg.baseUrl, v.slug, 'whatsapp') })
    const text = what === 'owe' ? [t(p.owed_n === 1 ? 'cx_owe1' : 'cx_owe', { ...w, k: p.owed_n, p: C.money(lang, p.owed, v.currency) }), v.pay_to && t('wa_pay_to', { a: v.pay_to })] : what === 'thanks' ? [t('cx_thanks', w), link]
      : [t(p.state === 'gone' ? 'cx_gone' : 'cx_hello', w), usual && t('cx_usual', { w: `${C.fmtDay(usual.at, lang, v.tz)} ${C.fmtTime(usual.at, lang, v.tz)}`, c: usual.court }), link]
    return c.redirect(waLink(text.filter(Boolean).join(' '), p.phone ?? ''), 303)
  })

  app.get('/manage/:slug/cash', async (c) => { const user = me(c), x = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), r = await K.cash(db, user, v), fresh = r.counts[0] && Date.now() - +r.counts[0].at < 12 * 36e5
    return c.html(<Cash x={x} v={v} r={r} cut={await K.cutAtDesk(db, user, v)} games={await K.passesAtDesk(db, user, v)} text={fresh ? dayText(x, v, r, await glance(db, user, v), (await B.daySheet(db, user, v, addDays(today(v.tz), 1))).bookings.filter((b) => b.kind === 'booking' && b.status === 'confirmed').length) : undefined} />) })
  app.post('/manage/:slug/cash', async (c) => {
    const user = me(c), f = await form(c), x = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), to = `/manage/${v.slug}/cash`, maybe = (s: string | undefined) => (s ? parseMoney(s, v.currency) : 0)
    if (f.undo) { await K.undoCount(db, user, v, Number(f.undo) || 0); return go(c, to, 'cc_undone') }
    const k = f.took ? await K.tookOut(db, user, v, Number(f.took) || 0, maybe(f.out), f.note) : await K.countCash(db, user, v, { counted: parseMoney(f.counted ?? '', v.currency), seen: Number(f.seen) })
    return go(c, to, resultOf(k), { p: C.money(x.lang, Math.abs(k.difference), v.currency) })
  })
}
