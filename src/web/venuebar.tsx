import type { Child } from 'hono/jsx'
import type { Venue } from '../core/venues.ts'
import * as C from './ui.tsx'

type Mine = Pick<Venue, 'slug' | 'name_en' | 'name_ar'> & { /** When its logo was put in, or nothing. */ logo?: number | null }
/** The venue's own logo, or its first letters until there is one. */
export const Logo = ({ x, v }: { x: C.Ctx; v: Mine }) => <i class="vlogo" aria-hidden="true">{v.logo ? <img src={`/logo/${v.slug}?v=${v.logo}`} alt="" /> : C.venueName(x, v).split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()}</i>

/** The way somebody looks at something, taken along to another venue: those parts of the open address. Works without a script, because it stands in the link. */
export const along = (x: Pick<C.Ctx, 'path'>, ...keys: string[]) => { const now = new URL(x.path, 'http://x').searchParams, q = new URLSearchParams(keys.flatMap((k) => { const v = now.get(k); return v ? [[k, v]] : [] })); return q.size ? `?${q}` : '' }

/** Home, about every venue or the ones named. */
export const homeAt = (at?: string) => at ? `/manage/home?venue=${at}` : '/manage/home'
export const isHome = (to = '') => /^\/manage\/home(\?venue=[\w,-]+)?$/.test(to)
/** The page a press comes back to: Home by its address, or the bookings page of every venue ("home"), of several ("north,south"), or of this venue. */
export const deskOf = (back: string | undefined, v: { slug: string }) => isHome(back) ? back! : back === 'home' ? '/manage' : `/manage/${/^[\w-]+(,[\w-]+)+$/.test(back ?? '') ? back : v.slug}`
/** Every venue of this owner as tabs of one folder, and inside it what belongs to the open one. */
export const VenueBar = ({ x, on, to, some = to, all, adding, also, children }: { x: C.Ctx; /** The open venue, by slug, or several as "north,south". */ on?: string; to: (slug: string) => string; /** Where several venues go, when that is another page than the one of a single venue. */ some?: (slugs: string) => string; /** Where "All venues" goes. */ all: string; /** The "+" is open: a venue is being added. */ adding?: boolean; /** The open venue when it is not this person's own, for somebody who looks after the site. */ also?: (typeof x.mine)[number]; children?: Child }) => {
  const { t } = x, mine = also && !x.mine.some((v) => v.slug === also.slug) ? [also, ...x.mine] : x.mine, few = mine.length <= C.FIT
  if (mine.length === 1 && !adding) on = mine[0]!.slug
  const own = x.mine, seen = new Set(adding ? [] : on ? on.split(',') : own.map((v) => v.slug)), several = own.length > 1 && !adding && own.some((v) => seen.has(v.slug))
  /** Where these venues together are shown: one has its own page, and all of them the page for all. */
  const show = (slugs: Set<string>) => { const list = own.filter((v) => slugs.has(v.slug)); return !list.length || list.length === own.length ? all : list.length === 1 ? to(list[0]!.slug) : some(list.map((v) => v.slug).join(',')) }
  /** In the long list the ticks are sent together. */
  const Tab = ({ v, form }: { v: (typeof mine)[number]; form?: boolean }) => { const live = v.status === 'live', name = C.venueName(x, v), here = !!on && seen.has(v.slug); return <div class={`vtab ${here ? 'here' : ''}`}>
    {form && several && own.some((m) => m.slug === v.slug) && <label class="vtick"><input type="checkbox" form="vpick" name="v" value={v.slug} checked={seen.has(v.slug)} aria-label={t('vb_with', { v: name })} /></label>}<a class="who" href={to(v.slug)} aria-current={here ? 'true' : undefined}><Logo x={x} v={v} /><span><b>{name}</b>{!live && <small>{t('vs_off')}</small>}</span></a></div> }
  // The open venue is always among the tabs.
  const first = mine.slice(0, C.FIT - 1), open = mine.find((v) => v.slug === on), shown = few ? mine : !open || first.includes(open) ? first : [...first.slice(0, -1), open]
  /** On a phone the venues are a list that comes up from below. All of them together stand first, and the way to add one last. */
  const All = () => mine.length > 1 ? <a class="onphone" href={all} aria-current={!on && !adding ? 'true' : undefined}><i class="vlogo"><C.Icon name="venues" /></i><b>{t('o_all')}</b></a> : null
  const Add = () => x.practice ? null : <a class="onphone" href="/manage/new"><i class="vlogo"><C.Icon name="plus" /></i><b>{t('o_add')}</b></a>
  return <section class="vbar"><div class={`vstrip ${mine.length === 1 ? 'solo' : ''}`} role="group" aria-label={t('venue_l')}>
    {/* The first place is always taken, so the venues stay where they are when the subject changes. */}
    {mine.length > 1 && <a class="vtab all" href={all} aria-current={!on && !adding ? 'true' : undefined}>{t('o_all')}</a>}{shown.map((v) => <Tab v={v} />)}
    {!few && <button type="button" class="btn quiet sm vmore" popovertarget="venues">{t('nv_rest', { n: mine.length - shown.length })}{on?.includes(',') && mine.some((v) => seen.has(v.slug) && !shown.includes(v)) && <>{x.comma}{t('vb_in', { n: mine.filter((v) => seen.has(v.slug) && !shown.includes(v)).length })}</>}</button>}
    {!x.practice && <a class="vtab more1" href={`/manage/new${on && !on.includes(',') ? `?venue=${on}` : ''}`} aria-current={adding ? 'true' : undefined} aria-label={t('o_add')} title={t('o_add')}><C.Icon name="plus" /></a>}</div>
    {!few && <div class="pop stack" id="venues" popover="auto"><h2>{t('nv_pick')}</h2><div class="sheetrows onphone"><All /></div><label class="js" hidden><span class="sr">{t('vb_find')}</span><input type="search" placeholder={t('vb_find')} data-find="#venues li" autocomplete="off" /></label><ul class="vlist2">{mine.map((v) => <li><Tab v={v} form /></li>)}</ul>{several && <form id="vpick" method="get" action="/manage/pick"><input type="hidden" name="all" value={all} /><input type="hidden" name="one" value={to('~')} /><input type="hidden" name="some" value={some('~')} /><button class="btn full">{t('vb_show')}</button></form>}<div class="sheetrows onphone"><Add /></div></div>}
    {few && <div class="pop sheetrows" id="where" popover="auto" aria-label={t('venue_l')}><All />{mine.map((v) => <a href={to(v.slug)} aria-current={on && seen.has(v.slug) ? 'true' : undefined}><Logo x={x} v={v} /><b>{C.venueName(x, v)}</b>{v.status !== 'live' && <small>{t('vs_off')}</small>}</a>)}<Add /></div>}
    {children && <div class="vbody">{children}</div>}</section>
}

/** The address customers book at, written out on the page of one venue, to copy, open or send. */
export const BookLink = ({ x, v }: { x: C.Ctx; v: Mine }) => { const { t } = x, to = `/b/${v.slug}`, url = new URL(to, x.url)
  return <div class="blink"><C.Icon name="link" /><span>{t('bl_title')}</span><a class="num" dir="ltr" href={to} target="_blank" title={t('bl_visit')}>{url.host + url.pathname}</a><a class="btn quiet sm" href={to} target="_blank" data-link={t('bl_copied_n', { v: C.venueName(x, v) })}>{t('bl_copy_s')}</a></div> }
