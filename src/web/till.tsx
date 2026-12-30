/** Taking the money of one booking, like a till: what is left, who pays now, how. Every part that came in keeps its own line and never changes. */
import type { Child } from 'hono/jsx'
import { major } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import { PassPay, type Offer } from './packages.tsx'
import * as C from './ui.tsx'

type Booking = B.Booking
/** The methods with a big button, and the ones that are rarely needed. */
const MAIN = ['cash', 'cliq', 'card'] as const, REST = B.METHODS.filter((m) => !(MAIN as readonly string[]).includes(m))
const FACE: Record<string, string> = { cash: 'cash', cliq: 'phone', card: 'card' }

/** How much of the price is in, as a thin line. The same one on a booking in the calendar, in the lists and in Money. */
export const PaidBar = ({ b }: { b: Pick<Booking, 'price_minor' | 'paid_minor'> }) => b.paid_minor > 0 && b.paid_minor < b.price_minor ? <i class="paidbar" style={`--p:${Math.round((100 * b.paid_minor) / b.price_minor)}%`} aria-hidden="true"></i> : null

/** Several courts booked in one go: each with what it still owes, and one payment for all of them. */
export const Together = ({ x, b, party, date, desk }: { x: C.Ctx; b: Booking; party: Booking[]; date: string; desk?: boolean }) => {
  const { t } = x, to = (k: Booking) => (desk ? `/desk/bookings/${k.id}` : `/manage/${k.slug}/bookings/${k.id}`), stands = party.filter((k) => ['confirmed', 'completed'].includes(k.status)), owe = stands.filter((k) => B.leftOf(k) > 0), sum = owe.reduce((n, k) => n + B.leftOf(k), 0), cash = (n: number) => C.money(x.lang, n, b.currency)
  return stands.length < 2 ? null : <section class="tl-all"><h4>{t('pt_title')}</h4><ul class="num">{stands.map((k) => <li><span>{k.id === b.id ? k.court : <a data-peek href={to(k)}>{k.court}</a>}</span><span class={B.leftOf(k) ? undefined : 'ok'}>{!k.price_minor ? t('p_free') : B.leftOf(k) ? t(k.paid_minor > 0 ? 'unpaid_left' : 'unpaid', { p: cash(B.leftOf(k)) }) : t('paid')}</span></li>)}</ul>
    {owe.length > 1 && <form method="post" action={to(b)}><input type="hidden" name="action" value="paid_all" /><input type="hidden" name="date" value={date} /><input type="hidden" name="stay" value="1" /><input type="hidden" name="seen" value={String(sum)} />
      <b class="num">{t('pt_all', { n: owe.length, p: cash(sum) })}</b><div class="tl-by">{MAIN.map((m) => <button name="by" value={m}><C.Icon name={FACE[m]!} />{t(m)}</button>)}</div></form>}</section>
}

