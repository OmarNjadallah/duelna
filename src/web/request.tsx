/**
 * "Is this time free?" at a venue that hasn't joined: making the link, and the page behind it.
 * Everybody who has the link sees the same request and can answer it, also whoever it is forwarded to. So the page shows as little as it can, gives no way into the venue,
 * and calls an answer an answer and never a booking. An answer only comes from pressing a button: opening the link, as WhatsApp does for its preview, changes nothing.
 */
import { getCookie, setCookie } from 'hono/cookie'
import { AppError } from '../core/base.ts'
import * as R from '../core/requests.ts'
import * as V from '../core/venues.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { canAsk, chatOf, mapUrl } from './doors.tsx'
import { Drafted } from './draft.tsx'
import * as C from './ui.tsx'

/** The requests this browser made, so that whoever asked sees the answer and not the buttons to give one. */
const KEPT = 'asked', mineOf = (c: Ctx) => (getCookie(c, KEPT) ?? '').split('.').filter(Boolean)

export function registerRequests(app: App, { db, cfg, form, go, visit }: Kit) {
  const base = cfg.baseUrl, quiet = (c: Ctx) => { c.header('referrer-policy', 'same-origin'); c.header('cache-control', 'private, no-store'); c.header('x-robots-tag', 'noindex') }

  app.post('/ask', async (c) => {
    const f = await form(c), x = c.get('x'), { t } = x
    quiet(c)
    try {
      const v = await V.getVenue(db, f.venue ?? '')
      if (!canAsk(v)) throw new AppError('err_not_found', 404)
      await visit(c, 'requestAt', v.id); await visit(c, 'request')
      const token = await R.askVenue(db, v, f), page = `${base}/ask/${token}`
      setCookie(c, KEPT, [token, ...mineOf(c)].slice(0, 12).join('.'), { path: '/', httpOnly: true, sameSite: 'Lax', secure: base.startsWith('https:'), maxAge: R.REQUEST_DAYS * 86_400 })
      const text = t('aw_text', { v: C.venueName(x, v), u: page })
      // Only the public site knows the venue's number here. Everywhere else WhatsApp asks who gets it, so nobody who tries the site can write to a real venue by accident.
      return c.json({ text, page: `/ask/${token}`, to: `https://wa.me/${x.real ? chatOf(v) : ''}?text=${encodeURIComponent(text)}` })
    } catch (e) { if (e instanceof AppError) return c.json({ error: t(e.key) }, e.status as 400); throw e }
  })

  app.get('/ask/:token', async (c) => {
    quiet(c)
    const x = c.get('x'), { t } = x, r = await R.requestBy(db, c.req.param('token')), v = await V.getVenue(db, r.slug), own = mineOf(c).includes(r.token), over = r.starts <= new Date(), name = C.venueName(x, v)
    const when = `${C.fmtTime(r.starts, x.lang, v.tz)} – ${C.fmtTime(r.ends, x.lang, v.tz)}`, day = C.fmtDay(r.starts, x.lang, v.tz, t), sport = C.sportName(t, r.sport), wa = own ? chatOf(v) : undefined
    const What = () => <div class="tk"><p class="tk-when"><b class="num">{when}</b><span>{day}</span></p><p><b>{name}</b><span>{sport}</span>{!own && r.name && <span class="soft">{t('rq_from')} <bdi>{r.name}</bdi></span>}</p></div>
    const head = t(over ? 'rq_over' : r.answer ? `rq_c_${r.answer}` : own ? 'rq_wait' : 'rq_ask')
    const Answer = () => <form class="f" method="post" action={`/ask/${r.token}`}><label><span>{t('rq_note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={160} dir="auto" value={r.note} /></label>
      <div class="rq-two"><button class="btn go" name="answer" value="yes">{t('rq_yes')}</button><button class="btn" name="answer" value="no">{t('rq_no')}</button></div></form>
    // The preview in the chat is made of the title and the line under it. It has no name in it.
    return c.html(<C.Page x={x} title={over || r.answer || own ? head : `${sport} · ${C.fmtDay(r.starts, x.lang, v.tz)} · ${when}`} desc={`${t('rq_ask')} ${name}`} narrow lean nav={own ? 'venues' : undefined}><link rel="stylesheet" href="/ask.css" />
      <h1 class={over || !r.answer ? undefined : r.answer === 'yes' ? 'tk-ok' : undefined}>{head}</h1>
      <div class="panel stack wide rq" {...(own && !over ? { 'data-refresh': '30' } : {})}>
        <What />
        {r.note && r.answer && <p dir="auto">{r.note}</p>}
        {own ? <>{!over && <p>{t(r.answer ? 'rq_c_s' : 'rq_wait_s')}</p>}<div class="tk-do">{wa && x.real && !over && <a class="btn" href={`https://wa.me/${wa}`} target="_blank" rel="noopener"><C.Icon name="chat" />{t('rq_chat')}</a>}<a class="btn quiet" href={mapUrl(x, { city: x.cities.find((k) => k.id === v.city_id), sport: r.sport })}><C.Icon name="map" />{t('rq_again')}</a></div></>
          : over ? null : r.answer ? <><p>{t('rq_tell')}</p><details><summary>{t('rq_change')}</summary><Answer /></details></> : <Answer />}
      </div>
      {!own && v.status !== 'live' && <section class="panel stack rq"><Drafted x={x} v={v} /><div class="stack tight"><h2>{t('ls_mine')}</h2><p>{t('rq_join')} {t('beta')}</p></div><a class="btn quiet full" href={`/for-venues/claim/${v.slug}`}>{t('ls_take')}</a></section>}
    </C.Page>)
  })
  app.post('/ask/:token', async (c) => {
    quiet(c)
    const f = await form(c), r = await R.requestBy(db, c.req.param('token'))
    await R.answerRequest(db, r.token, f.answer, f.note)
    return go(c, `/ask/${r.token}`)
  })
}
