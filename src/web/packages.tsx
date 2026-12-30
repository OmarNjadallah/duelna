/** Packages and memberships: what a venue sells ahead, who holds one, and the part of a booking that uses it. */
import type { Child } from 'hono/jsx'
import type { Db } from '../db.ts'
import { AppError, addDays, major, parseMoney, today, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import { coaches } from '../core/coaches.ts'
import * as P from '../core/passes.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { Meter, share } from './chart.tsx'
import { Mark } from './court.tsx'
import { Pills } from './pick.tsx'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'
import { LoyaltySetup } from './loyalty.tsx'
import * as L from '../core/loyalty.ts'

/** A free game from a loyalty card is named by the page, in its language. */
const called = (x: C.Ctx, p: { name: string; gift?: boolean }) => p.gift ? x.t('ly_free') : p.name

export const packagesAt = (v: Pick<V.Venue, 'slug'>) => `/manage/${v.slug}/packages`
/** They open among the customers. This address has them open already. */
const openAt = (v: Pick<V.Venue, 'slug'>, q = '') => `/manage/${v.slug}/customers?packs=1${q ? `&pq=${encodeURIComponent(q)}` : ''}`
const WAYS = [['cash', 'cash'], ['cliq', 'phone'], ['card', 'card']] as const
const months = (x: C.Ctx, n: number) => x.t(n === 1 ? 'pk_m1' : n === 12 ? 'pk_m12' : 'pk_m', { n })
/** A card with a hole for every game: what is still full can be played. */
export const Punch = ({ x, games, left }: { x: C.Ctx; games: number; left: number }) => games > 12 ? <Meter x={x} part={share(left, games)} /> : <span class="punch" aria-hidden="true">{Array.from({ length: games }, (_, i) => <i class={i < left ? 'on' : undefined}></i>)}</span>
const what = (x: C.Ctx, p: Pick<P.Plan, 'kind' | 'games' | 'off_percent' | 'lessons'>) => p.kind === 'membership' ? x.t('pk_off_n', { n: p.off_percent! }) : x.t(p.lessons ? 'pk_nl' : 'pk_n', { n: p.games! })
/** How it was paid. The press that says so is the sale. */
const Ways = ({ x, legend }: { x: C.Ctx; legend?: string }) => <div class="tl-by" role="group" aria-label={legend ?? x.t('by_method')}>{WAYS.map(([m, icon]) => <button name="by" value={m}><C.Icon name={icon} />{x.t(m)}</button>)}</div>

/** One thing the venue sells, as the card somebody buys. */
const Ticket = ({ x, v, p, children }: { x: C.Ctx; v: V.Venue; p: P.Plan; children?: Child }) => { const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency)
  return <article class={`panel ticket ${p.kind}`}><div class="tk-top"><h3><bdi>{p.name}</bdi></h3>{p.sport && <Mark sport={p.sport} />}</div>
    {p.kind === 'package' ? <Punch x={x} games={p.games!} left={p.games!} /> : <p class="tk-off num"><b>{p.off_percent}%</b><span>{t('pk_off_every')}</span></p>}
    <p class="tk-price num"><b>{cash(p.price_minor)}</b><span>{p.kind === 'package' ? t(p.lessons ? 'pk_each_l' : 'pk_each', { p: cash(Math.round(p.price_minor / p.games!)) }) : null}</span></p>
    <p class="soft">{[p.kind === 'package' && what(x, p), p.kind === 'package' && p.minutes !== 60 && t('minutes', { n: p.minutes }), months(x, p.months)].filter(Boolean).join(x.comma)}</p>{children}</article>
}
/** A few numbers to press, in cells of one size. The last cell takes any other number, and what is typed there counts. */
const Cells = ({ name, legend, value, options, own }: { name: string; legend: string; value?: number; options: [number, string][]; /** What the last cell says while it is empty. */ own?: string }) => { const other = own !== undefined && value !== undefined && !options.some(([n]) => n === value)
  return <fieldset class="pills cells"><legend>{legend}</legend><div class="pick" style={`--n:${options.length + (own === undefined ? 0 : 1)}`}>{options.map(([n, l]) => <label><input type="radio" name={name} value={String(n)} checked={n === value} /><span class="num">{l}</span></label>)}
    {own !== undefined && <input class="num" name={`${name}_own`} inputmode="numeric" maxlength={3} autocomplete="off" placeholder={own} aria-label={`${legend}: ${own}`} value={other ? String(value) : ''} />}</div></fieldset>
}
/** A price that is easy to say. */
const round = (minor: number, unit: number) => (minor >= 10 * unit ? Math.round(minor / unit) * unit : Math.round(minor))
/** Everything lies open and has a number already, so a new one takes one press. The price follows from the usual price and the discount, and a price that is typed says what discount it is (public/app.js). */
const PlanForm = ({ x, v, p, kind, sports, teach, usual }: { x: C.Ctx; v: V.Venue; p?: P.Plan; kind: P.Kind; sports: string[]; /** The venue has coaches, so a package can be for lessons. */ teach: boolean; usual: P.Usual }) => { const { t } = x, cur = { c: v.currency }, pack = kind === 'package'
  const minutes = p?.minutes ?? 60, sport = p?.sport ?? '', rate = usual[pack ? `${p?.lessons ? 'l' : 'c'}|${sport}|${minutes}` : `m|${sport}`] ?? 0, unit = parseMoney(1, v.currency), n = p?.games ?? 10, off = p?.off_percent ?? 20, long = p?.months ?? (pack ? 3 : 1)
  const cut = p ? (pack && rate ? Math.round(100 - (p.price_minor * 100) / (rate * n)) : undefined) : 10, uses = p ? undefined : 3, price = p ? p.price_minor : round(pack ? (rate * n * (100 - cut!)) / 100 : (rate * uses! * long * off) / 100, unit), say = Object.fromEntries(['pk_one_l', 'pk_one', 'pk_was', 'pk_more', 'pk_pays'].map((k) => [k, t(k, { p: '{p}' })])), pct = (l: number[]) => l.map((k) => [k, `${k}%`] as [number, string])
  return <form class="f planform" method="post" action={packagesAt(v)} data-plan={JSON.stringify({ kind, usual, unit, cur: v.currency, say })}><input type="hidden" name="what" value="plan" /><input type="hidden" name="kind" value={kind} />{p && <input type="hidden" name="id" value={String(p.id)} />}
    <h2>{t(p ? 'pk_edit' : `pk_add_${kind}`)}{p && <>{': '}<bdi>{p.name}</bdi></>}</h2>
    <div class="plangrid">
      {pack && teach && <div class={`cells ${sports.length > 1 ? '' : 'wide'}`}><Pills name="lessons" legend={t('pk_for')} value={p?.lessons ? 1 : 0} options={[[0, t('pk_court')], [1, t('pk_lesson')]]} /></div>}
      {sports.length > 1 && <label class={pack && !teach ? 'wide' : undefined}>{t('pk_sport')}<select name="sport"><option value="">{t('pk_any')}</option>{sports.map((s) => <option value={s} selected={s === p?.sport}>{t(s)}</option>)}</select></label>}
      {pack ? <><Cells name="games" legend={t('pk_games')} value={n} options={[5, 10, 20].map((k) => [k, String(k)])} own={t('pk_other')} />
        <Cells name="minutes" legend={t('pk_len')} value={minutes} options={[...new Set([...P.GAME_LENGTHS, minutes])].map((k) => [k, t('minutes', { n: k })])} /></>
        : <Cells name="off" legend={t('pk_off')} value={off} options={pct([10, 20, 30])} own={t('pk_other_p')} />}
      <Cells name="months" legend={t('pk_months_n')} value={long} options={[...new Set([...P.MONTHS, long])].sort((a, b) => a - b).map((k) => [k, String(k)])} />
      <div class="js" hidden data-calc>{pack ? <Cells name="cut" legend={t('pk_cut')} value={cut !== undefined && cut >= 0 ? cut : undefined} options={pct([5, 10, 15])} own={t('pk_other_p')} /> : <Cells name="uses" legend={t('pk_uses')} value={uses} options={[2, 3, 4].map((k) => [k, String(k)])} own={t('pk_other')} />}</div>
      <div class="planprice"><label>{t('pk_price', cur)}<input class="num" name="price" inputmode="decimal" value={price || p ? major(price, v.currency) : ''} autocomplete="off" required /></label><p class="soft num" data-sum aria-live="polite"></p></div>
      <label class={!pack && sports.length < 2 ? 'wide' : undefined}><span>{t('pk_name')} <span class="soft">({t('optional')})</span></span><input name="name" maxlength={60} autocomplete="off" value={p?.name ?? ''} /></label></div>
    <button class="btn full">{t('save')}</button>{p && <p class="soft">{t('pk_edit_s')}</p>}
    {p && <details class="sure"><summary class="btn quiet full">{t('pk_stop')}</summary><div class="stack"><p>{t('pk_stop_s')}</p><div class="row"><button class="btn bad" name="off_sale" value="1" formnovalidate>{t('pk_stop')}</button><button type="button" class="btn quiet js" hidden data-shut>{t('cancel')}</button></div></div></details>}</form>
}
/** Who gets it, and how they paid. */
const SellForm = ({ x, v, p, to, who, first, children }: { x: C.Ctx; v: V.Venue; p?: P.Plan; to: string; /** Known already. */ who?: { name?: string; phone?: string | null }; /** Said under the name. */ first?: string; children?: Child }) => { const { t } = x
  return <form class="f" method="post" action={to}><input type="hidden" name={to.includes('/bookings/') ? 'action' : 'what'} value="sell" />{p && <input type="hidden" name="plan" value={String(p.id)} />}
    {p && <div class="sellhead"><h2><bdi>{p.name}</bdi></h2><b class="num">{C.money(x.lang, p.price_minor, v.currency)}</b></div>}{children}
    <div class="cols"><label>{t('customer')}<input name="name" maxlength={60} autocomplete="off" value={who?.name ?? ''} required /></label><label>{t('phone')}<input name="phone" type="tel" dir="ltr" autocomplete="off" value={who?.phone ?? ''} required /></label></div>
    {first && <p class="soft">{first}</p>}<div class="stack tight"><b>{t('tl_how')}</b><Ways x={x} /></div></form>
}

