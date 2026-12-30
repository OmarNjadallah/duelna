/** Booking from a link: the page a customer opens from WhatsApp, Instagram, Google or a poster, and the page where the venue gets the link. */
import type { Child } from 'hono/jsx'
import { renderSVG } from 'uqr'
import { AppError, addDays, at, clip, isDate, localDate, localMin, normalPhone, today, type City, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import { bookingFile } from '../core/calendars.ts'
import { nextStep, saveStep } from '../core/found.ts'
import { linksOf, saveLink, saveStyle, STYLES, type LinkKind } from '../core/links.ts'
import { getLogo } from '../core/logos.ts'
import { onDates } from '../core/rules.ts'
import { forgetPhone, isChecked, knownPhone, rememberPhone, requestCode, useCode, KNOWN_DAYS } from '../core/users.ts'
import * as V from '../core/venues.ts'
import { ownOffer } from '../core/passes.ts'
import { menu, orderOwn } from '../core/shop.ts'
import { ShopBox, wantsIn } from './shop.tsx'
import { cardOf, cardsOf, ruleOf } from '../core/loyalty.ts'
import { MyCards } from './loyalty.tsx'
import { remindedAlone, type Sender, type Words } from '../core/reminders.ts'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Db } from '../db.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { LANGS, isLang, translator } from './i18n.ts'
import { Mark } from './court.tsx'
import { BookForm, booker, dayText, nightOf, registerBookPage, type Proving, type Typed } from './book.tsx'
import { Ways, type Send } from './proof.tsx'
import { sharePicture, venuePreview } from './images.tsx'
import { registerWaiting } from './waiting.tsx'
import { registerLessons } from './lesson.tsx'
import { countTry } from '../core/visitors.ts'
import { mapUrl } from './doors.tsx'
import { Logo } from './venuebar.tsx'
import { settingUrl } from './setup.tsx'
import { Need } from './need.tsx'
import * as C from './ui.tsx'
import { poolPage } from '../core/pools.ts'
import { forgetBookings, isNext, keepBooking, once, ownBookings, ownsBooking, type Own } from './mine.ts'

export const bookLink = (base: string, slug: string, from?: B.Channel) => `${base}/b/${slug}${from ? `?from=${from}` : ''}`
export const waLink = (text: string, phone = '') => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
export const from = (s: unknown): B.Channel => (B.isChannel(s) ? s : 'link')
/** The venue on the map: its own page on Google when it gave us one, which says its name, and its pin otherwise. */
export const mapLink = (v: V.Venue) => linksOf(v).find((l) => l.kind === 'google')?.url ?? (v.lat !== null && v.lng !== null ? `https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}` : undefined)
export const placeOf = (x: C.Ctx, v: V.Venue) => [v.address, v.area && C.areaName(x, v.area)].filter(Boolean).join(x.comma)
const BALL: Record<string, string> = { padel: '🎾', tennis: '🎾', pickleball: '🏓', soccer: '⚽', basketball: '🏀', volleyball: '🏐', rugby: '🏉', squash: '🎾', badminton: '🏸', cricket: '🏏' }
type Marks = ReturnType<typeof V.marks>
/** What somebody sends to their friends: when and where, without the price or a name. */
export const friendText = (x: C.Ctx, list: B.Booking[], b: B.Booking, v: V.Venue, /** The page of the booking, where it has one that friends can open. */ url: string | undefined, marks: Marks, /** Instead of how the booking stands. */ says?: string) => { const { t } = x, map = mapLink(v)
  return [`${BALL[b.sport] ?? '🎾'} *${says ?? t(b.status === 'pending' ? 'fr_soon' : 'fr_text')}: ${C.venueName(x, v)}*`, ...(b.status === 'pending' && !says ? [t('fr_wait_s')] : []), '', `📅 ${C.fmtDay(b.starts, x.lang, b.tz)}`, `⏰ ${C.fmtTime(b.starts, x.lang, b.tz)} – ${C.fmtTime(b.ends, x.lang, b.tz)}`, `🏟️ ${list.map((k) => C.courtBoth(x, k, marks)).join(' + ')}`, ...(url ? ['', `👉 ${t('wa_see')}:`, url] : []), ...(map ? ['', `📍 ${t('bl_way')}:`, map] : [])].join('\n') }
/** What somebody keeps of their booking in WhatsApp: a line for each thing, the price too. The booking's own link comes first, because WhatsApp shows a preview of the first one. */
export const keepText = (x: C.Ctx, list: B.Booking[], b: B.Booking, v: V.Venue, url: string, marks: Marks) => { const { t } = x, map = mapLink(v), of = list.length ? list : [b], sum = of.reduce((n, k) => n + k.price_minor, 0)
  return [`${BALL[b.sport] ?? '🎾'} *${t(b.status === 'pending' ? 'wa_asked' : 'wa_mine')}: ${C.venueName(x, v)}*`, '', `📅 ${C.fmtDay(b.starts, x.lang, b.tz)}`, `⏰ ${C.fmtTime(b.starts, x.lang, b.tz)} – ${C.fmtTime(b.ends, x.lang, b.tz)}`, `🏟️ ${of.map((k) => C.courtBoth(x, k, marks)).join(' + ')}`, `💰 ${C.money(x.lang, sum, b.currency)}`, '', `👉 ${t('wa_see')}:`, url, ...(map ? ['', `📍 ${t('bl_way')}:`, map] : [])].join('\n') }
