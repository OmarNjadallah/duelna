/** Loyalty cards: the card as a phone's wallet shows it, where the venue sets it up, and the page a customer gets it from. docs/how-it-works.md "Loyalty cards". */
import { getCookie } from 'hono/cookie'
import { renderSVG } from 'uqr'
import { AppError, addDays, at, today } from '../core/base.ts'
import * as L from '../core/loyalty.ts'
import { GAME_LENGTHS } from '../core/passes.ts'
import { isChecked, knownPhone } from '../core/users.ts'
import * as V from '../core/venues.ts'
import { BRAND } from '../brand.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { waLink } from './link.tsx'
import { Pills } from './pick.tsx'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'

const packagesAt = (v: Pick<V.Venue, 'slug'>) => `/manage/${v.slug}/customers?packs=1`
const pageOf = (base: string, c: Pick<L.Card, 'token'>) => `${base}/card/${c.token}`
/** What the front desk scans. Any phone's camera opens it too, and only a connected front desk sees whose card it is. */
const codeUrl = (base: string, c: Pick<L.Card, 'code'>) => `${base}/desk/c/${c.code}`
export const Qr = ({ url, label }: { url: string; label: string }) => <div class="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: renderSVG(url, { border: 2 }) }}></div>

// ---- The picture on the card: a dot for every game ----

const PRESENT = 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8S10.500 3 7.800 3a2.500 2.500 0 0 0 0 5zM12 8s1.500-5 4.200-5a2.500 2.500 0 0 1 0 5z'
/** One dot for every game and the present at the end, in one row, or in two for a long way. */
export const Strip = ({ goal, played, ready, label, rtl }: { /** Fills from the right, as the page reads. */ rtl?: boolean; goal: number; played: number; /** The free game waits. */ ready?: boolean; label: string }) => {
  const per = goal <= 12 ? goal : Math.ceil(goal / 2), rows = Math.ceil(goal / per), r = Math.min(13, 343 / per * .36), step = Math.min(38, (342 - 2 * r) / (per - 1)), h = rows * 40
  return <svg class="ly-strip" viewBox={`0 0 343 ${h}`} role="img" aria-label={label}>{Array.from({ length: goal }, (_, i) => { const x = r + .5 + (i % per) * step, cx = rtl ? 343 - x : x, cy = 20 + Math.floor(i / per) * 40
    if (i < goal - 1) return <circle cx={cx} cy={cy} r={r} fill="#fff" class={ready || i < played ? 'on' : undefined} />
    return <g transform={`translate(${cx} ${cy})`} class={ready ? 'gift on' : 'gift'}><circle r={r} /><path d={PRESENT} transform={`translate(${-r * .58} ${-r * .6}) scale(${(r * 1.16) / 24})`} fill="none" stroke-width="2.2" stroke-linejoin="round" /></g> })}</svg>
}
const day = (x: C.Ctx, d: string) => new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d))
const weekday = (x: C.Ctx, d: string) => new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d))
export type Shown = Pick<L.Card, 'goal' | 'played' | 'need'> & { free: { ends_on: string }[]; last?: { on: Date } }
export const says = (x: C.Ctx, c: Shown) => c.free.length ? x.t(c.free.length > 1 ? 'ly_ready_n' : 'ly_free', { n: c.free.length }) : x.t('ly_of', { n: c.played, m: c.goal })
/** What stands between now and the free game, in one sentence. */
const until = (x: C.Ctx, c: Shown) => c.free.length ? x.t('ly_yes') : c.need > 1 ? x.t('ly_two', { n: c.need }) : x.t('ly_one')
/** The card: the venue, the dots and two facts. A discount takes the place of the free game, which the dots tell already.
    Apple and Google each put the same parts in their own places, so both are the same markup with another class. */
