/** Coaches: their week in the calendar, their settings, what the venue owes them, and the page each has on their own phone. */
import { AppError, addDays, at, isDate, major, parseMoney, today, weekday } from '../core/base.ts'
import { coachFeed } from '../core/calendars.ts'
import * as K from '../core/coaches.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { Mark } from './court.tsx'
import { dayNames, weekSpan } from './i18n.ts'
import { waLink } from './link.tsx'
import { Pills } from './pick.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'
import { Logo, deskOf } from './venuebar.tsx'

export interface Teaching { v: V.Venue; list: Awaited<ReturnType<typeof K.coachWeek>> }
const pageOf = (base: string, c: Pick<K.Coach, 'token'>) => `${base}/coach/${c.token}`
export const Face = ({ name }: { name: string }) => <i class="coface" aria-hidden="true">{[...name.trim()][0]}</i>
const nLessons = (x: C.Ctx, n: number) => x.t(n === 1 ? 'co_ln1' : 'co_ln', { n })
const dayShort = (x: C.Ctx, d: string) => dayNames(x.lang)[weekday(d)]!.replace(/^ال/, '')
/** What a coach gets, in a few words. */
const terms = (x: C.Ctx, v: Pick<V.Venue, 'currency'>, c: K.Coach) => [x.t('co_an_hour', { p: C.money(x.lang, c.price_minor, v.currency) }), c.pay_percent !== null ? x.t('co_gets_p', { n: c.pay_percent }) : x.t('co_gets_h', { p: C.money(x.lang, c.pay_minor!, v.currency) })].join(x.comma)

