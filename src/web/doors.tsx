/**
 * The ways in, for people without an account: the front page, a venue that hasn't joined, and the page for venues.
 * Venues that haven't joined agreed to nothing. Their page has a phone number, and never free times, a booking button or a word that sounds like they work with us.
 */
import { getCookie, setCookie } from 'hono/cookie'
import type { Child } from 'hono/jsx'
import { BRAND, FULL_NAME } from '../brand.ts'
import * as A from '../core/asks.ts'
import { AppError, SPORTS, addDays, at, isSport, localMin, today, type City } from '../core/base.ts'
import { byCity, siteOfVenue } from '../core/drafts.ts'
import { linksOf } from '../core/links.ts'
import { FIRST, LAST, REQUEST_DAYS, REQUEST_LONG } from '../core/requests.ts'
import * as V from '../core/venues.ts'
import type { Db } from '../db.ts'
import type { App, Kit } from './app.tsx'
import { SURFACE } from './court.tsx'
import { Drafted } from './draft.tsx'
import { isLang, translator } from './i18n.ts'
import { FRAMES, onPicture } from './front-map.ts'
import { FROM_RIGHT, TONGUES, frontWords, isTongue, placeName, wanted, type Tongue } from './i18n-front.ts'
import { LINK_ICON, Pages, waLink } from './link.tsx'
import { Logo } from './venuebar.tsx'
import { Credit, placesOf } from './venues.tsx'
import * as C from './ui.tsx'

/** The map with a city's courts, of one sport or all of them. Another city than the one that is open is part of the address. */
export const mapUrl = (x: Pick<C.Ctx, 'city'>, to: { city?: Pick<City, 'slug'>; sport?: string } = {}) => { const q = new URLSearchParams({ ...(to.city && to.city.slug !== x.city.slug ? { city: to.city.slug } : {}), ...(isSport(to.sport) ? { sport: to.sport } : {}) }); return `/venues${q.size ? `?${q}` : ''}` }
const digits = (p: string) => p.replace(/\D/g, '')
/** The city's map as it is now, standing still: a picture of the streets, and today's places on it. A press anywhere opens the map, and a press on a venue opens that venue.
 * The map itself weighs many times more and needs a script, so it only comes once somebody asks for it. */
const Glimpse = ({ x, tongue, places }: { x: C.Ctx; tongue: Tongue; places: Awaited<ReturnType<typeof placesOf>> }) => {
  const f = FRAMES[x.city.slug]; if (!f) return null
  const file = `/map-${x.city.slug}-${FROM_RIGHT.includes(tongue) ? 'ar' : 'en'}-${x.dark ? 'dark' : 'light'}`, on = (l: { lng?: number | null; lat?: number | null }[]) => l.flatMap((p) => { const at = onPicture(x.city.slug, p, 1); return at ? [`M${(at[0] * f.w / 100).toFixed(0)} ${(at[1] * f.h / 100).toFixed(0)}h0`] : [] }).join('')
  // Every venue has its court. Its name stands under it where no other venue or name is in the way, measured at the size of a phone.
  const taken: number[][] = [], small = .63, free = (b: number[]) => taken.every((o) => b[2]! < o[0]! || b[0]! > o[2]! || b[3]! < o[1]! || b[1]! > o[3]!)
  const venues = places.book.flatMap((v) => { const at = onPicture(x.city.slug, v, 4); return at ? [{ v, at, name: C.venueName(x, v), px: at[0] * f.w * small / 100, py: at[1] * f.h * small / 100 }] : [] })
  for (const k of venues) taken.push([k.px - 20, k.py - 34, k.px + 20, k.py])
  const named = venues.map((k) => { const half = [...k.name].length * 4 + 10, box = [k.px - half, k.py + 1, k.px + half, k.py + 25], ok = free(box); if (ok) taken.push(box); return { ...k, ok } })
  const mid = (i: 0 | 1) => venues.length ? venues.reduce((n, k) => n + k.at[i], 0) / venues.length / 100 : .5
  return <div class="fd-map" role="group" aria-label={x.t('nv_map')} style={`--fx:${mid(0).toFixed(3)};--fy:${mid(1).toFixed(3)}`}><div class="fd-stage"><picture><source media="(max-width: 599px)" srcset={`${file}-small.webp`} /><img src={`${file}.webp`} width={f.w} height={f.h} alt="" /></picture>
    <svg viewBox={`0 0 ${f.w} ${f.h}`} aria-hidden="true"><path class="dots" d={on(places.call)} /><path class="dots open" d={on(places.open)} /></svg>
    <a class="fd-all" href="/venues" tabindex={-1} aria-hidden="true"></a>
    {named.map(({ v, at, name, ok }) => <a class="vspot live named" href={`/b/${v.slug}`} aria-label={name} title={name} style={`left:${at[0]}%;top:${at[1]}%;--c:${SURFACE[v.sports[0]!]?.[1] ?? '#4552b8'}`}>{ok && <span dir="auto">{name}</span>}</a>)}</div>
    <Credit t={x.t} /></div>
}

