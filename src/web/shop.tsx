/** What a venue sells next to its courts: the sheet to choose from while booking, the items on the page of a booking and at the counter, and the list in Settings. */
import { AppError, major, parseMoney } from '../core/base.ts'
import type { Booking } from '../core/bookings.ts'
import * as S from '../core/shop.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

type Named = Pick<S.Item, 'kind' | 'name'>
/** Its own name, or the word for what it is in the language of whoever looks. */
export const itemName = (x: Pick<C.Ctx, 't'>, i: Named) => i.name ?? x.t(`it_${i.kind}`)
/** Everything that was added, in one line: "2 × Water, 1 × Balls". */
export const itemsText = (x: C.Ctx, list: Pick<S.Line, 'kind' | 'name' | 'qty'>[]) => list.map((l) => x.t('sh_qty', { n: l.qty, i: `\u2068${itemName(x, l)}\u2069` })).join(x.comma)
/** The button says what there is to add, so nobody opens it to find out. */
const addWords = (x: C.Ctx, menu: Named[]) => {
  const all = [...new Set(menu.filter((i) => i.kind !== 'other').map((i) => x.t(`it_${i.kind}`)))].map((s) => (x.lang === 'en' ? s.toLowerCase() : s)), [a, b] = all
  return !a ? x.t('sh_put') : !b ? x.t('sh_add1', { a }) : x.t(all.length > 2 || menu.length > 2 ? 'sh_add3' : 'sh_add2', { a, b })
}
const Lines = ({ x, list, currency }: { x: C.Ctx; list: S.Line[]; currency: string }) => <ul class="shoplines">{list.map((l) => <li><C.Icon name={`i_${l.kind}`} /><span><bdi>{x.t('sh_qty', { n: l.qty, i: itemName(x, l) })}</bdi></span><b class="num">{C.money(x.lang, l.price * l.qty, currency)}</b></li>)}</ul>
/** Every item with how many of it. What is in the booking keeps the price it was added at. */
const Rows = ({ x, menu, has, currency }: { x: C.Ctx; menu: S.Item[]; has: S.Line[]; currency: string }) => {
  const all = [...menu.map((i) => { const l = has.find((k) => k.id === i.id); return { id: i.id, kind: i.kind, name: i.name, price: l?.price ?? i.price_minor, qty: l?.qty ?? 0, out: i.sold_out } }), ...has.filter((l) => !menu.some((i) => i.id === l.id)).map((l) => ({ ...l, out: true }))]
  return <ul class="shoprows">{all.map((i) => { const n = itemName(x, i); return <li data-item data-price={i.price} data-name={n}><C.Icon name={`i_${i.kind}`} /><span class="shopname"><b dir="auto">{n}</b><small class="num">{i.price ? C.money(x.lang, i.price, currency) : x.t('p_free')}{i.out && <em class="wait">{x.comma}{x.t('sh_out')}</em>}</small></span>
    <span class="shopn"><button type="button" class="btn quiet" data-step="-1" aria-label={x.t('sh_less', { n })}><C.Icon name="minus" /></button><input name={`item${i.id}`} class="num" inputmode="numeric" maxlength={2} autocomplete="off" value={String(i.qty)} data-max={S.MOST} aria-label={n} /><button type="button" class="btn quiet" data-step="1" aria-label={x.t('sh_more', { n })}><C.Icon name="plus" /></button></span><input type="hidden" name={`cost${i.id}`} value={String(i.price)} /></li> })}</ul>
}
const data = (x: C.Ctx, currency: string) => ({ 'data-shop': '', 'data-cur': currency, 'data-qty': x.t('sh_qty', { n: '{n}', i: '{i}' }), 'data-and': x.comma })

