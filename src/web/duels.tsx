/** Public courts, and the games people post on them: join by pressing an empty place, count the score, and say who played well. */
import type { Child } from 'hono/jsx'
import { AppError, DEFAULT_SPOTS, SPORTS, addDays, at as when, isDate, isSport, localMin, parseTime, today, weekday } from '../core/base.ts'
import * as D from '../core/duels.ts'
import * as M from '../core/matches.ts'
import * as P from '../core/play.ts'
import * as G from '../core/public.ts'
import * as U from '../core/users.ts'
import { ahead, count, parse, rulesOf, stake } from '../../public/score.js'
import type { App, Ctx, Kit } from './app.tsx'
import { Lines, Mark, SURFACE, places } from './court.tsx'
import { dayNames } from './i18n.ts'
import * as C from './ui.tsx'

/** How many usually play each sport on an open court, the usual number first in the middle. */
const SIZES: Record<string, number[]> = { soccer: [10, 12, 14, 22], basketball: [2, 4, 6, 10], volleyball: [4, 8, 12], padel: [4], tennis: [2, 4], pickleball: [2, 4], badminton: [2, 4], squash: [2], rugby: [10, 14], cricket: [12, 22] }
const USUAL: Record<string, number> = { soccer: 12, basketball: 6, volleyball: 8 }
const name = (x: C.Ctx, p: { name_en: string | null; name_ar: string | null }) => (x.lang === 'ar' && p.name_ar) || p.name_en || ''
/** Where a game is, for any game: a public court, a venue or an area. */
const placeName = (x: C.Ctx, m: M.Match) => m.public_id ? name(x, { name_en: m.public_en, name_ar: m.public_ar }) : m.slug || m.place_slug ? C.venueName(x, { name_en: m.venue_en ?? m.place_en, name_ar: m.venue_ar ?? m.place_ar }) : C.areaName(x, m.area)
const whenOf = (x: C.Ctx, m: M.Match) => { const at = m.planned_at ?? m.starts_at; return `${C.fmtDay(at, x.lang, m.tz, x.t)}${x.comma}${C.fmtTime(at, x.lang, m.tz)}` }
const needs = (x: C.Ctx, n: number) => n === 0 ? x.t('du_full') : n === 1 ? x.t('du_needs1') : x.t('du_needs', { n })

// ---- The court, with the people on it ----
interface Pawn { name: string; side?: P.Side | null; me?: boolean }
const Tree = ({ at }: { at: [number, number, number] }) => <i class="sc-tree" style={`left:${at[0]}%;top:${at[1]}%;--k:${at[2]}`}><svg viewBox="0 0 40 60"><path d="M18 34h4v25h-4z" fill="#6d5a45" /><circle cx="20" cy="22" r="17" fill="#4c7d54" /><circle cx="13" cy="27" r="11" fill="#437049" /><circle cx="25" cy="16" r="9" fill="#5b8f62" /></svg></i>
const Lamp = ({ at }: { at: [number, number] }) => <i class="sc-lamp" style={`left:${at[0]}%;top:${at[1]}%`}><svg viewBox="0 0 24 90"><path d="M11 12h2v78h-2z" fill="#8a8a8a" /><rect x="3" y="4" width="18" height="9" rx="2" fill="#5d5d5d" /><rect x="5" y="10" width="14" height="3" fill="#fff3bf" /></svg></i>
/** An open court with trees around it and no walls, so nobody takes it for one that can be booked. People run in from the side, and an empty place is what you press. */
export const Scene = ({ x, sport, total, pawns = [], join, lights, small }: { x: C.Ctx; sport: string; total: number; pawns?: Pawn[]; /** What an empty place does: the form it sends, or where it leads. */ join?: { form?: string; href?: string }; lights?: boolean | null; small?: boolean }) => {
  const [ground, inner] = SURFACE[sport] ?? SURFACE.soccer!, spots = places(total), sided = pawns.length > 0 && pawns.every((p) => p.side), taken = new Map<number, Pawn>()
  // Places take turns between the two halves, so each side fills its own.
  if (sided) for (const s of ['a', 'b'] as const) pawns.filter((p) => p.side === s).forEach((p, i) => taken.set(i * 2 + (s === 'b' ? 1 : 0), p)); else pawns.forEach((p, i) => taken.set(i, p))
  return <div class={`sc${small ? ' small' : ''}${total > 14 ? ' many' : ''}`} dir="ltr" role="group" aria-label={x.t('du_players')}><div class="sc-floor"><div class="sc-grass"></div>
    <svg class="sc-court" viewBox="0 0 240 120" aria-hidden="true"><rect width="240" height="120" rx="3" fill={ground} /><rect x="12" y="12" width="216" height="96" fill={inner} /><g fill="none" stroke="#fff" stroke-width="1.5" stroke-opacity=".9"><Lines sport={sport} /></g></svg>
    <div aria-hidden="true">{([[-7, 4, 1.1], [16, -13, .9], [47, -16, 1], [81, -14, .85], [107, 8, 1.15], [-16, 58, 1]] as [number, number, number][]).map((at) => <Tree at={at} />)}{lights && <><Lamp at={[1, -3]} /><Lamp at={[99, -3]} /></>}</div>
    {spots.map(([px, py], i) => { const p = taken.get(i), at = `left:${(px / 2.4).toFixed(1)}%;top:${(py / 1.2).toFixed(1)}%;--i:${i};--z:${Math.round(py)}`
      if (p) return <span class={`pw ${p.side ?? ''}${p.me ? ' me' : ''}`} style={at}><span><b aria-hidden="true">{[...p.name][0]?.toUpperCase()}</b>{(p.me || total <= 6) && <small dir="auto">{p.me ? x.t('du_you') : p.name.split(' ')[0]}</small>}<span class="sr">{p.name}</span></span></span>
      const says = <span aria-hidden="true">+</span>
      return join?.form ? <button class="pw free" form={join.form} style={at} aria-label={x.t('du_empty')}>{says}</button> : join?.href ? <a class="pw free" href={join.href} style={at} aria-label={x.t('du_empty')}>{says}</a> : <span class="pw gap" style={at}></span> })}
  </div></div>
}
const pawnsOf = (x: C.Ctx, m: M.Match, list: { name: string; id: number; side: P.Side | null }[], me?: number): Pawn[] => [...list.map((p) => ({ name: p.name, side: p.side, me: p.id === me })), ...(list.every((p) => p.side) && list.length ? [] : Array.from({ length: m.guests }, () => ({ name: x.t('du_friend') })))]
/** Up to two on a side are known by their first names. A bigger side goes by its colour, and says so when it is yours. */
const sideNames = (x: C.Ctx, list: { name: string; id: number; side: P.Side | null }[], k: P.Side, guests: number, me?: number): Child => {
  const on = list.filter((p) => p.side === k), mine = me !== undefined && on.some((p) => p.id === me)
  if (!guests && list.length <= 4 && on.length) return on.map((p) => <span dir="auto">{p.id === me ? x.t('du_you') : p.name.split(' ')[0]}</span>)
  return <span>{x.t(`du_${k}`)}{mine && <> <span class="soft">({x.t('du_you')})</span></>}</span>
}
/** A pawn for each name of a game in a list. */
const crowd = (x: C.Ctx, m: M.Match): Pawn[] => [...(m.names ?? []).map((n, i) => ({ name: n, side: m.sides?.[i] })), ...(m.sides?.length && m.sides.every(Boolean) ? [] : Array.from({ length: m.guests }, () => ({ name: x.t('du_friend') })))]

