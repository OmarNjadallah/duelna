/** Friends pay for a booking together: the choice in the last step, the page they all open, and what the venue checks. */
import { getCookie, setCookie } from 'hono/cookie'
import { AppError, major, parseMoney, sha256 } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as P from '../core/pools.ts'
import * as V from '../core/venues.ts'
import type { Db, Q } from '../db.ts'
import type { App, Ctx, Kit } from './app.tsx'
import type { Typed } from './book.tsx'
import { Copy, Reach, Standing, Ticket, friendText, leadOf, mapLink, waLink } from './link.tsx'
import { ownsBooking } from './mine.ts'
import * as C from './ui.tsx'

const MOST = 14
/** The last step: pay at the venue as always, or with friends beforehand. What each pays stands in the list of how many they are. */
export const SplitPick = ({ x, v, price, extra = 0, court, typed }: { x: C.Ctx; v: V.Venue; price: number; /** What was added to the booking so far. The sums follow when that changes. */ extra?: number; court: V.Court; typed: Typed }) => {
  const { t } = x, usual = P.usualPeople(court.sport, court.side), chosen = Number(typed.friends) || usual, each = (n: number) => B.shareOf({ price_minor: price + extra, paid_minor: 0, currency: v.currency }, n)
  if (typed.sent) return typed.friends ? <><input type="hidden" name="pay" value="friends" /><input type="hidden" name="friends" value={typed.friends} /></> : null
  return <fieldset class="bk-split"><legend>{t('pl_how')}</legend><div class="pick2">{(['later', 'friends'] as const).map((k) => <label><input type="radio" name="pay" value={k} checked={(k === 'friends') === !!typed.friends} /><span><C.Icon name={k === 'later' ? 'cash' : 'people'} />{t(k === 'later' ? 'pl_later' : 'pl_split')}</span></label>)}</div>
    <div class="bk-with"><label>{t('pl_people')}<select name="friends" data-each={t('pl_each', { n: '{n}', p: '{p}' })} data-price={price} data-coin={Math.max(1, Math.round(parseMoney(1, v.currency) / 20))}>{Array.from({ length: Math.max(MOST, usual) - 1 }, (_, i) => i + 2).map((n) => <option value={n} selected={n === chosen}>{t('pl_each', { n, p: C.money(x.lang, each(n), v.currency) })}</option>)}</select></label><p class="soft small">{t('pl_rule')}</p></div></fieldset>
}
/** Where a venue confirms by itself, and only as practice so far. */
export const canSplit = (x: C.Ctx, instant: boolean, price: number) => !!x.shares && instant && price > 0

/** How far they are, as one mark for each person. */
const Count = ({ x, p }: { x: C.Ctx; p: P.Pool }) => <div class="pl-count"><p><b class="num">{x.t('pl_count', { a: p.in, n: p.people })}</b>{p.sent > 0 && <span class="soft">{x.t('pl_count_s', { s: p.sent })}</span>}</p><div class="pl-bar" aria-hidden="true">{Array.from({ length: p.people }, (_, i) => <i class={i < p.in ? 'in' : i < p.in + p.sent ? 'sent' : ''}></i>)}</div></div>
/** The venue's name at CliQ, without the word CliQ that some write before it. */
const cliqName = (s: string) => s.replace(/^\s*(cliq|كليك)\s*[:：-]?\s*/i, '').trim() || s
const PayForm = ({ x, token, v, name, minor, all }: { x: C.Ctx; token: string; v: { pay_to: string; currency: string }; /** Known already, so it isn't asked for. */ name?: string; minor: number; /** For everybody who is missing. */ all?: boolean }) => {
  const { t } = x, cash = C.money(x.lang, minor, v.currency), id = all ? 'all' : 'one', ways = P.WAYS.filter((w) => w !== 'cliq' || v.pay_to)
  return <form class="pl-pay" method="post" action={P.poolPage(token)}><input type="hidden" name="seen" value={String(minor)} />{all && <input type="hidden" name="all" value="1" />}
    <p class="pl-sum num"><span>{t(all ? 'pl_rest' : 'pl_yours')}</span><b>{cash}</b></p>
    {name ? <input type="hidden" name="name" value={name} /> : <label>{t('name')}<input name="name" autocomplete="name" autocapitalize="words" maxlength={40} required /></label>}
    {ways.length > 1 && <fieldset><legend>{t('pl_way')}</legend><div class="pick2">{ways.map((w, i) => <label><input type="radio" name={`way-${id}`} value={w} checked={!i} /><span><C.Icon name={w === 'cliq' ? 'send' : 'card'} />{t(w === 'cliq' ? 'cliq' : 'pl_online')}</span></label>)}</div></fieldset>}
    {ways.includes('cliq') && <div class="pl-cliq"><p class="soft">{t('pl_steps')}</p><div class="pl-copy"><span>{t('pl_name')}</span><Copy x={x} value={cliqName(v.pay_to)} label={t('pl_name')} /><span>{t('pl_amount')}</span><Copy x={x} value={major(minor, v.currency)} label={t('pl_amount')} /></div><button class="btn go full" name="way" value="cliq">{t('pl_sent', { p: cash })}</button></div>}
    {ways.includes('online') && <div class="pl-online"><button class="btn go full" name="way" value="online">{t('pl_do', { p: cash })}</button></div>}
  </form>
}