/** The button is one line with and without something in it, so choosing moves nothing. */
const Say = ({ x, menu, has, currency }: { x: C.Ctx; menu: S.Item[]; has: S.Line[]; currency: string }) => <><span class="if-none"><C.Icon name="plus" />{addWords(x, menu)}</span><span class="if-some"><C.Icon name="bag" /><span class="shopsay" data-say>{itemsText(x, has)}</span><b class="num" data-shopsum>{C.money(x.lang, S.sumOf(has), currency)}</b><C.Icon name="edit" /></span></>
/** In the last step of booking: part of its form, so everything is sent with one press. */
export const ShopPick = ({ x, menu, wants = [], currency, price }: { x: C.Ctx; menu: S.Item[]; /** Chosen before, when the page comes back. */ wants?: S.Want[]; currency: string; /** What the court costs. */ price?: number }) => {
  if (!menu.length) return null
  const { t } = x, has = menu.flatMap((i): S.Line[] => { const n = wants.find((w) => w.id === i.id)?.qty ?? 0; return n ? [{ id: i.id, kind: i.kind, name: i.name, price: i.price_minor, qty: n }] : [] }), sum = S.sumOf(has)
  return <div class={`bk-shop${has.length ? ' has' : ''}`} {...data(x, currency)} data-sum={sum} {...(price === undefined ? {} : { 'data-base': price })}>
    <button type="button" class="btn quiet shopopen" popovertarget="shop"><Say x={x} menu={menu} has={has} currency={currency} /></button>
    {price !== undefined && <p class="shoptot"><span>{t('sh_total')}</span><b class="num" data-all>{C.money(x.lang, price + sum, currency)}</b></p>}
    <div class="pop shopsheet" id="shop" popover="auto"><h2>{t('sh_title')}</h2><Rows x={x} menu={menu} has={has} currency={currency} /><button type="button" class="btn full" popovertarget="shop" popovertargetaction="hide"><span>{t('sh_done')}</span><b class="num" data-shopsum>{sum ? C.money(x.lang, sum, currency) : ''}</b></button></div></div>
}
/** The sheet of a booking that stands: it has its own form and saves at once. */
const Sheet = ({ x, menu, has, currency, to, id, fields = {} }: { x: C.Ctx; menu: S.Item[]; has: S.Line[]; currency: string; to: string; id: string; fields?: Record<string, string> }) => { const sum = S.sumOf(has)
  return <div class="pop shopsheet" id={id} popover="auto" {...data(x, currency)}><h2>{x.t('sh_title')}</h2><form method="post" action={to} data-items>{Object.entries(fields).map(([k, v]) => <input type="hidden" name={k} value={v} />)}<Rows x={x} menu={menu} has={has} currency={currency} /><button class="btn full"><span>{x.t('sh_save')}</span><b class="num" data-shopsum>{sum ? C.money(x.lang, sum, currency) : ''}</b></button></form></div>
}
/** Of courts booked in one go one has the items. Before there are any it is the first that stands. */
const holds = (all: Booking[], b: Booking) => { const on = all.filter((k) => ['pending', 'confirmed', 'completed'].includes(k.status)); return on.find((k) => k.items?.length) ?? on[0] ?? b }
/** On the page of a booking, for whoever booked: what is ready for them, and the way to add to it. */
export const ShopBox = ({ x, menu, all, b: lead, to }: { x: C.Ctx; menu: S.Item[]; all: Booking[]; b: Booking; to: (b: Booking) => string }) => {
  const b = holds(all, lead), has = b.items ?? [], open = S.canOrder(b) && (menu.length > 0 || has.length > 0)
  if (!open && !has.length) return null
  return <section class={`shopbox${has.length ? ' has' : ''}`}>{!open ? <Lines x={x} list={has} currency={b.currency} /> : <><button type="button" class="btn quiet shopopen" popovertarget="shop"><Say x={x} menu={menu} has={has} currency={b.currency} /></button><Sheet x={x} menu={menu} has={has} currency={b.currency} to={`${to(b)}/items`} id="shop" /></>}</section>
}
/** At the counter and in the calendar: what to get ready, whether they have it, and more of it. */
export const VenueItems = ({ x, shelf, b, party, to, date, stay }: { x: C.Ctx; shelf: S.Item[]; b: Booking; party: Booking[]; to: string; date: string; stay?: boolean }) => {
  const { t } = x, has = b.items ?? [], stands = ['confirmed', 'completed'].includes(b.status), fields = { date, ...(stay ? { stay: '1' } : {}) }
  if (b.kind !== 'booking' || !(stands || (b.status === 'pending' && !b.pool)) || (!has.length && (!shelf.length || holds(party, b).id !== b.id))) return null
  return <section class={`vshop${has.length ? ' has' : ''}`}>{has.length > 0 && <Lines x={x} list={has} currency={b.currency} />}<div class="row">{has.length > 0 && stands && (b.items_given_at ? <span class="shopgiven ok"><C.Icon name="check" />{t('sh_given')}</span> : <C.Post to={to} label={t('sh_give')} cls="sm" fields={{ action: 'given', ...fields }} />)}{b.items_given_at && <C.Post to={to} label={t('cl_undo')} fields={{ action: 'not_given', ...fields }} />}{shelf.length + has.length > 0 && <button type="button" class="btn quiet sm" popovertarget={`shop${b.id}`}><C.Icon name="plus" />{t(has.length ? 'sh_edit' : 'sh_put')}</button>}</div>
    <Sheet x={x} menu={shelf} has={has} currency={b.currency} to={to} id={`shop${b.id}`} fields={{ action: 'items', ...fields }} /></section>
}
/** In a list: what still has to be got ready. */
export const ToHand = ({ x, b }: { x: C.Ctx; b: Pick<Booking, 'items' | 'items_given_at'> }) => b.items?.length && !b.items_given_at ? <span class="tohand"><C.Icon name="bag" /><span>{itemsText(x, b.items)}</span></span> : null