/** How to reach a venue that hasn't joined: its number to press, the way there, and a way in for whoever runs it. It stands under the name in the list and on the map. */
/** The number a message on WhatsApp goes to: the one the venue lists for it, or else its first mobile number. */
const MOBILE = /^(9627[789]\d{7}|9665\d{8}|9715\d{8})$/
export const chatOf = (v: Pick<V.Venue, 'whatsapp' | 'phones'>) => v.whatsapp ? digits(v.whatsapp) : v.phones.map(digits).find((p) => MOBILE.test(p))
/** Who can be asked for a time: a venue we have a chat number for, and that takes everybody as far as we know. */
export const canAsk = (v: V.Venue) => v.status === 'listed' && !v.is_sample && ['yes', 'likely'].includes(v.public_booking) && !byCity(v) && !!chatOf(v)
/** Whoever tries the site is told that the number is a real one. */
/** A real venue is only called from the real site. Elsewhere a line says why there is no button. */
const dials = (x: C.Ctx, v: V.Venue) => x.real || v.is_sample
const NoCalls = ({ x, v }: { x: C.Ctx; v: V.Venue }) => !dials(x, v) && v.phones.length > 0 ? <p class="small soft">{x.t('aw_real')}</p> : null
/** The venue's own page for bookings, where it has one. Only the public site opens it: a trial booking would reach a real venue. */
const BookOut = ({ x, url }: { x: C.Ctx; url: string }) => x.real ? <a class="btn go full" href={url} target="_blank" rel="noopener nofollow"><C.Icon name="link" />{x.t('rq_book')}</a>
  : <div class="stack small"><button class="btn go full" type="button" disabled><C.Icon name="link" />{x.t('rq_book')}</button><p class="small">{x.t('rq_book_off')}</p></div>
