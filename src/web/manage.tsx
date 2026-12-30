/** The venue's side: the frame of its pages, the court map, and what its settings save. */
import type { Child } from 'hono/jsx'
import { AppError, addDays, at, hhmm, isDate, localMin, major, normalPhone, parseMoney, parseTime, today, western, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as K from '../core/calendars.ts'
import * as M from '../core/managers.ts'
import * as G from '../core/open.ts'
import * as R from '../core/rules.ts'
import { userById } from '../core/users.ts'
import * as V from '../core/venues.ts'
import type { DayCourt } from '../core/prices.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Court as Drawing } from './court.tsx'
import { saveLogo } from '../core/logos.ts'
import { detailsOf, moreOf } from './owner.tsx'
import { Asked, askManager, courtsUrl, settingUrl } from './setup.tsx'
import { registerSettings } from './settings.tsx'
import { setRate } from '../core/einvoice.ts'
import { openText, timesOf } from './hours.tsx'
import { adoptBookings } from './mine.ts'
import * as C from './ui.tsx'
import { registerUpkeep } from './upkeep.tsx'
import { VenueBar, along } from './venuebar.tsx'

type Venue = V.Venue; type Court = V.Court; type Booking = B.Booking

/** How the open page is looked at, for the same page of another venue. */
const keep = (x: C.Ctx, on: C.Subject) => along(x, ...({ desk: ['view', 'date'], customers: ['show', 'q'], setup: ['open'] } as Partial<Record<C.Subject, string[]>>)[on] ?? [])
/** One venue: its tabs, always in the same place, and under them what the page is about. `page` is where another venue's tab goes, `way` the way back from a deeper page. */
export const Frame = ({ x, v, on, page = `/${on}`, to = (s) => `/manage/${s}${page}${way ? '' : keep(x, on)}`, way, children }: { x: C.Ctx; v: Venue; on: C.Subject; page?: string; to?: (slug: string) => string; way?: { to?: string; name?: string; title: string; text?: string; act?: Child; /** The page writes its title itself. */ own?: boolean }; children?: Child }) => {
  const name = C.venueName(x, v), title = `${way?.title ?? C.subjectName(x.t, on)}${x.comma}${name}`
  return <C.Page x={x} title={title} venue={{ on }}>
    {(!way || way.own) && <h1 class="sr">{title}</h1>}
    <VenueBar x={x} on={v.slug} some={(l) => `${C.subjectUrl(x, on, l)}${way ? '' : keep(x, on)}`} all={`${C.subjectUrl({ mine: [v, v] }, on)}${way ? '' : keep(x, on)}`} to={to} also={{ ...v, hue: {} }} />
    {way && <C.Way to={way.to ?? C.subjectUrl(x, on, v.slug)} name={way.name ?? C.subjectName(x.t, on)} title={way.own ? undefined : way.title} text={way.text}>{way.act}</C.Way>}
    {children}
  </C.Page>
}

/** What each court is doing at one moment, and where a tap on it goes. */
export function courtNow(x: C.Ctx, v: Venue, bookings: Booking[], base: string, view = new Date(), date = today(v.tz)) {
  const { t } = x, time = (d: Date) => C.fmtTime(d, x.lang, v.tz)
  return (c: DayCourt) => {
    const zero = at(date, 0, v.tz).getTime(), min = (view.getTime() - zero) / 60_000, add = `${base}?date=${date}&court=${c.id}`
    const b = bookings.find((k) => B.uses(c, k.court_id) && k.starts <= view && k.ends > view)
    if (b) return { cls: b.kind === 'block' ? 'shut' : b.status, text: b.kind === 'block' ? t('closed_now') : t('busy_until', { t: time(b.ends) }), who: b.kind === 'block' ? undefined : C.called(x, b), href: `${base}/bookings/${b.id}` }
    if (c.off === 'closed') return { cls: 'shut', text: t('ct_is_closed'), href: `${base}?date=${date}` }
    if (min < c.open_min || min >= c.close_min) return { cls: 'shut', text: t('closed_now'), href: `${add}&add=1#add` }
    if (c.off) return { cls: 'shut', text: t('ct_is_full'), href: `${base}?date=${date}` }
    const next = bookings.find((k) => B.uses(c, k.court_id) && k.starts > view), slot = Math.min(Math.ceil(min / 30) * 30, 1410)
    return { cls: 'open', text: next ? t('free_until', { t: time(next.starts) }) : t('free_all'), href: `${add}&time=${hhmm(slot)}#add` }
  }
}

/** The sport next to a court's name, unless the name already says it: "Pitch A" needs it, "Padel 1" does not. */
export const Named = ({ x, c }: { x: C.Ctx; c: Court }) => { const s = x.t(c.sport); return <b>{c.name}{!c.name.toLowerCase().includes(s.toLowerCase()) && <> <i>{s}</i></>}{c.side && <> <i class="vs">{C.sideOf(x, c)}</i></>}{c.cover && <> <i>{x.t(c.cover)}</i></>}</b> }
/** What a big court is made of: "Pitch A + Pitch B". One that is made of others itself is said by its own name. */
export const madeOf = (x: C.Ctx, c: Court, all: Court[]) => { const sub = V.wholes(all).filter((o) => o.id !== c.id && o.parts.length < c.parts.length && o.parts.every((p) => c.parts.includes(p))), top = sub.filter((o) => !sub.some((b) => b.parts.length > o.parts.length && o.parts.every((p) => b.parts.includes(p))))
  return [...new Set(c.parts.flatMap((p) => top.find((o) => o.parts.includes(p))?.name ?? all.find((o) => o.id === p)?.name ?? []))].join(' + ') }
/** The courts in the groups that lie on the same ground: a big court with its parts after it, and every other court alone. */
export const families = (all: Court[]): Court[][] => { const big = V.wholes(all), top = big.filter((c) => !big.some((o) => o !== c && o.parts.length > c.parts.length && c.parts.every((p) => o.parts.includes(p)))), of = (c: Court) => top.find((o) => o === c || c.parts.some((p) => big.includes(c) && o.parts.includes(p)) || o.parts.includes(c.id))
  return [...Map.groupBy(all, (c) => of(c)?.id ?? -c.id).values()] }
/** The venue seen from above. `state` says what each court shows and where a tap goes. */
export const VenueMap = ({ x, courts, link, state, pop, color, soft, flat }: { /** Only a picture: the courts are not links, because the card around them is one. */ flat?: boolean; /** A tap changes this page in place. */ soft?: boolean; x: C.Ctx; courts: Court[]; link?: boolean; state?: (c: Court) => { cls: string; text: string; who?: string | null; href?: string }; /** A tap opens a small panel with this id instead of going somewhere. */ pop?: (c: Court) => string; color?: (id: number) => string }) => {
  if (!courts.length) return null
  const boxes = V.places(courts), all = [...boxes.values()]
  const w = Math.max(...all.map((b) => b.x + b.w)) + 1, h = Math.max(...all.map((b) => b.y + b.h)) + 1
  // The map keeps its shape and fits inside a frame, however wide or low the frame is.
  return <div class="vframe"><div class={`vmap ${color ? 'hued' : ''}`} dir="ltr" style={`--ar:${(w / h).toFixed(4)}`}>{families(courts).map((group) => { const all = group.map((c) => {
    const b = boxes.get(c.id)!, s = state?.(c), whole = b.head !== undefined
    const cls = `vcourt${whole ? ' whole' : ''} ${s?.cls ?? ''}`, style = `${whole ? `--hd:${(100 * b.head!) / b.h}%;` : ''}--px:${(100 * b.x) / w}%;--py:${(100 * b.y) / h}%;--pw:${(100 * b.w) / w}%;--ph:${(100 * b.h) / h}%${color ? `;--c:${color(c.id)}` : ''}`
    const inside = <><Drawing sport={c.sport} total={0} filled={0} tall={b.h > b.w} color={color?.(c.id)} /><span dir={x.lang === 'ar' ? 'rtl' : 'ltr'}>{whole ? <b>{c.name} <i>{madeOf(x, c, courts)}</i></b> : <Named x={x} c={c} />}{s && <small>{s.text.replace(/:00(?!\d)/, '')}{s.who && <i>{x.comma}{s.who}</i>}</small>}</span></>
    return pop ? <button type="button" class={cls} style={style} popovertarget={pop(c)} data-c={c.id}>{inside}</button> : flat ? <div class={cls} style={style} data-c={c.id}>{inside}</div> : <a data-c={c.id} class={cls} href={s?.href ?? (link ? `#court-${c.id}` : undefined)} style={style} data-parts={whole ? c.parts.join(',') : undefined} data-soft={soft && s?.href ? '' : undefined}>{inside}</a>
  }); return group.length > 1 ? <div class="fam">{all}</div> : all })}</div></div>
}

/** Facts next to each other, each with its name above it and always in the same place. On a phone one under the other. */
export const Facts = ({ items, tall }: { items: [label: string, value: Child][]; /** One under the other on a computer too. */ tall?: boolean }) => <span class={`cfacts num ${tall ? 'tall' : ''}`}>{items.map(([label, value]) => <span><small>{label}</small> <b>{value}</b> </span>)}</span>
/** When a court is open and what an hour costs. */
export const courtFacts = (x: C.Ctx, c: Court, currency: string): [string, Child][] => { const { t } = x, clock = (m: number) => C.fmtTime(new Date(Date.UTC(2026, 0, 1, 0, m)), x.lang, 'UTC'), cash = (n: number) => C.money(x.lang, n, currency), late = c.peak_price_minor
  return [[t('cf_open'), openText(x, c.open_min, c.close_min)], [t(late === null ? 'p_allday' : 'p_day'), cash(c.price_minor)], ...(late === null ? [] : [[t('cf_from', { t: clock(c.peak_from_min ?? 1020) }), cash(late)] as [string, Child]])] }
export function registerManage(app: App, kit: Kit) {
  const { db, cfg, me, id, form, go, enter } = kit
  registerSettings(app, kit)
  const venue = (c: { req: { param: (k: 'slug') => string | undefined } }) => V.getVenue(db, c.req.param('slug') ?? '')
  app.get('/calendar/:file{.+\\.ics}', async (c) => c.body(await K.feed(db, c.req.param('file').slice(0, -4)), 200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300' }))

  const boxesOf = async (f: Record<string, string | undefined>, v: Venue) => (await V.courts(db, v.id)).filter((k) => f[`c${k.id}`]).map((k) => { const [x, y, w, h] = f[`c${k.id}`]!.split(',').map(Number); return { id: k.id, x: x!, y: y!, w: w!, h: h! } })
  app.post('/manage/:slug/map', async (c) => {
    const f = await form(c), v = await venue(c)
    await V.saveMap(db, me(c), v.id, await boxesOf(f, v))
    return go(c, settingUrl(v.slug, 'map'), 'saved')
  })

  app.post('/manage/:slug/courts', async (c) => {
    const f = await form(c), v = await venue(c), parts = [(await c.req.parseBody({ all: true })).parts ?? []].flat().map(Number)
    // Added from the court map: the places changed there are kept too.
    const boxes = f.back === 'map' ? await boxesOf(f, v) : []
    const cut = Number(f.cut) || 0, shared = (s?: string) => { const n = Number(western(s ?? '')); return s && n >= 0 ? String(Math.max(1, Math.round(n / cut * 2)) / 2) : s }
    // One price for the whole day. The evening price that was typed before is only hidden.
    const flat = !!f.flat && f.flat !== '0', was = f.id ? (await V.courts(db, v.id, true)).find((k) => k.id === Number(f.id)) : undefined, had = !!was?.parts.length
    // The form of a court that is there leaves its hours and prices to the bars, so they stay as they are.
    const kept = was && !f.price && !f.open ? { price: major(was.price_minor, v.currency), peak_price: was.peak_price_minor === null && !f.flat ? '' : major(was.peak_price_minor ?? was.price_minor, v.currency), open: hhmm(was.open_min), close: hhmm(was.close_min), peak_from: was.peak_from_min === null ? '' : hhmm(was.peak_from_min) } : { price: f.price, peak_price: f.peak_price, peak_from: f.peak_from, ...timesOf(f) }
    const peak = flat ? '' : kept.peak_price
    C.noFree(f, v.currency, [...(was && !f.price ? [] : [kept.price, peak]), ...(cut ? [f.part_price, f.part_peak] : []), ...(f.split ? Array.from({ length: V.PIECES }, (_, n) => f[`piece${n}`] ? [f[`piece${n}_price`], f[`piece${n}_peak`]] : []).flat() : [])])
    const n = await V.saveCourt(db, me(c), v.id, { id: f.id, name: f.name, sport: f.sport, side: f[`side_${f.sport}`], cover: f.cover, ...kept, peak_price: peak, parts: f.split ? parts : cut && !f.id ? [] : undefined, pieces: cut && !f.id ? V.partNames(f.name ?? '', V.CUTS.find((k) => k === cut) ?? 2).map((name) => ({ name, price: f.part_price || shared(kept.price), peak_price: peak && (f.part_peak || shared(peak)) })) : f.split ? Array.from({ length: V.PIECES }, (_, n) => ({ name: f[`piece${n}`], price: f[`piece${n}_price`], peak_price: f[`piece${n}_peak`] })) : [] })
    if (boxes.length) await V.saveMap(db, me(c), v.id, boxes)
    // A new court closes the drawer it was made in, and stands in the list above.
    const to = f.back === 'map' ? settingUrl(v.slug, 'map') : f.id ? settingUrl(v.slug, `court-${Number(f.id)}`) : courtsUrl(v.slug)
    if (n) return go(c, to, 'sp_clash', { n })
    // One press on another picture: a whole court gets its parts, or one with parts is rented only whole again.
    if (f.id && f.cut !== undefined) { const all = await V.courts(db, v.id, true), own = all.find((k) => k.id === Number(f.id))!, l = (names: string[]) => names.map(C.solid).join(c.get('x').comma)
      if (cut && !own.parts.length) return go(c, to, 'hv_done', { c: own.name, l: l(await V.splitCourt(db, me(c), v.id, own.id, cut, { price: f.part_price, peak_price: f.part_peak })) })
      if (f.cut === '0' && had && own.parts.length && !V.isJoined(own, all)) { const r = await V.joinCourt(db, me(c), v.id, own.id); return go(c, to, r.n ? 'jn_n' : 'jn_done', { n: r.n, c: r.name, l: l(r.gone) }) } }
    const out = f.id ? await R.outsideCourt(db, v, Number(f.id)) : 0
    return out ? go(c, to, 'hr_outside', { n: out }) : go(c, to, 'saved')
  })
  registerUpkeep(app, kit)
  app.post('/manage/:slug/courts/join', async (c) => { const f = await form(c), v = await venue(c), parts = [(await c.req.parseBody({ all: true })).parts ?? []].flat().map(Number); C.noFree(f, v.currency, [f.price, f.peak_price]); const r = await V.joinCourts(db, me(c), v.id, { parts, name: f.name, price: f.price, peak_price: f.peak_price, mixed: !!f.mixed })
    // The list below shows it, with its courts under it.
    return go(c, courtsUrl(v.slug), r.n ? 'sp_clash' : 'jo_done', { n: r.n, c: r.name }) })
  app.post('/manage/:slug/courts/:id/apart', async (c) => { const v = await venue(c), r = await V.apartCourt(db, me(c), v.id, id(c)); return go(c, r.n ? settingUrl(v.slug, `court-${id(c)}`) : courtsUrl(v.slug), r.n ? 'ap_n' : 'ap_done', { n: r.n, c: r.name }) })
  app.post('/manage/:slug/courts/:id/use', async (c) => { const on = (await form(c)).on === '1', v = await venue(c), n = await V.useCourt(db, me(c), v.id, id(c), on); return go(c, settingUrl(v.slug, `court-${id(c)}`), on ? 'ct_backed' : n ? 'ct_stopped_n' : 'ct_stopped', { n }) })
  // Each drawer sends its own part. What it doesn't send stays as it is.
  const saveRules = async (c: Ctx, v: Venue, /** Several venues get the same answer, so an empty field leaves each its own. */ many = false) => {
    const user = me(c), f = await form(c), sent = await c.req.parseBody(), who = ['me', 'known', 'all'].includes(f.confirm!) ? f.confirm : undefined
    if (who === 'known' || who === 'all') await V.setGuestAuto(db, user, v, who === 'all')
    // The invoices carry the same tax, so a connected venue's details change with it.
    if (cfg.tax && 'tax' in sent) await setRate(db, cfg.tax, user, v, f.tax!)
    await V.saveSettings(db, user, v.id, { live: v.status === 'live', auto_confirm: who ? who !== 'me' : v.auto_confirm, hold_minutes: f.hold || v.hold_minutes, cancel_hours: f.cancel_hours || v.cancel_hours, tax_percent: 'tax' in sent ? f.tax : v.tax_percent, deposit_percent: 'deposit' in sent ? f.deposit : undefined, pay_to: 'pay_to' in sent && !(many && !f.pay_to) ? f.pay_to : undefined })
    return 'tax' in sent ? 'tax' : 'deposit' in sent ? 'deposit' : 'rules'
  }
  app.post('/manage/:slug/settings', async (c) => { const v = await venue(c); return go(c, settingUrl(v.slug, await saveRules(c, v)), 'saved') })
  // The same for every venue of this person at once, or for the ones in the address. The answer names the venues where it could not be done.
  app.post('/manage/settings/:what{rules|deposit|period|remind|tax}', async (c) => {
    const user = me(c), what = c.req.param('what'), f = await form(c), own = c.get('x').mine, some = C.someOf(own, c.req.query('venue')), ticked = [(await c.req.parseBody({ all: true })).venue ?? []].flat(), all = await Promise.all((ticked.length || f.pick ? some.filter((m) => ticked.includes(m.slug)) : some).map((m) => V.getVenue(db, m.slug))), to = `${C.subjectUrl(c.get('x'), 'setup', C.namesOf(own, some))}?open=${what}#${what}`
    if (!all.length) throw new AppError('gd_no_venue')
    let clash = 0; const failed: { v: Venue; e: AppError }[] = []
    for (const v of all) try {
      if (what === 'remind') await V.setReminders(db, user, v, { on: f.on ? f.on === '1' : undefined, hours: f.hours || undefined })
      else if (what !== 'period') await saveRules(c, v, true)
      else if ((await V.courts(db, v.id)).length) clash += await R.addRule(db, user, v, { from: f.from, to: f.to, name: f.name, closed: f.closed === '1', ...timesOf(f), tell: f.tell === '1' })
    } catch (e) { if (!(e instanceof AppError)) throw e; failed.push({ v, e }) }
    if (failed.length === all.length) throw failed[0]!.e
    if (failed.length) return go(c, to, 's_not_at', { v: failed.map(({ v }) => C.venueName(c.get('x'), v)).join(c.get('x').comma), e: c.get('x').t(failed[0]!.e.key) })
    return go(c, to, clash ? 'hr_outside' : 'saved', { n: clash })
  })
  /** The same press that makes an invitation opens WhatsApp with it. The person who presses sends it, we send nothing. */
  const asked = async (c: Ctx, user: User, f: Partial<Record<string, string>>, venues: V.Venue[], back: string) => {
    const page = go(c, back, 'mg_ready'); if (f.send !== '1') return page
    const phone = normalPhone(f.phone ?? '', venues[0]!.dial), all = (await Promise.all(venues.map(async (v) => ({ v, i: (await M.invites(db, user, v.id)).find((i) => i.phone === phone) })))).filter((k) => k.i)
    return all.length ? c.redirect(askManager(c.get('x'), cfg.baseUrl, all[0]!.i!, all.map((k) => k.v)), 303) : page
  }
  /** Into what they manage now. A venue without courts opens on the form for them, whose button a note would cover. */
  const inside = async (c: Ctx, v: V.Venue, also: V.Venue[]) => { const x = c.get('x')
    return !also.length && !(await V.courtsOf(db, [v.id])).size ? c.redirect(`/manage/${v.slug}`, 303) : go(c, also.length ? '/manage' : `/manage/${v.slug}`, 'iv_in', { v: [v, ...also].map((o) => C.venueName(x, o)).join(x.comma) }) }
  // Who may manage every venue: asked once, with one link for all of them.
  const mine = (c: Ctx) => Promise.all(c.get('x').mine.map((m) => V.getVenue(db, m.slug))), PEOPLE = '/manage/settings?open=people#people'
  app.post('/manage/settings/people', async (c) => { const user = me(c), f = await form(c); const list = await mine(c); await M.inviteAll(db, user, list, f.phone ?? ''); return asked(c, user, f, list, PEOPLE) })
  app.post('/manage/settings/people/cancel', async (c) => { const user = me(c), f = await form(c); for (const v of await mine(c)) for (const i of await M.invites(db, user, v.id)) if (i.phone === f.phone) await M.takeBack(db, user, v, i.id); return go(c, PEOPLE, 'mg_taken') })
  app.post('/manage/settings/people/:id/remove', async (c) => { const user = me(c), who = id(c); if (who === user.id) throw new AppError('err_input'); for (const v of await mine(c)) if ((await V.people(db, user, v.id)).some((p) => p.id === who)) await V.removePerson(db, user, v.id, who); return go(c, PEOPLE, 'v_removed') })
  app.post('/manage/:slug/live', async (c) => { const f = await form(c), v = await venue(c), on = f.on === '1'; await V.setLive(db, me(c), v, on); return go(c, /^\/manage(\/[\w,/-]*)?(\?[^#\s\\]*)?$/.test(f.back ?? '') ? f.back! : `/manage/${v.slug}/setup`, on ? 's_now_on' : 's_now_off') })
  app.post('/manage/:slug/details', async (c) => { const f = await form(c), v = await venue(c), user = me(c), more = await moreOf(c); await V.saveDetails(db, user, v, { ...detailsOf(f), sports: more.sports }); if (more.logo || more.off) await saveLogo(db, user, v.id, more.logo); return go(c, settingUrl(v.slug, 'about'), 'saved') })
  app.post('/manage/:slug/calendar', async (c) => {
    const f = await form(c), v = await venue(c), r = await K.connectCalendar(db, me(c), v, Number(f.court) || 0, f.url ?? '')
    const to = settingUrl(v.slug, 'connections')
    return !r ? go(c, to, 'saved') : r.clashes ? go(c, to, 'cal_clash', { n: r.closed, c: r.clashes }) : go(c, to, 'cal_done', { n: r.closed })
  })
  app.post('/manage/:slug/open', async (c) => {
    const f = await form(c), v = await venue(c)
    await G.addOpenHour(db, me(c), v, { court_id: Number(f.court), weekday: f.weekday, start_min: parseTime(f.time ?? ''), minutes: f.minutes, mode: f.mode, spots: f.spots, min_players: f.need, share_minor: f.share ? parseMoney(f.share, v.currency) : undefined })
    return go(c, settingUrl(v.slug, 'open'), 'open_on')
  })
  app.post('/manage/:slug/open/:id/stop', async (c) => { const v = await venue(c); await G.endOpenHour(db, me(c), v, id(c)); return go(c, settingUrl(v.slug, 'open'), 'saved') })
  app.post('/manage/:slug/people', async (c) => { const user = me(c), f = await form(c), v = await venue(c); await M.invite(db, user, v, f.phone ?? ''); return asked(c, user, f, [v], settingUrl(v.slug, 'people')) })
  app.post('/manage/:slug/people/invites/:id/cancel', async (c) => { const v = await venue(c); await M.takeBack(db, me(c), v, id(c)); return go(c, settingUrl(v.slug, 'people'), 'mg_taken') })
  // Opening the link changes nothing. Only the press of the person with that number does.
  app.get('/run/:token', async (c) => {
    const x = c.get('x'), i = await M.findManagerInvite(db, c.req.param('token'))
    if (x.user && !x.user.name) throw new AppError('err_name')
    c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex')
    return c.html(<Asked x={x} i={i} demo={cfg.samples && cfg.signIn === 'demo'} fresh={cfg.signIn === 'invite' && !x.user} />)
  })
  app.post('/run/:token/new', async (c) => {
    if (cfg.signIn !== 'invite' || c.get('user')) throw new AppError('err_forbidden', 403)
    const x = c.get('x'), f = await form(c), token = c.req.param('token')
    try { const who = await M.openFor(db, token, { phone: f.phone, name: f.name, agree: f.agree, lang: x.lang, cityId: x.city.id, dial: x.city.dial }); await enter(c, who); await adoptBookings(db, c, (await userById(db, who))!); const { venue: v, also } = await M.accept(db, (await userById(db, who))!, token, false); return inside(c, v, also) } catch (e) {
      if (!(e instanceof AppError) || e.key === 'err_mgr_gone') throw e
      const used = e.key === 'err_phone_used'
      return c.html(<Asked x={used ? x : { ...x, flash: { text: x.t(e.key), bad: true } }} i={await M.findManagerInvite(db, token)} demo={false} fresh used={used} f={{ name: f.name, phone: f.phone }} />, 400)
    }
  })
  app.post('/run/:token', async (c) => { const x = c.get('x'), { venue: v, also } = await M.accept(db, me(c), c.req.param('token'), cfg.signIn !== 'invite'); return inside(c, v, also) })
  app.post('/manage/:slug/people/:id/remove', async (c) => { const v = await venue(c), user = me(c), who = id(c); await V.removePerson(db, user, v.id, who); return who === user.id && !user.is_admin ? go(c, '/manage', 'saved') : go(c, settingUrl(v.slug, 'people'), 'v_removed') })
  app.post('/manage/:slug/feed', async (c) => { const v = await venue(c); const f = await form(c); await K.feedLink(db, me(c), v, !!v.feed_token, !!f.off); return go(c, settingUrl(v.slug, 'connections')) })
}