/** The sum they are owed is there already, so paying it is one press more. */
export const PayCoach = ({ x, v, c, back, quiet }: { x: C.Ctx; v: V.Venue; c: Pick<K.Coach, 'id' | 'name'> & { owed: number }; back: string; quiet?: boolean }) => { const { t } = x
  return <><button type="button" class={`btn sm ${quiet ? 'quiet' : ''}`} popovertarget={`pay-${c.id}`} aria-label={t('co_pay_n', { n: c.name })}>{t('co_pay')}</button>
    <div class="pop" id={`pay-${c.id}`} popover="auto"><form class="f" method="post" action={`/manage/${v.slug}/coaches/${c.id}`}><input type="hidden" name="what" value="pay" /><input type="hidden" name="seen" value={String(c.owed)} /><input type="hidden" name="back" value={back} /><h2>{t('co_pay_n', { n: c.name })}</h2>
      <label>{t('co_amount', { c: v.currency })}<input name="amount" inputmode="decimal" autocomplete="off" value={major(c.owed, v.currency)} required /></label><button class="btn full">{t('co_paid_btn')}</button><p class="soft">{t('co_pay_s')}</p></form></div></>
}
/** The next four weeks. A press takes a day off, another one gives it back. */
const OffDays = ({ x, v, c, date, view }: { x: C.Ctx; v: V.Venue; c: K.Coach & { free: string[] }; date: string; view: string }) => { const { t } = x, T = today(v.tz)
  return <div class="pop" id={`off-${c.id}`} popover="auto"><h2>{t('co_off')}{': '}{c.name}</h2><p class="soft">{t('co_off_s')}</p><form method="post" action={`/manage/${v.slug}/coaches/${c.id}`} class="offgrid"><input type="hidden" name="what" value="off" /><input type="hidden" name="back" value={view} /><input type="hidden" name="date" value={date} />
    {Array.from({ length: 28 }, (_, i) => addDays(T, i)).map((d) => { const off = c.free.includes(d); return <button name="day" value={`${d}:${off ? 0 : 1}`} aria-pressed={off ? 'true' : 'false'} aria-label={C.fmtDay(d, x.lang, v.tz)}><small>{dayShort(x, d)}</small><b class="num">{+d.slice(8)}</b></button> })}</form></div>
}
/** One of the calendar's views: seven days of every coach. */
export const CoachWeeks = ({ x, groups, date, home, color, base }: { x: C.Ctx; groups: Teaching[]; date: string; home?: string; color: (id: number) => string; base: string }) => {
  const { t } = x, many = groups.length > 1, days = Array.from({ length: 7 }, (_, i) => addDays(date, i)), back = home ?? ''
  if (!groups.some((g) => g.list.length)) return <div class="rowset co-none"><p>{t('co_none')}</p>{groups.length === 1 && <a class="btn" href={settingUrl(groups[0]!.v.slug, 'coaches')}>{t('co_add')}</a>}</div>
  return <div class="co-list">{groups.flatMap(({ v, list }) => list.map((c) => { const T = today(v.tz), clock = (d: Date) => C.fmtTime(d, x.lang, v.tz)
    return <section class="co" id={`co${c.id}`} data-land><header><Face name={c.name} /><div class="co-name"><h3>{c.name}</h3><p class="soft num">{[many && C.venueName(x, v), c.closed ? t('co_left') : t('co_an_hour', { p: C.money(x.lang, c.price_minor, v.currency) }), c.lessons.length > 0 && nLessons(x, c.lessons.length)].filter(Boolean).join(x.comma)}</p></div>
        <div class="co-do">{c.owed > 0 ? <span class="co-owed num"><small>{t('co_owed')}</small><b>{C.money(x.lang, c.owed, v.currency)}</b></span> : null}{c.owed > 0 && <PayCoach x={x} v={v} c={c} back={back} />}{!c.closed && <button type="button" class="btn quiet sm" popovertarget={`off-${c.id}`} aria-label={`${t('co_off')}: ${c.name}`}>{t('co_off')}</button>}{!c.closed && <a class="btn quiet sm say" href={waLink(t('co_wa', { n: c.name, v: C.venueName(x, v), u: pageOf(base, c) }), c.phone ?? '')} target="_blank" rel="noopener" aria-label={`${t('co_send')}: ${c.name}`}><C.Icon name="chat" />{t('co_send')}</a>}</div>
        {!c.closed && <OffDays x={x} v={v} c={c} date={date} view={back} />}</header>
      <div class="co-week">{days.map((d) => { const off = c.off.includes(d), own = c.lessons.filter((l) => today(v.tz, l.starts) === d); return <div class={`co-day ${off ? 'off' : ''} ${d === T ? 'now' : ''} ${own.length || off ? '' : 'bare'}`}><h4><span>{dayShort(x, d)}</span> <b class="num">{+d.slice(8)}</b></h4>
        <div class="co-slots">{own.map((l) => <a class={`bk ${l.status}`} data-peek href={`/manage/${v.slug}/bookings/${l.id}`} style={`--c:${color(l.court_id)}`} title={`${l.customer_name}${x.comma}${l.court}${x.comma}${clock(l.starts)} – ${clock(l.ends)}`}><span class="num">{clock(l.starts)}</span><b dir="auto">{l.customer_name}</b></a>)}
          {off ? <span class="co-off">{t('co_off_day')}</span> : !c.closed && d >= T && <a class="co-add" data-add data-ask data-coach={c.id} data-v={v.id} data-d={d} href={`?date=${d}&add=1&coach=${c.id}#add`} aria-label={`${t('co_lesson')}: ${c.name}${x.comma}${C.fmtDay(d, x.lang, v.tz)}`} title={t('co_lesson')}><C.Icon name="plus" /></a>}</div></div> })}</div></section> }))}</div>
}
/** Who teaches, in the box that adds a booking. Left out where nobody does. */
export const CoachSelect = ({ x, list, value }: { x: C.Ctx; list: { id: number; name: string; venue_id?: number; price_minor: number; currency: string }[]; value?: number }) => !list.length ? null : <label class="onlybook coachpick">{x.t('co_coach')}<select name="coach"><option value="">{x.t('co_no')}</option>{list.map((c) => <option value={c.id} data-v={c.venue_id} selected={c.id === value}>{c.name}{x.comma}{x.t('co_an_hour', { p: C.money(x.lang, c.price_minor, c.currency) })}</option>)}</select></label>

/** What Finance says about them: one line each, with the way to pay. */
export const CoachesOwed = ({ x, rows, back }: { x: C.Ctx; rows: { v: V.Venue; c: K.Coach & { owed: number } }[]; back: string }) => { const { t } = x, sums = new Map<string, number>(); for (const { v, c } of rows) sums.set(v.currency, (sums.get(v.currency) ?? 0) + c.owed)
  return !rows.length ? null : <section class="mo-part panel" id="coaches" data-fold="coaches" data-live="coaches"><div class="mo-head"><div><h2 class="num">{t('co_fin', { p: [...sums].map(([k, n]) => C.money(x.lang, n, k)).join(x.comma) })}</h2></div></div>
    <ul class="mo-rows co-rows">{rows.map(({ v, c }) => <li><div class="mo-who"><h3>{c.name}</h3>{x.mine.length > 1 && <p class="soft">{C.venueName(x, v)}</p>}</div><p class="mo-sumof num"><b>{C.money(x.lang, c.owed, v.currency)}</b></p><PayCoach x={x} v={v} c={c} back={back} quiet /></li>)}</ul></section>
}