/** Opens the box that makes the request. A venue with its own page for bookings gets a button to that page instead. */
const AskButton = ({ x, v, main }: { x: C.Ctx; v: V.Venue; main?: boolean }) => { const url = siteOfVenue(v); return url ? <BookOut x={x} url={url} /> : canAsk(v) ? <button class={`btn full ${main ? 'go' : 'quiet'}`} type="button" data-ask={v.slug} data-name={C.venueName(x, v)} data-plays={v.sports.filter(isSport).join(' ')}><C.Icon name="chat" />{x.t('aw_open')}</button> : null }
/** The request to such a venue. We keep the time that is asked for and give a link to it. The person sends that link from their own WhatsApp: we send nothing. */
export const AskBox = ({ x }: { x: C.Ctx }) => {
  const { t, lang, city } = x, day = today(city.tz), now = localMin(new Date(), city.tz), times = Array.from({ length: (LAST - FIRST) / 30 + 1 }, (_, i) => FIRST + i * 30)
  return <dialog class="ask" id="ask" aria-labelledby="ask-t" data-now={now} data-oops={t('err_unknown')}>
    <div class="row between"><h2 id="ask-t"></h2><button class="x" type="button" data-ask-shut aria-label={t('v_close')}>×</button></div>
    <form class="f" method="post" action="/ask"><input type="hidden" name="venue" />
      <label>{t('sport')}<select name="sport">{SPORTS.map((s) => <option value={s}>{t(s)}</option>)}</select></label>
      <label>{t('bk_day')}<select name="day">{Array.from({ length: REQUEST_DAYS }, (_, n) => { const d = addDays(day, n), says = C.fmtDay(d, lang, city.tz); return <option value={d} selected={n === 1}>{n < 2 ? `${t(n ? 'tomorrow' : 'today')}${x.comma}${says}` : says}</option> })}</select></label>
      <div class="two"><label>{t('time')}<select name="start">{times.map((m) => <option value={m} selected={m === 1140}>{C.fmtTime(at(day, m, city.tz), lang, city.tz)}</option>)}</select></label>
        <label>{t('bk_long')}<select name="long">{REQUEST_LONG.map((n) => <option value={n}>{t(`bk_${n}`)}</option>)}</select></label></div>
      <label>{t('cq_name')}<input name="name" autocomplete="name" maxlength={60} /></label>
      <p class="bad" role="alert" data-oops-text hidden></p>
      <button class="btn go full">{t('rq_next')}</button></form>
    <div class="f" data-ready hidden><div class="ask-says"><small>{t('aw_gets')}</small><output dir="auto"></output></div>
      {!x.real && <p class="small"><b>{t('aw_trial')}</b></p>}
      <a class="btn go full" target="_blank" rel="noopener" data-send><C.Icon name="chat" />{t('aw_go')}</a>
      <a class="btn quiet full" data-seen>{t('rq_see')}</a>
      <p class="soft small">{t('aw_note')}</p></div>
    <script type="module" src="/ask.js"></script></dialog>
}
/** The venue's own pages, as small pictures beside the way there. Google is where Directions leads already. */
const Elsewhere = ({ x, v }: { x: C.Ctx; v: V.Venue }) => { const all = linksOf(v).filter((l) => l.kind !== 'google'); return all.length ? <span class="elsewhere">{all.map((l) => { const name = x.t(`link_${l.kind}`); return <a class="btn quiet sm" href={l.url} target="_blank" rel="noopener nofollow ugc" title={name} aria-label={name}><C.Icon name={LINK_ICON[l.kind]} /></a> })}</span> : null }
export const CallBox = ({ x, v }: { x: C.Ctx; v: V.Venue }) => { const { t } = x, [first, ...others] = dials(x, v) ? v.phones : []
  return <div class="callbox"><Drafted x={x} v={v} />{first && <a class="btn go full" href={`tel:${first}`}><C.Icon name="phone" />{t('call')} <bdi dir="ltr" class="num">{first}</bdi></a>}<NoCalls x={x} v={v} /><AskButton x={x} v={v} main={!first} />
    <div class="row">{others.slice(0, 2).map((p) => <a class="btn quiet sm" href={`tel:${p}`}><bdi dir="ltr" class="num">{p}</bdi></a>)}<a class="btn quiet sm" href={wayTo(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{t('v_way')}</a><Elsewhere x={x} v={v} /></div>
    <p class="small">{t('ls_mine')} <a href={`/for-venues/claim/${v.slug}`}>{t('ls_take')}</a></p></div> }
/** The place on Google Maps, or a search when nobody knows where it is. */
const wayTo = (v: V.Venue) => v.lat !== null && v.lng !== null ? `https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name_en} ${v.area ?? ''}`)}`

export function registerDoors(app: App, { db, cfg, form, go, me, id, visit }: Kit) {
  const base = cfg.baseUrl, open = cfg.players === false
  /** A made-up venue that shows what a booking page looks like. The public site has none. */
  const sample = async () => cfg.samples ? (await db.one<{ slug: string }>(`select slug from venues where is_sample and demo_until is null and status='live' order by id limit 1`))?.slug : undefined

  // The places on the front page are the same for everybody and change slowly, so a crowd shares one look at them.
  const looked = new Map<string, { at: number; places: ReturnType<typeof placesOf> }>()
  const shown = (x: C.Ctx) => { const key = `${x.city.id} ${x.note} ${x.duels}`, old = looked.get(key); if (old && Date.now() - old.at < 30_000) return old.places; const places = placesOf(db, x); looked.set(key, { at: Date.now(), places }); places.catch(() => looked.delete(key)); return places }
  app.get('/', async (c, next) => {
    const x = c.get('x'), { t } = x
    // The same page for whoever is signed in and doesn't work at a venue. The others were led to their own first page.
    if (!open) return next()
    const waits = x.user ? await V.waitingClaims(db, x.user) : []
    c.set('found', true)
    // This page speaks more languages than the ones behind it: the one that was chosen here, or else the first one the browser asks for.
    const asked = c.req.query('lang'), kept = getCookie(c, 'tongue'), said = getCookie(c, 'lang'), header = c.req.header('accept-language')
    const tongue: Tongue = isTongue(asked) ? asked : isTongue(kept) ? kept : isLang(said) ? said : wanted(header, isTongue) ?? 'en'
    if (isTongue(asked) && !isLang(asked)) { const keep = { path: '/', httpOnly: true, sameSite: 'Lax', secure: base.startsWith('https:'), maxAge: 31_536_000 } as const; setCookie(c, 'tongue', asked, keep); setCookie(c, 'lang', wanted(header, isLang) ?? 'en', keep) }
    const w = frontWords(tongue, x.t), here: C.Ctx = { ...x, t: w, ...(isLang(tongue) ? { lang: tongue } : {}) }, place = placeName(tongue, x.city, C.venueName(here, x.city)), places = await shown(x), lines = ['fr_1', 'fr_2', 'fr_3'].map((k) => w(k))
    const title = isLang(tongue) ? w('fd_title', { c: C.venueName(here, x.city) }) : `${w('fd_book')} · ${place}`
    return c.html(<C.Page x={here} tongue={tongue} title={title} desc={`${lines.join(' ')} ${place}. ${w('fr_free')}`} image={`${base}/share-${x.lang}.png`} seo={{ url: `${base}/`, data: { '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND, alternateName: FULL_NAME, url: `${base}/`, inLanguage: TONGUES.map(([l]) => l) } }}><section class="fd"><div class="fd-say-it"><h1>{lines.map((l, i) => <span>{i > 0 && ' '}{l}</span>)}</h1><p class="fd-where"><C.Icon name="venues" />{place}</p>
      <div class="fd-ways"><a class="btn go" href={mapUrl(x)}><C.Icon name="desk" />{w('fd_book')}</a>{x.user && <a class="btn quiet" href="/me"><C.Icon name="me" />{w('hm_mine')}</a>}{x.duels && <a class="btn quiet" href="/duels"><C.Icon name="play" />{w('du_find')}</a>}{x.user && isLang(tongue) ? <a class="btn quiet" href="/manage/new"><C.Icon name="plus" />{w('hm_add')}</a> : <a class="btn quiet" href={x.user ? '/manage/new' : '/for-venues'}><C.Icon name="venues" />{w('fd_venue')}</a>}</div>
      {(!x.user || !isLang(tongue)) && <p class="fd-note">{!x.user && <>{w('fr_free')}{!isLang(tongue) && tongue !== 'zh' && ' '}</>}{!isLang(tongue) && w('fr_next')}</p>}{waits.length > 0 && <p class="fd-note"><b>{w('o_wait', { v: waits.map((v) => C.venueName(here, v)).join(here.comma) })}</b><br />{w('o_wait_s')}</p>}</div><Glimpse x={here} tongue={tongue} places={places} /></section></C.Page>)
  })

  // ---- Courts of a city: they are all on the map, so old addresses lead there ----
  app.get('/courts', (c) => c.redirect(mapUrl(c.get('x'))))
  app.get('/courts/:city/:sport?', (c) => {
    const x = c.get('x'), city = x.cities.find((k) => k.slug === c.req.param('city')), sport = c.req.param('sport')
    if (!city || (sport && !isSport(sport))) throw new AppError('err_not_found', 404)
    return c.redirect(mapUrl(x, { city, sport }))
  })

  // ---- A venue that hasn't joined ----
  app.get('/venues/:slug', async (c, next) => {
    if (!open) return next()
    const x = c.get('x'), { t } = x, v = await V.getVenue(db, c.req.param('slug')), name = C.venueName(x, v), [first, ...others] = dials(x, v) ? v.phones : [], wa = chatOf(v)
    c.header('x-robots-tag', 'noindex')
    const city = x.cities.find((k) => k.id === v.city_id) ?? x.city, none = !v.phones.length && !wa && !v.instagram && !v.facebook && !v.email && !v.website && !v.booking_url
    return c.html(<C.Page x={x} title={name} narrow><C.Way to={mapUrl(x, { city })} name={t('dc_title', { c: C.venueName(x, city) })} />
      <div class="stack tight"><h1 class="named">{v.logo && <Logo x={x} v={v} />}<bdi>{name}</bdi></h1><p class="soft">{[v.sports.map((s) => C.sportName(t, s)).join(x.comma), v.address || (v.area && C.areaName(x, v.area))].filter(Boolean).join(' · ')}</p></div>
      <link rel="stylesheet" href="/ask.css" /><section class="panel stack wide"><Drafted x={x} v={v} /><p>{t(none ? 'no_contact' : v.phones.length ? 'ls_phone' : 'ls_reach')}{v.public_booking !== 'yes' && <> {t({ likely: 'ls_first', unconfirmed: 'not_public', members: 'members_only' }[v.public_booking])}</>}</p>
        {first && <a class="btn go full" href={`tel:${first}`}><C.Icon name="phone" />{t('call')} <bdi dir="ltr" class="num">{first}</bdi></a>}<NoCalls x={x} v={v} /><AskButton x={x} v={v} main={!first} />
        <div class="row">{others.map((p) => <a class="btn quiet" href={`tel:${p}`}><bdi dir="ltr" class="num">{p}</bdi></a>)}<a class="btn quiet" href={wayTo(v)} target="_blank" rel="noopener"><C.Icon name="venues" />{t('v_way')}</a></div>
        <Pages x={x} v={v} /></section>
      <a class="btn quiet full" href={mapUrl(x, { city, sport: v.sports.find((s) => isSport(s)) })}>{t('ls_here')}</a>
      {(v.hours_note || v.courts_note) && <dl class="facts">{v.hours_note && <><dt>{t('hours')}</dt><dd dir="auto">{v.hours_note}</dd></>}{v.courts_note && <><dt>{t('courts')}</dt><dd dir="auto">{v.courts_note}</dd></>}</dl>}
      <div class="stack small"><p class="soft">{t('no_times_here')} {v.checked_on ? t('checked', { d: C.fmtDay(v.checked_on, x.lang, 'UTC') }) : t('unverified')}</p>
        {v.sources.length > 0 && <details><summary>{t('sources')}</summary><ul class="list small" dir="ltr">{v.sources.map((s) => <li><a href={s} rel="noopener nofollow">{new URL(s).hostname.replace(/^www\./, '')}</a></li>)}</ul></details>}
        <details><summary>{t('fix_title')}</summary><form class="f f-more" method="post" action={`/venues/${v.slug}/report`}><label>{t('fix_note')}<textarea name="note" rows={2} maxlength={1000} required></textarea></label><label><span>{t('fix_contact')} <span class="soft">({t('optional')})</span></span><input name="contact" maxlength={100} /></label><button class="btn quiet">{t('save')}</button></form></details></div>
      {canAsk(v) && !siteOfVenue(v) && <AskBox x={x} />}
      {!v.is_sample && <p><b>{t('ls_mine')}</b> <a href={`/for-venues/claim/${v.slug}`}>{t('ls_take')}</a></p>}
    </C.Page>)
  })

  // ---- For venues ----
  app.get('/for-venues', async (c) => {
    const x = c.get('x'), { t } = x, q = (c.req.query('q') ?? '').trim().slice(0, 60), found = q.length > 1 ? V.alike((await V.listVenues(db, { city: x.city.id })).filter((v) => !v.is_sample), q, x.city) : [], here = new Set((await db.all<{ venue_id: number }>(`select distinct venue_id from venue_staff where venue_id = any($1)`, [found.map((v) => v.id)])).map((r) => r.venue_id)), show = await sample()
    if (!q) c.set('found', true)
    
    // A customer books a court, filmed on the sample venue. The page comes with its last picture, 20 KB. The film is 40 times that, so app.js fetches it only for whoever has the line for it and didn't ask their device for less movement. The others press Play.
    const film = (shape: 'tall' | 'wide', still = '') => `/film-${x.lang === 'ar' ? 'ar' : 'en'}-${shape}${still}.webp`
    const picture = <picture><source media="(max-width: 599px)" srcset={film('tall', '-still')} data-film={film('tall')} width="700" height="1046" /><img src={film('wide', '-still')} data-film={film('wide')} alt={t('fv_pic')} width="1100" height="628" /></picture>
    return c.html(<C.Page x={x} title={t('fv_title')} desc={t('fv_text')} image={`${base}/share-${x.lang}.png`} seo={{ url: `${base}/for-venues` }}>
      <div class="fv"><div class="stack wide"><div class="stack tight"><h1>{t('fv_title')}</h1><p>{t('fv_text')}</p><p><b>{t('beta')}</b></p></div>
      <section class="stack" id="find"><form class="ct-find lab" method="get" action="/for-venues#find" role="search"><label>{t('fv_name')}<input type="search" name="q" value={q} minlength={2} maxlength={60} dir="auto" required /></label><button class="btn go">{t('fv_go')}</button></form>
        {q && (found.length ? <ul class="doors panel">{found.map((v) => { const joined = here.has(v.id) || v.status === 'live'; return <li><a href={`/for-venues/claim/${v.slug}`}><span><b><bdi>{C.venueName(x, v)}</bdi></b><small>{[C.areaName(x, v.area), v.sports.map((s) => C.sportName(t, s)).slice(0, 3).join(x.comma)].filter(Boolean).join(' · ')}</small></span><em>{t(joined ? 'fv_in' : 'fv_mine')}<C.Icon name="down" /></em></a></li> })}</ul> : <p>{t('fv_none', { q })}</p>)}
        <p>{!(q && !found.length) && <>{t('fv_not')} </>}<a class={q && !found.length ? 'btn' : ''} href={`/for-venues/add${q && !found.length ? `?${new URLSearchParams({ name: q })}` : ''}`}>{t('fv_add')}</a></p></section>
      </div><div class="fv-pic" data-filmed>{show ? <a href={`/b/${show}`} title={t('fv_sample')}>{picture}</a> : picture}<button type="button" class="btn quiet sm" hidden data-play={t('fv_play')} data-pause={t('fv_pause')}></button></div></div>
      <ul class="fv-list">{([['desk', 1], ['link', 2], ['accounts', 3]] as const).map(([pic, n]) => <li><C.Icon name={pic} /><div><h2>{t(`fv_${n}`)}</h2><p>{t(`fv_${n}s`)}</p></div></li>)}</ul>
    </C.Page>)
  })
  /** Name and number, with what is already known about somebody who is signed in. */
  const Who = ({ x }: { x: C.Ctx }) => <><label>{x.t('cq_name')}<input name="name" autocomplete="name" minlength={2} maxlength={60} value={x.user?.name ?? ''} required /></label><label>{x.t('cq_phone')}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" dir="ltr" placeholder="079 123 4567" value={x.user?.phone ?? ''} required /></label></>
  app.get('/for-venues/claim/:slug', async (c) => {
    const x = c.get('x'), { t } = x, v = await V.getVenue(db, c.req.param('slug'))
    if (v.is_sample) throw new AppError('err_not_found', 404)
    // Somebody runs it already. Whoever that is signs in, and the venue itself lets others in.
    if (v.status === 'live' || await V.joined(db, v)) { const title = t('tk_title', { v: `\u2068${C.venueName(x, v)}\u2069` }); return c.html(<C.Page x={x} title={title} narrow><C.Way to="/for-venues#find" name={t('fv_find')} /><h1>{title}</h1><section class="panel stack wide"><p>{t('tk_text')}</p><a class="btn full" href="/login?as=venue">{t('sign_in')}</a></section></C.Page>) }
    return c.html(<C.Page x={x} title={t('ls_mine')} narrow><C.Way to={`/for-venues?q=${encodeURIComponent(C.venueName(x, v))}#find`} name={t('fv_find')} /><div class="stack tight"><h1>{t('cq_title', { v: `\u2068${C.venueName(x, v)}\u2069` })}</h1><p>{t('cq_text')}</p></div>
      <form class="f panel" method="post" action="/for-venues/ask"><input type="hidden" name="kind" value="claim" /><input type="hidden" name="venue" value={v.slug} /><Who x={x} /><button class="btn go full">{t('cq_send')}</button><p class="soft small">{t('cq_next')} <a href="/privacy" target="_blank">{t('privacy')}</a></p></form></C.Page>)
  })
  app.get('/for-venues/add', (c) => {
    const x = c.get('x'), { t } = x
    if (x.mine.length) return c.redirect('/manage/new')
    return c.html(<C.Page x={x} title={t('aq_title')} narrow><C.Way to="/for-venues#find" name={t('fv_find')} /><div class="stack tight"><h1>{t('aq_title')}</h1><p>{t('cq_text')}</p></div>
      <form class="f panel" method="post" action="/for-venues/ask"><input type="hidden" name="kind" value="add" /><label>{t('fv_name')}<input name="venue_name" minlength={2} maxlength={80} dir="auto" value={c.req.query('name') ?? ''} required /></label><C.SportSelect x={x} /><label>{t('aq_where')}<input name="place" maxlength={160} dir="auto" placeholder={t('aq_where_s')} required /></label><Who x={x} /><button class="btn go full">{t('cq_send')}</button><p class="soft small">{t('cq_next_add')} <a href="/privacy" target="_blank">{t('privacy')}</a></p></form></C.Page>)
  })
  app.post('/for-venues/ask', async (c) => {
    const f = await form(c), x = c.get('x'), venue = f.kind === 'claim' ? await V.getVenue(db, f.venue ?? '') : undefined
    if (f.kind !== 'claim' && f.kind !== 'add') throw new AppError('err_input')
    if (venue && (venue.status === 'live' || await V.joined(db, venue))) return c.redirect(`/for-venues/claim/${venue.slug}`, 303)
    await visit(c, 'ask')
    await A.ask(db, x.city, { kind: f.kind, venue, name: f.name, phone: f.phone, venue_name: f.venue_name, sport: f.sport, place: f.place, lang: x.lang })
    return go(c, '/for-venues/sent')
  })
  app.get('/for-venues/sent', async (c) => { const x = c.get('x'), { t } = x, show = await sample(); return c.html(<C.Page x={x} title={t('sq_title')} narrow><h1>{t('sq_title')}</h1><section class="panel stack wide"><p>{t('sq_text')}</p>{show && <a class="btn full" href={`/b/${show}`}>{t('sq_sample')}</a>}<a class="btn quiet full" href="/">{t('sq_front')}</a></section></C.Page>) })

  // ---- "Send me my link" ----
  app.post('/login/link', async (c) => {
    if (cfg.signIn !== 'invite') throw new AppError('err_not_found', 404)
    const f = await form(c), x = c.get('x')
    await visit(c, 'ask')
    // The answer is the same for a number we know and one we don't.
    await A.ask(db, x.city, { kind: 'link', phone: f.phone, lang: x.lang })
    return go(c, '/login/sent')
  })
  app.get('/login/sent', (c) => { const x = c.get('x'), { t } = x; return c.html(<C.Page x={x} title={t('so_title')} narrow><h1>{t('so_title')}</h1><section class="panel stack wide"><p>{t('so_text')}</p><a class="btn quiet full" href="/">{t('sq_front')}</a></section></C.Page>) })

  // ---- The admin answers ----
  // Opening WhatsApp counts as sent. Until then the request stays on the list.
  app.post('/admin/asks/:id/sent', async (c) => { const phone = await A.askSent(db, me(c), id(c)); return c.redirect(waLink((await form(c)).say ?? '', phone), 303) })
  app.post('/admin/asks/:id', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, f = await form(c), done = await A.answerAsk(db, user, x.city, id(c), f.approve === '1', f.again === '1')
    if (!done) return go(c, '/admin#asks', 'saved')
    const { ask, path, venue } = done, link = `${base}${path}`, say = translator(isLang(ask.lang) ? ask.lang : 'en'), name = ask.name || ask.user_name || ask.phone, theirs = { ...x, lang: isLang(ask.lang) ? ask.lang : 'en' as const, t: say }
    c.header('cache-control', 'no-store')
    return c.html(<C.Page x={x} title={t('ak_title')} narrow admin="today"><h1>{t('ak_ready', { n: name })}</h1><section class="panel stack wide"><p>{t('ak_ready_s', { p: `\u2066${ask.phone}\u2069` })}</p><input readonly dir="ltr" aria-label={t('link')} value={link} />
      <form method="post" action={`/admin/asks/${ask.id}/sent`} target="_blank"><input type="hidden" name="say" value={venue ? say('ak_wa_venue', { v: C.venueName(theirs, venue), b: BRAND, u: link }) : say('ak_wa_link', { b: BRAND, u: link })} /><button class="btn full"><C.Icon name="chat" />{t('ak_wa')}</button></form><a class="btn quiet full" href="/admin?asks=1#asks">{t('back')}</a></section></C.Page>)
  })
}

