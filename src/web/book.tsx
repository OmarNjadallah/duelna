/** The page a customer books from, one step after the other: a day and a length, a court and a time, then a name and a number.
 * The address says what is chosen, and from that the server decides which step is open, so it works the same without JavaScript. */
import { BRAND } from '../brand.ts'
import type { Child } from 'hono/jsx'
import * as B from '../core/bookings.ts'
import { addDays, at, isDate, localDate, localMin, today, type User } from '../core/base.ts'
import { isLight } from '../core/sun.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'
import { edges, hasMap } from '../tiles.ts'
import { getCookie } from 'hono/cookie'
import { isStyle, linksOf } from '../core/links.ts'
import { knownPhone, type Known } from '../core/users.ts'
import { Ways, type Send } from './proof.tsx'
import { madeUp } from '../core/testers.ts'
import type { App, Ctx } from './app.tsx'
import { mapUrl } from './doors.tsx'
import { islandOf } from './venues.tsx'
import { changing, type Changing } from './mine.ts'
import { from, mapLink, Pages, placeOf, Reach, venueSeo, weekAhead } from './link.tsx'
import { Mark } from './court.tsx'
import { VenueMap } from './manage.tsx'
import { Notices } from './hours.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'
import { waitUrl } from './waiting.tsx'
import { SplitPick, canSplit } from './pool.tsx'
import { menu, sumOf, type Item, type Want } from '../core/shop.ts'
import { ShopPick } from './shop.tsx'
import { memberPriceOf, ownOffer } from '../core/passes.ts'
import { teachers } from '../core/coaches.ts'

const WEEK = 7
/** The parts of a day, in minutes from its midnight. A court can stay open past the next one. */
const PARTS = [['bk_morning', 'sun', 0, 720], ['bk_afternoon', 'sun', 720, 1020], ['bk_evening', 'moon', 1020, 1440], ['bk_late', 'late', 1440, 2880]] as const
const long = { weekday: 'long', day: 'numeric', month: 'long' } as const
const say = (x: C.Ctx, d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { ...o, timeZone: 'UTC' }).format(new Date(d))

/** The court alone, or a lesson on it. Only where somebody teaches. */
export const What = ({ x, v, on, from }: { x: C.Ctx; v: Pick<V.Venue, 'slug'>; on: 'court' | 'lesson'; from?: string }) => { const q = B.isChannel(from) ? `?from=${from}` : ''
  return <nav class="le-what" aria-label={x.t('le_what')}><a href={`/b/${v.slug}${q}`} aria-current={on === 'court' ? 'page' : undefined}>{x.t('le_court')}</a><a href={`/b/${v.slug}/lesson${q}`} aria-current={on === 'lesson' ? 'page' : undefined}>{x.t('le_lesson')}</a></nav> }

interface Time { min: number; price: number; usual?: number; more: boolean; court: number; /** How many courts are free then. */ free: number }
/** One button for each time, whichever court is free. The cheapest court comes first. */
export function times(free: { court: { id: number }; slots: B.Slot[] }[]): Time[] {
  const out = new Map<number, Time>()
  for (const { court, slots } of free) for (const s of slots) {
    const had = out.get(s.start_min), free = (had?.free ?? 0) + 1
    if (had) had.free = free
    if (!had) out.set(s.start_min, { min: s.start_min, price: s.price_minor, usual: s.usual_minor, more: false, court: court.id, free })
    else if (s.price_minor < had.price) out.set(s.start_min, { min: s.start_min, price: s.price_minor, usual: s.usual_minor, more: true, court: court.id, free })
    else if (s.price_minor > had.price) had.more = true
  }
  return [...out.values()].sort((a, b) => a.min - b.min)
}

/** A time after midnight belongs to the evening before it, so it is said with both days: "Tonight, Thursday to Friday". Nothing for any other time. */
export function nightOf(x: C.Ctx, starts: Date, tz: string) {
  if (localMin(starts, tz) >= 300) return
  const day = localDate(starts, tz), eve = addDays(day, -1), T = today(tz), name = (d: string) => say(x, d, { weekday: 'long' })
  return x.t(eve === T || (day === T && starts > new Date()) ? 'bk_tonight' : 'bk_night', { a: name(eve), b: name(day) })
}
/** "Today, Thursday 24 December", and for a time after midnight only its real date. */
export const dayText = (x: C.Ctx, starts: Date, tz: string) => { const d = localDate(starts, tz), T = today(tz), full = C.fmtDay(d, x.lang, tz); return localMin(starts, tz) >= 300 && (d === T || d === addDays(T, 1)) ? `${x.t(d === T ? 'today' : 'tomorrow')}${x.comma}${full}` : full }

