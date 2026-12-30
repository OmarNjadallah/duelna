/** The first page of the venue's side: how the week and today are going, and what waits for a person. The bookings themselves are in calendar.tsx. */
import { CheckLink } from './pool.tsx'
import { waitingFor } from '../core/assistants.ts'
import { type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as K from '../core/customers.ts'
import { emptyHours, type Week } from '../core/empty.ts'
import * as O from '../core/owner.ts'
import * as R from '../core/regulars.ts'
import { remindedAlone, type Sender } from '../core/reminders.ts'
import { dayOf } from '../core/rules.ts'
import { upkeep, type Task } from '../core/upkeep.ts'
import type * as V from '../core/venues.ts'
import { freed as waitingFreed, type Freed } from '../core/waiting.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { isChecked } from '../core/users.ts'
import { CourtTag, courtColors } from './court.tsx'
import { Remind, Tell } from './link.tsx'
import { Need } from './need.tsx'
import { Glance, Todo, Yes, sums } from './owner.tsx'
import * as C from './ui.tsx'
import { Duties } from './upkeep.tsx'
import { VenueBar, homeAt } from './venuebar.tsx'
import { FreeAgain } from './waiting.tsx'

/** What Home knows about one venue. */
interface Site { v: V.Venue; g: O.Glance; hours: Week; /** Games that are over and not paid. */ close: B.Booking[]; remind: B.Booking[]; alone: Awaited<ReturnType<typeof remindedAlone>>; /** Cash that should be in the drawer, once some came in after the last count. */ drawer: number }
interface Waits { sites: Site[]; /** Groups that missed too often lately. */ missed: { v: V.Venue; r: R.Regular }[]; /** Upkeep whose time has come. */ duties: { v: V.Venue; u: Task }[]; /** Hours that are free again while somebody waits for them. */ freed: { v: V.Venue; f: Freed }[]; /** The day each request belongs to. */ askDays: Map<number, string>; /** Changes an assistant asked for that wait for a yes. */ yes: number; /** They can sign in on another device only once their number is proven. */ prove?: boolean; sender?: Sender }

/** What waits for a person. Each kind is one line: what it is, how much of it, and what to press. Only a customer who waits for an answer has a line of their own. */
const Needs = ({ x, sites, freed, missed, duties, askDays, yes, prove, sender, home, desk, color }: Waits & { x: C.Ctx; /** What a press comes back to. */ home: string; /** The bookings page about the same venues. */ desk: string; color: (id: number) => string }) => {
  const { t } = x, asks = sites.flatMap((s) => s.g.requests).sort((a, b) => +a.starts - +b.starts), tell = sites.flatMap((s) => s.g.tell), due = sites.filter((s) => s.close.length), many = sites.length > 1, name = (id: number) => C.venueName(x, sites.find((s) => s.v.id === id)!.v), live = sites.filter((s) => s.g.courts.length), none = !asks.length && !tell.length && !due.length && !freed.length && !missed.length && !duties.length && !yes
  /** The first that has something to read is open, unless a line above it comes first. */
  const top = asks.length ? 'asks' : tell.length ? 'tell' : freed.length ? 'freed' : due.length || missed.length ? undefined : duties.length > 1 ? 'duties' : undefined
  const games = due.reduce((n, s) => n + s.close.length, 0), owed = sums(x, O.sum(due.map((s) => ({ currency: s.v.currency, n: s.close.reduce((n, b) => n + B.leftOf(b), 0) }))))
  return <section class="panel needbox" aria-labelledby="needs"><h2 id="needs">{t(none ? 'br_none' : 'br_title')}</h2>
    {prove && <div class="nd line"><h3><C.Icon name="phone" />{t('pr_check_v')}</h3><a class="btn sm quiet" href={`/login/whatsapp?next=${encodeURIComponent(home)}`}>{t('pr_check_go')}</a></div>}
    <Yes x={x} n={yes} />
    {asks.length > 0 && <Need id="confirm" icon="check" title={t('bl_to_confirm', { n: asks.length })} sum={asks.length > 1 && t('nd_next', { n: C.called(x, asks[0]!) })} open><ul class="askl">{asks.map((b) => <li id={`a${b.id}`} data-day={askDays.get(b.id)} data-b={b.id} data-c={b.court_id} style={`--c:${color(b.court_id)}`} tabindex={-1}>
      <div><b>{C.called(x, b)}</b>
        <span class="num"><a data-soft data-to={`.bk[data-b="${b.id}"]`} href={`${desk}?date=${askDays.get(b.id)}`} title={t('br_see')}>{C.fmtDay(b.starts, x.lang, b.tz, t)}</a>{x.comma}{C.fmtSpan(b.starts, b.ends, x.lang, b.tz)}</span>
        <span class="row"><CourtTag c={{ name: b.court, sport: b.sport }} color={color(b.court_id)} />{many && <span class="soft">{name(b.venue_id)}</span>}</span>{!!b.beside?.length && <span class="soft">{t('bk_with', { c: b.beside.join(' + ') })}</span>}{b.customer_note && <C.Wish x={x} b={b} />}</div>
      <b class="num">{C.money(x.lang, b.price_minor, b.currency)}</b>
      <div class="row">{b.pool ? <CheckLink x={x} b={b} to={`/manage/${b.slug}/bookings/${b.id}`} /> : (['confirm', 'decline'] as const).map((a) => <C.Post to={`/manage/${b.slug}/bookings/${b.id}`} fields={{ action: a, back: home }} label={t(a === 'confirm' ? 'accept' : 'decline')} cls={a === 'confirm' ? 'sm' : 'bad sm'} />)}{b.customer_phone && <a class="btn quiet sm say" href={`tel:${b.customer_phone}`} title={b.customer_phone} aria-label={`${t('call')}: ${b.customer_name}`}><C.Icon name="phone" />{t('call')}</a>}</div></li>)}</ul></Need>}
    {tell.length > 0 && <Need id="tell" icon="chat" title={t('br_messages')} sum={tell.length} open><Tell x={x} list={tell} color={color} /></Need>}
    {freed.length > 0 && <Need id="waiting" icon="clock" title={t('wl_again')} open={top === 'freed'}><FreeAgain x={x} list={freed} color={color} home={home} many={many} /></Need>}
    {due.length > 0 && <div class="nd line"><h3><C.Icon name="coins" />{t('cl_title')}</h3><p class="num">{t(games === 1 ? 'bl_n1' : 'bl_n', { n: games, p: owed })}</p><a class="btn sm quiet" href={`${desk}?view=unpaid#close`}>{t('bl_open')}</a></div>}
    {missed.length > 0 && <div class="nd line"><h3><C.Icon name="undo" />{t('ms_title')}</h3><p class="num">{missed.length === 1 ? t('ms_n1', { n: missed[0]!.r.name, k: missed[0]!.r.missed!.days.length, m: missed[0]!.r.missed!.of }) : t('ms_n', { n: missed.length })}</p><a class="btn sm quiet" data-soft data-to={`#s${missed[0]!.r.series}`} href={`${desk}?view=weekly#s${missed[0]!.r.series}`}>{t('ms_see')}</a></div>}
    {duties.length > 0 && <Duties x={x} list={duties} color={color} home={home} open={top === 'duties'} />}
    {live.filter((s) => s.drawer > 0).map(({ v, drawer }) => <div class="nd line"><h3><C.Icon name="cash" />{t('cc_title')}</h3><p class="num">{many && <>{C.venueName(x, v)}{x.comma}</>}{t('cc_now', { p: C.money(x.lang, drawer, v.currency) })}</p><a class="btn sm quiet" href={`/manage/${v.slug}/cash`}>{t('cc_go')}</a></div>)}
    {live.length > 0 && <Remind x={x} home={home} sites={live.map((s) => ({ v: s.v, list: s.remind, done: s.alone }))} sender={sender} color={color} />}
  </section>
}

/** One venue and several are the same page. */
const Home = ({ x, venues, ...k }: Waits & { x: C.Ctx; venues: V.Venue[] }) => {
  const { t } = x, one = venues.length === 1 ? venues[0] : undefined, at = one ? one.slug : C.namesOf(x.mine, venues), title = `${t('hm_home')}${x.comma}${at ? venues.map((v) => C.venueName(x, v)).join(x.comma) : t('o_all')}`, running = k.sites.some((s) => s.g.courts.length)
  return <C.Page x={x} title={title} venue={{ on: 'home' }}><h1 class="sr">{title}</h1>
    <VenueBar x={x} on={at} all={homeAt()} to={homeAt} also={one && { ...one, hue: {} }} />
    {running ? <div class="hm"><div data-live="brief"><Needs x={x} {...k} home={homeAt(at)} desk={C.subjectUrl(x, 'desk', at)} color={courtColors(k.sites.flatMap((s) => s.g.courts), x.mine)} /></div>
      <Glance x={x} hours={k.sites.map((s) => s.hours)} color={courtColors(k.sites.flatMap((s) => s.g.courts), x.mine)} all={k.sites.map((s) => s.g)} one={one?.slug} desk={C.subjectUrl(x, 'desk', at)} /></div>
      : venues.map((v) => <Todo x={x} v={v} courts={0} />)}</C.Page>
}

export function registerHome(app: App, { db, cfg, me, scope, none, proofs }: Kit & { scope: (c: Ctx, user: User) => Promise<V.Venue[]>; none: (c: Ctx) => Promise<Response> }) {
  app.get('/manage/home', async (c) => {
    const user = me(c), venues = await scope(c, user)
    if (!venues.length) return none(c)
    const each = async <T,>(f: (v: V.Venue) => Promise<T[]>) => (await Promise.all(venues.map(f))).flat()
    const sites = await Promise.all(venues.map(async (v): Promise<Site> => ({ v, g: await O.glance(db, user, v), hours: await emptyHours(db, user, v), close: await B.toClose(db, user, v), remind: await B.toRemind(db, user, v), alone: await remindedAlone(db, user, v), drawer: await K.cash(db, user, v).then((r) => (r.rows.length ? r.taken + r.float : 0)) })))
    const askDays = new Map((await Promise.all(sites.map(async ({ v, g }) => (await dayOf(db, g.courts, g.requests, v.tz)).map((d, i) => [g.requests[i]!.id, d] as const)))).flat())
    return c.html(<Home x={c.get('x')} venues={venues} sites={sites} askDays={askDays} prove={!await isChecked(db, user.id) && await proofs.state().then((s) => s.signIn || s.managers)} yes={cfg.assistants === false ? 0 : await waitingFor(db, user)} sender={cfg.sender}
      freed={await each(async (v) => (await waitingFreed(db, user, v)).map((f) => ({ v, f })))}
      missed={await each(async (v) => (await R.regulars(db, user, v)).filter((r) => r.missed).map((r) => ({ v, r })))}
      duties={await each(async (v) => (await upkeep(db, user, v)).filter((u) => u.due).map((u) => ({ v, u })))} />)
  })
}
