/** A customer books a lesson: a coach, a day and a time when that coach and a court are both free, then the same last step as for a court. The court is chosen for them. docs/how-it-works.md "Coaches and lessons". */
import { deleteCookie, getCookie } from 'hono/cookie'
import * as B from '../core/bookings.ts'
import { AppError, addDays, at, isDate, localDate, normalPhone, today, weekday, type User } from '../core/base.ts'
import * as K from '../core/coaches.ts'
import { ownOffer } from '../core/passes.ts'
import { forgetPhone, knownPhone, type Known } from '../core/users.ts'
import * as V from '../core/venues.ts'
import { BRAND } from '../brand.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Person, What, booker, dayText, type Own, type Proving, type Typed } from './book.tsx'
import { Face } from './coaches.tsx'
import { Mark } from './court.tsx'
import { dayNames } from './i18n.ts'

import { forgetBookings, keepBooking } from './mine.ts'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'
import type { Prove } from './waiting.tsx'

const DAYS = 14
type Asked = Record<string, string | undefined>
/** What the address asks for, and everything that is free around it. */
async function look(db: Kit['db'], v: V.Venue, q: Asked) {
  const all = await K.teachers(db, v), here = [...new Set((await V.courts(db, v.id)).map((k) => k.sport))].filter((s) => all.some((c) => K.teaches(c, s)))
  const one = all.find((c) => String(c.id) === q.coach), sport = here.includes(q.sport ?? '') ? q.sport! : here.find((s) => !one || K.teaches(one, s)) ?? here[0], who = all.filter((c) => sport && K.teaches(c, sport)), coach = who.length === 1 ? who[0] : who.find((c) => c.id === one?.id)
  const minutes = B.DURATIONS.includes(Number(q.minutes)) ? Number(q.minutes) : 60, T = today(v.tz), days = Array.from({ length: DAYS }, (_, i) => addDays(T, i)), asked = isDate(q.date) && q.date >= T && q.date <= addDays(T, B.MAX_DAYS) ? q.date : undefined
  const free = sport ? await K.lessonTimes(db, v, { sport, minutes, dates: [...new Set([...days, ...(asked ? [asked] : [])])], coach: coach?.id }) : new Map<string, K.LessonTime[]>()
  const date = asked ?? days.find((d) => free.get(d)?.length) ?? T, times = free.get(date) ?? [], picked = /^\d{1,4}$/.test(q.start ?? '') ? times.find((s) => s.min === Number(q.start)) : undefined
  // Whole hours, and a half hour only right after something that is taken: fewer buttons, and no half hours left over in the coach's day.
  const shown = times.filter((s) => s.min % 60 === 0 || !times.some((k) => k.min === s.min - B.STEP))
  return { all, shown, sports: here, sport, who, coach, minutes, days, free, date, times, picked }
}
type Found = Awaited<ReturnType<typeof look>>