export interface Typed { /** Items to add to the booking. */ items?: Want[]; name?: string; phone?: string; /** The note for the venue. */ note?: string; /** So many friends pay together. */ friends?: string; /** Somebody who is known here books for another name and number. */ other?: boolean; /** A code went to this number and is asked for now. */ sent?: string; /** The demo shows the code, because it sends nothing. */ code?: string; /** Nothing was sent: they prove the number by writing to us on WhatsApp, with this message. */ send?: Send; /** They have a package and want to pay for this one at the venue. */ nopass?: boolean; /** The package they chose, while a code is asked for. */ pass?: string }
/** What the person who books can use: a package, or a member's price. */
export type Own = Awaited<ReturnType<typeof ownOffer>>
/** How far proving a number has come: `sent` and `send` ask for the code again, `proven` says it is done. */
export interface Proving { sent?: string; send?: Send; proven?: boolean }
/** Who books. Somebody who runs the venue sees and does what a customer without an account does. */
export const booker = (c: Ctx, v: V.Venue) => { const user = c.get('user'); return user && c.get('x').mine.some((m) => m.id === v.id) ? undefined : user }
/** Who it is for: a name and a number, then the code sent to it. Whoever is known sees their number and can change it. */
export const Person = ({ x, user, typed = {}, known }: { x: C.Ctx; user?: User; typed?: Typed; /** Who booked from this browser before, with a number that was checked. */ known?: Known }) => {
  const { t } = x
  const me = typed.other || typed.sent || typed.name !== undefined || typed.phone !== undefined ? undefined : user?.phone ? { name: user.name, phone: user.phone, as: '' } : known?.name ? { name: known.name, phone: `••• ${known.phone.slice(-4)}`, as: 'known' } : undefined, ask = !me && !typed.sent && (!user || typed.other || !user.phone), /** Whoever tries the site has a made-up number, and it is filled in for them. */ who = x.comments?.tester
  return <>
    {typed.sent && <div class="bk-code"><button class="sr" tabindex={-1} aria-hidden="true">{t('confirm_btn')}</button>{(!user || typed.other) && <><input type="hidden" name="name" value={typed.name ?? ''} /><input type="hidden" name="phone" value={typed.phone ?? ''} /></>}
      {typed.send && <Ways x={x} send={typed.send} says={t('pr_book', { p: `\u2066${typed.sent}\u2069` })} />}
      <label>{t(typed.send ? 'code' : 'bk_code')}<input class="code num" name="code" data-full="6" inputmode="numeric" autocomplete="one-time-code" maxlength={6} dir="ltr" autofocus={!typed.send} /></label>
      {!typed.send && <p class="soft">{typed.code ? t('code_demo', { c: typed.code }) : t('code_sent', { p: `\u2066${typed.sent}\u2069` })}</p>}
      <p class="row">{!typed.send && <button class="aslink" name="do" value="again">{t('bk_again')}</button>}<button class="aslink" name="do" value="edit">{t('bk_edit')}</button></p></div>}
    {(typed.other || (!user && !me)) && <input type="hidden" name="as" value="guest" />}
    {me && <p class="bk-me"><C.Icon name="phone" /><span><b>{me.name}</b> <span class="num" dir="ltr">{me.phone}</span></span>{me.as && <input type="hidden" name="as" value={me.as} />}<button class="aslink" name="do" value="other" formnovalidate>{t('ad_change')}</button></p>}
    {ask && <div class="bk-who"><label>{t('name')}<input name="name" autocomplete="name" autocapitalize="words" enterkeyhint="next" minlength={2} maxlength={60} value={typed.name ?? who?.name ?? ''} required /></label>
      <label>{t('phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" enterkeyhint="done" dir="ltr" maxlength={30} value={typed.phone ?? (who && madeUp(who)) ?? ''} required /></label></div>}
  </>
}
/** The last step: what is booked, for whom, and what it costs. People with an account press once, everybody else gives a name and a number. */
export const BookForm = ({ x, v, user, date, start, minutes, from, same, court, more = [], typed = {}, onPage, known, own = {}, menu = [] }: { /** What can be added to it. */ menu?: Item[]; own?: Own; /** Who booked from this browser before, with a number that was checked. */ known?: Known; x: C.Ctx; v: V.Venue; user?: User; date: string; start: number; minutes: number; from?: string; /** The courts to choose from at that time, with their prices. */ same: { court: V.Court; s: B.Slot }[]; court: V.Court; /** More courts in the same booking. */ more?: { court: V.Court; s: B.Slot }[]; typed?: Typed; /** It is the last step of the booking page, which already says what was chosen. */ onPage?: boolean }) => {
  const { t } = x, instant = v.auto_confirm && ((!!user && !typed.other) || v.guest_auto), flat = new Set(same.map(({ s }) => s.price_minor)).size === 1, all = [...same, ...more], sum = (f: (n: number) => number) => [same.find((k) => k.court.id === court.id)!, ...more].reduce((n, k) => n + f(k.s.price_minor), 0), price = sum((n) => n)
  const starts = at(date, start, v.tz), ends = at(date, start + minutes, v.tz), cash = (n: number) => C.money(x.lang, n, v.currency), dep = (n: number) => B.depositFor(n, v.deposit_percent, v.currency), due = sum(dep), night = start >= 1440 ? nightOf(x, starts, v.tz) : undefined, pack = !typed.other && !typed.sent && price > 0 ? own.pack : undefined, lower = typed.other || !own.percent ? price : sum((n) => memberPriceOf(n, own.percent!, v.currency)), split = flat && !pack && lower === price && canSplit(x, instant, price)
  return <form class={onPage ? 'f' : 'f panel'} method="post" action="/book">
    <div class="bk-sum"><div><h2 class="num">{C.fmtTime(starts, x.lang, v.tz)} – {C.fmtTime(ends, x.lang, v.tz)}</h2>{night ? <p class="bk-night"><C.Icon name="late" /><span>{t('bk_at', { n: night, t: C.fmtTime(starts, x.lang, v.tz), d: C.fmtDay(starts, x.lang, v.tz) })}</span></p> : <p>{dayText(x, starts, v.tz)}</p>}<p class="soft">{C.venueName(x, v)}{x.comma}{same.length < 2 ? [court, ...more.map((k) => k.court)].map((k) => k.name).join(' + ') : t(court.sport)}</p></div>{flat && <p class="num">{lower < price && <s class="soft">{cash(price)}</s>} <b>{cash(lower)}</b>{lower < price && <small class="ok">{t('pk_with_member')}</small>}</p>}</div>
    {same.length > 1 ? <C.Radios legend={t('court')} name="court" value={String(court.id)} options={same.map(({ court, s }) => [String(court.id), flat ? court.name : `${court.name}${x.comma}${cash(s.price_minor)}`])} /> : <input type="hidden" name="court" value={String(court.id)} />}
    {all.map(({ court, s }) => <input type="hidden" name={`seen${court.id}`} value={String(s.price_minor)} />)}
    {all.map(({ court, s }) => <input type="hidden" name={`dep${court.id}`} value={String(dep(s.price_minor))} />)}
    {Object.entries({ venue: v.slug, date, start, minutes, from: from ?? '', ...(more.length ? { also: more.map((k) => `${k.court.id}-${k.s.start_min}`).join(',') } : {}), ...(onPage ? { page: '1', sport: court.sport, ...(same.length < 2 ? { pick: '1' } : {}) } : {}) }).map(([k, val]) => <input type="hidden" name={k} value={String(val)} />)}
    <Person x={x} user={user} typed={typed} known={known} />
    {typed.sent && typed.pass && <input type="hidden" name="pass" value={typed.pass} />}
    {/* The booking page shows its own basket, which doesn't know what a member pays. */ onPage && lower < price && <p class="bk-off num"><b>{t('pk_with_member')}</b><b class="ok">{cash(lower)}</b></p>}
    {pack && <label class="opt bk-pack"><input class="sw" type="checkbox" role="switch" name="pass" value={String(pack.id)} checked={!typed.nopass} /><span><b>{t(pack.gift ? 'ly_use' : 'pk_with')}</b>{!pack.gift && <small class="num"><bdi>{pack.name}</bdi>{x.comma}{t('pk_use_s', { n: pack.after })}</small>}</span><input type="hidden" name="had" value="1" /></label>}
    <ShopPick x={x} menu={menu} wants={typed.items} currency={v.currency} price={flat ? lower : undefined} />
    {split && <SplitPick x={x} v={v} price={price} extra={sumOf(menu.map((i) => ({ price: i.price_minor, qty: typed.items?.find((w) => w.id === i.id)?.qty ?? 0 })))} court={court} typed={typed} />}
    {typed.sent ? <input type="hidden" name="note" value={typed.note ?? ''} /> : <label class="bk-note"><span>{t('bk_note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={200} autocomplete="off" enterkeyhint="done" value={typed.note ?? ''} placeholder={t('bk_note_eg')} /></label>}
    {due > 0 && <p class="note">{!flat ? t('dp_rule_pct', { n: v.deposit_percent }) : t('dp_rule', { p: cash(due) })} {t('dp_rule2')}</p>}
    <button class="btn go full">{split && <span class="if-split">{t('pl_go')}</span>}<span class="if-later">{t(instant ? 'confirm_now' : 'confirm_btn')}</span></button>
    <ul class="bk-rules"><li class="if-later"><C.Icon name="cash" />{v.deposit_percent ? t('dp_rest') : t('pay_at')}</li>{!instant && <li><C.Icon name="clock" />{t('hold_for')}</li>}<li><C.Icon name="undo" />{!v.cancel_hours ? t('cancel_rule0') : +starts - v.cancel_hours * 3_600_000 > Date.now() ? t('cancel_rule', { n: v.cancel_hours }) : +B.thoughtsEnd({ created: new Date(), starts }) === +starts ? t('cancel_rule0') : t('cancel_first', { n: v.cancel_hours })}</li></ul>
    {x.wa && <p class="soft small">{t('wn_notice', { b: BRAND })}</p>}
    {(!user || typed.other) && <p class="soft small">{t('bl_privacy', { v: C.venueName(x, v) })} <a href="/privacy" target="_blank">{t('privacy')}</a></p>}
  </form>
}

/** The last step of changing a booking: what it is now, and what it costs from here on. */
const ChangeForm = ({ x, v, of, page, was, date, start, minutes, court, more, s }: { x: C.Ctx; v: V.Venue; of: Changing; /** The page of the booking. */ page: string; was: string; date: string; start: number; minutes: number; court: V.Court; s: B.Slot; more: { court: V.Court; s: B.Slot }[] }) => {
  const { t } = x, all = [{ court, s }, ...more], starts = at(date, start, v.tz), ends = at(date, start + minutes, v.tz), cash = (n: number) => C.money(x.lang, n, v.currency), dep = (n: number) => B.depositFor(n, v.deposit_percent, v.currency), due = all.reduce((n, k) => n + dep(k.s.price_minor), 0)
  const items = of.all.reduce((n, b) => n + b.shop_minor, 0), next = Math.max(0, all.reduce((n, k) => n + k.s.price_minor, 0) - of.less) + items, old = of.all.reduce((n, b) => n + b.price_minor, 0)
  return <form class="f" data-change method="post" action={`${page}/change`}>
    <div class="bk-sum"><div><h2 class="num">{C.fmtSpan(starts, ends, x.lang, v.tz)}</h2><p>{dayText(x, starts, v.tz)}</p><p class="soft">{all.map((k) => k.court.name).join(' + ')}</p></div><p><b class="num">{cash(next)}</b></p></div>
    {Object.entries({ court: court.id, sport: court.sport, date, start, minutes, also: more.map((k) => `${k.court.id}-${k.s.start_min}`).join(',') }).map(([k, val]) => <input type="hidden" name={k} value={String(val)} />)}
    {all.map((k) => <><input type="hidden" name={`seen${k.court.id}`} value={String(k.s.price_minor)} /><input type="hidden" name={`dep${k.court.id}`} value={String(dep(k.s.price_minor))} /></>)}
    <p class="bk-was">{t('ch_now', { b: next === old ? was : `${was}${x.comma}${old ? cash(old) : t('p_free')}` })}</p>
    {of.less > 0 && <p class="bk-was soft">{t('ch_took', { p: cash(of.less) })}</p>}
    {due > 0 && <p class="note">{t('dp_rule', { p: cash(due) })} {t('dp_rule2')}</p>}
    <button class="btn go full">{t('ch_save')}</button>
    <ul class="bk-rules">{of.all[0]!.status === 'pending' && <li><C.Icon name="clock" />{t('hold_for')}</li>}<li><C.Icon name="undo" />{!v.cancel_hours ? t('cancel_rule0') : +starts - v.cancel_hours * 3_600_000 > Date.now() ? t('cancel_rule', { n: v.cancel_hours }) : +B.thoughtsEnd({ created: of.all[0]!.created, starts }) > Date.now() ? +B.thoughtsEnd({ created: of.all[0]!.created, starts }) === +starts ? t('cancel_rule0') : t('cancel_soon', { t: C.fmtTime(B.thoughtsEnd({ created: of.all[0]!.created, starts }), x.lang, v.tz) }) : t('cancel_none', { n: v.cancel_hours })}</li></ul>
  </form>
}

/** The other courts of this venue's city. */
const elsewhere = (x: C.Ctx, v: V.Venue) => { const city = x.cities.find((k) => k.id === v.city_id) ?? x.city; return { url: mapUrl(x, { city }), name: x.t('dc_other', { c: C.venueName(x, city) }) } }
export function registerBookPage(app: App, db: Db, base: string) {
  /** `typed` and `wrong` are there when a booking was sent and could not be made: the same page again, with what they typed. */
  const show = async (c: Ctx, slug: string, q: Record<string, string | undefined>, typed: Typed = {}, wrong?: string) => {
    const x0 = c.get('x'), v = await V.getVenue(db, slug), user = booker(c, v), courts = await V.courts(db, v.id), mineTo = q.change ? await changing(db, c, q.change, v, c.get('user')) : undefined, chg = mineTo?.change
    // A booking that is not theirs, or too late to change. Its own page says which, and how to reach the venue.
    if (q.change && !chg) return c.redirect(mineTo?.page ?? `/b/${v.slug}`, 303)
    if (chg && !q.court) q = { ...q, court: String(chg.court), also: chg.also.join(','), date: chg.date, start: String(chg.start), minutes: String(chg.minutes) }
    // A court the venue has taken away is never swapped for another one without a word: the page says so and starts over with the courts.
    const gone = v.status === 'live' && [q.court, ...(q.court ? (q.also ?? '').split(',') : [])].some((id) => id && !courts.some((k) => String(k.id) === id)), why = gone ? 'err_court_gone' : wrong
    const x = why ? { ...x0, flash: { text: x0.t(why), bad: true } } : x0, { t } = x
    if (v.status !== 'live') {
      if (x.players || !(await V.joined(db, v))) return c.redirect(`/venues/${v.slug}`)
      // The venue is here and takes no bookings right now. Whoever opens its link hears that, and how to reach it.
      c.header('x-robots-tag', 'noindex')
      const name = C.venueName(x, v), runs = x.mine.some((m) => m.id === v.id), tries = x.env === 'Test' && v.is_sample && !!x.comments?.tester
      return c.html(<C.Page x={x} title={name} narrow lean><h1 class="named">{v.logo && <Logo x={x} v={v} />}{name}</h1><section class="panel stack wide" data-off>{v.phones[0] || v.whatsapp ? <p>{t('bo_phone', { v: name })}</p> : <p>{t('bo_off', { v: name })}</p>}<Reach x={x} v={v} />{runs && <p><a class="btn" href={settingUrl(v.slug, 'live')}>{t('bo_on')}</a></p>}{tries && <><p class="soft">{t('bo_try')}</p><C.Post to="/test/reopen" label={t('bo_try_on')} cls="" /></>}</section>
        {x.booker && <p><a href={elsewhere(x, v).url}>{elsewhere(x, v).name}</a></p>}</C.Page>)
    }
    const chosen = courts.find((k) => String(k.id) === q.court), sports = [...new Set(courts.map((k) => k.sport))]
    const sport = chosen?.sport ?? (sports.includes(q.sport ?? '') ? q.sport! : sports[0]!), minutes = B.LENGTHS.includes(Number(q.minutes)) ? Number(q.minutes) : 60
    // More courts for the same game. The page only carries them: they are chosen on the map before it.
    const also = (chosen ? (q.also ?? '').split(',') : []).reduce<V.Court[]>((l, s) => { const k = courts.find((c) => String(c.id) === s); return k && l.length < B.MAX_COURTS - 1 && ![chosen!, ...l].some((c) => B.uses(k, c.id)) ? [...l, k] : l }, [])
    const T = today(v.tz), eve = addDays(T, -1), last = addDays(T, B.MAX_DAYS), wish = isDate(q.date) && q.date >= eve && q.date <= last ? q.date : undefined
    // Seven days are on show, and seven more are looked at to find the next free one. The day before them has the hours after midnight of the first.
    const pages = Math.floor(B.MAX_DAYS / WEEK), page = /^\d{1,2}$/.test(q.week ?? '') ? Math.min(pages, Number(q.week)) : wish ? Math.max(0, Math.floor((Date.parse(wish) - Date.parse(T)) / 86_400_000 / WEEK)) : 0
    const near = Array.from({ length: 2 * WEEK }, (_, n) => addDays(T, page * WEEK + n)).filter((d) => d <= last), seen = [...new Set([addDays(near[0]!, -1), ...near, ...(wish === eve ? [] : [addDays(wish ?? T, -1)]), wish ?? T])]
    const all = await B.openDays(db, v, seen, minutes, undefined, new Date(), chg?.all.map((b) => b.id)), of = (d: string) => all.get(d)!.filter((k) => k.court.sport === sport), free = (d: string) => of(d).some((k) => k.slots.length)
    // At half past midnight last evening is still going on, so its day stays while something is left of it.
    const night = !page && free(eve), week = [...(night ? [eve] : []), ...near.slice(0, WEEK)], asked = wish === eve && !free(eve) ? undefined : wish
    const date = asked ?? T, day = of(date), list = times(day), next = list.length ? undefined : near.find((d) => d > date && free(d))
    /** The free time of one more court. Opening hours may be a few minutes apart. */
    const slotOf = (d: string, id: number, min: number) => { const { slots } = all.get(d)!.find((a) => a.court.id === id)!; return slots.find((s) => s.start_min === min) ?? slots.find((s) => Math.abs(s.start_min - min) < 10) }
    /** The times of the chosen court. With more courts, only those when all are free, at the price of all. */
    const own = (d: string) => of(d).filter((k) => k.court.id === chosen!.id).map((k) => ({ ...k, slots: k.slots.flatMap((s) => {
      const each = [s, ...also.map((a) => slotOf(d, a.id, s.start_min))]
      return each.every((e) => !!e) ? [{ ...s, price_minor: each.reduce((n, e) => n + e.price_minor, 0), usual_minor: each.some((e) => e.usual_minor) ? each.reduce((n, e) => n + (e.usual_minor ?? e.price_minor), 0) : undefined }] : []
    }) }))
    const mine = chosen && times(own(date)), wanted = asked && !gone && /^\d+$/.test(q.start ?? '') ? Number(q.start) : -1, picked = (mine ?? list).find((s) => s.min === wanted)
    const here = { sport, minutes, date: asked, court: chosen?.id, also: also.map((k) => k.id).join(',') || undefined, start: picked?.min, from: from(q.from), change: chg?.id }, open = !asked || q.step === '1' ? 1 : !picked || q.step === '2' ? 2 : 3
    const query = (o: object) => Object.entries({ ...here, ...o }).filter(([, k]) => k !== undefined).map(([k, s]) => [k, String(s)] as [string, string])
    const to = (o: Partial<Record<keyof typeof here | 'step' | 'week', string | number>>) => `/b/${v.slug}?${new URLSearchParams(query('court' in o && !('also' in o) ? { ...o, also: undefined } : o))}`
    /** Presses that leave the first step open, on the same seven days. */
    const stay = { step: 1, week: page || undefined }
    const cash = (n: number) => C.money(x.lang, n, v.currency), clock = (m: number) => C.fmtTime(at(date, m, v.tz), x.lang, v.tz), short = (d: string) => say(x, d, { weekday: 'short', day: 'numeric', month: 'short' })
    const several = courts.filter((k) => k.sport === sport).length > 1, shown = mine ?? list, flat = new Set(shown.map((s) => s.price)).size === 1 && !shown.some((s) => s.more || s.usual !== undefined) ? shown[0]!.price : undefined
    const mins = [...new Set(day.flatMap((k) => [...k.taken, ...k.slots.map((s) => s.start_min)]))].sort((a, b) => a - b)
    const s = venueSeo(x, base, v, /* Search engines read the plain address, so a press on the page needs no opening hours. */ Object.keys(q).some((k) => k !== 'lang' && k !== 'from') ? new Map() : await weekAhead(db, v, courts)), name = C.venueName(x, v), place = placeOf(x, v), before = addDays(date, -1)
    // Who chooses Friday may mean the midnight that starts it. That one belongs to Thursday evening, so the way there is shown.
    const earlier = date > eve ? times(chosen ? own(before) : of(before)).find((s) => s.min >= 1440) : undefined
    c.set('found', await V.hasJoined(db, v.id))
    const known = user ? undefined : await knownPhone(db, getCookie(c, 'known')), kept = getCookie(c, 'bk_note')
    // They left for WhatsApp to prove their number, and come back to what they had written.
    if (kept && typed.note === undefined) typed = { ...typed, note: kept }
    const put = getCookie(c, 'bk_items')
    if (put && !typed.items) typed = { ...typed, items: put.split(',').map((s) => s.split('.').map(Number)).filter((w) => w.length === 2 && w.every((n) => Number.isSafeInteger(n) && n > 0)).map(([id, qty]) => ({ id: id!, qty: qty! })) }
    if (known || user || chg) c.header('cache-control', 'private, no-store')

    /** A court on the map. One that is taken at the chosen time is grey, and pressing it starts over with that court. */
    const state = (k: V.Court) => {
      const d = all.get(date)!.find((a) => a.court.id === k.id)!, slot = picked && d.slots.find((s) => s.start_min === picked.min), on = [chosen, ...also].includes(k), rest = also.filter((a) => a !== k), other = k.sport !== sport
      const text = on ? t('bk_yours') : !d.slots.length ? t(d.taken.length ? 'bk_full' : 'bk_closed') : picked && !other ? (slot ? cash(slot.price_minor) : t('bk_taken')) : t('bk_free_n', { n: d.slots.length })
      return { cls: on ? 'open' : other || !d.slots.length || (picked && !slot) ? 'shut' : '', text, href: on ? to(chosen === k ? { court: also[0]?.id, also: also.slice(1).map((a) => a.id).join(',') || undefined, step: 2 } : { also: rest.map((a) => a.id).join(',') || undefined, step: 2 }) : d.slots.length || other ? to({ court: k.id, sport: k.sport, start: slot ? picked!.min : undefined }) : undefined }
    }
    /** A time. One the chosen court doesn't have is grey, and pressing it takes any court that does. After midnight it carries its own date. */
    const Slot = ({ m }: { m: number }) => {
      const own = shown.find((s) => s.min === m), any = list.find((s) => s.min === m), when = <><b class="num">{clock(m)}</b>{m >= 1440 && <small class="day num">{short(addDays(date, 1))}</small>}</>
      if (!any) return <span class="gone">{when}<small>{t('bk_taken')}</small></span>
      if (!own) return <a data-soft class="away" href={to({ start: m, court: undefined })}>{when}<small>{t('bk_other')}</small></a>
      return <a data-soft href={to({ start: m })} aria-current={picked?.min === m ? 'true' : undefined}>{when}{flat === undefined && <small class="num">{own.usual !== undefined && <><s>{cash(own.usual)}</s> </>}{own.more ? t('bl_from', { p: cash(own.price) }) : cash(own.price)}</small>}{several && !chosen && own.free === 1 && <small class="last">{t('bk_last')}</small>}</a>
    }
    /** One step. Before its turn it isn't there, and once it is done it is one line with what was chosen. */
    const Step = ({ n, title, name, said, children }: { n: number; title: string; /** The short name on the line. */ name?: string; said?: string; children?: Child }) => n > open ? null : n < open
      ? <section class="bk-step" id={`bk-${n}`}><h2 class="sr">{title}</h2><a class="bk-fold" data-soft href={to({ step: n })}><i aria-hidden="true">✓</i><span><small>{name}</small><b class="num">{said}</b></span><u>{t('ad_change')}<span class="sr">{x.comma}{name}</span></u></a></section>
      : <section class="bk-step now" id={`bk-${n}`}><h2 tabindex={-1}><i class="num" aria-hidden="true">{n}</i>{title}</h2><div class="bk-body">{children}</div></section>
    /** Somebody who came back to change a step can also leave it as it is. */
    const On = () => <p><a class="btn" data-soft href={to({})}>{t('bk_on')}</a></p>
    const Move = ({ n, to: w, label }: { n: string; to?: number; label: string }) => w !== undefined ? <a class="btn quiet" data-soft href={to({ step: 1, week: w })} aria-label={label}>{n}</a> : <span class="btn quiet" aria-hidden="true">{n}</span>
    const Keep = ({ but }: { but: string }) => <>{query(stay).map(([k, s]) => k !== but && <input type="hidden" name={k} value={s} />)}</>
    const court = chosen ?? courts.find((k) => k.id === picked?.court), more = picked ? also.map((court) => ({ court, s: slotOf(date, court.id, picked.min)! })) : [], same = picked ? day.filter((k) => !chosen || k.court.id === chosen.id).flatMap((k) => k.slots.filter((s) => s.start_min === picked.min).map((s) => ({ court: k.court, s }))) : []
    const dayName = (d: string) => d === eve ? t('bk_night_s') : d === T ? t('today') : d === addDays(T, 1) ? t('tomorrow') : say(x, d, { weekday: 'short' })

    const aside = <aside class="stack bk-side">
      {mapLink(v) && <a class="bk-place" href={mapLink(v)} target="_blank" rel="noopener">{hasMap(x.city.slug) && <><link rel="stylesheet" href="/map/maplibre-gl.css" /><div class="bk-map" data-still data-spot={x.city.slug} data-edges={edges(x.city.slug)?.join(',')} data-lat={v.lat} data-lng={v.lng} aria-hidden="true"><i></i></div></>}<span><b>{place || name}</b><small>{t('bk_way')} ↗</small></span></a>}
      {mapLink(v) && hasMap(x.city.slug) && <p class="small soft bk-credit"><a href="https://www.openstreetmap.org/copyright" rel="noopener">© OpenStreetMap</a>, <a href="https://overturemaps.org" rel="noopener">Overture Maps</a></p>}
      <Reach x={x} v={v} way={false} />
      <Pages x={x} v={v} />
      {v.about && <p dir="auto" class="about">{v.about}</p>}
    </aside>, notices = await Notices({ x, db, v }), teach = !chg && !x.practice && (await teachers(db, v)).length > 0
    // The island is what people see. The steps stay underneath for browsers without scripts, and the island takes its last step, with the form, from them (`form`).
    const isle = c.req.method === 'GET' && q.form === undefined && courts.length > 0, style = isStyle(q.style) ? q.style : v.link_style
    const main = <div class="bkpage">
        <div class="bk-main" data-steps={open}>
          <Step n={1} title={t('bk_when')} name={t('bk_when_s')} said={[...(sports.length > 1 ? [t(sport)] : []), say(x, date, long), t(`bk_${minutes}`)].join(x.comma)}>
            {sports.length > 1 && <div class="bk-row"><h3>{t('sport')}</h3><nav class="chips" aria-label={t('sport')}>{sports.map((k) => <a data-soft href={to({ ...stay, sport: k, court: undefined, start: undefined })} aria-current={k === sport ? 'true' : undefined}><Mark sport={k} />{t(k)}</a>)}</nav></div>}
            <div class="bk-row"><h3>{t('bk_long')}</h3><div class="row"><nav class="chips" aria-label={t('bk_long')}>{B.DURATIONS.map((n) => <a data-soft href={to({ ...stay, minutes: n })} aria-current={n === minutes ? 'true' : undefined}>{t(`bk_${n}`)}</a>)}</nav>
              <form method="get" data-auto class={`inline bk-long ${B.DURATIONS.includes(minutes) ? '' : 'on'}`}><Keep but="minutes" /><select name="minutes" aria-label={t('bk_longer')}>{B.DURATIONS.includes(minutes) && <option value={minutes} selected hidden>{t('bk_longer')}</option>}{B.LENGTHS.filter((n) => !B.DURATIONS.includes(n)).map((n) => <option value={n} selected={n === minutes}>{t(`bk_${n}`)}</option>)}</select><noscript><button class="btn">{t('show')}</button></noscript></form></div></div>
            <div class="bk-row"><h3>{t('bk_day')}</h3><nav class="bk-days" aria-label={t('bk_day')}>{week.map((d) => <a data-soft href={to({ date: d, ...(d === asked ? {} : { start: undefined }) })} class={free(d) ? undefined : 'none'} aria-current={d === asked ? 'date' : undefined}><b>{dayName(d)}</b><span class="num">{d === eve ? `${say(x, d, { day: 'numeric' })} – ${say(x, T, { day: 'numeric', month: x.lang === 'ar' ? 'numeric' : 'short' })}` : say(x, d, { day: 'numeric', month: x.lang === 'ar' ? 'numeric' : 'short' })}</span>{!free(d) && <small>{t(of(d).some((k) => k.taken.length) ? 'bk_full' : 'bk_closed')}</small>}</a>)}</nav>
              <div class="row bk-more"><Move n={x.lang === 'ar' ? '→' : '←'} to={page ? page - 1 : undefined} label={t('bk_before')} /><Move n={x.lang === 'ar' ? '←' : '→'} to={addDays(T, (page + 1) * WEEK) <= last ? page + 1 : undefined} label={t('bk_after')} />
                <form method="get" data-auto class="inline">{query({ step: 1, start: undefined }).map(([k, s]) => k !== 'date' && <input type="hidden" name={k} value={s} />)}<label>{t('bk_date')} <input type="date" name="date" value={asked ?? ''} min={night ? eve : T} max={last} required /></label><noscript><button class="btn">{t('show')}</button></noscript></form></div></div>
            {asked && <On />}
          </Step>
          <Step n={2} title={t(courts.length > 1 ? 'bk_pick' : 'bk_time')} name={t(courts.length > 1 ? 'bk_pick_n' : 'time')} said={picked && [`${clock(picked.min)}${picked.min >= 1440 ? ` (${short(addDays(date, 1))})` : ''}`, chosen ? [chosen, ...also].map((k) => k.name).join(' + ') : same.length > 1 ? t('bk_any_free') : court!.name].join(x.comma)}>
            {courts.length > 1 && <><div class="low"><VenueMap x={x} courts={courts} state={state} soft /></div>{chosen ? <p><a class="bk-link" data-soft href={to({ court: undefined, step: 2 })}>{t('bk_any')}</a></p> : <p class="soft">{t('bk_pick_s')}</p>}</>}
            {flat !== undefined && <p class="bk-price"><b class="num">{cash(flat)}</b> <span class="soft">{t('bk_for', { m: t(`bk_${minutes}`) })}</span></p>}
            {earlier && <a class="bk-eve" data-soft data-to="#bk-late" href={to({ date: before, start: undefined, step: 2 })}><C.Icon name="late" /><span>{t('bk_eve', { t: clock(0), d: say(x, date, long), e: say(x, before, { weekday: 'long' }) })}</span><u>{t('bk_eve_go')}</u></a>}
            {list.length ? PARTS.map(([key, icon, start, end]) => ({ key, icon, mins: mins.filter((m) => m >= start && m < end) })).filter((p) => p.mins.length).map((p) => <div class={`bk-part ${p.icon}`} id={p.icon === 'late' ? 'bk-late' : undefined}><h3><C.Icon name={p.icon} />{p.icon === 'late' ? t(p.key, { d: say(x, addDays(date, 1), long) }) : t(p.key)}</h3><div class="slots roomy">{p.mins.map((m) => <Slot m={m} />)}</div></div>)
              : <div class="panel stack"><p>{t('bl_none')}</p>{chosen && day.some((k) => k.court.id === chosen.id && k.taken.length) && <p><a href={waitUrl(v.slug, { court: chosen.id, date, minutes })}>{t('wl_ask_any')}</a></p>}{next && <p><a class="btn" data-soft href={to({ date: next, start: undefined })}>{t('bl_next', { d: C.fmtDay(next, x.lang, v.tz, t) })}</a></p>}</div>}
            {list.length > 0 && chosen && !also.length && day.some((k) => k.court.id === chosen.id && k.taken.length) && <p><a class="bk-link" href={waitUrl(v.slug, { court: chosen.id, date, minutes })}>{t('wl_ask_any')}</a></p>}
            {picked && <On />}
          </Step>
          {picked && chg && <Step n={3} title={t('ch_title')}><ChangeForm x={x} v={v} of={chg} page={mineTo!.page} was={C.bookedText(x, chg.all, V.marks(await V.courts(db, v.id, true)))} date={date} start={picked.min} minutes={minutes} court={court!} s={same.find((k) => k.court.id === court!.id)!.s} more={more} /><p><a href={mineTo!.page}>{t('ch_keep')}</a></p></Step>}
          {picked && !chg && <Step n={3} title={t(user ? 'bk_check' : 'bk_you')}><BookForm x={x} v={v} user={user} date={date} start={picked.min} minutes={minutes} from={from(q.from)} same={same} court={court!} more={more} typed={typed} onPage known={known} menu={await menu(db, v.id)} own={await ownOffer(db, user, v.id, { sport, minutes, day: localDate(at(date, picked.min, v.tz), v.tz) }, 1 + more.length)} /></Step>}
        </div>
        {!isle && aside}
      </div>
    if (isle) return c.html(<C.Page x={x} title={s.title} desc={s.desc} image={s.image} seo={s.seo} lean night={style === 'night'} sky={style !== 'night' ? undefined : isLight(new Date(), T, v.tz, v.lat, v.lng) ? 'day' : 'night'} wide={<main class={`linkpage ${style}`}>
      {x.flash && <p class={x.flash.bad ? 'flash err' : 'flash'} role={x.flash.bad ? 'alert' : 'status'}>{x.flash.text}</p>}{notices && <div class="wrap lk-notes">{notices}</div>}
      {teach && <div class="wrap le-bar"><What x={x} v={v} on="court" from={q.from} /></div>}
      <div class={`atlas booking alone ${style}`} data-atlas><h1 class="sr">{name}</h1></div>
      <div class="wrap lk-steps"><p class="named">{v.logo && <Logo x={x} v={v} />}<b>{name}</b></p>{main}</div>
      <footer class="wrap foot" id="about" data-name={name}>{!x.players && !x.practice && <a class="small" href={elsewhere(x, v).url}>{elsewhere(x, v).name}</a>}{v.phones[0] && <a class="small" href={`tel:${v.phones[0]}`}>{t('call')}</a>}{v.whatsapp && <a class="small" href={`https://wa.me/${v.whatsapp.replace(/\D/g, '')}`}>{t('whatsapp')}</a>}{linksOf(v).map((l) => <a class="small" href={l.url} target="_blank" rel="noopener nofollow ugc">{t(`link_${l.kind}`)}</a>)}{!x.practice && <a class="small" href="/feedback">{t('fb_link')}</a>}<a class="small" href="/privacy">{t('privacy')}</a></footer>
      <script type="application/json" id="venues-data" dangerouslySetInnerHTML={{ __html: await islandOf(db, x, v, { style, from: from(q.from), of: chg, page: mineTo?.page }) }}></script>
      <link rel="stylesheet" href="/island.css" /><link rel="stylesheet" href="/day.css" /><link rel="stylesheet" href="/link.css" /><script type="module" src="/link.js"></script>
    </main>} />)

    return c.html(<C.Page x={x} title={s.title} desc={s.desc} image={s.image} seo={s.seo} lean>
      {x.booker && <C.Way to={elsewhere(x, v).url} name={x.user ? t('v_all') : elsewhere(x, v).name} />}
      <div class="stack tight"><h1 class="named">{v.logo && <Logo x={x} v={v} />}{name}</h1>{v.is_sample && <p><span class="tag">{t('sample')}</span></p>}</div>
      {notices}
      {teach && <What x={x} v={v} on="court" from={q.from} />}
      {main}
      {!x.players && !x.booker && <p><a href={elsewhere(x, v).url}>{elsewhere(x, v).name}</a></p>}
      <script type="module" src="/spot.js"></script>
    </C.Page>, wrong ? 400 : 200)
  }
  app.get('/b/:slug', (c) => show(c, c.req.param('slug'), c.req.query()))
  return show
}