export function registerPools(app: App, { db, cfg, form, go, flash }: Kit) {
  const base = cfg.baseUrl
  /** Each browser remembers its own share, for this page only. Whoever booked is known by the booking. */
  const mineOf = async (c: Ctx, id: number, own: boolean) => { const key = getCookie(c, 'share'), all = await P.sharesIn(db, id); return { all, key, mine: own ? all.findLast((s) => s.own) : key ? all.find((s) => !s.own && s.key === sha256(key)) : undefined } }
  const quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex') }
  const open = async (c: Ctx) => { if (!cfg.shares) throw new AppError('err_not_found', 404); const list = await P.poolBookings(db, c.req.param('token') ?? ''); return { list, b: leadOf(list, list[0]!), pool: list[0]!.pool! } }
  app.get('/pay/:token', async (c) => {
    quiet(c)
    const { list, b, pool } = await open(c), user = c.get('user'), own = await ownsBooking(db, c, b, user), x = c.get('x'), { t } = x, v = await V.getVenue(db, b.slug), { all, mine } = await mineOf(c, pool.id, own)
    if (own && pool.done) return c.redirect(user && b.user_id === user.id ? `/bookings/${b.id}` : B.pageOf(b), 303)
    const marks = V.marks(await V.courts(db, v.id, true)), live = P.collecting(b), left = P.missing(pool), cash = (n: number) => C.money(x.lang, n, b.currency), url = `${base}${P.poolPage(pool.token)}`, until = b.expires_at && C.fmtTime(b.expires_at, x.lang, b.tz)
    // A share that never arrived is open again, and whoever sent it hears so.
    const paid = mine && mine.state !== 'gone' ? mine : undefined, each = P.priceOf(pool, all, b.currency), paying = live && left > 0 && !paid
    const title = !live ? (b.status === 'confirmed' ? 'fr_on' : b.status === 'expired' ? 'pl_over' : `s_${b.status}`) : paying ? (own && !all.length ? 'pl_first' : 'pl_pay') : !left ? 'pl_venue' : own ? 'pl_friends' : paid!.state === 'in' ? 'pl_mine_in' : 'pl_mine_sent'
    const share = [friendText(x, list, b, v, undefined, marks, t('pl_wa')), '', `💰 ${t('pl_wa_share', { p: cash(each) })}`, ...(until ? [`⏳ ${t('pl_wa_pay', { t: until })}`] : []), '', C.inLang(url, x.lang)].join('\n')
    return c.html(<C.Page x={x} title={t(title)} desc={C.venueName(x, v)} narrow lean nav="bookings"><Standing b={b} live={live || b.status === 'confirmed'}>{t(title)}</Standing>
      {live && until && <p data-until>{t(left ? 'pl_until' : 'pl_answer', { t: until })}</p>}
      <div class="panel stack wide" {...(live ? { 'data-refresh': '30' } : {})}>
        <p class="note">{t('pl_practice')}</p>
        <Ticket x={x} b={b} v={v} list={list} marks={marks} price={own} />
        {live && <section class="pl-all" data-pool={`${pool.in}-${pool.sent}`}>
          <Count x={x} p={pool} />
          {/* Only whoever booked sees who has paid. Friends see how many. */}
          {own && all.length > 0 && <ul class="pl-who">{all.map((s) => <li><b><bdi>{s.name}</bdi>{s.people > 1 && ` × ${s.people}`}</b><span class="num">{cash(s.amount_minor)}</span><span class={{ in: 'ok', sent: 'wait', gone: 'bad', back: 'soft' }[s.state]}>{t(`pl_s_${s.state}`)}</span></li>)}</ul>}
          {mine?.state === 'gone' && <p class="bad">{t('pl_gone')}</p>}
          {paying && <PayForm x={x} token={pool.token} v={b} name={own ? b.customer_name : undefined} minor={each} />}
          {own && paid && left > 0 && <><a class="btn go full" data-friends href={waLink(share)} target="_blank" rel="noopener"><C.Icon name="chat" />{t('pl_send')}</a><details class="pl-cover"><summary>{t('pl_cover', { p: cash(P.priceOf(pool, all, b.currency, left)) })}</summary><PayForm x={x} token={pool.token} v={b} name={b.customer_name} minor={P.priceOf(pool, all, b.currency, left)} all /></details></>}
        </section>}
        {!live && !pool.done && mine && mine.state !== 'gone' && <p>{t(mine.method === 'online' ? 'pl_b_online' : mine.state === 'back' ? 'pl_b_back' : 'pl_b_sent', { p: cash(mine.amount_minor) })}</p>}
        {!live && <div class="tk-do">{b.status === 'confirmed' && mapLink(v) && <a class="btn" href={mapLink(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{t('bl_way')}</a>}{v.status === 'live' && b.status !== 'confirmed' && <a class="btn" href={`/b/${v.slug}`}>{t(own ? 'bl_again' : 'fr_book')}</a>}</div>}
      </div>
      <Reach x={x} v={v} way={false} />
      {live && own && <C.Sure to={`${P.poolPage(pool.token)}/cancel`} label={t('pl_off')} text={t('pl_off_s')} yes={t('cx_yes')} no={t('cx_no')} />}
    </C.Page>)
  })
  app.post('/pay/:token', async (c) => {
    const { b, pool } = await open(c), f = await form(c), to = P.poolPage(pool.token), own = await ownsBooking(db, c, b, c.get('user')), { key } = await mineOf(c, pool.id, own)
    try {
      // Paying for everybody else belongs to whoever booked.
      if (f.all && !own) throw new AppError('err_forbidden', 403)
      const made = await P.payShare(db, pool.token, { name: own ? b.customer_name : f.name, way: f.way ?? '', all: !!f.all, own, seen: Number(f.seen), key, practice: cfg.shares === 'practice' })
      if (!own) setCookie(c, 'share', made, { httpOnly: true, sameSite: 'Lax', path: to, secure: base.startsWith('https:'), maxAge: 40 * 86_400 })
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      flash(c, e.key, {}, true)
    }
    return go(c, to)
  })
  app.post('/pay/:token/cancel', async (c) => {
    const { b, pool } = await open(c), user = c.get('user')
    if (!P.collecting(b) || !(await ownsBooking(db, c, b, user))) throw new AppError('err_forbidden', 403)
    await (user && b.user_id === user.id ? B.cancelMine(db, user, b.id) : B.cancelGuest(db, b.guest_token!))
    return go(c, P.poolPage(pool.token))
  })
}

/** What a waiting booking is called on the venue's side. */
export const waits = (x: C.Ctx, b: Pick<B.Booking, 'pool'>) => b.pool && !b.pool.done ? x.t('pl_state', { a: b.pool.in, n: b.pool.people }) : x.t('br_wait')
/** Instead of Accept and Decline: the way to the shares that somebody has to look for. */
export const CheckLink = ({ x, b, to }: { x: C.Ctx; b: B.Booking; to: string }) => <a class="btn quiet sm" data-peek href={to}>{x.t(b.status === 'pending' ? 'pl_check' : 'pl_give')}</a>
export const venueShares = async (db: Q, b: B.Booking) => (b.pool && !b.pool.done ? P.sharesIn(db, b.pool.id) : [])
/** The shares of one booking, for the venue: what arrived, what didn't, and what has to go back. */
export const PoolBox = ({ x, b, shares, to, date }: { x: C.Ctx; b: B.Booking; shares: P.Share[]; to: string; date: string }) => {
  if (!b.pool || b.pool.done) return null
  const { t } = x, live = P.collecting(b), left = P.missing(b.pool), owed = shares.some((s) => s.method === 'cliq' && ['sent', 'in'].includes(s.state))
  const mark = (s: P.Share, state: string, label: string, cls: string) => <C.Post to={to} label={label} cls={cls} fields={{ action: 'share', share: s.id, state, date, stay: 1 }} />
  return <section class="pl-box"><h4>{t('pl_box')}</h4>{live ? <><Count x={x} p={b.pool} />{b.pool.sent > 0 && <p class="soft">{t('pl_look')}</p>}</> : owed && <p>{t('pl_give_s')}</p>}
    <ul class="pl-who">{shares.map((s) => <li><b><bdi>{s.name}</bdi>{s.people > 1 && ` × ${s.people}`}</b><span class="num">{C.money(x.lang, s.amount_minor, b.currency)}</span>
      {s.method === 'cliq' && (live ? s.state === 'sent' : ['sent', 'in'].includes(s.state)) ? <span class="row">{live ? mark(s, 'in', t('pl_m_in'), 'sm') : mark(s, 'back', t('pl_m_back'), 'sm')}{s.state === 'sent' && mark(s, 'gone', t('pl_m_gone'), 'quiet sm')}</span>
        : <span class="row"><span class={{ in: 'ok', sent: 'wait', gone: 'bad', back: 'soft' }[s.state]}>{!live && s.method === 'online' ? t('pl_s_back') : t(`pl_s_${s.state}`)}</span>{live && s.method === 'cliq' && s.state === 'in' && mark(s, 'sent', t('cl_undo'), 'quiet sm')}</span>}</li>)}</ul>
    {live && left > 0 && <p class="soft num">{t('pl_open', { n: left })}{b.expires_at && <><br />{t('pl_until', { t: C.fmtTime(b.expires_at, x.lang, b.tz) })}</>}</p>}</section>
}
