/** The alerts page, and the words an alert uses there and on a phone's lock screen. */
import * as N from '../core/alerts.ts'
import { today } from '../core/base.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { CourtTag, courtColors } from './court.tsx'
import { fmtDay, fmtTime, hasKey, isLang, money, translator } from './i18n.ts'
import * as C from './ui.tsx'
import { Logo } from './venuebar.tsx'

export function alertWords(a: N.Alert, lang: string) {
  const l = isLang(lang) ? lang : 'en', t = translator(l), { sport, at, tz } = a.vars, d = at && new Date(at)
  return {
    title: t(a.kind === 'book_moved' && a.vars.cur ? 'a_book_dearer' : `a_${a.kind}`, { w: a.from_name || a.vars.who || t('a_someone'), c: a.vars.cup ?? '', n: a.vars.n ?? 0, ...(a.vars.cur ? { from: money(l, a.vars.from!, a.vars.cur), to: money(l, a.vars.to!, a.vars.cur) } : {}) }),
    body: [a.kind === 'remind' && a.vars.who, sport && hasKey(sport) && t(sport), d && tz && `${fmtDay(d, l, tz, t)} ${fmtTime(d, l, tz)}`].filter(Boolean).join(l === 'ar' ? '، ' : ', '),
  }
}

/** What it is about, as a picture. */
const ICON: Partial<Record<N.Kind, string>> = { request: 'clock', booked: 'check', freed: 'shut', remind: 'chat', tax: 'coins', book_yes: 'check', book_no: 'shut', book_off: 'shut', book_moved: 'undo', book_less: 'prices', book_free: 'prices', book_soon: 'clock', book_changed: 'undo', book_late: 'late', ran_out: 'late', pool_check: 'clock', pool_back: 'undo', pool_done: 'check', pool_late: 'late', shop_added: 'bag' }
/** Four kinds of news a venue gets about a customer: said as "Sara wants to book". */
const DOES = { request: 'al_request', booked: 'al_booked', freed: 'al_freed', book_changed: 'al_changed', shop_added: 'al_shop' } as Partial<Record<N.Kind, string>>
/** Good news is green, a customer who waits is amber, a court that is free again is red. */
const TONE: Partial<Record<N.Kind, string>> = { request: 'wait', booked: 'ok', book_yes: 'ok', freed: 'bad', book_off: 'bad', book_no: 'bad', book_late: 'bad', ran_out: 'bad', pool_check: 'wait', pool_back: 'wait', pool_done: 'ok', pool_late: 'bad' }
/** One alert as one line: who did what, when, where, how much. The whole line opens it, and opening reads it. Only a customer who waits for an answer has buttons. */
const One = ({ x, a, color }: { x: C.Ctx; a: N.News; color: (id: number) => string }) => {
  const { t } = x, b = a.b, does = DOES[a.kind], asks = a.kind === 'request' && b?.status === 'pending' && b.mine, venue = b ? x.mine.find((v) => v.id === b.venue_id) : x.mine.find((v) => v.slug === a.vars.slug), said = alertWords(a, x.lang)
  const state = !b || !b.mine ? '' : a.kind === 'request' ? { confirmed: 'al_yes', completed: 'al_yes', no_show: 'al_yes', declined: 'al_no', expired: 'al_late', cancelled: 's_cancelled' }[b.status] : a.kind === 'booked' && b.status === 'cancelled' ? 's_cancelled' : ''
  return <li id={`n${a.id}`} class={`al ${a.read ? '' : 'new'}`}><i class={`al-i ${TONE[a.kind] ?? ''}`} aria-hidden="true"><C.Icon name={ICON[a.kind] ?? 'bell'} /></i>
    <a class="al-w" href={`/alerts/${a.id}`}>{!a.read && <span class="sr">{t('al_new')}{x.comma}</span>}<b>{does ? a.from_name || a.vars.who || t('a_someone') : said.title}</b>{does && <> <span>{t(does)}</span></>}</a>
    <div class="al-t num">{b ? <>{C.fmtDayShort(today(b.tz, new Date(b.starts)), x.lang)}{x.comma}{C.fmtSpan(new Date(b.starts), new Date(b.ends), x.lang, b.tz)}</> : !does && said.body}</div>
    <div class="al-c">{b && <CourtTag c={{ name: b.court, sport: b.sport }} color={b.mine ? color(b.court_id) : undefined} />}{venue && x.mine.length > 1 && <span class="soft">{C.venueName(x, venue)}</span>}</div>
    <div class="al-p num">{b && <b>{b.price ? C.money(x.lang, b.price, b.cur) : t('p_free')}</b>}</div>
    {state && <p class={`al-st ${state === 'al_yes' ? 'ok' : state === 'al_late' ? 'wait' : ''}`}>{t(state)}</p>}{asks && <div class="al-s">{(['confirm', 'decline'] as const).map((k) => <C.Post to={`/manage/${b!.slug}/bookings/${a.booking_id}`} fields={{ action: k, back: 'alerts' }} label={t(k === 'confirm' ? 'accept' : 'decline')} cls={k === 'confirm' ? 'sm' : 'bad sm'} />)}</div>}</li>
}