/** Name, price, and what they get. Only the field of the chosen way to pay shows. */
const CoachForm = ({ x, v, c, sports }: { x: C.Ctx; v: V.Venue; c?: K.Coach; sports: string[] }) => { const { t } = x, cur = { c: v.currency }
  return <form class="f coachform" method="post" action={`/manage/${v.slug}/coaches`}>{c && <input type="hidden" name="id" value={String(c.id)} />}
    <div class="cols"><label>{t('name')}<input name="name" maxlength={60} autocomplete="off" value={c?.name ?? ''} required /></label><label><span>{t('phone')} <span class="soft">({t('optional')})</span></span><input name="phone" type="tel" dir="ltr" autocomplete="off" value={c?.phone ?? ''} /></label></div>
    <label>{t('co_price', cur)}<input name="price" inputmode="decimal" autocomplete="off" value={c ? major(c.price_minor, v.currency) : ''} required /></label>
    <Pills name="pay" legend={t('co_gets')} value={c && c.pay_percent === null ? 'hour' : 'percent'} options={[['percent', t('co_share')], ['hour', t('co_hour')]]} />
    <label class="by-percent">{t('co_percent')}<input name="percent" inputmode="numeric" autocomplete="off" value={String(c?.pay_percent ?? 50)} /></label><label class="by-hour">{t('co_sum', cur)}<input name="hour" inputmode="decimal" autocomplete="off" value={c?.pay_minor != null ? major(c.pay_minor, v.currency) : ''} /></label>
    {sports.length > 1 && <fieldset class="pills"><legend>{t('co_sports')}</legend><div class="pick">{sports.map((s) => <label><input type="checkbox" name="sport" value={s} checked={!c || K.teaches(c, s)} /><span>{t(s)}</span></label>)}</div></fieldset>}
    <label class="opt"><input class="sw" type="checkbox" role="switch" name="online" value="1" checked={c?.online ?? true} /><span><b>{t('co_online')}</b></span></label>
    <div class="row"><button class="btn">{t(c ? 'save' : 'co_add')}</button><button type="button" class="btn quiet js" hidden data-shut>{t('cancel')}</button></div></form>
}
/** The drawer in Settings. */
export const Coaches = ({ x, v, list, base, sports }: { x: C.Ctx; v: V.Venue; list: K.Coach[]; base: string; sports: string[] }) => { const { t } = x, to = (c: K.Coach) => `/manage/${v.slug}/coaches/${c.id}`
  return <>{list.length > 0 && <ul class="list coachlist">{list.map((c) => <li><div class="co-line"><Face name={c.name} /><div class="co-name"><b>{c.name}</b><small class="soft num">{terms(x, v, c)}</small></div><a class="btn quiet sm say" href={waLink(t('co_wa', { n: c.name, v: C.venueName(x, v), u: pageOf(base, c) }), c.phone ?? '')} target="_blank" rel="noopener" aria-label={`${t('co_send')}: ${c.name}`}><C.Icon name="chat" />{t('co_send')}</a></div>
      <details class="co-edit"><summary class="aslink">{t('pk_edit')}</summary><div class="stack f-more"><CoachForm x={x} v={v} c={c} sports={sports} /><div class="row"><a class="btn quiet sm" href={`/coach/${c.token}`} target="_blank">{t('co_see')}</a><C.Sure to={to(c)} fields={{ what: 'link' }} label={t('co_link')} text={t('co_link_s')} yes={t('co_link')} no={t('cancel')} cls="quiet sm" /><C.Sure to={to(c)} fields={{ what: 'close' }} label={t('co_leave')} text={t('co_leave_s')} yes={t('co_leave')} no={t('cancel')} cls="bad sm" /></div></div></details></li>)}</ul>}
    {list.length > 0 && <p class="soft hint">{t('co_send_s')}</p>}
    <details class="unfold" open={!list.length}><summary class="btn">{t('co_add')}</summary><CoachForm x={x} v={v} sports={sports} /></details></>
}

// ---- The coach's own page ----

