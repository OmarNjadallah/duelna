/** The waiting list of a full hour: where a customer asks to be told, and where the venue offers the hour once it is free again. */
import type { Child } from 'hono/jsx'
import { deleteCookie, getCookie } from 'hono/cookie'
import { AppError, addDays, at, isDate, normalPhone, today } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import { forgetPhone, isChecked, knownPhone } from '../core/users.ts'
import * as V from '../core/venues.ts'
import * as W from '../core/waiting.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { booker, dayText, Person, type Proving, type Typed } from './book.tsx'
import { CourtTag } from './court.tsx'
import { isLang, translator } from './i18n.ts'
import { forgetBookings } from './mine.ts'
import { bookLink, Reach, waLink, Way } from './link.tsx'
import { deskOf } from './venuebar.tsx'
import * as C from './ui.tsx'

export const waitUrl = (slug: string, q: { court: number; date: string; minutes: number; start?: number }) => `/b/${slug}/wait?${new URLSearchParams(Object.entries(q).filter(([, s]) => s !== undefined).map(([k, s]) => [k, String(s)]))}`
export type Prove = (c: Ctx, v: V.Venue, i: { f: Record<string, string>; account: boolean; name: string; phone?: string | null; known?: { phone: string }; key?: string; typed: Typed; back: string; proof: Proving }, again: (typed: Typed) => Response | Promise<Response>) => Promise<Response | undefined>

/** Hours that are free again, each with who waits for it. Offering one opens the message in WhatsApp, and the venue presses send. */
export const FreeAgain = ({ x, list, color, home, many }: { /** The page is about several venues, so each hour names its own. */ many: boolean;  x: C.Ctx; list: { v: V.Venue; f: W.Freed }[]; color: (id: number) => string; home?: string }) => { const { t } = x
  return <ul class="askl waits">{list.map(({ v, f }) => { const end = new Date(+f.starts + f.minutes * 60_000), first = f.people.find((p) => !p.told_at)
    return <li style={`--c:${color(f.court_id)}`} data-c={f.court_id}><div class="wa-when"><b class="num">{C.fmtDay(f.starts, x.lang, v.tz, t)}{x.comma}{C.fmtTime(f.starts, x.lang, v.tz)} – {C.fmtTime(end, x.lang, v.tz)}</b><CourtTag c={{ name: f.court, sport: f.sport }} color={color(f.court_id)} />{many && <span class="soft">{C.venueName(x, v)}</span>}</div>
      <ol>{f.people.map((p, i) => <li><span class="num soft">{i + 1}</span><span><b>{p.name}</b> <a class="tel num" href={`tel:${p.phone}`} dir="ltr">{p.phone}</a></span>
        <span class="soft">{p.told_at && t('wl_told', { t: `${C.fmtDay(p.told_at, x.lang, v.tz, t)} ${C.fmtTime(p.told_at, x.lang, v.tz)}` })}</span>
        <span class="row"><form method="post" action={`/manage/${v.slug}/waiting/${p.id}/offer`} target="_blank"><button class={`btn sm say ${p === first ? '' : 'quiet'}`} aria-label={`${t('wl_offer')}: ${p.name}`}><C.Icon name="chat" />{t('wl_offer')}</button></form>
          <form method="post" action={`/manage/${v.slug}/waiting/${p.id}/off`}>{home && <input type="hidden" name="back" value={home} />}<button class="aslink" aria-label={`${t('wl_drop')}: ${p.name}`}>{t('wl_drop')}</button></form></span></li>)}</ol></li> })}</ul> }