export const Till = ({ x, b, date, parts, desk, offer }: { /** Packages it can be paid with, or sold for it. */ offer?: Offer; x: C.Ctx; b: Booking; date: string; parts: B.Paid[]; /** At the front desk: its own address, and only the ways to pay that a counter takes. */ desk?: boolean }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, b.currency), plain = (n: number) => major(n, b.currency), bare = (n: number) => cash(n).replace(/^[^\d٠-٩]+|[^\d٠-٩]+$/g, ''), left = B.leftOf(b), due = ['confirmed', 'completed'].includes(b.status) && left > 0, to = desk ? `/desk/bookings/${b.id}` : `/manage/${b.slug}/bookings/${b.id}`
  if (!due && !parts.length) return null
  /** Paid before it became cheaper, or was called off. */
  const over = b.status === 'cancelled' || b.status === 'declined' ? b.paid_minor : ['confirmed', 'completed'].includes(b.status) ? b.paid_minor - b.price_minor : 0
  const dep = b.status === 'confirmed' && b.starts > new Date() ? B.depositLeft(b) : 0, people = Math.max(1, B.sharesLeft(b)), split = people > 1, sum = (n: number) => B.sharesOf(b, people, n)
  const Here = ({ action }: { action: string }) => <><input type="hidden" name="action" value={action} /><input type="hidden" name="date" value={date} /><input type="hidden" name="stay" value="1" /><input type="hidden" name="seen" value={String(b.paid_minor)} /></>
  /** Who can pay now. The first is what usually happens next, so most payments are one press on how it was paid. */
  const picks: { n: number; name: string; minor: number; off?: boolean }[] = [...(dep > 0 && dep < left ? [{ n: 0, name: t('dp_set'), minor: dep }] : []),
    ...(split ? [{ n: 1, name: t('tl_one'), minor: sum(1) }, { n: 2, name: t('tl_two'), minor: sum(2), off: people < 3 }] : []), { n: people, name: t(b.paid_minor > 0 ? 'tl_rest' : 'tl_all'), minor: left }]
  // Money that went back later leaves one plain part, because it can't be told whose it was.
  const kept = parts.some((p) => p.amount_minor < 0) ? (b.paid_minor > 0 ? [b.paid_minor] : []) : parts.map((p) => p.amount_minor), open = due ? Array.from({ length: people }, (_, i) => sum(i + 1) - sum(i)).filter((n) => n > 0) : [], few = kept.length + open.length <= 5
  /** The whole amount in one press is what usually happens, so nothing is asked first. Otherwise one question at a time: how many pay, who pays now, how. What was answered stays above it as one line. */
  const step = !(b.split_n || b.paid_minor) && picks.length === 1 ? 0 : picks.length > 1 ? 2 : 3
  const Done = ({ n, name, children }: { n: number; name: string; children: Child }) => <p class="tl-done num" data-done={n}><span class="soft">{name}</span><b>{children}</b><button type="button" class="aslink" data-tl={n} aria-label={`${t('tl_change')}: ${name}`}>{t('tl_change')}</button></p>
  return <section class="till" data-step={due ? step : undefined} aria-label={t('tl_title')}>
    <div class="tl-sum num" role="status"><p class={over > 0 ? 'back' : undefined}><b>{cash(due ? left : over > 0 ? over : b.paid_minor)}</b> {t(due ? (b.paid_minor > 0 ? 'tl_left' : 'tl_due') : over > 0 ? 'tl_back' : 'tl_in')}</p>{over > 0 && over < b.paid_minor && <p class="soft">{t('tl_was', { p: cash(b.paid_minor), q: cash(b.price_minor) })}</p>}{due && b.paid_minor > 0 && <p class="soft">{t('tl_of', { p: cash(b.paid_minor), q: cash(b.price_minor) })}</p>}</div>
    {(split || parts.length > 0) && <div class={`tl-bar num ${few ? '' : 'many'}`} aria-hidden="true">{kept.map((n) => <i class="in" style={`flex-grow:${n}`}><span>{bare(n)}</span></i>)}{open.map((n) => <i style={`flex-grow:${n}`}><span>{bare(n)}</span></i>)}</div>}
    {due && <><PassPay x={x} b={b} to={to} date={date} o={offer && (offer.pack || offer.member) ? offer : undefined} />
      <Done n={1} name={t(b.paid_minor > 0 ? 'tl_people_left' : 'tl_people')}>{people}</Done><Done n={2} name={t('tl_who')}><span data-picked>{`${picks[0]!.name}${x.comma}${cash(picks[0]!.minor)}`}</span></Done>
      <form class="tl-n" data-n={people} method="post" action={to} data-auto><Here action="split" /><b id={`tn${b.id}`}>{t(b.paid_minor > 0 ? 'tl_people_left' : 'tl_people')}</b>
        <div class="tl-ns num" role="group" aria-labelledby={`tn${b.id}`}>{[1, 2, 3, 4, 5, 6].map((n) => <button name="people" value={n} aria-pressed={b.split_n && people === n ? 'true' : 'false'}>{n}</button>)}
          <span class={`more7 ${people > 6 ? 'on' : ''}`}><select name="many" aria-label={t('tl_more')} data-plain><option value="">{'7+'}</option>{Array.from({ length: 14 }, (_, i) => i + 7).map((n) => <option value={n} selected={people === n}>{n}</option>)}</select><C.Icon name="down" /></span></div><noscript><button class="btn quiet sm">{t('show')}</button></noscript></form>
      <form class="tl-take" method="post" action={to}><Here action="paid" />
        <fieldset class="tl-whof"><legend>{t('tl_who')}</legend><div class="tl-picks num">{picks.map((p, i) => <label><input type="radio" name="pick" value={`${p.n}:${plain(p.minor)}`} checked={!i} disabled={p.off} /><span><small>{p.name}</small><b>{p.off ? '–' : cash(p.minor)}</b></span></label>)}
          </div><label class="tl-other num"><input type="radio" name="pick" value="other" aria-label={t('tl_other')} /><span><small>{t('tl_other')}</small><input name="amount" inputmode="decimal" autocomplete="off" placeholder={cash(0).replace(/[\d٠-٩]/g, '').trim()} aria-label={t('amount', { c: b.currency })} /></span></label><button type="button" class="btn full" data-tl="3">{t('tl_next')}</button></fieldset>
        <fieldset class="tl-howf"><legend class="sr">{t('tl_how')}</legend>{b.customer_name === B.NO_NAME && <div class="cols tl-name"><label>{t('customer')}<input name="who" maxlength={60} autocomplete="off" placeholder={t('tl_ask')} /></label><label>{t('phone')}<input name="tel" type="tel" dir="ltr" value={b.customer_phone ?? ''} autocomplete="off" placeholder="079 123 4567" /></label></div>}<div class="tl-by">{MAIN.map((m) => <button name="by" value={m}><C.Icon name={FACE[m]!} />{t(m)}</button>)}</div>{!b.paid_minor && <div class="tl-alt"><button type="button" class="btn quiet" data-tl="1">{t('pp_btn')}</button><button type="button" class="btn quiet" data-tl="4">{t('tl_other')}</button>{!desk && <button type="button" class="btn quiet" data-ways aria-expanded="false">{t('tl_ways')}</button>}</div>}{!desk && <div class="tl-rest" hidden={!b.paid_minor}>{REST.map((m) => <button class="btn quiet" name="by" value={m}>{t(m)}</button>)}</div>}</fieldset></form>{offer && !offer.pack && !offer.member && <PassPay x={x} b={b} to={to} date={date} o={offer} />}</>}
    {parts.length > 0 && <ul class="parts2">{parts.toReversed().map((p) => <li id={`part${p.id}`}><span class={p.amount_minor > 0 ? 'ok' : 'soft'}><C.Icon name={p.amount_minor > 0 ? 'check' : 'undo'} /></span><span class="num"><b>{cash(Math.abs(p.amount_minor))}</b> {p.amount_minor < 0 && <>{t('refund')}{x.comma}</>}{t(p.method)}{p.share && p.people > 1 && <>{x.comma}{t(p.people === 2 ? 'tl_for2' : 'tl_for', { n: p.people })}</>}<small class="soft">{C.fmtDay(p.at, x.lang, b.tz, t)}{x.comma}{C.fmtTime(p.at, x.lang, b.tz)}</small></span>
      {p.undo && <form method="post" action={to}><Here action="undo" /><input type="hidden" name="part" value={String(p.id)} /><button class="btn quiet sm">{t('cl_undo')}</button></form>}</li>)}</ul>}
  </section>
}