/** What people asked for without an account, for the admin's page. */
export const AskList = ({ x, list }: { x: C.Ctx; list: A.Ask[] }) => { const { t } = x, Tel = ({ p }: { p: string }) => <a class="tel num" href={`tel:${p}`} dir="ltr">{p}</a>
  return list.length === 0 ? null : <ul class="list">{list.map((k) => <li><div class="stack tight"><h3>{k.kind === 'link' ? k.user_name || k.phone : k.kind === 'claim' ? <a href={`/venues/${k.slug}`}>{C.venueName(x, k)}</a> : <bdi>{k.venue_name}</bdi>}</h3><p class="soft small">{t(`ak_${k.kind}`)} · {C.fmtDay(k.created_at, x.lang, x.city.tz, t)}</p>
    {k.kind === 'claim' && (k.venue_phones?.length ? <p>{t('ak_ours')}: {k.venue_phones.map((p, i) => <>{i > 0 && x.comma}<Tel p={p} /></>)}</p> : <p class="wait">{t('ak_noours')}</p>)}
    {k.kind === 'add' && <p>{[C.sportName(t, k.sport), k.place].filter(Boolean).join(' · ')}</p>}{!k.approved && !!k.like?.length && <p class="wait">{t('ak_like')} {k.like.map((v, i) => <>{i > 0 && x.comma}<a href={`/venues/${v.slug}`}>{C.venueName(x, v)}</a></>)}</p>}
    {k.kind === 'link' ? <p>{k.user_id ? <><Tel p={k.phone} />{k.runs && <> · {k.runs}</>}</> : <><Tel p={k.phone} /> · {t('ak_unknown')}</>}</p> : <p>{t(k.kind === 'add' ? 'ak_theirs' : 'ak_asker')}: <bdi>{k.name}</bdi> <Tel p={k.phone} /></p>}
    {k.kind !== 'link' && k.user_id && <p class={k.checked ? 'soft' : 'wait'}>{t(k.checked ? 'ak_known' : 'ak_unproven', { n: `\u2068${k.user_name}\u2069` })}</p>}{k.kind === 'link' && k.user_id && !k.checked && <p class="soft">{t('unchecked')}</p>}
    {k.approved && <p class="wait">{t('ak_unsent')}</p>}{!k.approved && k.kind === 'claim' && k.taken_by === null && k.sent_to && <p class="wait">{t('ak_sent_to', { n: `\u2068${k.sent_to}\u2069` })}</p>}{!k.approved && k.kind === 'claim' && k.taken_by !== null && <p class="wait">{t('ak_taken_by', { n: `\u2068${k.taken_by}\u2069` })}</p>}</div>
    <div class="row">{k.approved ? <C.Post to={`/admin/asks/${k.id}`} label={t('ak_again')} cls="sm" fields={{ approve: 1, again: 1 }} /> : (k.kind === 'link' || k.taken_by === null) && <C.Post to={`/admin/asks/${k.id}`} label={t(k.kind !== 'link' ? 'ak_yes' : k.user_id ? 'ak_make' : 'ak_make_new')} cls="sm" fields={{ approve: 1 }} />}<C.Post to={`/admin/asks/${k.id}`} label={t(!k.approved && (k.user_id || k.kind !== 'link') ? 'reject' : 'ak_close')} cls="quiet sm" fields={{ approve: 0 }} /></div></li>)}</ul> }