/** One holder as a line: who, what is left, and until when. What can be done opens under it. */
const Holder = ({ x, v, p, plan, over }: { x: C.Ctx; v: V.Venue; p: P.Holding; /** Still sold, so it can be renewed. */ plan?: P.Plan; over?: boolean }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), T = today(v.tz), day = (d: string) => shortDay(x, d), near = !over && p.ends_on <= addDays(T, P.SOON), back = P.fairRefund(p, v.currency, T), used = p.kind === 'package' && !p.left
  return <li><details class="hold" id={`p${p.id}`}><summary><span class="ho-who"><b>{p.customer_name}</b><small class="soft"><bdi>{p.name}</bdi></small></span>
      <span class="ho-left num">{p.kind === 'package' ? <><Punch x={x} games={p.games!} left={p.left} /><b class={p.soon && !near ? 'wait' : undefined}>{t('pk_left', { n: p.left })}</b></> : <b>{t('pk_off_n', { n: p.off_percent! })}</b>}</span>
      <span class={`ho-end num ${near ? 'wait' : ''}`}>{over ? used ? t('pk_used_up') : t('pk_ended', { d: day(p.ends_on) }) : p.starts_on > T ? t('pk_from', { d: day(p.starts_on) }) : t('pk_until', { d: day(p.ends_on) })}</span><C.Icon name="down" /></summary>
    <div class="f-more ho-in"><p class="row"><a class="tel num" href={`tel:${p.phone}`} dir="ltr"><C.Icon name="phone" />{p.phone}</a>{p.ref && <a href={`/manage/${v.slug}/customers/${p.ref}`}>{t('pk_games_of')}</a>}</p>
      {plan && <form class="ho-renew" method="post" action={packagesAt(v)}><input type="hidden" name="what" value="sell" /><input type="hidden" name="plan" value={String(plan.id)} /><input type="hidden" name="name" value={p.customer_name} /><input type="hidden" name="phone" value={p.phone} /><b class="num">{t('pk_renew', { p: cash(plan.price_minor) })}</b><Ways x={x} legend={t('pk_renew', { p: cash(plan.price_minor) })} /></form>}
      {!over && (P.canUnsell(p) ? <C.Post to={packagesAt(v)} label={t('pk_undo')} fields={{ what: 'undo', id: p.id }} /> : <details class="sure"><summary class="btn quiet sm">{t('pk_end')}</summary><form class="f" method="post" action={packagesAt(v)}><input type="hidden" name="what" value="end" /><input type="hidden" name="id" value={String(p.id)} />
        <div class="cols"><label>{t('pk_back', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" value={major(back, v.currency)} required /></label><label>{t('by_method')}<select name="by">{B.METHODS.map((m) => <option value={m} selected={m === p.paid_by}>{t(m)}</option>)}</select></label></div>
        {back > 0 && <p class="soft num">{t('pk_back_s', { p: cash(back) })}</p>}<div class="row"><button class="btn bad">{t('pk_end')}</button><button type="button" class="btn quiet js" hidden data-shut>{t('cancel')}</button></div></form></details>)}</div></details></li>
}

/** The date alone: a row has no room for the weekday. */
const shortDay = (x: C.Ctx, d: string) => new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d))
export interface Pack { v: V.Venue; list: P.Plan[]; r: Awaited<ReturnType<typeof P.holders>>; q: string; sports: string[]; teach: boolean; usual: P.Usual; loyal: Omit<Parameters<typeof LoyaltySetup>[0], 'x' | 'v'> }
const Packages = ({ x, v, list, r, q, sports, teach, usual, loyal }: Pack & { x: C.Ctx }) => {
  const { t } = x, plan = (p: P.Holding) => list.find((k) => k.id === p.plan_id)
  return <>
    {list.length > 0 && <section class="tickets" aria-label={t('pk_what')}>{list.map((p) => <Ticket x={x} v={v} p={p}><div class="tk-do"><button type="button" class="btn" popovertarget={`sell-${p.id}`} aria-label={t('pk_sell_n', { n: p.name })}>{t('pk_sell')}</button><button type="button" class="btn quiet" popovertarget={`plan-${p.id}`} aria-label={`${t('pk_edit')}: ${p.name}`}>{t('pk_edit')}</button></div>
        <div class="pop" id={`sell-${p.id}`} popover="auto"><SellForm x={x} v={v} p={p} to={packagesAt(v)} /></div><div class="pop" id={`plan-${p.id}`} popover="auto"><PlanForm x={x} v={v} p={p} kind={p.kind} sports={sports} teach={teach} usual={usual} /></div></Ticket>)}
      </section>}
    <div class={`tk-new ${list.length ? 'some' : ''}`}>{(['package', 'membership'] as const).map((k) => <button type="button" class="tk-add" popovertarget={`new-${k}`}><i aria-hidden="true"><C.Icon name="plus" /></i><span><b>{t(`pk_add_${k}`)}</b><small>{t(`pk_add_${k}_s`)}</small></span></button>)}</div>
    {(['package', 'membership'] as const).map((k) => <div class="pop" id={`new-${k}`} popover="auto"><PlanForm x={x} v={v} kind={k} sports={sports} teach={teach} usual={usual} /></div>)}
    {(r.count > 0 || r.over.length > 0 || q || list.length > 0) && <section class="panel whobox" id="holders"><div class="whohead"><div><h2 class="num">{t('pk_who')}: {r.count}</h2>{r.soon > 0 && <p class="wait num">{t('pk_soon_n', { n: r.soon })}</p>}</div>
        {(r.count > 5 || q) && <form class="cfind" method="get" action={`/manage/${v.slug}/customers`}><input type="hidden" name="packs" value="1" /><input name="pq" type="search" value={q} maxlength={60} dir="auto" autocomplete="off" placeholder={t('pk_search')} aria-label={t('pk_search')} /><button class="btn quiet">{t('search_btn')}</button></form>}</div>
      <div data-live="holders">{r.live.length ? <ul class="holds">{r.live.map((p) => <Holder x={x} v={v} p={p} plan={plan(p)} />)}</ul> : <p class="soft holds0">{t(q ? 'cu_no_match' : 'pk_nobody')}</p>}
        {r.over.length > 0 && <details class="ho-over"><summary>{t('pk_over', { n: r.over.length })}</summary><ul class="holds">{r.over.map((p) => <Holder x={x} v={v} p={p} plan={plan(p)} over />)}</ul></details>}</div></section>}
    <LoyaltySetup x={x} v={x.mine.find((m) => m.id === v.id) ? { ...v, logo: x.mine.find((m) => m.id === v.id)!.logo } : v} {...loyal} />
  </>
}
/** What a venue sells ahead and who holds it, folded among its customers until it is pressed. With several venues it asks which one first. */
export const PackageBox = ({ x, rows, open }: { x: C.Ctx; rows: Pack[]; open?: boolean }) => { const { t } = x, n = rows.reduce((s, { r }) => s + r.count, 0), soon = rows.reduce((s, { r }) => s + r.soon, 0)
  return <details class="packs" id="packages" open={open}><summary class="panel"><span><b role="heading" aria-level={2}>{t('pk_title')}</b><small class="num">{n ? <>{t('pk_run', { n })}{soon > 0 && <>{x.comma}<span class="wait">{t('pk_soon_n', { n: soon })}</span></>}</> : t('pk_run0')}</small></span><C.Icon name="down" /></summary>
    <div class="stack packs-in">{rows.length === 1 ? <Packages x={x} {...rows[0]!} /> : <ul class="vpicks panel">{rows.map(({ v, r }) => <li><a href={`${openAt(v)}#packages`}><Logo x={x} v={x.mine.find((m) => m.id === v.id) ?? v} /><b>{C.venueName(x, v)}</b>{r.count > 0 && <span class="soft num">{t('pk_run', { n: r.count })}</span>}</a></li>)}</ul>}</div></details>
}
/** Everything the drop-down needs about one venue. */
export const packOf = async (db: Db, user: User, v: V.Venue, q = '', tour = false): Promise<Pack> => { const courts = await V.courts(db, v.id), teachers = await coaches(db, user, v)
  return { v, q, list: await P.plans(db, user, v), r: await P.holders(db, user, v, { q }), sports: [...new Set(courts.map((k) => k.sport))], teach: teachers.length > 0, usual: await P.usualPrices(db, v, courts, teachers), loyal: { rule: await L.ruleOf(db, v.id), tour, n: await L.loyaltyFigures(db, user, v) } } }
