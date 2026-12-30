/** Every venue in a city on one live map, with the list beside it. The list alone works without scripts. */
import type { Db } from '../db.ts'
import { SPORTS, addDays, at, isDate, isSport, localDate, localMin, today, weekday } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import { openAt } from '../core/hours.ts'
import { sunsOf } from '../core/sun.ts'
import { linksOf, type Style } from '../core/links.ts'
import * as M from '../core/matches.ts'
import * as V from '../core/venues.ts'
import { DEMO_PHONES } from '../seed.ts'
import { edges } from '../tiles.ts'
import type { App, Kit } from './app.tsx'
import { Mark, Roof, SURFACE, courtColors } from './court.tsx'
import { Pics } from './pick.tsx'
import { publicCourts, type PublicCourt } from '../core/public.ts'
import * as C from './ui.tsx'
import { drawn } from '../core/drafts.ts'
import { AskBox, CallBox } from './doors.tsx'
import { LINK_ICON } from './link.tsx'
import { changing, type Changing } from './mine.ts'

const digits = (p: string | null) => p?.replace(/\D/g, '') || undefined
/** Whether one of its courts is open at this moment, also in the hours after midnight that belong to last evening. */
const running = (courts: V.Court[], min: number) => courts.some((c) => c.active && ((min >= c.open_min && min < c.close_min) || min + 1440 < c.close_min))
async function pins(db: Db, x: C.Ctx, list: V.Venue[], /** Without the players' side: with the court maps, without games. */ book = !x.players, on = today(x.city.tz), /** Bookings that are being changed, so their time is free for whoever changes them. */ without: number[] = []) {
  const { t, lang, city } = x, now = new Date(), day = on, games = Map.groupBy(book ? [] : await M.listMatches(db, city), (m) => m.slug ?? m.place_slug ?? '')
  const live = list.filter((v) => v.status === 'live'), every = await V.courtsOf(db, list.map((v) => v.id)), open = await B.openEverywhere(db, new Map(live.map((v) => [v.id, V.together((every.get(v.id) ?? []).filter((c) => c.active))])), day, city.tz, now, without)
  return list.map((v) => {
    const offered = open(v.id, 60), free = offered.flatMap(({ court, slots }) => slots.map((s) => ({ min: s.start_min, sport: court.sport, court: court.name, minor: s.price_minor, usual: s.usual_minor, price: C.money(lang, s.price_minor, v.currency), href: book ? `/b/${v.slug}?${new URLSearchParams({ sport: court.sport, date: day, start: String(s.start_min), minutes: '60' })}` : `/book?${new URLSearchParams({ venue: v.slug, court: String(court.id), date: day, start: String(s.start_min), minutes: '60' })}` }))).sort((a, b) => a.min - b.min), clock = (min: number) => C.fmtTime(at(day, min, city.tz), lang, city.tz), cash = (n: number) => C.money(lang, n, v.currency)
    // Hours that cost less than usual today, and the best of them.
    const cheap = free.filter((f) => f.usual), best = cheap.reduce<(typeof cheap)[number] | undefined>((a, b) => !a || 1 - b.minor / b.usual! > 1 - a.minor / a.usual! ? b : a, undefined)
    return {
      covers: [...new Set((every.get(v.id) ?? []).filter((c) => c.active && c.cover).map((c) => c.cover))],
      id: v.slug, name: C.venueName(x, v), also: [v.name_en, v.name_ar].filter(Boolean).join(' '), area: C.areaName(x, v.area), area2: v.area ?? '', address: v.address ?? '', sports: v.sports, kinds: v.sports.map((s) => C.sportName(t, s)), live: v.status === 'live', sample: v.is_sample, logo: v.logo ? `/logo/${v.slug}?v=${v.logo}` : undefined,
      lng: v.lng ?? undefined, lat: v.lat ?? undefined, open: v.status === 'live' ? running(every.get(v.id) ?? [], localMin(now, city.tz)) : openAt(v.hours_note, weekday(day), localMin(now, city.tz)), hours: v.hours_note ?? '', courts: v.courts_note ?? '',
      call: x.real || v.is_sample ? v.phones[0] : undefined, wa: x.real || v.is_sample ? digits(v.whatsapp) : undefined, book: x.real || v.is_sample ? v.booking_url ?? undefined : undefined, ig: v.instagram ?? undefined,
      // Google is where Directions leads already.
      links: linksOf(v).filter((l) => l.kind !== 'google').map((l) => ({ pic: LINK_ICON[l.kind], name: t(`link_${l.kind}`), url: l.url })),
      play: book ? undefined : `/games/new?${new URLSearchParams({ place: C.venueName(x, v), ...(isSport(v.sports[0]) ? { sport: v.sports[0]! } : {}) })}`,
      free: free.slice(0, 6).map((f) => ({ ...f, at: C.fmtTime(at(day, f.min, city.tz), lang, city.tz) })),
      // The next times of each sport, each time once, at its lowest price.
      next: book ? [...Map.groupBy(free, (f) => f.sport)].map(([sport, list]) => ({ sport: t(sport), times: [...Map.groupBy(list, (f) => f.min).values()].slice(0, 3).map((same) => { const f = same.reduce((a, b) => b.minor < a.minor ? b : a); return { at: C.fmtTime(at(day, f.min, city.tz), lang, city.tz), price: f.price, was: f.usual ? cash(f.usual) : undefined, href: f.href } }) })) : [],
      sale: best && { percent: Math.round(100 * (1 - best.minor / best.usual!)), at: clock(best.min), price: best.price, was: cash(best.usual!), href: best.href },
      ...(book ? { currency: v.currency, courts2: plan(x, v, every.get(v.id) ?? [], day, (n) => n === 60 ? offered : open(v.id, n)) } : {}),
      games: book ? [] : (games.get(v.slug) ?? []).filter((m) => M.free(m)).slice(0, 5).map((m) => ({ href: `/games/${m.id}`, when: `${C.fmtDay(m.starts_at, lang, m.tz, t)} ${C.fmtTime(m.starts_at, lang, m.tz)}`, what: C.matchTitle(x, m), left: M.free(m), today: localDate(m.starts_at, m.tz) === day })),
    }
  })
}