/** The last step. It has the words, the order and the rules of the one for a court. */
const LessonForm = ({ x, v, user, f, s, from, typed, known, own, back }: { x: C.Ctx; v: V.Venue; user?: User; f: Found; s: K.LessonTime; from?: string; typed: Typed; known?: Known; own: Own; back: string }) => {
  const { t } = x, starts = at(f.date, s.min, v.tz), ends = at(f.date, s.min + f.minutes, v.tz), cash = (n: number) => C.money(x.lang, n, v.currency), due = B.depositFor(s.price, v.deposit_percent, v.currency), instant = v.auto_confirm && ((!!user && !typed.other) || v.guest_auto), pack = !typed.other && !typed.sent && s.price > 0 ? own.pack : undefined
  return <form class="f panel le-form" method="post" action={`/b/${v.slug}/lesson`}>
    <div class="le-sum"><Face name={s.coach.name} /><h2>{t('le_with', { n: s.coach.name })}</h2><p class="num le-cost"><b>{cash(s.price)}</b><small>{t('le_in')}</small></p>
      <p class="le-when"><b class="num">{C.fmtSpan(starts, ends, x.lang, v.tz)}</b><span>{dayText(x, starts, v.tz)}</span></p>{!typed.sent && <a class="aslink" data-soft href={back}>{t('ad_change')}<span class="sr">{x.comma}{t('time')}</span></a>}</div>
    {Object.entries({ sport: f.sport!, coach: s.coach.id, minutes: f.minutes, date: f.date, start: s.min, seen: s.price, dep: due, from: from ?? '' }).map(([k, val]) => <input type="hidden" name={k} value={String(val)} />)}
    <Person x={x} user={user} typed={typed} known={known} />
    {typed.sent && typed.pass && <input type="hidden" name="pass" value={typed.pass} />}
    {pack && <label class="opt bk-pack"><input class="sw" type="checkbox" role="switch" name="pass" value={String(pack.id)} checked={!typed.nopass} /><span><b>{t('pk_with')}</b><small class="num"><bdi>{pack.name}</bdi>{x.comma}{t('pk_use_s', { n: pack.after })}</small></span><input type="hidden" name="had" value="1" /></label>}
    {typed.sent ? <input type="hidden" name="note" value={typed.note ?? ''} /> : <label class="bk-note"><span>{t('bk_note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={200} autocomplete="off" enterkeyhint="done" value={typed.note ?? ''} /></label>}
    {due > 0 && <p class="note">{t('dp_rule', { p: cash(due) })} {t('dp_rule2')}</p>}
    <button class="btn go full">{t(instant ? 'confirm_now' : 'confirm_btn')}</button>
    <ul class="bk-rules"><li class="if-later"><C.Icon name="cash" />{v.deposit_percent ? t('dp_rest') : t('pay_at')}</li>{!instant && <li><C.Icon name="clock" />{t('hold_for')}</li>}<li><C.Icon name="undo" />{!v.cancel_hours ? t('cancel_only0') : +starts - v.cancel_hours * 3_600_000 > Date.now() ? t('cancel_only', { n: v.cancel_hours }) : +B.thoughtsEnd({ created: new Date(), starts }) === +starts ? t('cancel_only0') : t('cancel_soon_only', { t: C.fmtTime(B.thoughtsEnd({ created: new Date(), starts }), x.lang, v.tz) })}</li></ul>
    {x.wa && <p class="soft small">{t('wn_notice', { b: BRAND })}</p>}
    {(!user || typed.other) && <p class="soft small">{t('bl_privacy', { v: C.venueName(x, v) })} <a href="/privacy" target="_blank">{t('privacy')}</a></p>}
  </form>
}

export function registerLessons(app: App, { db, cfg, form, go, visit, visitor }: Pick<Kit, 'db' | 'cfg' | 'form' | 'go' | 'visit' | 'visitor'>, base: string, prove: Prove) {
  const at0 = (v: V.Venue, q: Asked) => `/b/${v.slug}/lesson?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]))}`
  /** Choosing on one screen, then the last step in its place. `typed` and `wrong` are there when it was sent and could not be booked. */
  const show = async (c: Ctx, v: V.Venue, q: Asked, typed: Typed = {}, wrong?: string) => {
    const x0 = c.get('x'), user = booker(c, v)
    if (v.status !== 'live' || x0.practice) return c.redirect(`/b/${v.slug}`, 303)
    const f = await look(db, v, q); if (!f.all.length || !f.sport) return c.redirect(`/b/${v.slug}`, 303)
    // A time that somebody took meanwhile is said, and the free ones are there to choose from.
    const lost = !wrong && !!q.start && !f.picked, why = wrong ?? (lost ? 'err_taken' : undefined), x = why ? { ...x0, flash: { text: x0.t(why), bad: true } } : x0, { t } = x, name = C.venueName(x, v), from = B.isChannel(q.from) ? q.from : undefined
    const now: Asked = { sport: f.sports.length > 1 ? f.sport : undefined, coach: f.who.length > 1 && f.coach ? String(f.coach.id) : undefined, minutes: String(f.minutes), date: f.date, from }, to = (o: Asked) => at0(v, { ...now, ...o }), cash = (n: number) => C.money(x.lang, n, v.currency), T = today(v.tz)
    if (user) c.header('cache-control', 'private, no-store')
    const known = user ? undefined : await knownPhone(db, getCookie(c, 'known')), kept = getCookie(c, 'bk_note'); if (known) c.header('cache-control', 'private, no-store')
    if (kept && typed.note === undefined) typed = { ...typed, note: kept }
    const flat = new Set(f.times.map((s) => s.price)).size < 2, low = f.who.length ? Math.min(...f.who.map((k) => k.price_minor)) : 0
    return c.html(<C.Page x={x} title={`${t('le_title')}${x.comma}${name}`} lean narrow><div class="le-top"><What x={x} v={v} on="lesson" from={from} /><h1 class="named">{v.logo && <Logo x={x} v={v} />}{name}</h1></div>
      {f.picked ? <LessonForm x={x} v={v} user={user} f={f} s={f.picked} from={from} typed={typed} known={known} back={to({})} own={await ownOffer(db, user, v.id, { sport: f.sport, minutes: f.minutes, day: localDate(at(f.date, f.picked.min, v.tz), v.tz), lesson: true })} />
        : <section class="panel le-pick">
          {f.sports.length > 1 && <nav class="le-row" aria-label={t('sport')} style={`--n:${f.sports.length}`}>{f.sports.map((s) => <a data-soft href={to({ sport: s, coach: undefined, date: undefined })} aria-current={s === f.sport ? 'true' : undefined}><Mark sport={s} />{t(s)}</a>)}</nav>}
          <nav class="le-who" aria-label={t('co_coach')}>{[...(f.who.length > 1 ? [undefined] : []), ...f.who].map((k) => <a data-soft href={to({ coach: k && String(k.id), date: undefined })} aria-current={k?.id === f.coach?.id ? 'true' : undefined}>{k ? <Face name={k.name} /> : <i class="coface" aria-hidden="true"><C.Icon name="teams" /></i>}<b>{k?.name ?? t('le_any')}</b><small class="num">{k ? t('co_an_hour', { p: cash(k.price_minor) }) : t('bl_from', { p: cash(low) })}</small></a>)}</nav>
          <nav class="le-row" aria-label={t('bk_long')} style="--n:3">{B.DURATIONS.map((n) => <a data-soft href={to({ minutes: String(n) })} aria-current={n === f.minutes ? 'true' : undefined}>{t(`bk_${n}`)}</a>)}</nav>
          <nav class="le-days" aria-label={t('bk_day')}>{f.days.map((d) => { const open = !!f.free.get(d)?.length, inside = <><small>{d === T ? t('today') : dayNames(x.lang)[weekday(d)]!.replace(/^ال/, '')}</small><b class="num">{+d.slice(8)}</b></>; return open ? <a data-soft href={to({ date: d })} aria-current={d === f.date ? 'date' : undefined} aria-label={C.fmtDay(d, x.lang, v.tz)}>{inside}</a> : <span aria-disabled="true">{inside}</span> })}</nav>
          <div class="le-day"><h2>{C.fmtDay(f.date, x.lang, v.tz)}</h2>{flat && f.times[0] && <p class="num"><b>{cash(f.times[0].price)}</b></p>}</div>
          {f.times.length ? <div class="le-times">{f.shown.map((s) => <a data-soft href={to({ start: String(s.min) })}><b class="num">{C.fmtTime(at(f.date, s.min, v.tz), x.lang, v.tz)}</b>{!flat && <small class="num">{cash(s.price)}</small>}</a>)}</div> : <p class="soft">{t([...f.free.values()].some((l) => l.length) ? 'le_none' : 'le_none_all')}</p>}
        </section>}</C.Page>, why && !lost ? 400 : 200)
  }
  app.get('/b/:slug/lesson', async (c) => show(c, await V.getVenue(db, c.req.param('slug')), c.req.query()))
  app.post('/b/:slug/lesson', async (c) => {
    const f = await form(c), v = await V.getVenue(db, c.req.param('slug')), user = booker(c, v), key = getCookie(c, 'known'), known = await knownPhone(db, key), trying = c.get('x').trying
    if (trying || c.get('x').practice || cfg.tries === 'here') throw new AppError('err_try', 403)
    const other = f.as === 'guest' && !!user, by = other ? undefined : user, mine = f.as === 'known' && !by ? known : undefined, q: Asked = { sport: f.sport, coach: f.coach, minutes: f.minutes, date: f.date, start: f.start, from: f.from }
    const again = (typed: Typed, wrong?: string) => show(c, v, q, { ...typed, note: f.note, nopass: !!f.had && !f.pass, pass: f.pass || undefined, ...(other ? { other } : {}) }, wrong)
    // "Change" also makes this browser forget the number, because somebody else may be using it.
    if (f.do === 'other') { if (key && mine) { forgetBookings(c); await forgetPhone(db, key); deleteCookie(c, 'known', { path: '/' }) } return again({ other: true }) }
    if (f.as === 'known' && !by && !mine) return again({ other: true })
    const name = by?.name ?? mine?.name ?? f.name ?? '', typed = by || mine ? {} : { name, phone: f.phone ?? '' }, proof: Proving = {}
    try {
      const phone = by ? by.phone : mine ? mine.phone : normalPhone(f.phone ?? '', v.dial), asked = await prove(c, v, { f, account: !!by, name, phone, known, key, typed, proof, back: at0(v, q) }, again)
      if (asked) return asked
      // Any court that is free now does. The coach is the one they saw.
      const found = await look(db, v, q), s = found.picked, coach = Number(f.coach) || 0
      if (!s || s.coach.id !== coach) throw new AppError('err_taken', 409)
      const seen = (n?: string) => (/^\d+$/.test(n ?? '') ? Number(n) : -1), input = { court_id: s.court.id, coach, date: found.date, start_min: s.min, minutes: found.minutes, seen_minor: seen(f.seen), seen_deposit: seen(f.dep), source: 'web' as const, channel: B.isChannel(f.from) ? f.from : undefined, note: f.note, pass: by ? Number(f.pass) || undefined : undefined }
      if (by) return go(c, `/bookings/${(await B.book(db, by, input)).id}`)
      if (!v.is_sample) await visit(c, 'book', v.id)
      const b = await B.book(db, { guest: true, visitor: await visitor(c), name, phone: phone ?? '', lang: c.get('lang') }, { ...input, channel: input.channel ?? 'link' })
      keepBooking(c, b.guest_token!, base.startsWith('https:')); deleteCookie(c, 'bk_note', { path: '/b' })
      return go(c, B.pageOf(b))
    } catch (e) {
      if (!(e instanceof AppError) || ['err_not_bookable', 'err_date', 'err_duration'].includes(e.key)) throw e
      c.set('problem', e.key)
      return again({ ...typed, ...proof }, e.key)
    }
  })
}