export const Pass = ({ x, v, c, look, wallet = 'apple', code, offer }: { x: C.Ctx; v: V.Venue & { logo?: number | null }; c: Shown; /** Without one the page around it says the colour. */ look?: L.Look; wallet?: 'apple' | 'google'; /** The address in the code. */ code?: string; offer?: L.Offer }) => { const { t } = x, free = c.free[0]
  return <article class={`lypass ${wallet}`} style={look ? `--ly:${L.LOOKS[look]}` : undefined} aria-label={`${t('ly_title')}${x.comma}${C.venueName(x, v)}`}>
    <header><Logo x={x} v={v} /><b class="ly-v"><bdi>{C.venueName(x, v)}</bdi></b></header>
    <Strip goal={c.goal} played={c.played} ready={!!free} label={says(x, c)} rtl={x.lang === 'ar'} />
    <dl class="num">{free ? <div><dt>{t(c.free.length > 1 ? 'ly_frees' : 'ly_free')}</dt><dd>{c.free.length > 1 ? c.free.length : t('ly_till', { d: day(x, free.ends_on) })}</dd></div> : offer ? <div class="ly-off"><dt>{weekday(x, offer.day)}</dt><dd>{t('ly_less', { n: offer.percent })}</dd></div> : <div><dt>{t('ly_free')}</dt><dd>{c.need > 1 ? t('ly_after', { n: c.need }) : t('ly_after1')}</dd></div>}
      {c.last && <div><dt>{t('ly_last')}</dt><dd>{day(x, today(v.tz, c.last.on))}</dd></div>}</dl>
    {/* A wallet card has to carry the name of whoever makes it, so ours stands small under the code. */}
    {code && <div class="ly-code"><Qr url={code} label={t('ly_code')} /><small dir="ltr">{BRAND}</small></div>}
  </article>
}

// ---- Where the venue sets it up ----

const LOOK = Object.keys(L.LOOKS) as L.Look[]
/** The card beside what changes it. Every choice shows on the card at once, by the styles alone. */
export const LoyaltySetup = ({ x, v, rule, n, tour }: { /** Where a walk through the card is shown. */ tour?: boolean; x: C.Ctx; v: V.Venue & { logo?: number | null }; rule?: L.Rule; n: Awaited<ReturnType<typeof L.loyaltyFigures>> }) => { const { t } = x, to = `/manage/${v.slug}/loyalty`, goals = [...new Set([...L.GOALS, rule?.goal ?? 10])].sort((a, b) => a - b)
  return <section class="panel ly-set" id="loyalty"><h2>{t('ly_title')}</h2>
    <div class="ly-two"><div class="ly-stage">{goals.map((g) => <div data-goal={g}><Pass x={x} v={v} c={{ goal: g, played: Math.ceil(g * .6), need: g - 1 - Math.ceil(g * .6), free: [], last: { on: new Date(Date.now() - 4 * 86400_000) } }} /></div>)}</div>
      <div class="stack"><form class="f" method="post" action={to}><Pills name="goal" legend={t('ly_goal')} value={rule?.goal ?? 10} options={goals.map((g) => [g, t('ly_th', { n: g })])} />
        <Pills name="minutes" legend={t('ly_len')} value={rule?.minutes ?? 90} options={[...new Set([...GAME_LENGTHS, rule?.minutes ?? 90])].sort((a, b) => a - b).map((m) => [m, t('minutes', { n: m })])} />
        <fieldset class="pills ly-looks"><legend>{t('ly_look')}</legend><div>{LOOK.map((k) => <label title={t(`ly_c_${k}`)}><input type="radio" name="look" value={k} checked={k === (rule?.look ?? 'blue')} required /><i style={`background:${L.LOOKS[k]}`}></i><span class="sr">{t(`ly_c_${k}`)}</span></label>)}</div></fieldset>
        <button class="btn full">{t(!rule ? 'ly_start' : rule.on ? 'save' : 'ly_again')}</button></form>{tour && <a class="btn quiet full" href="/card/tour">{t('ly_how')}</a>}
        {rule && <dl class="ly-figs num"><div><dt>{t('ly_have')}</dt><dd>{n.cards}</dd></div><div><dt>{t('ly_wait')}</dt><dd>{n.waiting}</dd></div><div><dt>{t('ly_used')}</dt><dd>{n.used}</dd></div></dl>}
        {rule?.on && <C.Sure to={to} fields={{ off: 1 }} label={t('ly_stop')} text={t('ly_stop_s')} yes={t('ly_stop')} no={t('cancel')} cls="quiet sm" />}</div></div></section>
}