const ItemForm = ({ x, v, i }: { x: C.Ctx; v: V.Venue; i?: S.Item }) => { const { t } = x
  return <form class="f itemform" method="post" action={`/manage/${v.slug}/shop`}><input type="hidden" name="what" value="save" />{i ? <><input type="hidden" name="id" value={String(i.id)} /><input type="hidden" name="kind" value={i.kind} /></> : <fieldset><legend>{t('sh_what')}</legend><div class="itemkinds">{S.ITEM_KINDS.map((k) => <label><input type="radio" name="kind" value={k} required /><span><C.Icon name={`i_${k}`} />{t(`it_${k}`)}</span></label>)}</div></fieldset>}
    <div class="cols"><label>{t('sh_price', { c: v.currency })}<input name="price" inputmode="decimal" autocomplete="off" value={i ? major(i.price_minor, v.currency) : ''} required /></label><label><span>{t('sh_name')} <span class="soft if-named">({t('optional')})</span></span><input name="name" maxlength={40} autocomplete="off" dir="auto" value={i?.name ?? ''} placeholder={i ? t(`it_${i.kind}`) : ''} required={i?.kind === 'other'} /></label></div>
    <div class="row"><button class="btn">{t(i ? 'save' : 'sh_new')}</button><button type="button" class="btn quiet js" hidden data-shut>{t('cancel')}</button></div></form>
}
/** The drawer in Settings: one line for each item, with what is done every day in reach. */
export const Shop = ({ x, v, list }: { x: C.Ctx; v: V.Venue; list: S.Item[] }) => { const { t } = x, to = `/manage/${v.slug}/shop`, on = list.filter((i) => !i.closed_at)
  return <>{list.length > 0 && <ul class="list itemlist">{list.map((i) => i.closed_at ? <li class="off"><div class="itemline"><C.Icon name={`i_${i.kind}`} /><span class="shopname"><b dir="auto">{itemName(x, i)}</b><small>{t('sh_gone')}</small></span><C.Post to={to} label={t('sh_back')} fields={{ what: 'open', id: i.id }} /></div></li>
      : <li><details class="itemedit" name="item"><summary class="itemline"><C.Icon name={`i_${i.kind}`} /><span class="shopname"><b dir="auto">{itemName(x, i)}</b><small class="num">{i.price_minor ? C.money(x.lang, i.price_minor, v.currency) : t('p_free')}</small></span><span class="aslink">{t('pk_edit')}</span></summary><div class="stack f-more"><ItemForm x={x} v={v} i={i} /><C.Post to={to} label={t('sh_remove')} cls="bad sm" fields={{ what: 'close', id: i.id }} /></div></details>
        <form method="post" action={to} class="itemout"><input type="hidden" name="what" value={i.sold_out ? 'in' : 'out'} /><input type="hidden" name="id" value={String(i.id)} /><button class="btn quiet sm" aria-pressed={i.sold_out ? 'true' : 'false'}>{t('sh_out')}</button></form></li>)}</ul>}
    {on.length < S.MOST_ITEMS && <details class="unfold" open={!on.length}><summary class="btn">{t('sh_new')}</summary><ItemForm x={x} v={v} /></details>}</>
}
export const shopNow = (x: C.Ctx, list: S.Item[]) => { const on = list.filter((i) => !i.closed_at); return on.length ? `${on.slice(0, 3).map((i) => itemName(x, i)).join(x.comma)}${on.length > 3 ? ` +${on.length - 3}` : ''}` : x.t('sh_none') }

/** What the form that was sent asks for. */
export const wantsIn = async (c: Ctx) => S.wantsOf(await c.req.parseBody() as Record<string, string>)
export function registerShop(app: App, { db, me, form, go }: Kit) {
  app.post('/manage/:slug/shop', async (c: Ctx) => {
    const user = me(c), f = await form(c), v = await V.getVenue(db, c.req.param('slug') ?? ''), x = c.get('x'), home = settingUrl(v.slug, 'shop'), n = Number(f.id) || 0
    if (f.what === 'save') {
      await S.saveItem(db, user, v, { id: n || undefined, kind: f.kind, name: f.name, price_minor: parseMoney(f.price ?? '', v.currency) })
      return go(c, home, n ? 'sh_ok_saved' : 'sh_ok_added', { n: f.name?.trim() || x.t(`it_${f.kind}`) })
    }
    const what = (['out', 'in', 'close', 'open'] as const).find((w) => w === f.what)
    if (!what) throw new AppError('err_input')
    await S.setItem(db, user, v, n, what)
    const i = (await S.items(db, user, v)).find((k) => k.id === n)
    return go(c, home, `sh_ok_${what}`, { n: i ? itemName(x, i) : '' })
  })
}