const Lesson = ({ x, v, l }: { x: C.Ctx; v: V.Venue; l: K.Lesson }) => { const { t } = x, time = (d: Date) => C.fmtTime(d, x.lang, v.tz)
  return <li class={`cp-l ${l.status}`}><p class="cp-time num"><b>{time(l.starts)}</b><small>{time(l.ends)}</small></p><div><h3 dir="auto">{l.customer_name}</h3><p class="ctag"><Mark sport={l.sport} /><span>{l.court}</span></p>{l.note && <p class="soft" dir="auto">{l.note}</p>}{l.status === 'pending' && <p class="wait">{t('cp_ask')}</p>}{l.status === 'no_show' && <p class="bad">{t('no_show')}</p>}</div><b class="num cp-pay">{C.money(x.lang, l.pay, v.currency)}</b></li>
}
/** Made for one hand on a phone: what comes next, the week to press on, the chosen day, and the money. */
const CoachPage = ({ x, v, c, p, day }: { x: C.Ctx; v: V.Venue; c: K.Coach; p: Awaited<ReturnType<typeof K.coachPage>>; day: string }) => {
  const { t } = x, T = today(v.tz), to = `/coach/${c.token}`, cash = (n: number) => C.money(x.lang, n, v.currency), days = Array.from({ length: 7 }, (_, i) => addDays(p.from, i)), on = (d: string) => p.lessons.filter((l) => today(v.tz, l.starts) === d), list = on(day), off = p.off.includes(day), n = p.next, mins = n ? Math.round((+n.starts - Date.now()) / 6e4) : 0
  const wait = n && (mins <= 0 ? t('cp_now') : mins < 1440 ? new Intl.RelativeTimeFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'always' }).format(mins < 60 ? mins : Math.round(mins / 60), mins < 60 ? 'minute' : 'hour') : C.fmtDay(n.starts, x.lang, v.tz, t))
  const step = (d: string, key: string, path: string) => <a class="btn quiet arrow" data-soft href={`${to}?day=${d}`} aria-label={t(key)}><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path} /></svg></a>
  return <C.Page x={x} title={`${t('cp_title')}${x.comma}${C.venueName(x, v)}`} narrow lean>
    <header class="dk-top cp-top"><Logo x={x} v={v} /><div><h1>{c.name}</h1><p class="soft">{C.venueName(x, v)}</p></div></header>
    <section class="panel cp-next" data-live="next"><p>{t('cp_next')}</p>{n ? <><h2 class="num">{C.fmtTime(n.starts, x.lang, v.tz)} <small>{wait}</small></h2><p class="cp-who"><b dir="auto">{n.customer_name}</b><span class="ctag"><Mark sport={n.sport} /><span>{n.court}</span></span></p></> : <h2>{t('cp_none')}</h2>}</section>
    <section class="panel cp-week" data-live="week"><div class="cp-head"><h2>{p.from === T ? t('cp_week') : weekSpan(p.from, days[6]!, x.lang)}</h2><span class="steps2">{p.from > T ? step(addDays(p.from, -7) < T ? T : addDays(p.from, -7), 'cp_prev', 'M12.5 4l-6 6 6 6') : <span class="btn quiet arrow off" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 4l-6 6 6 6" /></svg></span>}{step(addDays(p.from, 7), 'cp_later', 'M7.5 4l6 6-6 6')}</span></div>
      <nav class="cp-days" aria-label={t('cal_days')}>{days.map((d) => { const k = on(d).length; return <a data-soft href={`${to}?day=${d}${p.from === T ? '' : `&from=${p.from}`}`} aria-current={d === day ? 'date' : undefined} class={p.off.includes(d) ? 'off' : undefined} aria-label={`${C.fmtDay(d, x.lang, v.tz)}${x.comma}${p.off.includes(d) ? t('cp_is_off') : nLessons(x, k)}`}><small>{dayShort(x, d)}</small><b class="num">{+d.slice(8)}</b><i class="num">{p.off.includes(d) ? '–' : k || ''}</i></a> })}</nav>
      <h3 class="cp-day">{C.fmtDay(day, x.lang, v.tz, t)}</h3>
      {list.length > 0 ? <ul class="cp-list">{list.map((l) => <Lesson x={x} v={v} l={l} />)}</ul> : <p class="soft">{t(off ? 'cp_is_off' : 'cp_day0')}</p>}
      {day >= T && (off || !list.length) && <form method="post" action={to}><input type="hidden" name="from" value={p.from} /><button class="btn quiet full" name="day" value={`${day}:${off ? 0 : 1}`}>{t(off ? 'cp_back' : 'cp_take')}</button></form>}</section>
    <section class="panel cp-money" data-live="money"><p>{t('cp_owed')}</p><h2 class="num">{p.owed > 0 ? cash(p.owed) : t('cp_owed0')}</h2>
      {p.waiting.length > 0 && <details><summary>{t(p.waiting.length === 1 ? 'cp_for1' : 'cp_for', { n: p.waiting.length })}</summary><ul class="cp-sums num">{p.waiting.map((l) => <li><span>{C.fmtDay(l.starts, x.lang, v.tz, t)}<small dir="auto">{l.customer_name}</small></span><b>{cash(l.pay)}</b></li>)}</ul></details>}
      {p.paid.length > 0 && <details><summary>{t('cp_got')}</summary><ul class="cp-sums num">{p.paid.map((k) => <li><span>{C.fmtDay(k.day, x.lang, 'UTC')}</span><b class="ok">{cash(k.minor)}</b></li>)}</ul></details>}</section>
    <p><a class="btn quiet full" href={`${to}/lessons.ics`}><C.Icon name="desk" />{t('cp_cal')}</a></p>
  </C.Page>
}