export function registerWaiting(app: App, { db, me, form, go, id, visit }: Pick<Kit, 'db' | 'me' | 'form' | 'go' | 'id' | 'visit'>, base: string, prove: Prove, checked = false) {
  const Sheet = ({ x, title, children }: { x: C.Ctx; title: string; children?: Child }) => <C.Page x={x} title={title} narrow lean><h1>{title}</h1>{children}</C.Page>
  /** The form. The island shows the same one in place, so both have the same questions and rules. */
  const ask = async (c: Ctx, q: Record<string, string | undefined>, typed: Typed = {}, wrong?: string) => {
    const x0 = c.get('x'), x = wrong ? { ...x0, flash: { text: x0.t(wrong), bad: true } } : x0, { t } = x, v = await V.getVenue(db, c.req.param('slug') ?? ''), T = today(v.tz)
    if (v.status !== 'live') throw new AppError('err_not_bookable')
    const date = isDate(q.date) && q.date >= addDays(T, -1) && q.date <= addDays(T, B.MAX_DAYS) ? q.date : T, minutes = B.LENGTHS.includes(Number(q.minutes)) ? Number(q.minutes) : 60, days = await B.availability(db, v, date, minutes), day = days.find((k) => k.court.id === Number(q.court))
    if (!day) throw new AppError('err_not_bookable')
    const { court, taken } = day, user = booker(c, v), known = user ? undefined : await knownPhone(db, getCookie(c, 'known')), clock = (m: number) => C.fmtTime(at(date, m, v.tz), x.lang, v.tz), start = taken.includes(Number(q.start)) ? Number(q.start) : taken.find((m) => m >= 1080) ?? taken[0], back = `/b/${v.slug}?${new URLSearchParams({ sport: court.sport, court: String(court.id), date, minutes: String(minutes) })}`
    c.header('cache-control', 'private, no-store')
    if (start === undefined) return c.html(<Sheet x={x} title={t('wl_title')}><div class="panel stack"><p>{t('wl_nothing', { c: court.name, d: C.fmtDay(date, x.lang, v.tz, t) })}</p><p><a class="btn" href={back}>{t('wl_book')}</a></p></div></Sheet>)
    return c.html(<Sheet x={x} title={t('wl_title')}><form class="f panel waitform" method="post" action={`/b/${v.slug}/wait`} data-wait>
      <div class="wl-what"><p class="ctag"><CourtTag c={court} /></p><p>{dayText(x, at(date, start, v.tz), v.tz)}</p><p class="soft">{C.venueName(x, v)}</p></div>
      {typed.sent ? <><input type="hidden" name="start" value={start} /><p class="wl-time"><b class="num">{clock(start)} – {clock(start + minutes)}</b></p></> : <label class="wl-time">{t('wl_time')}<select name="start">{taken.map((m) => <option value={m} selected={m === start}>{clock(m)} – {clock(m + minutes)}</option>)}</select></label>}
      {Object.entries({ court: court.id, date, minutes }).map(([k, s]) => <input type="hidden" name={k} value={String(s)} />)}
      <Person x={x} user={user} typed={typed} known={known} />
      <button class="btn go full">{t('wl_go')}</button>
      <ul class="bk-rules"><li><C.Icon name="chat" />{t('wl_how', { v: C.venueName(x, v) })}</li><li><C.Icon name="undo" />{t('wl_free_s')}</li></ul>
      <p class="soft small">{t('wl_privacy', { v: C.venueName(x, v) })} <a href="/privacy" target="_blank">{t('privacy')}</a></p></form>
      <p><a href={back}>{t('back')}</a></p></Sheet>, wrong ? 400 : 200)
  }
  app.get('/b/:slug/wait', (c) => ask(c, c.req.query()))
  app.post('/b/:slug/wait', async (c) => {
    const f = await form(c), v = await V.getVenue(db, c.req.param('slug')), user = booker(c, v), key = getCookie(c, 'known'), known = await knownPhone(db, key), by = f.as === 'guest' ? undefined : user, mine = f.as === 'known' && !by ? known : undefined, more = f.as === 'guest' && user ? { other: true } : {}
    const again = (typed: Typed, wrong?: string) => ask(c, f, { ...typed, ...more }, wrong)
    // "Change" also makes this browser forget the number, because somebody else may be using it.
    if (f.do === 'other' && key && mine) { forgetBookings(c); await forgetPhone(db, key); deleteCookie(c, 'known', { path: '/' }) }
    if (f.do === 'other' || (f.as === 'known' && !by && !mine)) return again({ other: true })
    const name = by?.name ?? mine?.name ?? f.name ?? '', typed = by || mine ? {} : { name, phone: f.phone ?? '' }, proof: Proving = {}
    try {
      const phone = by?.phone ?? mine?.phone ?? normalPhone(f.phone ?? '', v.dial), when = { court_id: Number(f.court) || 0, date: f.date ?? '', start_min: Number(f.start), minutes: Number(f.minutes) }
      const asked = await prove(c, v, { f, account: !!by, name, phone, known, key, typed, proof, back: waitUrl(v.slug, { court: when.court_id, date: when.date, minutes: when.minutes, start: when.start_min }) }, again)
      if (asked) return asked
      if (!by && !v.is_sample) await visit(c, 'wait')
      return c.redirect(`/w/${await W.wait(db, v, { name, phone, lang: c.get('lang'), proven: checked || (!!by && await isChecked(db, by.id)) || !!mine || !!proof.proven }, when)}`, 303)
    } catch (e) {
      if (!(e instanceof AppError) || ['err_not_bookable', 'err_date', 'err_duration', 'err_date_range'].includes(e.key)) throw e
      c.set('problem', e.key)
      return again({ ...typed, ...proof }, e.key)
    }
  })
  /** What somebody waits for, for them alone. */
  app.get('/w/:token', async (c) => {
    c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex')
    const x = c.get('x'), { t } = x, w = await W.waiter(db, c.req.param('token')), v = await V.getVenue(db, w.slug), free = w.starts > new Date() && v.status === 'live' && (await W.wanted(db, v, { ...w, date: w.day })).free
    return c.html(<Sheet x={x} title={t(free ? 'wl_free_now' : 'wl_on')}><div class="panel stack">
      <dl class="facts"><dt>{t('venue_l')}</dt><dd>{v.status === 'live' ? <a href={`/b/${v.slug}`}>{C.venueName(x, v)}</a> : C.venueName(x, v)}<Way x={x} v={v} /></dd><dt>{t('court')}</dt><dd>{w.court}</dd><dt>{t('date')}</dt><dd>{dayText(x, w.starts, v.tz)}</dd><dt>{t('time')}</dt><dd class="num">{C.fmtTime(w.starts, x.lang, v.tz)} – {C.fmtTime(new Date(+w.starts + w.minutes * 60_000), x.lang, v.tz)}</dd><dt>{t('phone')}</dt><dd class="num" dir="ltr">{w.phone}</dd></dl>
      {free ? <p><a class="btn go" href={hourLink(base, w)}>{t('wl_book_it')}</a></p> : <p>{t('wl_on_s', { v: C.venueName(x, v) })}</p>}
      <C.Post to={`/w/${w.token}/leave`} label={t('wl_leave')} cls="quiet" /></div><Reach x={x} v={v} way={false} /></Sheet>)
  })
  app.post('/w/:token/leave', async (c) => { const w = await W.waiter(db, c.req.param('token')); await W.leave(db, w.token); return go(c, `/b/${w.slug}`, 'wl_left') })

  // ---- What the venue does ----
  app.post('/manage/:slug/waiting/:id/offer', async (c) => {
    const v = await V.getVenue(db, c.req.param('slug')), w = await W.offerHour(db, me(c), v, id(c)), lang = isLang(w.lang) ? w.lang : 'en', t = translator(lang), x = { t, lang, comma: lang === 'ar' ? '، ' : ', ' } as C.Ctx
    return c.redirect(waLink(t('wa_free', { n: w.name, c: w.court, v: C.venueName(x, v), w: `${C.fmtDay(w.starts, lang, v.tz)} ${C.fmtTime(w.starts, lang, v.tz)}`, u: hourLink(base, w) }), w.phone), 303)
  })
  app.post('/manage/:slug/waiting/:id/off', async (c) => { const f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await W.dropWaiter(db, me(c), v, id(c)); return go(c, deskOf(f.back, v), 'wl_dropped') })
}
/** The booking page with this very hour chosen. */
const hourLink = (base: string, w: W.Waiter) => `${bookLink(base, w.slug, 'whatsapp')}&${new URLSearchParams({ sport: w.sport, court: String(w.court_id), date: w.day, start: String(w.start_min), minutes: String(w.minutes) })}`