export function registerAlerts(app: App, { db, me, form, go }: Kit) {
  app.get('/alerts', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, list = await N.news(db, user, x.players || !!x.duels), fresh = list.filter((a) => !a.read).length, venue = x.mine.length > 0
    const ids = [...new Set(list.flatMap((a) => (a.b?.mine ? [a.b.venue_id] : [])))], color = courtColors((await Promise.all(ids.map((id) => V.courts(db, id)))).flat(), x.mine)
    const asks = list.filter((a) => a.kind === 'request' && a.b?.status === 'pending' && a.b.mine), rest = list.filter((a) => !asks.includes(a)), tz = x.city.tz, T = today(tz)
    // The oldest question first: that customer waits longest. All other news by the day it came.
    const days = [...Map.groupBy(rest, (a) => today(tz, new Date(a.created_at)))]
    const Group = ({ title, list, id }: { title: string; list: N.News[]; id: string }) => <section class="al-g" aria-labelledby={id}><h2 id={id}>{title}</h2><ul class="als">{list.map((a) => <One x={x} a={a} color={color} />)}</ul></section>
    return c.html(<C.Page x={x} title={t('alerts')}><div class="row between al-h"><div><h1 id="al-t">{t('alerts')}</h1>{list.length > 0 && <p class="soft num">{t(fresh ? (fresh === 1 ? 'al_n1' : 'al_n') : 'al_n0', { n: fresh })}</p>}</div>{fresh > 0 && <C.Post to="/alerts/read" label={t('al_all')} cls="quiet sm" />}<a class="al-x" data-news-shut href={venue ? '/manage/home' : '/'} aria-label={t('v_close')} title={t('v_close')}>×</a></div>
      {list.length ? <div class="panel al-box">{asks.length > 0 && <Group id="al-ask" title={t('al_asks')} list={[...asks].reverse()} />}{days.map(([d, l]) => <Group id={`al-${d}`} title={d === T ? t('today') : fmtDay(new Date(l[0]!.created_at), x.lang, tz, t)} list={l} />)}</div> : <p class="soft">{t(venue ? 'al_none' : 'alerts_none')}</p>}
      {!x.practice && <section class="panel stack" data-push hidden><p data-ask hidden>{t(venue ? 'al_push' : 'push_text')}</p><button class="btn" data-ask hidden>{t('push_on')}</button><p data-home hidden>{t('push_home')}</p><p data-on hidden>{t('push_is_on')}</p><button class="btn quiet" data-on hidden>{t('push_off')}</button><p data-blocked hidden>{t('push_blocked')}</p></section>}
    </C.Page>)
  })
  // Pressing one reads it, and leads to what it is about.
  app.get('/alerts/:id{[0-9]{1,15}}', async (c) => {
    const user = me(c), n = Number(c.req.param('id')), a = await N.alertOf(db, user, n)
    await N.markRead(db, user, n)
    return c.redirect(a ? N.linkOf(a) : '/alerts')
  })
  app.post('/alerts/read', async (c) => { await N.markRead(db, me(c)); return go(c, '/alerts', 'al_done') })
  app.get('/push/key', async (c) => { me(c); return c.json({ key: (await N.pushKeys(db)).publicKey }) })
  app.post('/push', async (c) => { const f = await form(c); await N.addDevice(db, me(c), { endpoint: f.endpoint, p256dh: f.p256dh, auth: f.auth }); return c.json({ ok: true }) })
  app.post('/push/remove', async (c) => { await N.removeDevice(db, me(c), (await form(c)).endpoint ?? ''); return c.json({ ok: true }) })
}