type Hours = Awaited<ReturnType<typeof B.availability>>
/** The free times of one day on every court, for each length somebody can ask for: [start, price, usual price when it is lower now]. */
function timesOf(open: (minutes: number) => Hours) {
  const all = B.LENGTHS.map((n) => [n, open(n)] as const)
  return (c: { id: number; open_min: number; close_min: number }) => {
    const court = all[0]?.[1].find((o) => o.court.id === c.id)?.court ?? c
    return { id: c.id, open: court.open_min, close: court.close_min, times: Object.fromEntries(all.map(([n, list]) => [n, (list.find((o) => o.court.id === c.id)?.slots ?? []).map((s) => [s.start_min, s.price_minor, ...(s.usual_minor ? [s.usual_minor] : [])])])) }
  }
}
/** The venue's own court map: where each court lies, its colour, and its free times today. `ties` are courts on the same ground. */
function plan(x: C.Ctx, v: V.Venue, every: V.Court[], day: string, open: (minutes: number) => Hours) {
  const hour = open(60), all = every.filter((c) => c.active), marks = V.marks(every), boxes = V.places(all), color = courtColors(all, x.mine), times = timesOf(open), cash = (n: number) => C.money(x.lang, n, v.currency), clock = (min: number) => C.fmtTime(at(day, min, v.tz), x.lang, v.tz)
  return all.map((c) => {
    const slots = (hour.find((o) => o.court.id === c.id)?.slots ?? []).map((s) => ({ min: s.start_min, at: clock(s.start_min), price: cash(s.price_minor), minor: s.price_minor, was: s.usual_minor ? cash(s.usual_minor) : undefined, href: `/b/${v.slug}?${new URLSearchParams({ sport: c.sport, court: String(c.id), date: day, start: String(s.start_min), minutes: '60' })}` }))
    const { mark } = marks.get(c.id)!
    return { name: C.courtName(x, c.sport, mark), mark, on_field: x.t(C.hasKey(`on_${c.sport}`) ? `on_${c.sport}` : c.sport), own: c.name, side: C.sideOf(x, c) || undefined, cover: c.cover ?? undefined, roof: c.cover ? x.t(c.cover) : undefined, sport: c.sport, kind: C.sportName(x.t, c.sport), color: color(c.id), ...boxes.get(c.id)!, ...times(c), ties: c.ties, slots, says: v.status !== 'live' ? '' : slots[0] ? x.t('v_from', { t: slots[0].at }) : x.t('v_full'), href: `/b/${v.slug}?${new URLSearchParams({ sport: c.sport, court: String(c.id) })}` }
  })
}