/** What the venue does with one customer's card: hand it over, or send it. */
export const CardAt = ({ x, v, card, on, base, to, fields }: { x: C.Ctx; v: V.Venue; card?: L.Card; /** The venue hands out cards. */ on: boolean; base: string; /** Where a new one is asked for. */ to: string; fields: Record<string, string | number> }) => { const { t } = x
  if (!card) return on ? <div class="ly-at"><C.Post to={to} label={t('ly_give')} fields={fields} cls="quiet full" /></div> : null
  // A card made a moment ago shows its code at once, because the customer stands there.
  return <details class="ly-at" open={Date.now() - +card.created_at < 3 * 60_000}><summary><span><b>{t('ly_title')}</b><small class={`num ${card.free.length ? 'ok' : 'soft'}`}>{says(x, card)}</small></span><i class="btn quiet sm">{t('ly_show')}</i></summary>
    <div class="f-more ly-hand"><Qr url={pageOf(base, card)} label={t('ly_scan_me')} /><p>{t('ly_scan_me')}</p><a class="btn quiet say full" href={waLink(t('ly_wa', { n: card.customer_name, v: C.venueName(x, v), g: until(x, card), u: pageOf(base, card) }), card.phone)} target="_blank" rel="noopener"><C.Icon name="chat" />{t('ly_send')}</a></div></details>
}

/** What a customer holds, and where they could have a card. */
export const MyCards = ({ x, list }: { x: C.Ctx; list: { v: V.Venue & { logo?: number | null }; card?: L.Card; look?: L.Look }[] }) => !list.length ? null : <section class="panel stack"><h2>{x.t('ly_mine')}</h2><ul class="ly-mine">{list.map(({ v, card, look }) => <li>{card
  ? <a href={`/card/${card.token}`} style={`--ly:${L.LOOKS[look ?? 'blue']}`}><span class="ly-top"><b><bdi>{C.venueName(x, v)}</bdi></b><b class="num">{says(x, card)}</b></span><Strip goal={card.goal} played={card.played} ready={card.free.length > 0} label={says(x, card)} rtl={x.lang === 'ar'} /></a>
  : <div class="row between"><b><bdi>{C.venueName(x, v)}</bdi></b><C.Post to="/card" fields={{ venue: v.slug }} label={x.t('ly_get')} cls="quiet sm" /></div>}</li>)}</ul></section>

// ---- The walk through the card, on Dev only: what a phone shows, step by step ----

type Wallet = 'apple' | 'google'
/** What the walk shows, one press after the other. `lock` is the locked phone, without it the card is open. */
const BEATS: { step: number; lock?: boolean; played: number; last?: number; free?: boolean; off?: boolean; add?: boolean }[] = [
  { step: 1, played: 0, add: true }, { step: 2, lock: true, played: 1, last: 0 }, { step: 2, played: 1, last: 0 }, { step: 3, lock: true, played: 8, last: 4 },
  { step: 4, lock: true, played: 8, last: 4, off: true }, { step: 4, played: 8, last: 4, off: true }, { step: 5, played: 0, last: 4, free: true }]