/** Directions, right where the venue is named. */
export const Way = ({ x, v }: { x: C.Ctx; v: V.Venue }) => mapLink(v) ? <a class="wayto" href={mapLink(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{x.t('bl_way')}</a> : null
export const Reach = ({ x, v, way = true, say }: { x: C.Ctx; v: V.Venue; /** With the button for directions. */ way?: boolean; /** What the message to the venue already says. */ say?: string }) => <div class="row">
  {v.phones[0] && <a class="btn quiet" href={`tel:${v.phones[0]}`}>{x.t('call')}</a>}{v.whatsapp && <a class="btn quiet" href={say ? waLink(say, v.whatsapp) : `https://wa.me/${v.whatsapp.replace(/\D/g, '')}`} rel="noopener">{x.t(say ? 'bk_ask' : 'whatsapp')}</a>}{way && mapLink(v) && <a class="btn quiet" href={mapLink(v)} rel="noopener">{x.t('bl_way')}</a>}</div>

/** The venue's own pages elsewhere, each with a plain picture of ours and its name. */
export const LINK_ICON: Record<LinkKind, string> = { instagram: 'camera', facebook: 'face', tiktok: 'clip', website: 'globe', google: 'venues' }
export const Pages = ({ x, v }: { x: C.Ctx; v: V.Venue }) => { const all = linksOf(v); return all.length ? <nav class="pages" aria-label={x.t('ln_find')}>{all.map((l) => <a href={l.url} target="_blank" rel="noopener nofollow ugc"><C.Icon name={LINK_ICON[l.kind]} />{x.t(`link_${l.kind}`)}</a>)}</nav> : null }

/** Each of the coming seven days with the courts as they are that day. */
export const weekAhead = async (db: Db, v: V.Venue, courts: V.Court[]) => onDates(db, courts, courts.length ? Array.from({ length: 7 }, (_, n) => addDays(today(v.tz), n)) : [])
/** What a search engine is told about a venue that has joined. */
export function venueSeo(x: C.Ctx, base: string, v: V.Venue, week: Map<string, V.Court[]>): { title: string; desc: string; seo: C.Seo; image: string } {
  const { t } = x, name = C.venueName(x, v), city = x.cities.find((c) => c.id === v.city_id) as City, sports = v.sports.map((s) => C.sportName(t, s)).join(x.comma), live = v.status === 'live'
  const place = [v.area && C.areaName(x, v.area), C.venueName(x, city)].filter(Boolean).join(x.comma), /* Without the players' side the booking page is the venue's only page. */ url = `${base}/${x.players ? 'venues' : 'b'}/${v.slug}`, image = `${base}/venues/${v.slug}/preview-${x.lang}.png`
  const clock = (m: number) => (m % 1440 === 0 && m ? '23:59' : `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
  // The coming seven days, so a period such as Ramadan shows while it lasts.
  const hours = [...week].flatMap(([day, all]) => { const open = all.filter((c) => c.close_min > c.open_min); return open.length ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(day)), opens: clock(Math.min(...open.map((c) => c.open_min))), closes: clock(Math.max(...open.map((c) => c.close_min))) }] : [] })
  const data = {
    '@context': 'https://schema.org', '@type': 'SportsActivityLocation', '@id': url, url, name, image, ...(v.logo ? { logo: `${base}/logo/${v.slug}?v=${v.logo}` } : {}), ...(linksOf(v).length ? { sameAs: linksOf(v).map((l) => l.url) } : {}), ...(v.about ? { description: v.about } : {}), ...(v.phones[0] ? { telephone: v.phones[0] } : {}),
    address: { '@type': 'PostalAddress', ...(v.address ? { streetAddress: v.address } : {}), addressLocality: [v.area, city.name_en].filter(Boolean).join(', '), addressCountry: city.country },
    ...(v.lat !== null && v.lng !== null ? { geo: { '@type': 'GeoCoordinates', latitude: v.lat, longitude: v.lng } } : {}),
    ...(hours.length ? { currenciesAccepted: v.currency, openingHoursSpecification: hours } : {}),
    ...(live ? { potentialAction: { '@type': 'ReserveAction', target: { '@type': 'EntryPoint', urlTemplate: bookLink(base, v.slug, 'google') } } } : {}),
  }
  return { title: t(live ? 'seo_book' : 'seo_venue', { n: name, s: sports, p: place }), desc: v.about || t(live ? 'seo_text' : 'seo_venue', { n: name, s: sports, p: place }), image, seo: { url, data } }
}

/** An address or a text with a button that copies it. */
export const Copy = ({ x, value, label, long }: { x: C.Ctx; value: string; label: string; /** More than one line. */ long?: boolean }) => <div class="copy" data-copy>{long ? <textarea readonly dir="auto" rows={3} aria-label={label}>{value}</textarea> : <input readonly dir="auto" aria-label={label} value={value} />}<button type="button" class="btn js" hidden data-done={x.t('bl_copied')}>{x.t('bl_copy')}</button></div>
/** The booking link, for the venue's settings. Where to put it is in "Get found on Google" (found.tsx). */
export const LinkBox = ({ x, v, base, stats }: { x: C.Ctx; v: V.Venue; base: string; stats: Awaited<ReturnType<typeof B.linkStats>> }) => {
  const { t } = x, name = C.venueName(x, v), link = (k?: B.Channel) => bookLink(base, v.slug, k), live = v.status === 'live', text = t('bl_message', { v: name, u: link('whatsapp') })
  const count = stats.reduce((n, s) => n + s.n, 0)
  return <>
    {/* A link that takes no bookings is not one to send, so turning them on comes first. */}
    {!live ? <div class="onoff sub"><p>{t('bl_off')}</p><C.Post to={`/manage/${v.slug}/live`} label={t('s_turn_on')} cls="go" fields={{ on: 1 }} /></div> : <section class="mylink"><div class="stack wide"><div class="stack tight"><h4>{t('bl_title')}</h4><p class="soft">{t('bl_lead')}</p></div>
      <Copy x={x} value={link()} label={t('bl_title')} />
      <div class="row"><a class="btn say" href={waLink(text)} rel="noopener" target="_blank"><C.Icon name="chat" />{t('bl_send')}</a><a class="btn quiet" href={link()} target="_blank">{t('bl_try')}</a><a class="btn quiet" href={`/manage/${v.slug}/poster`} target="_blank">{t('bl_print')}</a></div>
      {base.startsWith('http:') && <p class="soft small">{t('bl_local')}</p>}</div>
      <div class="qr" role="img" aria-label={t('ch_qr')} dangerouslySetInnerHTML={{ __html: renderSVG(link('qr'), { border: 2 }) }}></div></section>}
    <section class="stack sub" id="link-style"><div class="stack tight"><h4>{t('style_l')}</h4><p class="soft">{t('style_s')}</p></div>
      <div class="styles">{STYLES.map((k) => <form method="post" action={`/manage/${v.slug}/link-style`}><button name="style" value={k} aria-pressed={v.link_style === k ? 'true' : 'false'}><img src={`/look-${k}.webp`} alt="" width="640" height="360" loading="lazy" /><b>{t(`style_${k}`)}</b><small>{t(v.link_style === k ? 'style_on' : 'style_use')}</small></button>{live && <a href={`/b/${v.slug}?style=${k}`} target="_blank">{t('style_try')}</a>}</form>)}</div></section>
    <p class="sub"><a href={settingUrl(v.slug, 'found')}>{t('gf_from_link')}</a></p>
    {count > 0 && <section class="stack sub"><h4>{t('bl_stats')}</h4><ul class="list narrowed">{stats.map((s) => <li><span>{t(`ch_${s.channel}`)}</span><b class="num">{s.n}</b></li>)}</ul></section>}</>
}

/** Bookings as lines, each one press away from its page. */
export const OwnRows = ({ x, of }: { x: C.Ctx; of: Own[] }) => <ul class="list">{once(of).map(({ b, to }) => <li><a href={to}>{C.venueName(x, b)}{x.comma}{(b.party ? of.filter((k) => k.b.party === b.party && k.b.status === b.status).map((k) => k.b.court) : [b.court]).join(' + ')}</a><span class="row"><span class="num">{C.fmtDay(b.starts, x.lang, b.tz, x.t)} {C.fmtTime(b.starts, x.lang, b.tz)}</span><C.Status x={x} b={b} /></span></li>)}</ul>

/** Courts booked in one go: the page of one speaks for all of them. The first that still stands goes on top. */
export const leadOf = (all: B.Booking[], b: B.Booking) => { const on = (k: B.Booking) => ['pending', 'confirmed'].includes(k.status); return on(b) ? b : all.find(on) ?? b }
export const standing = (all: B.Booking[], b: B.Booking) => { const on = all.filter((k) => ['pending', 'confirmed', 'completed'].includes(k.status)); return on.length ? on : [b] }
/** Those of them that share the state of the page: a court that still waits is not part of what is confirmed. */
export const sameState = (all: B.Booking[], b: B.Booking) => { const same = standing(all, b).filter((k) => k.status === b.status); return same.length ? same : [b] }
/** The price of a booking, or of several together. */
export const PriceOf = ({ x, list }: { x: C.Ctx; list: B.Booking[] }) => { const sum = (f: (b: B.Booking) => number) => list.reduce((n, b) => n + f(b), 0), now = sum((b) => b.price_minor), first = sum((b) => Math.max(b.price_minor, b.first_price_minor ?? 0)), cash = (n: number) => C.money(x.lang, n, list[0]!.currency); return <>{first > now && <><s class="soft">{cash(first)}</s> </>}{now ? cash(now) : x.t('p_free')}</> }
/** Each of the courts, with what is different about it, and a way to give up only that one. */
export const Together = ({ x, all, lead, to, marks }: { marks: Marks; x: C.Ctx; all: B.Booking[]; lead: B.Booking; /** Where one of them is cancelled. */ to?: (b: B.Booking) => string }) => { const { t } = x, several = standing(all, lead).length > 1; return <ul class="list">{all.map((b) => <li><div><h3 class="ctag"><Mark sport={b.sport} /><span>{C.courtBoth(x, { ...b, side: null }, marks)}</span></h3><p class="soft num">{+b.starts !== +lead.starts && `${C.fmtDay(b.starts, x.lang, b.tz)} ${C.fmtTime(b.starts, x.lang, b.tz)}${x.comma}`}{b.status === lead.status ? <PriceOf x={x} list={[b]} /> : t(`s_${b.status}`)}</p></div>{to && several && B.canCancel(b) && <C.Sure to={to(b)} label={t('bk_cancel_one', { c: b.court })} text={t('cx_one', { c: b.court })} yes={t('cx_yes')} no={t('cx_no')} cls="bad sm" />}</li>)}</ul> }

/** What somebody hears while the venue has not answered yet: who is asked, and when they know more at the latest. */
export const answerText = (x: C.Ctx, b: B.Booking, name: string) => { const e = b.expires_at!, time = C.fmtTime(e, x.lang, b.tz); return x.t('bk_answer', { v: name, t: localDate(e, b.tz) === today(b.tz) ? time : `${C.fmtDay(e, x.lang, b.tz)}${x.comma}${time}` }) }
/** The state of a booking in one line, in the colour of its state. */
export const Standing = ({ b, live, children }: { b: B.Booking; /** It is still to come. */ live: boolean; children?: Child }) => <h1 class={['cancelled', 'declined', 'expired'].includes(b.status) ? 'tk-gone' : !live ? undefined : b.status === 'confirmed' ? 'tk-ok' : 'tk-wait'}>{live && <C.Icon name={b.status === 'confirmed' ? 'check' : 'clock'} />}{children}</h1>
/** When, where and how much: what everybody looks for on the page of a booking, as large as it matters. */
export const Ticket = ({ x, b, v, list, marks, price }: { x: C.Ctx; b: B.Booking; v: V.Venue; list: B.Booking[]; marks: Marks; price?: boolean }) => { const night = nightOf(x, b.starts, b.tz), place = placeOf(x, v)
  return <div class="tk"><p class="tk-when"><b class="num">{C.fmtTime(b.starts, x.lang, b.tz)} – {C.fmtTime(b.ends, x.lang, b.tz)}</b><span>{dayText(x, b.starts, b.tz)}</span>{night && <small class="bk-nite">{night}</small>}</p>
    <p><b>{v.status === 'live' ? <a href={`/b/${v.slug}`}>{C.venueName(x, v)}</a> : C.venueName(x, v)}</b>{b.coach && <span class="tk-with">{x.t('le_with', { n: b.coach })}</span>}<span>{list.map((k) => C.courtBoth(x, k, marks)).join(' + ')}</span>{place && <span class="soft">{place}</span>}</p>{price && <p class="tk-price"><b class="num"><PriceOf x={x} list={list} /></b></p>}</div> }
/** The way to another time, length or court. A venue that confirms every booking itself is asked in WhatsApp, because the booking stands until it says yes. */
const Change = ({ x, v, all, marks }: { x: C.Ctx; v: V.Venue; all: B.Booking[]; marks: Marks }) => {
  const on = all.filter((b) => ['pending', 'confirmed'].includes(b.status)), b = on[0]
  if (!b || !on.every((k) => B.canChange(k))) return null
  if (on.every((k) => B.changesAlone(k, v))) return <a class="btn quiet" data-change href={`/b/${v.slug}?change=${b.id}`}><C.Icon name="edit" />{x.t('ch_btn')}</a>
  return v.whatsapp ? <a class="btn quiet" data-change href={waLink(x.t('ch_ask', { n: b.customer_name, v: C.venueName(x, v), b: C.bookedText(x, on, marks) }), v.whatsapp)} target="_blank" rel="noopener"><C.Icon name="edit" />{x.t('ch_ask_btn')}</a> : null
}
/** What people do with a booking: tell their friends, change it, and go there. */
export const TicketDo = ({ x, v, share, all, marks }: { x: C.Ctx; v: V.Venue; share: string; /** Everything booked in one go. */ all: B.Booking[]; marks: Marks }) => <div class="tk-do"><a class="btn" data-friends href={share} target="_blank" rel="noopener"><C.Icon name="chat" />{x.t('fr_send')}</a><Change x={x} v={v} all={all} marks={marks} />{mapLink(v) && <a class="btn quiet" href={mapLink(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{x.t('bl_way')}</a>}</div>
/** The venue moved it: what that changes, and what they can do. */
export const MovedNote = ({ x, b, was }: { x: C.Ctx; b: B.Booking; /** What it cost before, when it costs more now. */ was?: number }) => <p class="note">{was ? x.t('mv_note_up', { p: C.money(x.lang, b.price_minor, b.currency), o: C.money(x.lang, was, b.currency) }) : x.t('mv_note')}</p>
/** Good to know: paying, cancelling, and what was written for the venue. */
export const TicketRules = ({ x, b, v }: { x: C.Ctx; b: B.Booking; v: V.Venue }) => { const { t } = x; return <ul class="bk-rules"><li><C.Icon name="cash" /><span>{t(b.pool && b.paid_minor >= b.price_minor ? 'pl_paid' : b.deposit_minor ? 'dp_rest' : 'pay_at')}</span></li><li class={B.canCancel(b) && !b.moved && v.cancel_hours && +B.noticeFrom(b) <= Date.now() ? 'now' : undefined}><C.Icon name="undo" /><span>{C.cancelText(x, b, v, B.canChange(b) && (B.changesAlone(b, v) || !!v.whatsapp))}{b.status === 'pending' && <span class="more"> {t('bk_release')}</span>}</span></li>{b.customer_note && <li><C.Icon name="edit" /><span dir="auto">{t('bk_noted')}: {b.customer_note}</span></li>}</ul> }
export function registerLink(app: App, { db, cfg, me, id, form, go, flash, visit, visitor, proofs }: Kit) {
  const base = cfg.baseUrl
  const bookPage = registerBookPage(app, db, base)

  /** The code is asked for once in each browser, and again for every other number. Gives back the form to show while it is not proven. `proof.sent` says that a wrong code was typed, so the form asks for it again. */
  const prove = async (c: Ctx, v: V.Venue | undefined, i: { f: Record<string, string>; account: boolean; name: string; phone?: string | null; known?: { phone: string }; key?: string; typed: Typed; /** Where the link in our answer on WhatsApp leads: here again, with what was chosen. */ back: string; proof: Proving }, again: (typed: Typed) => Response | Promise<Response>) => {
    const { f, phone, typed } = i
    if (phone && phone === i.known?.phone) return
    // With this switch on, people write to us and we send them nothing to type in.
    const write = !v?.demo_until && (await proofs.state()).guests
    if (!cfg.checkPhones && !write) return
    if (write && i.account && c.get('user') && await isChecked(db, c.get('user')!.id)) return void (i.proof.proven = true)
    if (!v || !phone) throw new AppError('err_not_bookable')
    if (f.do === 'edit') return again(i.account ? { other: true } : typed)
    if (clip(i.name, 60).length < (i.account ? 1 : 2)) throw new AppError('err_name')
    if (write) {
      const send = async () => ({ sent: phone, send: await proofs.start(c, 'B', i.back, clip(i.name, 60)) })
      if (!('code' in await c.req.parseBody())) { if (f.note) setCookie(c, 'bk_note', f.note.slice(0, 200), { httpOnly: true, sameSite: 'Lax', path: '/b', secure: base.startsWith('https:'), maxAge: 900 }); const put = (await wantsIn(c)).filter((w) => w.qty); if (put.length) setCookie(c, 'bk_items', put.map((w) => `${w.id}.${w.qty}`).join(','), { httpOnly: true, sameSite: 'Lax', path: '/b', secure: base.startsWith('https:'), maxAge: 900 }); return again({ ...typed, ...await send() }) }
      Object.assign(i.proof, await send())
      if (await proofs.code(c, 'B', f.code ?? '') !== phone) throw new AppError('err_wrote_other')
      delete i.proof.sent; delete i.proof.send; i.proof.proven = true
      proofs.done(c, 'B')
      return void await proofs.know(c, clip(i.name, 60), phone)
    }
    if (!('code' in await c.req.parseBody()) || f.do === 'again') {
      if (!i.account) await visit(c, 'code')
      const { code } = await requestCode(db, phone, undefined, 'book')
      if (cfg.signIn !== 'demo') await cfg.sendCode!(phone, code, c.get('lang'))
      return again({ ...typed, sent: phone, code: cfg.signIn === 'demo' ? code : undefined })
    }
    i.proof.sent = phone
    await useCode(db, phone, f.code ?? '', 'book')
    i.proof.sent = undefined
    setCookie(c, 'known', await rememberPhone(db, { name: clip(i.name, 60), phone }, i.key), { httpOnly: true, sameSite: 'Lax', path: '/', secure: base.startsWith('https:'), maxAge: KNOWN_DAYS * 86_400 })
    i.proof.proven = true
  }
  registerWaiting(app, { db, me, form, go, id, visit }, base, prove, !!cfg.checkPhones)
  registerLessons(app, { db, cfg, form, go, visit, visitor }, base, prove)

  /** The last step. People with an account press once, everybody else gives a name and a number. */
  const checkout = async (c: Ctx, q: Record<string, string | undefined>, typed: Typed = {}, wrong?: string) => {
    const x0 = c.get('x'), x = wrong ? { ...x0, flash: { text: x0.t(wrong), bad: true } } : x0, { t } = x, v = await V.getVenue(db, q.venue ?? ''), user = booker(c, v)
    if (user && !user.name) throw new AppError('err_name')
    const date = q.date ?? '', start = Number(q.start), minutes = Number(q.minutes), free = await B.availability(db, v, date, minutes)
    const hit = free.find((a) => a.court.id === Number(q.court)), slot = hit?.slots.find((s) => s.start_min === start)
    if (v.status !== 'live') throw new AppError('err_not_bookable')
    const back = B.isChannel(q.from) ? `/b/${v.slug}?${new URLSearchParams({ date, minutes: String(minutes), from: q.from, ...(hit ? { sport: hit.court.sport } : {}) })}` : `/venues/${v.slug}?date=${encodeURIComponent(date)}&minutes=${minutes}`
    // Somebody was quicker. The other times are one tap away.
    if (!hit || !slot) { flash(c, 'err_taken', {}, true); return c.redirect(back, 303) }
    const same = q.pick ? [{ court: hit.court, s: slot }] : free.filter((a) => a.court.sport === hit.court.sport).flatMap((a) => a.slots.filter((s) => s.start_min === start).map((s) => ({ court: a.court, s })))
    return c.html(<C.Page x={x} title={t('confirm_title')} narrow lean={!user} nav="venues"><h1>{t('confirm_title')}</h1>
      <BookForm x={x} v={v} user={user} date={date} start={start} minutes={minutes} from={q.from} same={same} court={hit.court} typed={typed} menu={await menu(db, v.id)} own={await ownOffer(db, user, v.id, { sport: hit.court.sport, minutes, day: localDate(at(date, start, v.tz), v.tz) })} /><p><a href={back}>{t('back')}</a></p></C.Page>, wrong ? 400 : 200)
  }
  app.get('/book', (c) => checkout(c, c.req.query()))
  app.post('/book', async (c) => {
    const f = await form(c)
    // The court says which venue this is, so leaving the venue out of the form changes nothing.
    const at = await db.one<{ slug: string }>(`select v.slug from courts c join venues v on v.id=c.venue_id where c.id::text=$1`, [f.court ?? '']), v = at && await V.getVenue(db, at.slug), user = v ? booker(c, v) : c.get('user'), trying = c.get('x').trying
    if ((trying && trying.slug !== v?.slug) || (cfg.tries === 'here' && v && !v.demo_until)) throw new AppError('err_try', 403)
    /** The price and the deposit the page showed for a court. */
    const shown = (court?: string | number) => { const [seen, dep] = ['seen', 'dep'].map((k) => f[`${k}${Number(court) || 0}`] ?? '') as [string, string]; return { seen_minor: /^\d+$/.test(seen) ? Number(seen) : undefined, seen_deposit: /^\d+$/.test(dep) ? Number(dep) : 0 } }
    // More courts for the same game, each written as its number and its start.
    const more = (f.also ?? '').split(',').filter((s) => /^\d{1,9}-\d{1,4}$/.test(s)).map((s) => s.split('-').map(Number))
    const input = { court_id: Number(f.court) || 0, date: f.date ?? '', start_min: Number(f.start), minutes: Number(f.minutes), source: 'web' as const, channel: B.isChannel(f.from) ? f.from : undefined, ...shown(f.court), note: f.note, items: await wantsIn(c), friends: cfg.shares && f.pay === 'friends' ? Number(f.friends) : undefined, pass: user && f.as !== 'guest' ? Number(f.pass) || undefined : undefined, also: more.map(([court_id, start_min]) => ({ court_id: court_id!, start_min: start_min!, ...shown(court_id) })) }
    // Somebody who is signed in, or known in this browser, can still book for another name and number.
    const key = getCookie(c, 'known'), known = await knownPhone(db, key), other = f.as === 'guest' && !!user, by = other ? undefined : user, mine = f.as === 'known' && !by ? known : undefined
    /** The last step again: with a problem, or with the code to type. */
    const again = (typed: Typed, wrong?: string) => { const all = { ...typed, note: f.note, items: input.items, nopass: !!f.had && !f.pass, pass: f.pass || undefined, friends: input.friends ? String(input.friends) : undefined, ...(other ? { other } : {}) }; return f.page || more.length ? bookPage(c, f.venue!, { sport: f.sport, court: f.pick || more.length ? f.court : undefined, also: more.map((m) => m[0]).join(','), date: f.date, start: f.start, minutes: f.minutes, from: f.from }, all, wrong) : checkout(c, { venue: f.venue, court: f.court, date: f.date, start: f.start, minutes: f.minutes, from: f.from }, all, wrong) }
    // "Change" also makes this browser forget the number, because somebody else may be using it.
    if (f.do === 'other') { if (key && mine) { forgetBookings(c); await forgetPhone(db, key); deleteCookie(c, 'known', { path: '/' }) } return again({ other: true }) }
    // The browser was forgotten in the meantime, so they type it once more.
    if (f.as === 'known' && !by && !mine) return again({ other: true })
    const name = by?.name ?? mine?.name ?? f.name ?? '', typed = by || mine ? {} : { name, phone: f.phone ?? '' }
    const proof: Proving = {}, back = `/b/${v?.slug}?${new URLSearchParams(Object.entries({ sport: f.sport, court: f.court, also: more.map((m) => m[0]).join(','), date: f.date, start: f.start, minutes: f.minutes, from: f.from, last: '1' }).filter((e): e is [string, string] => !!e[1]))}`
    try {
      const phone = by ? by.phone : mine ? mine.phone : v ? normalPhone(f.phone ?? '', v.dial) : undefined
      const asked = await prove(c, v, { f, account: !!by, name, phone, known, key, typed, proof, back }, again)
      if (asked) return asked
      if (by) return go(c, `/bookings/${(await B.book(db, by, input)).id}`)
      // A sample venue is there to be tried, often by several people on one Wi-Fi.
      if (!v?.is_sample) await visit(c, 'book', v?.id)
      const b = await B.book(db, { guest: true, visitor: await visitor(c), name, phone: phone ?? f.phone ?? '', lang: c.get('lang') }, { ...input, channel: input.channel ?? 'link' })
      keepBooking(c, b.guest_token!, base.startsWith('https:'))
      deleteCookie(c, 'bk_note', { path: '/b' }); deleteCookie(c, 'bk_items', { path: '/b' })
      return go(c, B.pageOf(b))
    } catch (e) {
      // Show the form again with what they typed.
      if (!(e instanceof AppError) || !f.venue || ['err_not_bookable', 'err_date', 'err_duration'].includes(e.key)) throw e
      c.set('problem', e.key)
      return again({ ...typed, ...proof }, e.key)
    }
  })

  // ---- What somebody booked, also without an account ----
  /** The next bookings of whoever looks, the soonest first. Courts booked in one go are one booking. */
  const nextOf = async (c: Ctx) => {
    const x = c.get('x'), user = c.get('user'), next = (await ownBookings(db, c, user)).filter((o) => isNext(o)).sort((a, b) => +a.b.starts - +b.b.starts)
    c.header('cache-control', 'private, no-store')
    return { all: user ? '/me' : '/mine', list: [...new Map(next.toReversed().map((o) => [o.b.party ?? o.b.id, o])).values()].toReversed().map(({ b, to }) => { const d = localDate(b.starts, b.tz); return { from: Date.parse(d) / 60_000 + localMin(b.starts, b.tz), long: (+b.ends - +b.starts) / 60_000, id: b.slug, name: C.venueName(x, b), to, courts: (b.party ? next.filter((o) => o.b.party === b.party).map((o) => o.b) : [b]).map((k) => k.court_id), when: `${d === today(b.tz) ? x.t('today') : C.fmtDay(d, x.lang, b.tz)}${x.comma}${C.fmtTime(b.starts, x.lang, b.tz)}` } }) }
  }
  /** One line for the venue's page: the next booking there, how many there are, or else the next one at another venue. */
  app.get('/venues/:slug/mine', async (c) => {
    const { t } = c.get('x'), v = await V.getVenue(db, c.req.param('slug')), { all, list } = await nextOf(c), here = list.filter((o) => o.id === v.slug), one = here[0] ?? list[0]
    if (!one) return c.json({})
    const rest = list.map(({ id, to, courts, from, long }) => ({ id, to, courts, from, long })), i = list.indexOf(one)
    return c.json(here.length > 1 ? { list: rest, i, to: all, says: t('mn_n', { n: here.length }) } : { list: rest, i, to: one.to, says: here[0] ? t('mn_one', { w: one.when }) : t('mn_at', { v: one.name, w: one.when }) })
  })
  /** For the map of all venues: where this person plays next. */
  app.get('/mine/next', async (c) => {
    const { t } = c.get('x'), { all, list } = await nextOf(c), one = list[0]
    return c.json({ list: list.map(({ id, when, to, courts, from, long }) => ({ id, when, to, courts, from, long })), ...(one ? list.length > 1 ? { to: all, says: t('mn_n', { n: list.length }) } : { to: one.to, says: t('mn_at', { v: one.name, w: one.when }) } : {}) })
  })
  app.get('/mine', async (c) => {
    const x = c.get('x'), { t } = x
    if (x.user) return c.redirect('/me')
    quiet(c)
    const next = (await ownBookings(db, c)).filter((o) => isNext(o))
    const known = x.practice ? undefined : (await knownPhone(db, getCookie(c, 'known')))?.phone, cards = known ? await Promise.all((await cardsOf(db, known)).map(async ({ slug, card }) => { const v = await V.getVenue(db, slug); return { v, card, look: (await ruleOf(db, v.id))?.look } })) : []
    return c.html(<C.Page x={x} title={t('hm_mine')} narrow lean nav="bookings"><h1>{t('hm_mine')}</h1><section class="panel stack">{next.length ? <OwnRows x={x} of={next} /> : <><p>{t('none_bookings')}</p>{!x.practice && <p>{t('mn_acc')} <a href="/login?next=/me">{t('sign_in')}</a></p>}<p class="soft">{t('mn_away')}</p></>}</section><MyCards x={x} list={cards} />{!x.players && !x.practice && <p><a class="btn" href={mapUrl(x)}>{t(next.length ? 'mn_more' : 'fd_book')}</a></p>}{next.length > 0 && <><p class="soft">{t('mn_not')}</p><C.Post to="/mine/forget" label={t('mn_forget')} cls="quiet sm" /></>}</C.Page>)
  })
  app.post('/mine/forget', (c) => { forgetBookings(c); return go(c, '/mine') })

  // ---- The page of one booking made without an account ----
  const quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex') }
  // The private link brings the booking to this browser and leaves the address bar at once, because people share what stands there.
  app.get('/r/:token', async (c) => { quiet(c); const b = await B.guestBooking(db, c.req.param('token')); keepBooking(c, b.guest_token!, base.startsWith('https:')); return c.redirect(`${B.pageOf(b)}${isLang(c.req.query('lang')) ? `?lang=${c.req.query('lang')}` : ''}`, 303) })
  const shown = (c: Ctx) => B.shownBooking(db, Number(c.req.param('id')), c.req.param('key') ?? '')
  app.get('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}', async (c) => guestPage(c, await shown(c)))
  /** `sent` is there once a code went to the phone of whoever booked. */
  const guestPage = async (c: Ctx, one: B.Booking, sent?: { code?: string; send?: Send }) => {
    quiet(c)
    if (one.pool && !one.pool.done && cfg.shares) return c.redirect(poolPage(one.pool.token), 303)
    const write = (await proofs.state()).guests
    const own = await ownsBooking(db, c, one, c.get('user')), all = await B.partyOf(db, one), b = leadOf(all, one)
    const x = c.get('x'), { t } = x, page = B.pageOf(b), v = await V.getVenue(db, b.slug), marks = V.marks(await V.courts(db, v.id, true)), url = `${base}${page}`
    const active = b.starts > new Date() && ['pending', 'confirmed'].includes(b.status), name = C.venueName(x, v), when = `${C.fmtDay(b.starts, x.lang, b.tz)} ${C.fmtTime(b.starts, x.lang, b.tz)}`
    /** On another device: whose booking it is has to be shown before it can be cancelled. */
    const Prove = () => <details open={!!sent}><summary>{t('bl_yours')}</summary><div class="stack">{!(cfg.checkPhones || write) || !b.customer_phone ? <p>{t('bl_show')}</p> : sent
      ? <>{sent.send ? <Ways x={x} send={sent.send} /> : <p>{t('bl_sent')}</p>}{sent.code && <p class="note">{t('code_demo', { c: sent.code })}</p>}<form class="stack" method="post" action={`${page}/mine`}><label>{t('bk_code')}<input class="code num" name="code" data-full="6" inputmode="numeric" autocomplete="one-time-code" maxlength={6} dir="ltr" required autofocus={!sent.send} /></label><button class="btn">{t('bk_on')}</button></form>{!sent.send && <C.Post to={`${page}/mine`} label={t('bk_again')} cls="quiet sm" />}</>
      : <><p>{t(write ? 'pr_mine' : 'bl_prove')}</p><C.Post to={`${page}/mine`} label={t(write ? 'pr_go' : 'send_code')} /></>}</div></details>
    // A friend gets the time, the place and the way there. Who booked, the price and the note are not for them.
    if (!own) { const list = sameState(all, b), title = t(!active ? 's_' + b.status : b.status === 'confirmed' ? 'fr_on' : 'fr_wait'); return c.html(<C.Page x={x} title={title} desc={[name, when].join(x.comma)} narrow lean nav="bookings"><Standing b={b} live={active}>{title}</Standing>
      {active && b.status === 'pending' && <p class="soft">{t('fr_wait_s')}</p>}
      <div class="panel stack wide" {...(active && !sent ? { 'data-refresh': '30' } : {})}>
        <Ticket x={x} b={b} v={v} list={list} marks={marks} />
        <div class="tk-do">{active && mapLink(v) && <a class="btn" href={mapLink(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{t('bl_way')}</a>}{active && b.status === 'confirmed' && <a class="btn quiet" href={`${page}/booking.ics`}>{t('bl_cal')}</a>}{v.status === 'live' && <a class={`btn ${active ? 'quiet' : ''}`} href={`/b/${v.slug}`}>{t('fr_book')}</a>}</div>
        {active && B.canCancel(b) && <Prove />}
      </div></C.Page>) }
    // The card is for whoever proved in this browser that the number is theirs. A typed number shows nothing.
    const known = b.customer_phone && !x.practice && (await knownPhone(db, getCookie(c, 'known')))?.phone === b.customer_phone, rule = known ? await ruleOf(db, v.id) : undefined, card = rule && await cardOf(db, v.id, b.customer_phone)
    const loyal = rule && (card || rule.on) ? { v, card, look: rule.look } : undefined
    return c.html(<C.Page x={x} title={t('s_' + b.status)} desc={[name, `${C.fmtDay(b.starts, x.lang, b.tz)} ${C.fmtTime(b.starts, x.lang, b.tz)}`].join(x.comma)} narrow lean nav="bookings"><Standing b={b} live={active}>{t(!active ? 's_' + b.status : b.status === 'confirmed' ? 'bl_done' : 'bl_asked')}</Standing>
      {active && b.status === 'pending' && b.expires_at && <p data-until>{answerText(x, b, name)}</p>}
      <div class="panel stack wide" {...(active && !sent ? { 'data-refresh': '30' } : {})}>
        <Ticket x={x} b={b} v={v} list={sameState(all, b)} marks={marks} price />
        {active && <ShopBox x={x} menu={await menu(db, v.id)} all={all} b={b} to={B.pageOf} />}
        {all.length > 1 && <Together x={x} marks={marks} all={all} lead={b} to={(k) => `${B.pageOf(k)}/cancel`} />}
        {standing(all, b).map((k) => <DepositNote x={x} b={k} />)}
        {active && b.moved && <MovedNote x={x} b={b} was={await B.dearerThan(db, b)} />}
        {active && <><TicketDo x={x} v={v} all={all} marks={marks} share={waLink(friendText(x, sameState(all, b), b, v, `${url}?lang=${x.lang}`, marks))} /><p class="soft">{t(b.coach_id ? 'le_keep' : 'bl_keep')}</p><TicketRules x={x} b={b} v={v} /></>}
        {!active && v.status === 'live' && <a class="btn" href={`/b/${v.slug}?from=${from(b.channel)}`}>{t('bl_again')}</a>}
        {active && <details><summary>{t('bl_mine')}</summary><div class="stack"><div class="row">{b.status === 'confirmed' && <a class="btn quiet" href={`${page}/booking.ics`}>{t('bl_cal')}</a>}<a class="btn quiet" href={waLink(keepText(x, sameState(all, b), b, v, `${url}?lang=${x.lang}`, marks))} rel="noopener">{t('bl_save')}</a></div>
          {B.canCancel(b) && <><p>{t('bl_other_s')}</p><a class="btn quiet" href={waLink(`${t('bl_other_wa', { v: name })}\n${base}/r/${b.guest_token}`)} rel="noopener">{t('bl_other_do')}</a></>}</div></details>}
      </div>
      {loyal && <MyCards x={x} list={[loyal]} />}
      <Reach x={x} v={v} way={false} say={active && b.status === 'pending' ? t('bk_nudge', { n: b.customer_name, w: when, v: name }) : undefined} />
      {active && standing(all, b).length < 2 && B.canCancel(b) && <C.Sure to={`${page}/cancel`} label={t('cancel_booking')} text={t('cx_mine')} yes={t('cx_yes')} no={t('cx_no')} />}
    </C.Page>)
  }
  /** The last step of changing a booking, from its form on the booking page. */
  const change = async (c: Ctx, one: B.Booking, by: User | 'guest', page: string) => {
    const f = await form(c), seen = (id: number) => { const [p, d] = [f[`seen${id}`], f[`dep${id}`]]; return { seen_minor: /^\d+$/.test(p ?? '') ? Number(p) : undefined, seen_deposit: /^\d+$/.test(d ?? '') ? Number(d) : undefined } }
    const [first, ...also] = [`${f.court}-${f.start}`, ...(f.also ?? '').split(',')].filter((s) => /^\d{1,9}-\d{1,4}$/.test(s)).map((s) => { const [court_id, start_min] = s.split('-').map(Number) as [number, number]; return { court_id, start_min, ...seen(court_id) } })
    if (!first) throw new AppError('err_input')
    try { await B.changeOwn(db, one, by, { ...first, also, date: f.date ?? '', minutes: Number(f.minutes) }) } catch (e) {
      // The same page again, with what they chose and what is wrong with it. Nothing has changed yet.
      if (!(e instanceof AppError) || ['err_cannot_change', 'err_change_ask', 'err_change_often', 'err_not_found', 'err_not_bookable', 'err_date', 'err_duration'].includes(e.key)) throw e
      c.set('problem', e.key)
      return bookPage(c, one.slug, { change: String(one.id), sport: f.sport, court: f.court, also: also.map((k) => k.court_id).join(','), date: f.date, start: f.start, minutes: f.minutes }, {}, e.key)
    }
    return go(c, page, 'ch_done')
  }
  app.post('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/change', async (c) => {
    const b = await shown(c), user = c.get('user')
    if (!(await ownsBooking(db, c, b, user))) throw new AppError('err_forbidden', 403)
    return change(c, b, user && b.user_id === user.id ? user : 'guest', B.pageOf(b))
  })
  /** What they add to their booking, or take away again. The venue has it ready when they arrive. */
  const order = async (c: Ctx, b: B.Booking, by: User | 'guest', page: string) => { try { await orderOwn(db, b.id, by, await wantsIn(c)) } catch (e) { if (!(e instanceof AppError) || !['err_shop_gone', 'err_shop_late', 'err_shop_paid', 'err_price_moved'].includes(e.key)) throw e; flash(c, e.key, {}, true); return c.redirect(page, 303) } return go(c, page, 'sh_added') }
  app.post('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/items', async (c) => {
    const b = await shown(c), user = c.get('user')
    if (!(await ownsBooking(db, c, b, user))) throw new AppError('err_forbidden', 403)
    return order(c, b, user && b.user_id === user.id ? user : 'guest', B.pageOf(b))
  })
  app.post('/bookings/:id/items', async (c) => {
    const user = me(c), b = await B.getBooking(db, id(c))
    if (!b || b.user_id !== user.id) throw new AppError('err_not_found', 404)
    return order(c, b, user, `/bookings/${b.id}`)
  })
  app.post('/bookings/:id/change', async (c) => {
    const user = me(c), b = await B.getBooking(db, id(c))
    if (!b || b.user_id !== user.id) throw new AppError('err_not_found', 404)
    return change(c, b, user, `/bookings/${b.id}`)
  })
  app.post('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/cancel', async (c) => {
    const b = await shown(c)
    if (!(await ownsBooking(db, c, b, c.get('user')))) throw new AppError('err_forbidden', 403)
    await B.cancelGuest(db, b.guest_token!)
    return go(c, B.pageOf(b))
  })
  // On another device: a code to the phone that booked shows whose booking it is, and brings it to this browser.
  app.post('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/mine', async (c) => {
    const b = await shown(c), f = await form(c), phone = b.customer_phone, write = (await proofs.state()).guests
    if (!(cfg.checkPhones || write) || !phone || !B.canCancel(b)) throw new AppError('err_forbidden', 403)
    if (write) {
      // The link in our answer was opened here, so this browser has proven a number. Whether it is the one that booked shows now.
      const known = await knownPhone(db, getCookie(c, 'known')), send = () => proofs.start(c, 'B', B.pageOf(b))
      if (!f.code && known?.phone !== phone) return guestPage(c, b, { send: await send() })
      try { if (known?.phone !== phone && await proofs.code(c, 'B', f.code ?? '') !== phone) throw new AppError('err_wrote_other') } catch (e) {
        if (!(e instanceof AppError)) throw e
        c.set('problem', e.key); c.set('x', { ...c.get('x'), flash: { text: c.get('x').t(e.key), bad: true } }); c.status(400)
        return guestPage(c, b, { send: await send() })
      }
      proofs.done(c, 'B'); keepBooking(c, b.guest_token!, base.startsWith('https:'))
      return go(c, B.pageOf(b))
    }
    if (!f.code) {
      await visit(c, 'code')
      await countTry(db, 'prove', 'anybody', b.id)
      const { code } = await requestCode(db, phone, undefined, 'book')
      if (cfg.signIn !== 'demo') await cfg.sendCode!(phone, code, c.get('lang'))
      return guestPage(c, b, { code: cfg.signIn === 'demo' ? code : undefined })
    }
    try { await useCode(db, phone, f.code, 'book') } catch (e) {
      if (!(e instanceof AppError)) throw e
      c.set('problem', e.key); c.set('x', { ...c.get('x'), flash: { text: c.get('x').t(e.key), bad: true } }); c.status(400)
      return guestPage(c, b, {})
    }
    keepBooking(c, b.guest_token!, base.startsWith('https:'))
    return go(c, B.pageOf(b))
  })
  app.get('/r/:id{[0-9]+}/:key{[0-9a-f]{64}}/booking.ics', async (c) => {
    quiet(c)
    const x = c.get('x'), b = await shown(c), v = await V.getVenue(db, b.slug)
    if (b.status !== 'confirmed') throw new AppError('err_status', 409)
    const courts = (await B.partyOf(db, b)).filter((k) => k.status === 'confirmed' && +k.starts === +b.starts).map((k) => k.court).join(' + ')
    return c.body(bookingFile(b, `${C.venueName(x, v)}${x.comma}${courts}`, [C.venueName(x, v), placeOf(x, v)].filter(Boolean).join(x.comma), `${base}${B.pageOf(b)}`), 200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="booking.ics"' })
  })

  // ---- What the venue sees ----
  const mine = async (c: Ctx) => { const user = me(c), v = await V.getVenue(db, c.req.param('slug') ?? ''); await V.requireStaff(db, user, v.id); return { user, v } }
  app.post('/manage/:slug/link-style', async (c) => { const { user, v } = await mine(c); await saveStyle(db, user, v, (await form(c)).style); return go(c, settingUrl(v.slug, 'link', 'link-style'), 'saved') })
  app.post('/manage/:slug/links', async (c) => { const { user, v } = await mine(c), f = await form(c); await saveLink(db, user, v, f.kind, f.link ?? ''); return go(c, settingUrl(v.slug, 'found', `page-${f.kind}`), 'saved') })
  app.post('/manage/:slug/found', async (c) => { const { user, v } = await mine(c), f = await form(c), on = f.on === '1'; await saveStep(db, user, v, f.step, on); return go(c, settingUrl(v.slug, 'found', `found-${on ? nextStep(await V.getVenue(db, v.slug), f.step) : f.step}`), 'saved') })
  // The number in the address changes with the picture, so a browser may keep it for good. The type is ours, from what the file is.
  app.get('/logo/:slug', async (c) => {
    const l = await getLogo(db, c.req.param('slug'))
    if (!l) return c.body(null, 404, { 'cache-control': 'no-cache' })
    return c.body(new Uint8Array(l.bytes), 200, { 'content-type': l.type, 'content-disposition': 'inline', 'cache-control': c.req.query('v') ? 'public, max-age=31536000, immutable' : 'no-cache' })
  })
  app.get('/manage/:slug/poster', async (c) => {
    const { v } = await mine(c), x = c.get('x'), both = LANGS.map((l) => translator(l))
    return c.html(<html lang={x.lang} dir="ltr"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>{C.venueName(x, v)}</title><link rel="stylesheet" href="/app.css" /><script src="/app.js" defer></script></head>
      <body class="poster"><button type="button" class="btn js" hidden data-print>{x.t('bl_print')}</button>{v.logo && <Logo x={x} v={v} />}<h1 dir="auto">{C.venueName(x, v)}</h1>{both.map((t, i) => <p dir={LANGS[i] === 'ar' ? 'rtl' : 'ltr'} lang={LANGS[i]}>{t('bl_scan')}</p>)}<div dangerouslySetInnerHTML={{ __html: renderSVG(bookLink(base, v.slug, 'qr'), { border: 0 }) }}></div><small dir="ltr">{bookLink(base, v.slug)}</small></body></html>)
  })
  // The message opens in WhatsApp in the customer's language. The venue presses send.
  app.post('/manage/:slug/bookings/:id/tell', async (c) => { const b = await B.tellGuest(db, me(c), id(c)); return c.redirect(tellLink(c.get('x'), base, b, await B.dearerThan(db, b)), 303) })
  app.post('/manage/:slug/bookings/:id/message', async (c) => { const f = await form(c), what = B.SAY.find((s) => s === f.what) ?? 'remind'; return c.redirect(sayLink(c.get('x'), base, await B.toMessage(db, me(c), id(c), what), what), 303) })

  // ---- Search engines and link previews ----
  const drawn = new Map<string, Promise<Uint8Array>>()
  app.get('/venues/:slug/:file{preview-[a-z]+\\.png}', async (c) => {
    const lang = c.req.param('file').slice(8, -4), v = await V.getVenue(db, c.req.param('slug'))
    if (!isLang(lang)) throw new AppError('err_not_found', 404)
    const x = { ...c.get('x'), lang, t: translator(lang), comma: lang === 'ar' ? '، ' : ', ' }, key = JSON.stringify([lang, v.id, v.name_en, v.name_ar, v.area, v.sports, v.status]), pic = drawn.get(key) ?? venuePreview(x, v)
    drawn.set(key, pic); pic.catch(() => drawn.delete(key))
    if (drawn.size > 60) drawn.delete(drawn.keys().next().value!)
    return c.body(new Uint8Array(await pic), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' })
  })
  /** The picture of the pages that belong to no venue. */
  app.get('/:file{share-[a-z]+\.png}', async (c) => {
    const lang = c.req.param('file').slice(6, -4), x0 = c.get('x')
    if (!isLang(lang)) throw new AppError('err_not_found', 404)
    const x = { ...x0, lang, t: translator(lang) }, key = `share ${lang} ${x.city.id}`, pic = drawn.get(key) ?? sharePicture(x)
    drawn.set(key, pic); pic.catch(() => drawn.delete(key))
    return c.body(new Uint8Array(await pic), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' })
  })
  // Pages that should stay out of search say so themselves, which only works if they may be read.
  app.get('/robots.txt', (c) => c.text(`User-agent: *\nDisallow:\n${cfg.env === 'production' && cfg.search !== false ? `\nSitemap: ${base}/sitemap.xml\n` : ''}`))
  app.get('/sitemap.xml', async (c) => {
    if (cfg.env !== 'production' || cfg.search === false) throw new AppError('err_not_found', 404)
    // Only what opens for somebody without an account, at its own address.
    const pages = cfg.players === false ? ['/', '/venues', '/for-venues', ...(await V.citySports(db, c.get('x').cities[0]!.id)).map((r) => `/venues?sport=${r.sport}`), ...(await V.listVenues(db, { bookable: true })).map((v) => `/b/${v.slug}`)] : ['/venues', ...(await V.joinedVenues(db)).map((v) => `/venues/${v.slug}`)], alt = (p: string) => LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${C.inLang(`${base}${p}`, l).replace(/&/g, '&amp;')}"/>`).join('')
    return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${pages.flatMap((p) => LANGS.map((l) => `<url><loc>${C.inLang(`${base}${p}`, l).replace(/&/g, '&amp;')}</loc>${alt(p)}</url>`)).join('\n')}\n</urlset>\n`, 200, { 'content-type': 'application/xml; charset=utf-8' })
  })
}
/** WhatsApp with news for a guest, in their language. */
export function tellLink(x: C.Ctx, base: string, b: B.Booking, /** What it cost before it was moved to where it costs more. */ was?: number) {
  const lang = isLang(b.guest_lang) ? b.guest_lang : x.lang, t = translator(lang), px = { ...x, lang, t }
  return waLink(sentence(t(b.tell === 'moved' && was ? 'tell_moved_up' : `tell_${b.tell}`, { p: C.money(lang, b.price_minor, b.currency), o: C.money(lang, was ?? 0, b.currency), n: b.customer_name === B.NO_NAME ? t('wm_guest') : b.customer_name, v: C.venueName(px, b), w: `${C.fmtDay(b.starts, lang, b.tz)} ${C.fmtTime(b.starts, lang, b.tz)}`, u: b.tell === 'yes' || b.tell === 'moved' ? b.guest_token ? `${base}${B.pageOf(b)}` : b.user_id ? `${base}/bookings/${b.id}` : bookLink(base, b.slug, 'whatsapp') : bookLink(base, b.slug, 'whatsapp') }), b.tell === 'yes' && B.depositLeft(b) > 0 && depositAsk(px, b)), b.customer_phone!)
}
/** WhatsApp with a message about a booking, in the customer's language. Without a number WhatsApp asks who it is for. */
export function sayLink(x: C.Ctx, base: string, b: B.Booking & { lang?: string }, what: B.Say) {
  const lang = isLang(b.lang) ? b.lang : x.lang, t = translator(lang), px = { ...x, lang, t, comma: lang === 'ar' ? '، ' : ', ' }, { w, left, owes, more } = said(px, base, b)
  if (what === 'off') return waLink(t('tell_off', { ...w, u: bookLink(base, b.slug, 'whatsapp') }), b.customer_phone ?? '')
  return waLink(what === 'remind' ? remindText(base)(b, lang) : what === 'deposit' ? sentence(t('wa_booked', w), depositAsk(px, b)) : what === 'details' ? sentence(t('wa_booked', w), B.depositLeft(b) > 0 ? depositAsk(px, b) : owes, more)
    : what === 'pay' ? sentence(t(b.paid_minor > 0 ? 'wa_pay_left' : 'wa_pay', { ...w, p: C.money(lang, left, b.currency) }), b.pay_to && t('wa_pay_to', { a: b.pay_to })) : sentence(t('wa_receipt', { ...w, p: C.money(lang, b.paid_minor, b.currency) }), owes), b.customer_phone ?? '')
}
/** What every message to a customer is made of. */
const said = (x: C.Ctx, base: string, b: B.Booking) => {
  const { t, lang } = x, left = b.price_minor - b.paid_minor, page = b.guest_token ? `${base}${B.pageOf(b)}` : b.user_id ? `${base}/bookings/${b.id}` : undefined
  return { w: { n: b.customer_name === B.NO_NAME ? t('wm_guest') : b.customer_name, v: C.venueName(x, b), w: `${C.fmtDay(b.starts, lang, b.tz)} ${C.fmtTime(b.starts, lang, b.tz)}`, c: b.court }, left, owes: left > 0 && t(b.paid_minor > 0 ? 'wa_left' : 'wa_due', { p: C.money(lang, left, b.currency) }), more: page ? t('wa_page', { u: page }) : t('wa_tell_us') }
}
/** The reminder in the customer's language, the same whether the venue sends it or it goes by itself. */
export const remindText = (base: string): Words => (b, l) => {
  const lang = isLang(l) ? l : 'en', t = translator(lang), x = { t, lang, comma: lang === 'ar' ? '، ' : ', ' } as C.Ctx, { w, owes, more } = said(x, base, b)
  return sentence(t('wa_remind', w), B.depositLeft(b) > 0 ? depositAsk(x, b) : owes, b.price_minor > 0 && t('wa_empty', { p: C.money(lang, b.price_minor, b.currency) }), more)
}
const sentence = (...s: (string | false | undefined)[]) => s.filter(Boolean).join(' ')
const depositAsk = (x: C.Ctx, b: B.Booking) => x.t(b.pay_to ? 'wa_deposit_to' : 'wa_deposit', { p: C.money(x.lang, B.depositLeft(b), b.currency), a: b.pay_to })
/** What the customer still has to send, or that it has arrived. */
export const DepositNote = ({ x, b }: { x: C.Ctx; b: B.Booking }) => {
  if (!b.deposit_minor || b.starts <= new Date() || !['pending', 'confirmed'].includes(b.status)) return null
  const left = B.depositLeft(b)
  return left ? <p class="note">{x.t(b.status === 'pending' ? 'dp_later' : 'dp_send', { p: C.money(x.lang, left, b.currency) })}{b.status === 'confirmed' && b.pay_to && <><br /><b dir="auto">{b.pay_to}</b></>}</p> : <p><span class="tag ok">{x.t('dp_in')}</span></p>
}
/** Reminding customers about their coming booking: the switch, whoever is to be reminded now, and who has been. */
export const Remind = ({ x, sites, home, sender, color, open }: { open?: boolean; x: C.Ctx; /** One venue, or all that are on the page. Each has its own switch. */ sites: { v: V.Venue; list: B.Booking[]; done: Awaited<ReturnType<typeof remindedAlone>> }[]; /** What a press comes back to. */ home: string; sender?: Sender; color: (id: number) => string }) => {
  const { t } = x, many = sites.length > 1, hidden = <input type="hidden" name="back" value={home} />, list = sites.flatMap((s) => s.list).sort((a, b) => +a.starts - +b.starts), done = sites.flatMap((s) => s.done.map((d) => ({ ...d, tz: s.v.tz }))), on = sites.every((s) => s.v.remind_auto), any = sites.some((s) => s.v.remind_auto), site = (n: number) => C.venueName(x, sites.find((s) => s.v.id === n)!.v)
  const Row = ({ b }: { b: B.Booking }) => <li data-b={b.id} data-c={b.court_id} style={`--c:${color(b.court_id)}`}><a class="ctag" data-peek href={`/manage/${b.slug}/bookings/${b.id}`}><Mark sport={b.sport} color={color(b.court_id)} /><span>{C.called(x, b)}</span></a>
    <span class="soft num">{C.fmtDay(b.starts, x.lang, b.tz, t)}{x.comma}{C.fmtTime(b.starts, x.lang, b.tz)}{many && <>{x.comma}{site(b.venue_id)}</>}{B.depositLeft(b) > 0 && <b class="wait">{x.comma}{t('dp_missing', { p: C.money(x.lang, B.depositLeft(b), b.currency) })}</b>}</span><Message x={x} b={b} what="remind" /></li>
  const next = list[0], say = on ? t(sites.every((s) => s.v.remind_hours === 1) ? 'rm_on1' : sites.every((s) => s.v.remind_hours === 2) ? 'rm_on2' : 'rm_on') : undefined
  return <Need id="remind" icon="bell" cls={next ? '' : 'idle'} title={t('rm_title')} open={open} sum={[next ? t('rm_next', { n: list.length, d: C.fmtDay(next.starts, x.lang, next.tz, t), t: C.fmtTime(next.starts, x.lang, next.tz) }) : t(done.length ? 'rm_all' : 'rm_0'), say].filter(Boolean).join(x.comma)}>
    <div class="rm-in">{list.length ? <div class="rm-list"><p class="soft">{t('rm_text')}</p><ul>{list.map((b) => <Row b={b} />)}</ul></div>
      : (!any || !done.length) && <p class="soft">{t(any ? 'rm_none_on' : 'rm_none')}</p>}
    {(['app', 'message', 'practice'] as const).map((how) => { const some = done.filter((d) => d.how === how); return some.length > 0 && <p><b>{t(`rm_by_${how}`)}:</b> <span class="num">{some.map((d) => `${d.name} ${C.fmtTime(d.starts, x.lang, d.tz)}`).join(x.comma)}</span></p> })}
    <div class="rm-auto"><h4>{t('rm_self')}</h4>{sites.map(({ v }) => <RemindSwitch x={x} v={v} many={many} hidden={hidden} />)}<p class="soft">{t(many ? 'rm_each' : !on ? 'rm_is_off' : !sender ? 'rm_is_on' : sender.live ? 'rm_is_sent' : 'rm_is_try')}</p></div></div></Need>
}
/** Reminding by itself at one venue: on or off, and how long before. */
const RemindSwitch = ({ x, v, many, hidden }: { x: C.Ctx; v: V.Venue; many: boolean; hidden: Child }) => { const { t } = x, on = v.remind_auto, to = `/manage/${v.slug}/remind`, l = `rm-l${v.id}`
  return <div class="rm-one"><form method="post" action={to}>{hidden}<button class="switch" role="switch" name="on" value={on ? '0' : '1'} aria-checked={on ? 'true' : 'false'} aria-labelledby={l}><i></i></button></form><b id={l}>{many ? C.venueName(x, v) : t('rm_auto')}</b>
    {on && <form method="post" action={to} class="seg" role="group" aria-label={`${t('rm_when')}${x.comma}${C.venueName(x, v)}`}>{hidden}{[1, 2].map((n) => <button name="hours" value={n} aria-current={v.remind_hours === n ? 'true' : undefined}>{t(`rm_h${n}`)}</button>)}</form>}</div> }
export const Message = ({ x, b, what, cls = 'btn quiet sm', to = `/manage/${b.slug}/bookings/${b.id}` }: { x: C.Ctx; b: B.Booking; what: B.Say; cls?: string; /** The booking's address, for a page that is not the managers'. */ to?: string }) => <form method="post" action={`${to}/message`} target="_blank"><button class={`${cls} say`} name="what" value={what} title={x.t('say_opens')}><C.Icon name="chat" />{x.t(`say_${what}`)}</button></form>
/** Everything there is to say to one customer, next to their booking, and a way to ring them. */
export const Contact = ({ x, b, skip = [], to }: { x: C.Ctx; b: B.Booking; skip?: B.Say[]; to?: string }) => b.kind !== 'booking' ? null : <div class="row contact">
  {B.sayable(b).filter((s) => !skip.includes(s)).map((s) => <Message x={x} b={b} what={s} to={to} />)}
  {b.customer_phone ? <a class="btn quiet sm say" href={`tel:${b.customer_phone}`} aria-label={`${x.t('call')}: ${b.customer_name}`}><C.Icon name="phone" />{x.t('call')}</a>
    : !b.user_id && <details class="addnum"><summary class="btn quiet sm say"><C.Icon name="phone" />{x.t('num_add')}</summary><form class="inline" method="post" action={to ?? `/manage/${b.slug}/bookings/${b.id}`}><input type="hidden" name="action" value="phone" /><input type="hidden" name="date" value={today(b.tz, b.starts)} /><input name="phone" type="tel" dir="ltr" maxlength={30} aria-label={x.t('phone')} required /><button class="btn sm">{x.t('save')}</button></form></details>}</div>
/** News for guests, which only the venue can pass on. */
export const Tell = ({ x, list, color }: { x: C.Ctx; list: B.Booking[]; color?: (id: number) => string }) => list.length ? <ul class="list">{list.map((b) => <li>
  <div><h3 class="ctag"><Mark sport={b.sport} color={color?.(b.court_id)} /><span>{C.called(x, b)}{x.comma}{b.court}</span></h3><p class="num">{C.fmtDay(b.starts, x.lang, b.tz, x.t)}{x.comma}{C.fmtTime(b.starts, x.lang, b.tz)}{x.comma}{x.t(b.tell === 'yes' ? 's_confirmed' : b.tell === 'no' ? 's_declined' : b.tell === 'moved' ? 'mv_moved' : 's_cancelled')}</p></div>
  <form method="post" action={`/manage/${b.slug}/bookings/${b.id}/tell`} target="_blank"><button class="btn sm">{x.t('tell_btn')}</button></form></li>)}</ul> : null