const publics = (x: C.Ctx, list: PublicCourt[]) => list.map((p) => ({ id: p.slug, name: (x.lang === 'ar' && p.name_ar) || p.name_en, also: [p.name_en, p.name_ar].filter(Boolean).join(' '), area: C.areaName(x, p.area), sports: p.sports, kinds: p.sports.map((s) => C.sportName(x.t, s)), lat: p.lat ?? undefined, lng: p.lng ?? undefined, c: SURFACE[p.sports[0]!]?.[1] ?? '#7c86a6',
  game: p.next_at ? { in: p.next_in, of: p.next_spots, needs: p.next_spots - p.next_in === 1 ? x.t('du_needs1') : x.t('du_needs', { n: p.next_spots - p.next_in }), when: `${C.fmtDay(p.next_at, x.lang, x.city.tz, x.t)}${x.comma}${C.fmtTime(p.next_at, x.lang, x.city.tz)}` } : undefined }))
/** The first day of the week in a country, 0 for Sunday: Saturday in Jordan, Sunday in Saudi Arabia, Monday in the Emirates. */
export function weekStart(country: string) {
  // Older versions of Node have it as a property, newer ones as a method.
  const l = new Intl.Locale(`en-${country}`) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } }
  return (l.getWeekInfo?.() ?? l.weekInfo ?? { firstDay: 7 }).firstDay % 7
}
/** What the scripts of a page with courts get to know. */
/** Courts nobody at the venue has confirmed are paler than the ones people book here. */
const soften = (hex: string) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * .6 + 150 * .4).toString(16).padStart(2, '0')).join('')}`
function dataOf(x: C.Ctx, venues: Awaited<ReturnType<typeof pins>>, more: { /** Public courts, which nobody can book. */ publics?: ReturnType<typeof publics>; /** Places to call: a dot on the map, and a number under it. */ calls?: { id: string; name: string; also: string; area: string; area2: string; kinds: string[]; sports: string[]; /** By the hours public information gives, and null where there are none. */ open: boolean | null; lng?: number; lat?: number; covers: string[]; /** Its courts as public information tells them. */ draft?: { x: number; y: number; w: number; h: number; sport: string; c: string }[] }[]; map: number[] | undefined | false; sport: string; book: boolean; style?: string; from?: string; change?: object; sky?: [number, number][] }, day = today(x.city.tz)) {
  const { t } = x
  const words = Object.fromEntries(['ln_find', 'v_call', 'whatsapp', 'v_way', 'v_play', 'v_more', 'v_book', 'v_free', 'v_games', 'v_open', 'v_shut', 'v_lost', 'v_find', 'v_away_s', 'v_unknown', 'v_close', 'book_here', 'by_phone', 'sample', 'v_online', 'v_none_free', 'v_off', 'v_full', 'book_court', 'v_sale', 'v_sale_s', 'v_from', 'v_where', 'v_mine', 'du_public', 'du_public1', 'du_nofee'].map((k) => [k, t(k, { p: '{p}', w: '{w}', t: '{t}' })]))
  return { city: x.city.slug, lang: x.lang, words, ...more, today: more.book ? { date: day, days: Math.round((Date.parse(addDays(today(x.city.tz), B.MAX_DAYS)) - Date.parse(day)) / 864e5), min: Math.round((+new Date() - +at(day, 0, x.city.tz)) / 6e4), says: C.fmtDay(day, x.lang, x.city.tz), week: weekStart(x.city.country) } : undefined, colors: Object.fromEntries(Object.entries(SURFACE).map(([k, [, inner]]) => [k, inner])), venues }
}
/** The island of one venue, for its booking page. */
export async function islandOf(db: Db, x0: C.Ctx, v: V.Venue, { of, page, ...more }: { style: string; from: string; /** A booking that is being changed here, and its own page. */ of?: Changing; page?: string }) {
  const x = { ...x0, city: x0.cities.find((k) => k.id === v.city_id) ?? x0.city }, T = today(v.tz), eve = addDays(T, -1)
  // At half past midnight last evening is still going on, so the page begins there while something is left of it.
  const without = of?.all.map((b) => b.id) ?? [], change = of && { ...of, all: undefined, to: page, n: of.all.length, items_l: x.t('sh_items'), says: C.bookedText(x, of.all, V.marks(await V.courts(db, v.id, true))) }
  const day = localMin(new Date(), v.tz) < 300 && (await B.availability(db, v, eve, 60)).some((k) => k.slots.length) ? eve : T
  return asJson(dataOf(x, await pins(db, x, [v], true, day, without), { map: false, sport: '', book: true, ...more, ...(change ? { change } : {}), sky: sunsOf(day, B.MAX_DAYS + 1, v.tz, v.lat, v.lng) }, day))
}
const asJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

/** Where the map comes from, which its makers ask us to say. */
export const Credit = ({ t }: { t: C.Ctx['t'] }) => <details class="credit"><summary aria-label={t('v_credit')} title={t('v_credit')}>i</summary><p><a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">© OpenStreetMap</a>, <a href="https://overturemaps.org" rel="noopener" target="_blank">Overture Maps</a></p></details>
/** In the demo the venues to book are the ones Huda runs. */
const hersOnly = async (db: Db, x: C.Ctx) => x.note === 'demo' && new Set((await db.all<{ id: number }>(`select s.venue_id id from venue_staff s join users u on u.id=s.user_id where u.phone=$1`, [DEMO_PHONES.venue])).map((r) => r.id))
/** The same places as on the map for booking, with no more than the front page needs: the venues to book, and where the others and the public courts are. */
export async function placesOf(db: Db, x: C.Ctx) {
  const [found, hers, listed, grounds] = await Promise.all([V.listVenues(db, { city: x.city.id }), hersOnly(db, x), V.callVenues(db, { city: x.city.id }), x.duels ? publicCourts(db, x.city.id) : []]), twice = new Set(grounds.map((p) => p.venue_slug))
  return { book: found.filter((v) => hers ? hers.has(v.id) : v.status === 'live'), call: listed.filter((v) => !twice.has(v.slug)).map((v) => ({ lng: v.draft?.at?.lng ?? v.lng, lat: v.draft?.at?.lat ?? v.lat })), open: grounds.map(({ lng, lat }) => ({ lng, lat })) }
}

/** The list and the map's data, ready to send. */
async function draw(db: Db, x: C.Ctx, sport: string | undefined, q: { q?: string; bookable?: string }, style: Style = 'night') {
  const { t } = x, book = !x.players
  // For booking, all sports are on the page, so another one can be chosen without a new page. In the demo the venues are the ones Huda runs, also while one is off.
  const found = await V.listVenues(db, { city: x.city.id, sport: book ? undefined : sport, q: q.q, bookable: !!q.bookable }), hers = book && await hersOnly(db, x)
  const all = await pins(db, x, hers ? found.filter((v) => hers.has(v.id)) : book ? found.filter((v) => v.status === 'live') : found), listed = book && !q.bookable ? await V.callVenues(db, { city: x.city.id, q: q.q }) : []
  const grounds = x.duels ? await publicCourts(db, x.city.id) : [], twice = new Set(grounds.map((p) => p.venue_slug)), phone = listed.filter((v) => !twice.has(v.slug))
  const spot = all.find((v) => v.lat !== undefined), calls = phone.map((v) => ({ id: v.slug, name: C.venueName(x, v), also: [v.name_en, v.name_ar].filter(Boolean).join(' '), area: C.areaName(x, v.area), area2: v.area ?? '', kinds: v.sports.map((s) => C.sportName(t, s)), sports: v.sports, open: openAt(v.hours_note, weekday(today(x.city.tz)), localMin(new Date(), x.city.tz)), lng: v.draft?.at?.lng ?? v.lng ?? undefined, lat: v.draft?.at?.lat ?? v.lat ?? undefined, covers: v.draft?.covers ?? [], ...(v.draft?.courts.length ? { draft: drawn(v.draft).map((b) => ({ ...b, c: soften(SURFACE[b.sport]?.[1] ?? '#7c86a6') })) } : {}) }))
  const data = dataOf(x, all, { publics: x.duels ? publics(x, grounds) : undefined, calls: book ? calls : undefined, map: edges(x.city.slug), sport: sport ?? '', book, ...(style === 'pro' ? { style, sky: sunsOf(today(x.city.tz), B.MAX_DAYS + 1, x.city.tz, spot?.lat, spot?.lng) } : {}) }), out = (v: { sports: string[] }) => book && !!sport && !v.sports.includes(sport)
  // Every place has the same line: a picture, its name, what is played there and where. Only the end differs: book here, or call.
  const about = (v: { kinds: string[]; area: string }) => [v.kinds.slice(0, 3).join(x.comma), v.area].filter(Boolean).join(' · ')
  const rows = book ? <>{all.map((v) => <li data-id={v.id} hidden={out(v)}><a href={`/b/${v.id}${sport ? `?sport=${sport}` : ''}`}><i class="vlogo" aria-hidden="true">{v.logo ? <img src={v.logo} alt="" /> : <Mark sport={v.sports[0] ?? ''} />}</i><span><b><bdi>{v.name}</bdi></b><small>{about(v)}{v.sale && <>{' · '}<b class="onsale">{t('v_sale')}</b></>}{!v.live && <b class="wait">{' · '}{t('v_off')}</b>}</small></span><em class="num"></em>{v.live && <strong class="how">{t('v_book')}</strong>}</a></li>)}</> : <>{all.map((v) => <li data-id={v.id}><a href={`/venues/${v.id}`}><i style={`--c:${SURFACE[v.sports[0]!]?.[1] ?? '#4552b8'}`}></i><span><b>{v.name}</b><small>{[v.kinds.slice(0, 3).join(x.comma), v.area].filter(Boolean).join(' · ')}</small><small class="vtags">{v.live && <span class="tag spot">{t('book_here')}</span>}{v.games.length > 0 && <span class="tag ranked">{t('v_games')}: {v.games.length}</span>}{v.open && <span class="tag ok">{t('v_open')}</span>}{v.lat === undefined && <span class="tag">{t('v_lost_tag')}</span>}{v.sample && <span class="tag">{t('sample')}</span>}</small></span><em class="num"></em></a></li>)}</>
  // The places to call open under their name, with the number. A press on their dot shows the same on the map.
  const lines = <>{phone.map((v, i) => <li data-id={v.slug} hidden={out(v)}><details name="call"><summary><i class="vlogo" aria-hidden="true"><Mark sport={v.sports[0] ?? ''} /></i><span><b><bdi>{calls[i]!.name}</bdi></b><small>{about(calls[i]!)}</small></span><em class="num"></em><strong class="how"><C.Icon name="phone" /></strong></summary><CallBox x={x} v={v} /></details></li>)}</>
  const on = [...all, ...calls].filter((v) => !out(v))
  return { n: on.length, phone: calls.filter((v) => !out(v)).length, sports: new Set([...all, ...calls].flatMap((v) => v.sports)), rows: String(await rows), lines: String(await lines), json: asJson(data) }
}

export function registerVenues(app: App, { db, cfg }: Kit) {
  // Another day of one venue, for the day line under its island.
  app.get('/venues/:slug/times', async (c) => {
    const v = await V.getVenue(db, c.req.param('slug')), date = c.req.query('date') ?? ''
    if (v.status !== 'live' || !isDate(date)) return c.notFound()
    const courts = await V.courts(db, v.id), of = (await changing(db, c, c.req.query('change'), v, c.get('user')))?.change, open = await B.openEverywhere(db, new Map([[v.id, courts]]), date, v.tz, new Date(), of?.all.map((b) => b.id))
    return c.json({ courts: courts.map(timesOf((n) => open(v.id, n))) }, 200, { 'cache-control': 'no-store' })
  })
  // Free times and open games are the same for everybody, so a crowd shares one answer. Booking always checks again.
  const kept = new Map<string, { at: number; data: ReturnType<typeof draw> }>()
  const recent = (key: string, make: () => ReturnType<typeof draw>) => {
    const old = kept.get(key)
    if (old && Date.now() - old.at < 5_000) return old.data
    const data = make()
    kept.set(key, { at: Date.now(), data })
    data.catch(() => kept.delete(key))
    return data
  }
  app.get('/venues', async (c) => {
    const x = c.get('x'), { t } = x, book = !x.players, q = c.req.query(), sport = isSport(q.sport) ? q.sport : undefined
    // Whoever books sees the professional map. The gamey one is kept for later, and only an admin can look at it, with ?style=night.
    const style: Style = !book ? 'night' : x.user?.is_admin && q.style === 'night' ? 'night' : 'pro', pro = style === 'pro'
    const make = () => draw(db, x, sport, q, style), city = await (q.q || q.bookable ? make() : recent(`${x.city.id} ${x.lang} ${sport ?? ''} ${book} ${style}`, make))
    const name = C.venueName(x, x.city), head = !book ? t('venues_title', { c: name }) : sport ? t('dc_sport', { s: t(sport), c: name }) : t('dc_title', { c: name }), title = book && !sport ? t('v_where') : head
    if (!q.q && !q.bookable && (!sport || (book && city.n))) c.set('found', true)
    return c.html(<C.Page x={x} title={head} desc={book ? sport ? t('dc_desc_s', { s: t(sport === 'soccer' ? 'dc_soccer' : sport), c: name }) : t('dc_desc', { c: name }) : undefined} image={book ? `${cfg.baseUrl}/share-${x.lang}.png` : undefined} nav="venues" night={book && !pro} lean={pro} seo={{ url: `${cfg.baseUrl}/venues${sport ? `?sport=${sport}` : ''}` }} wide={<main class={`atlas ${book ? `booking ${style}` : ''}`} data-atlas>
      <div class="map" id="map" role="region" aria-label={t('v_map')}></div><p class="mapwait js" hidden>{t('spot_wait')}</p>
      <section class="sheet" data-sheet={book ? 'peek' : 'half'}><button class="grab" type="button" aria-label={t('v_grab')}></button>
        <div class="find"><h1 data-where={book && sport ? t('v_where') : undefined}>{title}</h1><form method="get" role="search" class="seek-v">{sport && <input type="hidden" name="sport" value={sport} />}<input type="search" name="q" value={q.q ?? ''} placeholder={t('v_search')} aria-label={t('search')} autocomplete="off" /><noscript><button class="btn">{t('search_btn')}</button></noscript></form>
          {book ? <div class="oneline"><select data-kind aria-label={t('sport')}><option value="">{t('sport')}</option>{SPORTS.filter((s) => city.sports.has(s)).map((s) => <option value={s} selected={s === sport}>{t(s)}</option>)}</select>
            <Pics of={SPORTS.filter((s) => city.sports.has(s)).map((s) => [s, <Mark sport={s} />])} /><span class="covers js" role="group" aria-label={t('ct_cover')} data-cover hidden>{V.COVERS.map((k) => <button type="button" data-v={k} aria-pressed="false"><Roof kind={k} />{t(k)}</button>)}</span></div> : <>
          <nav class="chips" aria-label={t('sport')} data-sports><a href="/venues" data-v="" aria-current={!sport ? 'true' : undefined}>{t('all_sports')}</a>{SPORTS.filter((s) => city.sports.has(s)).map((s) => <a href={`/venues?sport=${s}`} data-v={s} aria-current={s === sport ? 'true' : undefined}><i style={`background:${SURFACE[s]![1]}`}></i>{t(s)}</a>)}</nav>
          <div class="chips js" data-only hidden><button type="button" data-v="near" aria-pressed="false">{t('v_near')}</button><button type="button" data-v="open" aria-pressed="false">{t('v_open')}</button><button type="button" data-v="games" aria-pressed="false">{t('v_games')}</button><button type="button" data-v="live" aria-pressed="false">{t('book_here')}</button></div></>}
          <div class="found"><p class="soft small" data-count aria-live="polite" data-one={t('venues_one')} data-n={t('venues_count', { n: '#' })} data-view={t('v_inview', { n: '#' })}>{city.n === 1 ? t('venues_one') : city.n ? t('venues_count', { n: city.n }) : t('venues_none')}</p><button type="button" class="linkish small" data-clear hidden aria-label={t('v_all')}>{book ? <C.Icon name="close" /> : t('v_all')}</button>{book && <div class="chips js" data-only hidden>{([['near', 'near', 'v_near'], ['open', 'clock', 'v_open_s'], ['sale', 'percent', 'v_sale_f']] as const).map(([k, pic, name]) => <button type="button" data-v={k} aria-pressed="false"><C.Icon name={pic} />{t(name)}</button>)}</div>}</div></div>
        {book && <h2 class="vpart">{t('book_here')}</h2>}<ul class="vlist" data-list dangerouslySetInnerHTML={{ __html: city.rows }}></ul>
        {book && <section class="vcalls" data-callers hidden={!city.phone}><h2 class="vpart">{t('dc_call')}</h2>{book && <p class="soft small" data-hours hidden>{t('v_open_note')}</p>}<ul class="vlist" data-calls dangerouslySetInnerHTML={{ __html: city.lines }}></ul></section>}
        <article class="vcard" data-card hidden></article>
        {book && <p class="sheetend"><a href="/feedback">{t('fb_link')}</a><a href="/for-venues">{t('fv_short')}</a><a href="/privacy">{t('privacy')}</a></p>}
      </section>
      {book && <AskBox x={x} />}
      <Credit t={t} />
      <script type="application/json" id="venues-data" dangerouslySetInnerHTML={{ __html: city.json }}></script>
      <link rel="stylesheet" href="/map/maplibre-gl.css" /><link rel="stylesheet" href="/ask.css" />{['/map/maplibre-gl.mjs', '/city.js', '/venue-kit.js'].map((f) => <link rel="modulepreload" href={f} />)}{book && <><link rel="modulepreload" href="/day.js" /><link rel="stylesheet" href="/island.css" /><link rel="stylesheet" href="/day.css" /><link rel="stylesheet" href="/link.css" /><link rel="modulepreload" href="/island.js" /></>}<script type="module" src="/map.js"></script>
    </main>} />)
  })
}