const Tour = ({ x, v, look }: { x: C.Ctx; v: V.Venue & { logo?: number | null }; look: L.Look }) => { const { t } = x, T = today(v.tz), offer: L.Offer = { day: addDays(T, 2), percent: 20, from: at(addDays(T, 2), 600, v.tz) }
  const said = (b: (typeof BEATS)[number], w: Wallet) => w === 'google' ? t(b.step === 3 ? 'ly_g3' : b.step === 4 ? 'ly_g4' : 'ly_g2') : b.step === 2 ? t('ly_count', { n: b.played, m: 10 }) : b.step === 3 ? `${t('ly_one')}${x.comma}${t('ly_last_in', { d: day(x, addDays(T, -4)) })}` : `${weekday(x, offer.day)}${x.comma}${t('ly_less', { n: offer.percent })}`
  const Screen = ({ b, w }: { b: (typeof BEATS)[number]; w: Wallet }) => b.lock
    ? <div class="ly-lock"><p class="num"><small>{weekday(x, T)}</small><b dir="ltr">{['21:34', '19:42', '12:10'][b.step - 2]}</b></p><button type="button" class="ly-note" data-next><Logo x={x} v={v} /><span><b><bdi>{C.venueName(x, v)}</bdi></b><small class="num">{said(b, w)}</small></span></button></div>
    : <div class="ly-open"><Pass x={x} v={v} look={look} wallet={w} code={`${v.slug}/${b.step}/practice-only`} offer={b.off ? offer : undefined} c={{ goal: 10, played: b.played, need: Math.max(0, 9 - b.played), free: b.free ? [{ ends_on: addDays(T, 88) }] : [], last: b.last === undefined ? undefined : { on: at(addDays(T, -b.last), 1200, v.tz) } }} />{b.add && <button type="button" class="btn full ly-add" data-next>{t(`ly_${w}`)}</button>}</div>
  return <C.Page x={x} title={t('ly_how')} narrow lean><div class="ly-tour" data-tour data-in="apple"><h1 class="sr">{t('ly_how')}</h1>
    <div class="seg" role="group" aria-label={t('ly_phone')}>{(['apple', 'google'] as const).map((w) => <button type="button" data-wallet={w} aria-pressed={w === 'apple' ? 'true' : 'false'}>{w === 'apple' ? 'iPhone' : 'Android'}</button>)}</div>
    {BEATS.map((b, i) => <section data-beat hidden={i > 0}>{(['apple', 'google'] as const).map((w) => <div data-for={w}><div class="ly-says2" aria-live="polite"><h2>{t(`ly_s${b.step}`)}</h2><p>{t(b.step === 3 || (b.step === 4 && b.lock) || (b.step === 2 && b.lock) ? `ly_s${b.step}_${w}` : `ly_s${b.step}_in`)}</p></div><div class={`ly-frame ${w}`}><Screen b={b} w={w} /></div></div>)}</section>)}
    <div class="ly-go"><button type="button" class="btn quiet" data-back disabled>{t('back')}</button><span class="ly-dots" aria-hidden="true">{BEATS.map((_, i) => <i class={i ? undefined : 'on'}></i>)}</span><button type="button" class="btn" data-next data-again={t('ly_over')}>{t('ly_next')}</button></div>
  </div><script src="/tour.js" type="module"></script></C.Page>
}