/** What somebody holds themselves, at every venue. */
export const Mine = ({ x, list }: { x: C.Ctx; list: Awaited<ReturnType<typeof P.myPasses>> }) => !list.length ? null : <section class="panel stack"><h2>{x.t('pk_yours')}</h2><ul class="list">{list.map((p) => <li class="held"><div><h3><a href={`/b/${p.slug}`}><bdi>{called(x, p)}</bdi></a></h3><p class="soft num">{C.venueName(x, p)}{x.comma}{x.t('pk_until', { d: C.fmtDay(p.ends_on, x.lang, 'UTC') })}</p></div>{p.kind === 'package' ? <span class="ho-left num"><Punch x={x} games={p.games!} left={p.left} /><b>{x.t('pk_left', { n: p.left })}</b></span> : <b class="num">{x.t('pk_off_n', { n: p.off_percent! })}</b>}</li>)}</ul></section>
/** What one customer holds, on their own page. */
export const Holds = ({ x, v, list }: { x: C.Ctx; v: V.Venue; list: P.Pass[] }) => !list.length ? null : <section class="stack"><h2>{x.t('pk_title')}</h2><ul class="list panel">{list.map((p) => <li class="held"><div><h3><bdi>{called(x, p)}</bdi></h3><p class="soft num">{x.t('pk_until', { d: C.fmtDay(p.ends_on, x.lang, 'UTC') })}</p></div>{p.kind === 'package' ? <span class="ho-left num"><Punch x={x} games={p.games!} left={p.left} /><b>{x.t('pk_left', { n: p.left })}</b></span> : <b class="num">{x.t('pk_off_n', { n: p.off_percent! })}</b>}</li>)}</ul></section>