export function registerCoaches(app: App, { db, cfg, me, id, form, go }: Kit) {
  const venue = (c: Ctx) => V.getVenue(db, c.req.param('slug') ?? ''), home = (v: V.Venue) => settingUrl(v.slug, 'coaches')
  const own = (f: Record<string, string>, v: V.Venue) => f.back?.startsWith('money') ? `/manage/money${/^money\?[\w=&-]*$/.test(f.back) ? f.back.slice(5) : ''}` : `${deskOf(f.back, v)}?view=coaches${isDate(f.date) ? `&date=${f.date}` : ''}`
  app.post('/manage/:slug/coaches', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c), pay = f.pay === 'hour' ? 'hour' : 'percent'
    const sports = [(await c.req.parseBody({ all: true })).sport ?? []].flat().map(String)
    await K.saveCoach(db, user, v, { sports, online: f.online === '1', id: Number(f.id) || undefined, name: f.name, phone: f.phone, price_minor: parseMoney(f.price ?? '', v.currency), pay, percent: f.percent, hour_minor: pay === 'hour' ? parseMoney(f.hour ?? '', v.currency) : undefined })
    return go(c, home(v), f.id ? 'co_saved' : 'co_added', { n: f.name ?? '' })
  })
  app.post('/manage/:slug/coaches/:id', async (c) => {
    const user = me(c), f = await form(c), v = await venue(c), n = id(c), name = async () => (await db.one<{ name: string }>(`select name from coaches where id=$1 and venue_id=$2`, [n, v.id]))?.name ?? ''
    switch (f.what) {
      case 'pay': { const minor = parseMoney(f.amount ?? '', v.currency); await K.payCoach(db, user, v, n, minor, Number(f.seen)); return go(c, own(f, v), 'co_paid', { p: C.money(c.get('x').lang, minor, v.currency), n: await name() }) }
      case 'off': { const [day, on] = (f.day ?? '').split(':'); await K.setOff(db, user, v, n, day ?? '', on === '1'); return go(c, own(f, v), on === '1' ? 'co_off_on' : 'co_off_off') }
      case 'link': await K.newLink(db, user, v, n); return go(c, home(v), 'co_new_link')
      case 'close': await K.closeCoach(db, user, v, n); return go(c, home(v), 'co_gone', { n: await name() })
      default: throw new AppError('err_input')
    }
  })

  // Whoever has the address sees it, so it is kept out of search engines and out of the address other sites are told.
  const quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex') }
  const TOKEN = '/coach/:token{[\\w-]{32}}'
  app.get(TOKEN, async (c) => {
    quiet(c)
    const { coach, venue: v } = await K.coachBy(db, c.req.param('token')), T = today(v.tz), q = c.req.query(), day = isDate(q.day) && q.day >= T && q.day <= addDays(T, 180) ? q.day : T, from = isDate(q.from) && q.from >= T && q.from <= day && addDays(q.from, 6) >= day ? q.from : day <= addDays(T, 6) ? T : day
    const x = c.get('x'); return c.html(<CoachPage x={{ ...x, user: undefined, mine: [], venueSide: false, unread: 0, offers: undefined }} v={v} c={coach} day={day} p={await K.coachPage(db, coach, v, from)} />)
  })
  app.post(TOKEN, async (c) => {
    quiet(c)
    const f = await form(c), { coach, venue: v } = await K.coachBy(db, c.req.param('token')), [day, on] = (f.day ?? '').split(':')
    await K.setOff(db, coach, v, coach.id, day ?? '', on === '1')
    return go(c, `/coach/${coach.token}?day=${day}${isDate(f.from) && f.from !== today(v.tz) ? `&from=${f.from}` : ''}`, on === '1' ? 'co_off_on' : 'co_off_off')
  })
  app.get(`${TOKEN}/lessons.ics`, async (c) => { quiet(c); const { coach, venue: v } = await K.coachBy(db, c.req.param('token')); return c.body(await coachFeed(db, coach, v), 200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="lessons.ics"' }) })
}