export function registerLoyalty(app: App, { db, cfg, me, form, go }: Kit) {
  const base = cfg.baseUrl
  app.post('/manage/:slug/loyalty', async (c) => {
    const user = me(c), f = await form(c), x = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), to = `${packagesAt(v)}#loyalty`
    if (x.practice) throw new AppError('err_not_found', 404)
    if (f.off) { await L.stopRule(db, user, v); return go(c, to, 'ly_off') }
    const was = await L.ruleOf(db, v.id)
    await L.saveRule(db, user, v, f)
    return go(c, to, was?.on ? 'ly_saved' : 'ly_done')
  })
  app.post('/manage/:slug/loyalty/card', async (c) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug'))
    if (c.get('x').practice) throw new AppError('err_not_found', 404)
    await L.giveCard(db, user, v, { phone: f.phone, name: f.name })
    return go(c, /^\d+$/.test(f.ref ?? '') ? `/manage/${v.slug}/customers/${f.ref}` : packagesAt(v), 'ly_given')
  })

  // ---- The customer's side ----
  // Whoever has the address sees the card, so it stays out of search engines and out of what other sites are told.
  const quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex') }
  /** Somebody takes a card with the number they have proven: with their account, or in this browser. */
  app.post('/card', async (c) => {
    const f = await form(c), v = await V.getVenue(db, f.venue ?? ''), user = c.get('user'), known = await knownPhone(db, getCookie(c, 'known'))
    const own = user ? await isChecked(db, user.id) ? { phone: user.phone, name: user.name ?? '' } : undefined : known
    if (!own || c.get('x').practice) throw new AppError('err_not_found', 404)
    return go(c, `/card/${(await L.takeCard(db, v, own.phone, own.name)).token}`)
  })
  const TOKEN = '/card/:token{[\\w-]{32}}'
  const load = async (c: Ctx) => {
    quiet(c)
    const card = await L.cardBy(db, c.req.param('token') ?? ''), slug = card && (await db.one<{ slug: string }>(`select slug from venues where id=$1 and status <> 'hidden'`, [card.venue_id]))?.slug
    if (!card || !slug) throw new AppError('err_not_found', 404)
    const v = await V.getVenue(db, slug)
    return { card, v, rule: (await L.ruleOf(db, v.id))!, offer: v.status === 'live' ? await L.offerFor(db, v, card) : undefined, x: { ...c.get('x'), user: undefined, mine: [], venueSide: false, unread: 0, offers: undefined } as C.Ctx }
  }
  app.get(TOKEN, async (c) => {
    const { card, v, rule, offer, x } = await load(c), { t } = x, android = /android/i.test(c.req.header('user-agent') ?? ''), title = `${t('ly_title')}${x.comma}${C.venueName(x, v)}`
    const Add = ({ w }: { w: 'apple' | 'google' }) => <a class="btn full ly-add" href={`/card/${card.token}/wallet?in=${w}`}><C.Icon name="card" />{t(`ly_${w}`)}</a>
    return c.html(<C.Page x={x} title={title} narrow lean><h1 class="sr">{title}</h1><div class="ly-page"><div data-live="card"><Pass x={x} v={v} c={card} look={rule.look} offer={offer} code={codeUrl(base, card)} wallet={android ? 'google' : 'apple'} /></div>
      {/* Real cards need the signing keys of Apple and Google. Until there are any, only Dev shows what would happen. */}
      {cfg.wallets === 'practice' && (android ? <Add w="google" /> : /iphone|ipad/i.test(c.req.header('user-agent') ?? '') ? <Add w="apple" /> : <div class="ly-adds"><Add w="apple" /><Add w="google" /></div>)}
      {v.status === 'live' && <a class="btn quiet full" href={`/b/${v.slug}`}>{t('ly_book')}</a>}</div></C.Page>)
  })
  if (cfg.wallets === 'practice') app.get('/card/tour', async (c) => {
    const x = c.get('x'), slug = (await db.one<{ slug: string }>(`select slug from venues where is_sample and status='live' order by slug='sample-racket-club' desc, id limit 1`))?.slug
    if (!slug) throw new AppError('err_not_found', 404)
    quiet(c)
    const v = await V.getVenue(db, slug)
    return c.html(<Tour x={{ ...x, user: undefined, mine: [], venueSide: false, unread: 0, offers: undefined }} v={v} look={(await L.ruleOf(db, v.id))?.look ?? 'green'} />)
  })
  if (cfg.wallets === 'practice') app.get(`${TOKEN}/wallet`, async (c) => {
    const { card, v, rule, offer, x } = await load(c), { t } = x, w = c.req.query('in') === 'google' ? 'google' : 'apple'
    return c.html(<C.Page x={x} title={t(`ly_w_${w}`)} narrow lean><div class={`ly-phone ${w}`}><div class="ly-bar"><a href={`/card/${card.token}`}>{t('ly_back')}</a></div><div data-live="card"><Pass x={x} v={v} c={card} look={rule.look} offer={offer} code={codeUrl(base, card)} wallet={w} /></div><p>{t('ly_practice', { w: t(`ly_w_${w}`) })}</p></div></C.Page>)
  })
}