export type Offer = Awaited<ReturnType<typeof P.offers>> & { plans: P.Plan[] }
/** On a booking that still has to be paid: what they hold, in one press. Somebody without one can buy it here, and this game is the first. */
export const PassPay = ({ x, b, to, date, o }: { x: C.Ctx; b: B.Booking; to: string; date: string; o?: Offer }) => {
  if (!o) return null
  const { t } = x, cash = (n: number) => C.money(x.lang, n, b.currency), Here = ({ action }: { action: string }) => <><input type="hidden" name="action" value={action} /><input type="hidden" name="date" value={date} /><input type="hidden" name="stay" value="1" /></>
  if (o.pack) return <form class="tl-pass" method="post" action={to}><Here action="use_pass" /><input type="hidden" name="pass" value={String(o.pack.id)} /><button class="btn full"><span>{t(o.pack.gift ? 'ly_use' : 'pk_use')}</span><small class="num"><bdi>{o.pack.gift ? t('ly_title') : o.pack.name}</bdi>{!o.pack.gift && <>{x.comma}{t('pk_use_s', { n: o.pack.left - o.pack.takes })}</>}</small></button></form>
  if (o.member) return <form class="tl-pass" method="post" action={to}><Here action="member" /><button class="btn full"><span>{t('pk_member')}</span><small class="num"><s>{cash(b.price_minor)}</s> {cash(o.member.price)}</small></button></form>
  const suit = o.plans.filter((p) => p.lessons === !!b.coach_id && (!p.sport || p.sport === b.sport) && (p.kind === 'package' ? P.gamesFor((+b.ends - +b.starts) / 6e4, p.minutes) <= p.games! : !b.coach_id))
  if (!suit.length || b.pass_minor > 0 || b.pool_id || b.paid_minor > 0) return null
  return <details class="tl-sell"><summary><C.Icon name="card" />{t(suit.some((p) => p.kind === 'package') ? 'pk_sell_one' : 'pk_membership')}<C.Icon name="down" /></summary><form class="f f-more" method="post" action={to}><Here action="sell" />
    <fieldset class="sellpick"><legend class="sr">{t('pk_what')}</legend>{suit.map((p, i) => <label><input type="radio" name="plan" value={p.id} checked={!i} required /><span><b><bdi>{p.name}</bdi></b><small>{p.kind === 'membership' ? t('pk_off_n', { n: p.off_percent! }) : months(x, p.months)}</small><b class="num">{cash(p.price_minor)}</b></span></label>)}</fieldset>
    <div class="cols"><label>{t('customer')}<input name="name" maxlength={60} autocomplete="off" value={b.customer_name === B.NO_NAME ? '' : b.customer_name} required /></label><label>{t('phone')}<input name="phone" type="tel" dir="ltr" autocomplete="off" value={b.customer_phone ?? ''} required readonly={!!b.customer_phone} /></label></div>
    <Ways x={x} /><p class="soft">{t('pk_first')}</p></form></details>
}