const Css = () => <link rel="stylesheet" href="/duels.css" />
/** One game as a line: when, where, and how full it is. */
const Line = ({ x, m, where, tag }: { x: C.Ctx; m: M.Match; where?: boolean; tag?: Child }) => { const inn = m.joined + m.guests, n = M.free(m)
  return <li><a class="gl" href={`/duels/${m.id}`}><Mark sport={m.sport} /><span><b>{x.t(m.sport)}{x.comma}{whenOf(x, m)}</b>{m.is_sample && <span>{x.t('sample')}</span>}{where && <span dir="auto">{placeName(x, m)}</span>}<span class="gl-fill" role="img" aria-label={x.t('du_in', { n: inn, m: m.spots })}>{Array.from({ length: m.spots }, (_, i) => <i class={i < inn ? 'on' : ''}></i>)}</span></span><span class="gl-end">{tag ?? <strong>{needs(x, n)}</strong>}</span></a></li> }

export function registerDuels(app: App, { db, cfg, me, id, form, go }: Kit) {
  const on = !!cfg.duels
  /** All of this is out of sight where it is not switched on. */
  app.use('/duels/*', async (_, next) => { if (!on) throw new AppError('err_not_found', 404); await next() })
  app.use('/public/*', async (_, next) => { if (!on) throw new AppError('err_not_found', 404); await next() })
  app.use('/score', async (_, next) => { if (!on) throw new AppError('err_not_found', 404); await next() })

  app.get('/duels', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user'), sport = isSport(c.req.query('sport')) ? c.req.query('sport') : undefined
    const every = await G.publicCourts(db, x.city.id), courts = every.filter((p) => !sport || p.sports.includes(sport)), all = (await M.listMatches(db, x.city, { sport, kind: 'players' })).filter((m) => m.public_id && M.free(m) > 0 && (m.who === 'anyone' || (m.who === 'women') === (user?.gender === 'woman'))), own = user ? await D.mine(db, user) : [], mine = await Promise.all(own.map(async (k) => ({ ...k, m: (await M.getMatch(db, k.id, user)).match })))
    const has = new Set([...every.flatMap((p) => p.sports)])
    return c.html(<C.Page x={x} title={t('du_find')} desc={t('du_find_s')} nav="duels"><Css />
      <div class="stack tight"><h1>{t('du_find')}</h1><p class="soft">{t('du_find_s')}</p></div>
      <p class="row"><a class="btn quiet" href="/score">{t('du_counter')}</a></p>
      {mine.length > 0 && <section class="stack"><h2>{t('du_yours')}</h2><ul class="gls panel">{mine.map((k) => <Line x={x} m={k.m} where tag={<strong class={k.needs === 'soon' ? 'calm' : ''}>{t(`du_${k.needs}`)}</strong>} />)}</ul></section>}
      <nav class="chips" aria-label={t('sport')}><a href="/duels" aria-current={!sport ? 'true' : undefined}>{t('all_sports')}</a>{SPORTS.filter((s) => has.has(s)).map((s) => <a href={`/duels?sport=${s}`} aria-current={s === sport ? 'true' : undefined}>{t(s)}</a>)}</nav>
      <section class="stack"><h2>{t('du_games')}</h2>{all.length ? <ul class="gls panel">{all.map((m) => <Line x={x} m={m} where />)}</ul> : <p class="soft">{t('du_none')}</p>}</section>
      <section class="stack"><h2>{t('du_public')}</h2><p class="soft">{t('du_free_all')}</p><ul class="gls panel">{courts.map((p) => <li><a class="gl" href={`/public/${p.slug}`}><Mark sport={sport ?? p.sports[0]!} /><span><b dir="auto">{name(x, p)}</b><span>{[p.sports.map((s) => t(s)).join(x.comma), C.areaName(x, p.area)].filter(Boolean).join(' · ')}</span></span><span class="gl-end">{p.games > 0 && <strong>{needs(x, p.next_spots - p.next_in)}</strong>}</span></a></li>)}</ul></section>
    </C.Page>)
  })

  // ---- One public court ----
  const Tags = ({ x, p }: { x: C.Ctx; p: G.PublicCourt }) => <p class="row"><span class="tag pub">{x.t('du_public1')}</span>{p.facts.free && <span class="tag">{x.t('p_free')}</span>}{p.lights !== null && <span class="tag">{x.t(p.lights ? 'du_lights' : 'du_dark')}</span>}{p.courts > 1 && <span class="tag">{x.t('du_courts', { n: p.courts })}</span>}</p>
  const Rules = ({ x, p }: { x: C.Ctx; p: G.PublicCourt }) => {
    const { t } = x, { hours: h, book, families } = p.facts, clock = (min: number) => C.fmtTime(when('2026-06-01', min % 1440, x.city.tz), x.lang, x.city.tz)
    return <><p class={p.open === 'yes' ? undefined : 'note'}>{t(`du_open_${p.open}`)}{book && <> <a href={book.url} rel="noopener" target="_blank">{t('du_city')}</a>{x.comma}<a href={`tel:${book.phone}`} dir="ltr">{book.phone}</a></>}</p>
      {families && <p class="note">{t(`du_fam_${families}`)}</p>}
      {families !== 'always' && <p>{t('du_free')}</p>}
      {h && <p class="soft">{t('du_hours', { a: clock(h.from), b: clock(h.to) })}{h.winter !== undefined && ` ${t('du_winter', { b: clock(h.winter) })}`}{h.off !== undefined && ` ${t('du_closed', { d: dayNames(x.lang, 'long')[h.off]! })}`}{h.as_of && ` ${t('du_as_of', { d: new Date(h.as_of).toLocaleDateString(x.lang === 'ar' ? 'ar-JO-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) })}`}</p>}</>
  }
  const way = (p: G.PublicCourt) => p.lat !== null && p.lng !== null ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name_en)}`
  app.get('/public/:slug', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user'), p = await G.publicCourt(db, c.req.param('slug')), q = c.req.query()
    const games = (await M.listMatches(db, { ...x.city, id: p.city_id })).filter((m) => m.public_id === p.id), next = games.find((m) => M.free(m) > 0) ?? games[0], sport = isSport(q.sport) && p.sports.includes(q.sport) ? q.sport : next?.sport ?? p.sports[0]!
    // A place for families only is no place to meet strangers.
    const may = p.facts.families !== 'always'
    const scene = next ? <Scene x={x} sport={next.sport} total={next.spots} pawns={crowd(x, next)} join={{ href: `/duels/${next.id}` }} lights={p.lights} /> : <Scene x={x} sport={sport} total={USUAL[sport] ?? DEFAULT_SPOTS[sport as 'padel']} join={may ? { href: `/public/${p.slug}#new` } : undefined} lights={p.lights} />
    const list = games.length > 0 && <section class="stack"><h2>{t('du_here')}</h2><ul class="gls">{games.map((m) => <Line x={x} m={m} />)}</ul></section>
    // The same court in the small window of the map.
    if (q.card) return c.html(<article class="pubcard" aria-label={name(x, p)}>{scene}<div class="stack"><div class="stack tight"><h2 dir="auto">{name(x, p)}</h2><p class="soft">{[p.sports.map((s) => t(s)).join(x.comma), C.areaName(x, p.area)].filter(Boolean).join(' · ')}</p></div><Tags x={x} p={p} /><Rules x={x} p={p} />{list}<div class="row">{may && <a class={games.length ? 'btn quiet' : 'btn'} href={`/public/${p.slug}#new`}>{t('du_start')}</a>}<a class="btn quiet" href={way(p)} rel="noopener" target="_blank">{t('du_way')}</a></div></div></article>)
    const T = today(x.city.tz), min = localMin(new Date(), x.city.tz), late = min > 1260, first = late ? addDays(T, 1) : T, clock = late ? '18:00' : `${String(Math.max(17, Math.ceil(min / 60) + 1) % 24).padStart(2, '0')}:00`, sizes = SIZES[sport] ?? [DEFAULT_SPOTS[sport as 'padel']], usual = USUAL[sport] ?? DEFAULT_SPOTS[sport as 'padel']
    const mine = user && (await U.levels(db, user.id)).find((l) => l.sport === sport), days = Array.from({ length: 7 }, (_, i) => addDays(T, i))
    return c.html(<C.Page x={x} title={name(x, p)} desc={t('du_free')} nav="duels"><Css />
      <div class="two duo"><div class="stack wide">{scene}<div class="stack tight"><h1 dir="auto">{name(x, p)}</h1><p class="soft">{[p.sports.map((s) => t(s)).join(x.comma), C.areaName(x, p.area)].filter(Boolean).join(' · ')}</p></div><Tags x={x} p={p} /><Rules x={x} p={p} /><p class="row"><a class="btn quiet" href={way(p)} rel="noopener" target="_blank">{t('du_way')}</a><a class="btn quiet" href={`/venues#public=${p.slug}`}>{t('du_map')}</a><a class="btn quiet" href="/score">{t('du_counter')}</a></p></div>
      <div class="stack wide">{list}
        {may && <section class="panel stack" id="new"><div class="stack tight"><h2>{t('du_start')}</h2><p class="soft">{t('du_start_s')}</p></div>
          {p.sports.length > 1 && <nav class="chips" aria-label={t('sport')}>{p.sports.map((s) => <a href={`/public/${p.slug}?sport=${s}#new`} aria-current={s === sport ? 'true' : undefined}>{t(s)}</a>)}</nav>}
          <form class="f" method="post" action={`/public/${p.slug}/games`}><input type="hidden" name="sport" value={sport} />
            <fieldset><legend>{t('du_when')}</legend><div class="pick dy7">{days.map((d, i) => <label><input type="radio" name="date" value={d} checked={d === (days.includes(q.date ?? '') ? q.date : first)} /><span>{i === 0 ? t('today') : i === 1 ? t('tomorrow') : dayNames(x.lang)[weekday(d)]}</span></label>)}</div></fieldset>
            <C.TimeInput x={x} value={/^\d\d:\d\d$/.test(q.time ?? '') ? q.time! : clock} />
            {sizes.length > 1 ? <C.Radios legend={t('du_many')} name="spots" value={String(sizes.find((n) => String(n) === q.spots) ?? (sizes.includes(usual) ? usual : sizes[0]))} options={sizes.map((n) => [String(n), String(n)])} /> : <input type="hidden" name="spots" value={sizes[0]} />}
            <C.Radios legend={t('du_with')} name="already" value={/^[1-68]$/.test(q.already ?? '') ? q.already! : '1'} options={[1, 2, 3, 4, 5, 6, 8].filter((n) => n < Math.max(...sizes)).map((n) => [String(n), n === 1 ? t('du_me') : String(n)])} />
            {user?.gender && <C.Radios legend={t('who')} name="who" value="anyone" options={[['anyone', t('anyone')], user.gender === 'woman' ? ['women', t('women')] : ['men', t('men')]]} />}
            {!mine && user && <Level x={x} sport={sport} />}{user && !user.name && <NewName t={t} />}
            <button class="btn go full">{t('du_post')}</button>{!user && <p class="soft">{t('du_then')}</p>}</form></section>}</div></div>
    </C.Page>)
  })
  const Level = ({ x, sport }: { x: C.Ctx; sport: string }) => <fieldset><legend>{x.t('du_how_good', { s: x.t(sport) })}</legend><div class="pick lvls">{[1, 2, 3, 4, 5].map((n) => <label><input type="radio" name="level" value={n} required /><span>{x.t(`lvl${n}`)}</span></label>)}</div></fieldset>
  /** Somebody new gives their name on the same page as everything else, instead of on a page of its own. */
  const NewName = ({ t }: { t: C.Ctx['t'] }) => <><label>{t('name')}<input name="name" autocomplete="name" minlength={2} maxlength={60} required /></label><label class="check"><input type="checkbox" name="agree" value="1" required /><span>{t('agree')} <a href="/privacy" target="_blank">{t('privacy_read')}</a></span></label></>
  const named = async (c: Ctx, f: Record<string, string>) => { const user = me(c); if (user.name) return user; await U.saveProfile(db, user, { name: f.name ?? '', agree: f.agree, lang: c.get('lang') }); return (await U.userById(db, user.id))! }
  app.post('/public/:slug/games', async (c) => {
    const f = await form(c)
    // What they chose waits for them on the other side of signing in.
    if (!c.get('user')) return c.redirect(`/login?next=${encodeURIComponent(`/public/${c.req.param('slug')}?${new URLSearchParams(['sport', 'date', 'time', 'spots', 'already'].flatMap((k) => f[k] ? [[k, f[k]!]] : []))}#new`)}`, 303)
    const user = await named(c, f), x = c.get('x'), p = await G.publicCourt(db, c.req.param('slug')), city = x.cities.find((k) => k.id === p.city_id) ?? x.city
    if (p.facts.families === 'always') throw new AppError('du_fam_always', 403)
    if (f.level && isSport(f.sport)) await U.setLevel(db, user.id, f.sport, f.level)
    const g = await D.createDuel(db, user, city, { public: p.slug, sport: f.sport, date: isDate(f.date) ? f.date : '', start_min: parseTime(f.time ?? ''), spots: f.spots, guests: Math.max(0, (Number(f.already) || 1) - 1), who: f.who })
    return go(c, `/duels/${g}`)
  })

  // ---- One game ----
  /** Changes whenever the page has something new to show, apart from the score, which is drawn in place. */
  const keyOf = (m: M.Match, r: P.Result | undefined, l: D.Live | undefined, now = Date.now()) => [m.status, m.joined, m.guests, +m.starts_at, l ? 'on' : +m.starts_at - now < D.EARLY * 60_000 ? 'near' : 'far', l?.keeper_id ?? '', r?.status ?? '', r?.score ?? ''].join('/')
  app.get('/duels/:id{[0-9]+}', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user'), { match: m, players, me: mine, isHost } = await M.getMatch(db, id(c), user)
    if (m.kind !== 'players') throw new AppError('err_not_found', 404)
    const [r, l] = await Promise.all([P.getResult(db, m.id), D.live(db, m.id)]), off = m.status === 'cancelled', inGame = players.filter((p) => p.state === 'in'), n = M.free(m), started = m.starts_at <= new Date(), near = +m.starts_at - Date.now() < D.EARLY * 60_000, sided = inGame.length > 1 && inGame.every((p) => p.side), here = mine?.state === 'in'
    const open = !off && !started && !l, canJoin = open && !mine && n > 0, title = `${t(m.sport)}${x.comma}${whenOf(x, m)}`, link = `${cfg.baseUrl}/duels/${m.id}`, level = user && (await U.levels(db, user.id)).find((k) => k.sport === m.sport)
    const pub = m.public_slug ? await G.publicCourt(db, m.public_slug).catch(() => undefined) : undefined, asks = here ? await D.asksFor(db, m.id, user!.id) : undefined, got = r?.status === 'confirmed' && user ? await P.matchRewards(db, m.id, user.id) : undefined, climb = got ? await P.climb(db, m.id, user!.id) : undefined, weeks = got ? await P.streak(db, user!.id, x.city.tz) : undefined
    const late = Date.now() - +m.starts_at > 7 * 864e5, judge = !!r && !!user && await P.canAnswer(db, m, r, user.id), playing = !!l && !r && !off, askScore = here && started && !off && !late && (!r || r.status === 'disputed') && (!!l || r?.status === 'disputed')
    const team = (s: P.Side) => t(`du_${s}`), person = (p: (typeof players)[number]) => <li><span dir="auto">{p.name}{p.id === user?.id && <span class="soft"> ({t('du_you')})</span>}</span><span class="row">{p.level && <span class="soft">{t(`lvl${p.level}`)}</span>}{p.phone && p.id !== user?.id && !r && <a href={`https://wa.me/${p.phone.slice(1)}`} dir="ltr" rel="noopener" target="_blank">{p.phone}</a>}{isHost && open && p.id !== user!.id && <C.Sure to={`/duels/${m.id}/remove`} label={t('p_remove')} yes={t('p_remove')} no={t('du_close')} cls="bad sm" fields={{ player: p.id }} />}</span></li>
    // The friends somebody brought fill both sides up, so the sides stay even.
    const onSide = (k: P.Side) => inGame.filter((p) => p.side === k).length, first = Math.min(m.guests, Math.max(0, Math.ceil((inGame.length + m.guests) / 2) - onSide('a'))), friends = (k: P.Side) => k === 'a' ? first : m.guests - first
    const label = (k: P.Side) => sideNames(x, inGame, k, m.guests, user?.id), sets = r && parse(r.score, r.winner), final = sets ? <Tv t={t} label={label} sets={sets} winner={r!.winner} /> : r?.score ? <p class="du-final num" dir="ltr">{r.score}</p> : null
    const s = l && count(m.sport, l.log), begin = here && !l && !r && !off && !late && near && m.joined + m.guests > 1 && <section class="panel stack"><div class="stack tight"><h2>{t('du_who_here')}</h2><p class="soft">{t('du_who_here_s')}</p></div><form class="f" method="post" action={`/duels/${m.id}/start`}><div class="came">{inGame.map((p) => <label class="check"><input type="hidden" name="seen" value={p.id} /><input type="checkbox" name="here" value={p.id} checked disabled={p.id === user!.id} /><span dir="auto">{p.name}</span></label>)}</div><button class="btn go full">{t('du_go')}</button></form></section>
    return c.html(<C.Page x={x} title={title} desc={`${placeName(x, m)}${x.comma}${needs(x, n)}`} nav="duels"><Css />
      <div class="two duo" data-duel={m.id} data-soon={near && !r ? 1 : undefined} data-key={keyOf(m, r, l)} data-sport-is={m.sport}>
        <div class="stack wide"><Scene x={x} sport={m.sport} total={m.spots} pawns={pawnsOf(x, m, inGame, user?.id)} lights={pub?.lights} join={canJoin ? user ? { form: 'join' } : { href: `/login?next=${encodeURIComponent(`/duels/${m.id}#join`)}` } : undefined} />
          <div class="stack tight"><h1>{title}</h1><p>{pub ? <a href={`/public/${pub.slug}`} dir="auto">{name(x, pub)}</a> : <span dir="auto">{placeName(x, m)}</span>}</p></div>
          <p class="row">{m.public_id && <span class="tag pub">{t('du_public1')}</span>}{off ? <span class="tag bad">{t('du_shut')}</span> : open && <span class="tag">{t('du_in', { n: m.joined + m.guests, m: m.spots })}</span>}{m.who !== 'anyone' && <span class="tag">{t(m.who)}</span>}</p>
          {pub && open && pub.open !== 'yes' && <p class="note">{t(`du_open_${pub.open}`)}{pub.facts.book && <> <a href={pub.facts.book.url} rel="noopener" target="_blank">{t('du_city')}</a></>}</p>}
        </div>
        <div class="stack wide">
          {got && <section class={`panel stack du-win ${got.outcome}`} data-won={m.id}><h2>{t(`du_w_${got.outcome}`)}</h2>{final}
            {climb ? <Climb t={t} c={climb} /> : <p class="soft">{t(m.mode === 'ranked' ? 'r_not_ranked' : 'du_friendly')}</p>}
            {weeks!.playedThisWeek && weeks!.weeks > 1 && P.sameWeek(m.starts_at, x.city.tz) && <div class="du-row"><p>{t('du_weeks', { n: weeks!.weeks })}</p><Pips n={weeks!.weeks} /></div>}
            {!asks && <a class="btn" href={pub ? `/public/${pub.slug}#new` : '/duels'}>{t('du_next')}</a>}</section>}
          {judge && <section class="panel stack"><h2>{t('du_right_q')}</h2>{final}<div class="row"><C.Post to={`/duels/${m.id}/answer`} label={t('du_right')} cls="" fields={{ ok: 1 }} /><C.Post to={`/duels/${m.id}/answer`} label={t('du_wrong')} cls="quiet" fields={{ ok: 0 }} /></div></section>}
          {r?.status === 'pending' && !judge && <section class="panel stack"><h2>{r.winner === 'draw' ? t('du_draw') : t('du_won', { s: team(r.winner) })}</h2>{final}<p class="soft">{t('du_wait')}</p></section>}
          {r?.status === 'confirmed' && !got && <section class="panel stack"><h2>{r.winner === 'draw' ? t('du_draw') : t('du_won', { s: team(r.winner) })}</h2>{final}</section>}
          {asks && !judge && <form class="panel asks" method="post" action={`/duels/${m.id}/say`}>
            {asks.map((k) => <fieldset><legend>{t('du_better')}</legend><div class="duel2"><label><input type="radio" name={`v-${k.a}-${k.b}`} value="a" /><span dir="auto">{k.a_name}</span></label><label><input type="radio" name={`v-${k.a}-${k.b}`} value="b" /><span dir="auto">{k.b_name}</span></label></div><div class="pick"><label><input type="radio" name={`v-${k.a}-${k.b}`} value="same" /><span>{t('du_same')}</span></label><label><input type="radio" name={`v-${k.a}-${k.b}`} value="skip" /><span>{t('du_skip')}</span></label></div></fieldset>)}
            <fieldset><legend>{t('du_again')}</legend><div class="duel2"><label><input type="radio" name="again" value="1" required /><span>{t('du_again_y')}</span></label><label><input type="radio" name="again" value="0" /><span>{t('du_again_n')}</span></label></div></fieldset>
            <button class="btn go full">{t('du_done')}</button><p class="soft">{t('du_secret')}</p></form>}
          {playing && <section class="panel stack"><h2>{t('du_live')}</h2><Tv t={t} label={label} sets={s!.sets} live={s!} sport={m.sport} />{l!.keeper && l!.keeper_id !== user?.id && <p class="soft">{t('du_counts', { n: l!.keeper })}</p>}
            {here && (l!.keeper_id === user!.id ? <a class="btn go full" href={`/duels/${m.id}/score`}>{t('du_keep')}</a> : <C.Post to={`/duels/${m.id}/take`} label={t('du_take')} cls="quiet full" />)}</section>}
          {askScore && <ByHand t={t} m={m} open={r?.status === 'disputed'} />}
          {(!open || !n) && begin}
          {mine?.state === 'absent' && !r && <section class="panel stack"><p>{t('du_i_came_s')}</p><C.Post to={`/duels/${m.id}/came`} label={t('du_i_came')} cls="" /></section>}
          {open && !here && <section class="panel stack">
            {mine?.state === 'waiting' ? <><p>{t('you_waiting')}</p><C.Post to={`/duels/${m.id}/leave`} label={t('leave_wait')} cls="quiet" /></> : mine?.state === 'asking' ? <><p>{t('you_asking')}</p><C.Post to={`/duels/${m.id}/leave`} label={t('ask_stop')} cls="quiet" /></>
              : user ? <form class="f" id="join" method="post" action={`/duels/${m.id}/join`}>{!user.name && <NewName t={t} />}{!level && <Level x={x} sport={m.sport} />}<button class="btn go full">{t(M.asksHost(m) ? 'ask_join' : n ? 'du_join' : 'join_wait')}</button><p class="soft">{t(M.asksHost(m) ? 'ask_note' : 'du_phone')}</p></form> : <a class="btn go full" href={`/login?next=${encodeURIComponent(`/duels/${m.id}#join`)}`}>{t(n ? 'du_join' : 'join_wait')}</a>}</section>}
          {open && here && <section class="panel stack"><div class="stack tight"><h2>{t('du_you_in')}</h2><p>{needs(x, n)}</p></div>{n > 0 && <a class="btn full" href={`https://wa.me/?text=${encodeURIComponent(t('du_share', { t: `${title}${x.comma}${placeName(x, m)}`, u: link }))}`} rel="noopener" target="_blank">{t('du_invite')}</a>}{!sided && <p class="soft">{t('du_fair')}</p>}<p class="soft">{t(m.mode === 'ranked' ? 'du_ranked' : 'du_friendly')}</p>{!near && <p class="soft">{t('du_go_early')}</p>}
            {isHost ? <C.Sure to={`/duels/${m.id}/cancel`} label={t('du_off')} text={t('du_off_s')} yes={t('du_yes')} no={t('du_no')} /> : <C.Post to={`/duels/${m.id}/leave`} label={t('du_leave')} cls="quiet" />}</section>}
          {open && n > 0 && begin}
          {isHost && open && players.some((p) => p.state === 'asking') && <section class="panel stack"><h2>{t('asks_t')}</h2><ul class="list">{players.filter((p) => p.state === 'asking').map((p) => <li><span dir="auto">{p.name}</span><div class="row"><C.Post to={`/duels/${m.id}/let`} label={t('accept')} cls="sm" fields={{ player: p.id, ok: 1 }} /><C.Post to={`/duels/${m.id}/let`} label={t('decline')} cls="bad sm" fields={{ player: p.id, ok: 0 }} /></div></li>)}</ul></section>}
          <section class="stack"><h2>{t('du_players')}</h2>{sided ? <div class="sides2">{(['a', 'b'] as const).map((k) => <div><h3 class={`bib ${k}`}>{team(k)}</h3><ul class="list">{inGame.filter((p) => p.side === k).map(person)}{friends(k) > 0 && <li>{t('du_friends', { n: friends(k) })}</li>}</ul></div>)}</div> : <ul class="list">{inGame.map(person)}</ul>}{!sided && m.guests > 0 && <p>{t('guests_n', { n: m.guests })}</p>}
            {players.some((p) => p.state === 'absent') && <p class="soft">{t('du_absent')}: {players.filter((p) => p.state === 'absent').map((p) => p.name).join(x.comma)}</p>}</section>
        </div></div><script type="module" src="/duels.js"></script></C.Page>)
  })
  /** The score as on television: a row for each side, a column for each set, and while they play the points at the end. */
  const Tv = ({ t, label, sets, winner, live, sport }: { t: C.Ctx['t']; label: (k: P.Side) => Child; sets: [number, number][]; winner?: P.Side | 'draw'; live?: ReturnType<typeof count>; sport?: string }) => <table class="tv num" data-board={sport}>
    <tbody>{(['a', 'b'] as const).map((k, i) => <tr class={winner && winner !== 'draw' ? winner === k ? 'first' : 'lost' : ''}><th scope="row"><span class={`bib ${k}`}><span class="sr">{t(`du_${k}`)}: </span><span class="tv-who">{label(k)}</span></span></th>{sets.map((q, n) => <td class={q[i]! > q[1 - i]! ? '' : live && n === sets.length - 1 && live.live ? '' : 'less'}>{q[i]}</td>)}{live && (live.kind !== 'rally' || !sets.length) && <td class="pt" data-pt={k}>{live.big[i]}</td>}</tr>)}</tbody></table>
  const Pips = ({ n, of = Math.min(n, 12) }: { n: number; of?: number }) => <span class="pips" aria-hidden="true">{Array.from({ length: of }, (_, i) => <i class={i < n ? 'on' : ''}></i>)}</span>
  /** The rank after this game: the badge, what the game moved, and how far it is to the next step. */
  const Climb = ({ t, c }: { t: C.Ctx['t']; c: NonNullable<Awaited<ReturnType<typeof P.climb>>> }) => c.tier === undefined
    ? <div class="du-row"><p>{t('du_to_rank', { n: c.left })}</p><Pips n={c.nth} of={P.PLACEMENT} /></div>
    : <div class="climb"><C.Emblem tier={c.tier} division={c.division} size={72} /><div>{c.up && <p>{t('du_new_rank')}</p>}<b>{C.rankName(t, { tier: c.tier, division: c.division!, played: c.nth })}</b><p class="num">{t('points_n', { n: c.points! })}</p></div>{!!c.moved && <span class={`leap num ${c.moved > 0 ? 'up' : ''}`} dir="ltr">{c.moved > 0 ? '+' : '−'}{Math.abs(c.moved)}</span>}
      <div class="climb-bar" role="img" aria-label={c.next ? t('du_to_next', { n: c.next.by, r: C.rankName(t, { tier: c.next.name, division: c.next.division, played: c.nth }) }) : ''}><i style={`--from:${c.from};--to:${c.progress!.toFixed(3)}`}></i></div>{c.next && <p class="soft" aria-hidden="true">{t('du_to_next', { n: c.next.by, r: C.rankName(t, { tier: c.next.name, division: c.next.division, played: c.nth }) })}</p>}</div>
  /** For a game nobody counted. One number for each side is enough: goals, points or sets. */
  const ByHand = ({ t, m, open }: { t: C.Ctx['t']; m: M.Match; open?: boolean }) => <details class="panel hand" open={open}><summary>{t('du_hand')}</summary><form class="f" method="post" action={`/duels/${m.id}/result`}>{open && <p class="note">{t('du_argue')}</p>}{rulesOf(m.sport).kind !== 'goals' && <p class="soft">{t('du_sets')}</p>}<div class="cols">{(['a', 'b'] as const).map((k) => <label>{t(`du_${k}`)}<input class="num" name={k} type="number" inputmode="numeric" min="0" max="300" required /></label>)}</div><button class="btn full">{t('du_send')}</button></form></details>

  const at = (c: Ctx) => `/duels/${id(c)}`
  app.post('/duels/:id/join', async (c) => { const f = await form(c); await M.join(db, await named(c, f), id(c), f.level); return go(c, at(c)) })
  app.post('/duels/:id/leave', async (c) => { await M.leave(db, me(c), id(c)); return go(c, at(c)) })
  app.post('/duels/:id/cancel', async (c) => { await M.cancelMatch(db, me(c), id(c)); return go(c, '/duels', 'game_cancelled') })
  app.post('/duels/:id/remove', async (c) => { await M.removePlayer(db, me(c), id(c), Number((await form(c)).player) || 0); return go(c, at(c), 'v_removed') })
  app.post('/duels/:id/let', async (c) => { const f = await form(c); await M.letIn(db, me(c), id(c), Number(f.player) || 0, f.ok === '1'); return go(c, at(c), f.ok === '1' ? 'ask_yes' : 'ask_no') })
  app.post('/duels/:id/start', async (c) => {
    const user = me(c), b = await c.req.parseBody({ all: true }), ids = (v: typeof b[string] | undefined) => new Set([v ?? []].flat().map(Number)), here = ids(b.here), seen = ids(b.seen), { players } = await M.getMatch(db, id(c), user)
    // Somebody who joined after this page was drawn was never on the list, so nobody said they are missing.
    await D.kickOff(db, user, id(c), players.filter((p) => p.state === 'in' && p.id !== user.id && seen.has(p.id) && !here.has(p.id)).map((p) => p.id))
    return go(c, `${at(c)}/score`)
  })
  app.post('/duels/:id/came', async (c) => { await D.iCame(db, me(c), id(c)); return go(c, at(c)) })
  app.post('/duels/:id/take', async (c) => { await D.takeOver(db, me(c), id(c)); return go(c, `${at(c)}/score`) })
  app.post('/duels/:id/result', async (c) => { const f = await form(c), [a, b] = [Number(f.a), Number(f.b)]; if (!f.a || !f.b || ![a, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 300)) throw new AppError('du_no_score'); await P.report(db, me(c), id(c), { winner: a === b ? 'draw' : a > b ? 'a' : 'b', score: `${a}-${b}` }); return go(c, at(c)) })
  app.post('/duels/:id/answer', async (c) => { await D.answer(db, me(c), id(c), (await form(c)).ok === '1'); return go(c, at(c)) })
  app.post('/duels/:id/say', async (c) => {
    const b = await c.req.parseBody(), better = Object.fromEntries(Object.entries(b).flatMap(([k, v]) => /^v-\d+-\d+$/.test(k) && typeof v === 'string' ? [[k.slice(2), v]] : []))
    await D.say(db, me(c), id(c), { again: b.again === '1' ? true : b.again === '0' ? false : undefined, better }); return go(c, at(c), 'du_thanks')
  })

  // ---- The score counter ----
  const words = (x: C.Ctx) => Object.fromEntries(['du_won', 'du_draw', 'du_unsent', 'du_more', 'du_undo', 'du_a', 'du_b', 'du_match', 'du_set', 'du_golden', 'du_got_set', 'du_got_game'].map((k) => [k, x.t(k, { s: '{s}' })]))
  const Counter = ({ x, sport, game, log = '', started, names }: { x: C.Ctx; sport: string; game?: number; log?: string; started?: Date; names?: (k: P.Side) => Child }) => { const { t } = x, s = count(sport, log), next = stake(sport, log), past = (i: number) => (s.live && s.kind === 'rally' ? s.sets.slice(0, -1) : s.sets).map((q, n, all) => <i class={q[i]! < q[1 - i]! && !(s.kind === 'sets' && s.live && n === all.length - 1) ? 'less' : ''}>{q[i]}</i>)
    return <C.Page x={x} title={t('du_counter')} lean nav="duels" wide={<main class="ct" data-count={JSON.stringify({ sport, game, log, at: started ? +started : null, words: words(x) }).replace(/</g, '\\u003c')}><Css />
      <div class="ct-top">{game ? <a href={`/duels/${game}`}>{t('du_close')}</a> : <a href="/score">{t('du_close')}</a>}<span class="num" data-clock dir="ltr">0:00</span><button type="button" class="linkish" data-undo>{t('du_undo')}</button></div>
      <div class="ct-two" dir="ltr">{(['a', 'b'] as const).map((k, i) => <section class={k}><button type="button" data-add={k} data-by="1" aria-label={`${t(`du_${k}`)} +1`}><span class="ct-name">{names?.(k) ?? <span>{t(`du_${k}`)}</span>}</span><strong data-stake={k}>{next[k] && t(`du_${next[k]}`)}</strong><b class="num" data-big={k} data-n={Math.max(...s.big.map((n) => n.length))}>{s.big[i]}</b>{s.kind !== 'goals' && <span class="ct-sets num" data-sets={k}>{past(i)}</span>}</button>{s.by.length > 1 && <div class="ct-by">{s.by.slice(1).map((n) => <button type="button" data-add={k} data-by={n} aria-label={`${t(`du_${k}`)} +${n}`}>+{n}</button>)}</div>}</section>)}</div>
      <div class="ct-end"><p data-says role="status">{t('du_tap')}</p><button type="button" class="btn quiet full" data-end>{t('du_end')}</button></div>
      <dialog class="ct-sure" aria-labelledby="ct-q"><h2 id="ct-q"></h2><p class="du-final num" dir="ltr" data-text></p>{game ? <form method="post" action={`/duels/${game}/finish`}><input type="hidden" name="log" value="" /><button class="btn full">{t('du_end_yes')}</button></form> : <button type="button" class="btn full" data-new>{t('du_again_new')}</button>}<button type="button" class="btn quiet full" data-shut>{t('du_more')}</button></dialog>
      <script type="module" src="/duels.js"></script></main>} /> }
  app.get('/score', (c) => {
    const x = c.get('x'), { t } = x, sport = c.req.query('sport')
    if (isSport(sport)) return c.html(<Counter x={x} sport={sport} />)
    return c.html(<C.Page x={x} title={t('du_counter')} nav="duels" narrow><Css /><div class="stack tight"><h1>{t('du_counter')}</h1><p class="soft">{t('du_counter_s')}</p></div><ul class="gls panel">{SPORTS.filter((s) => s !== 'cricket').map((s) => <li><a class="gl" href={`/score?sport=${s}`}><Mark sport={s} /><span><b>{t(s)}</b></span></a></li>)}</ul></C.Page>)
  })
  app.get('/duels/:id/score', async (c) => {
    const user = me(c), { match: m, players, me: mine } = await M.getMatch(db, id(c), user), l = await D.live(db, m.id)
    if (mine?.state !== 'in' || !l || l.keeper_id !== user.id || await P.getResult(db, m.id)) return c.redirect(at(c))
    return c.html(<Counter x={c.get('x')} sport={m.sport} game={m.id} log={l.log} started={l.started_at} names={(k) => sideNames(c.get('x'), players.filter((p) => p.state === 'in'), k, m.guests)} />)
  })
  app.post('/duels/:id/score', async (c) => { await D.saveScore(db, me(c), id(c), (await form(c)).log); return c.json({ ok: true }) })
  app.post('/duels/:id/finish', async (c) => { const f = await form(c); if (f.log) await D.finish(db, me(c), id(c), f.log); else throw new AppError('du_no_score'); return go(c, at(c)) })
  app.get('/duels/:id/live', async (c) => {
    const { match: m } = await M.getMatch(db, id(c)), [r, l] = await Promise.all([P.getResult(db, m.id), D.live(db, m.id)])
    return c.json({ key: keyOf(m, r, l), log: l?.log ?? '' }, 200, { 'cache-control': 'no-store' })
  })
}