export function registerPackages(app: App, { db, me, form, go }: Kit) {
  // It was a page of its own once, and links to it still lead there.
  app.get('/manage/:slug/packages', async (c) => { me(c); const v = await V.getVenue(db, c.req.param('slug')); if (c.get('x').practice) throw new AppError('err_not_found', 404); return c.redirect(`${openAt(v, c.req.query('q') ?? '')}#packages`) })
  app.post('/manage/:slug/packages', async (c) => {
    const user = me(c), f = await form(c), x = c.get('x'), { t } = x, v = await V.getVenue(db, c.req.param('slug')), home = openAt(v), to = `${home}#packages`, id = Number(f.id) || undefined, sum = (s?: string) => (s?.trim() ? parseMoney(s, v.currency) : 0)
    switch (f.what) {
      case 'plan': {
        if (id && f.off_sale) { await P.closePlan(db, user, v, id); return go(c, to, 'pk_done_off') }
        const kind = f.kind === 'membership' ? 'membership' : 'package', lessons = f.lessons === '1', games = f.games_own?.trim() || f.games, off = f.off_own?.trim() || f.off, n = Number(games)
        await P.savePlan(db, user, v, { id, kind, name: f.name?.trim() || (kind === 'membership' ? t('pk_auto') : t(lessons ? 'pk_nl' : 'pk_n', { n })), price_minor: parseMoney(f.price ?? '', v.currency), games, minutes: f.minutes, off, months: f.months, sport: f.sport, lessons })
        return go(c, to, 'pk_done_saved')
      }
      case 'sell': { const sold = await P.sell(db, user, v, { plan: Number(f.plan) || 0, name: f.name, phone: f.phone, method: f.by ?? '' }); return go(c, `${home}#p${sold}`, 'pk_done_sold', { n: f.name ?? '' }) }
      case 'undo': await P.unsell(db, user, v, id ?? 0); return go(c, to, 'pk_done_undone')
      case 'end': await P.endPass(db, user, v, id ?? 0, { minor: sum(f.amount), method: f.by }); return go(c, to, 'pk_done_end')
      default: throw new AppError('err_input')
    }
  })
}
