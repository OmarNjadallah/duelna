/** Upkeep of a court: what comes back and when, one press for done, and the last times. */
import type { Child } from 'hono/jsx'
import * as K from '../core/upkeep.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { Meter, share } from './chart.tsx'
import { CourtTag } from './court.tsx'
import { Need } from './need.tsx'
import { Pills } from './pick.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'
import { deskOf } from './venuebar.tsx'

const Done = ({ x, v, u, home }: { x: C.Ctx; v: V.Venue; u: K.Task; /** Pressed on the bookings page, which it then comes back to. */ home?: string }) => <form method="post" action={`/manage/${v.slug}/upkeep/${u.id}/done`}><input type="hidden" name="seen" value={String(+u.since)} />{home && <input type="hidden" name="back" value={home} />}<button class="btn quiet sm" aria-label={`${x.t('up_done')}: ${u.name}${x.comma}${u.court}`}><C.Icon name="check" />{x.t('up_done')}</button></form>
const far = (x: C.Ctx, u: K.Task) => x.t(`up_${u.due ? 'over' : 'gone'}_${u.every_hours ? 'hours' : 'days'}`, { n: u.gone, m: u.every })

/** What is due, under "needs you". One thing is a line, several open under theirs. */
export const Duties = ({ x, list, color, home, open }: { x: C.Ctx; list: { v: V.Venue; u: K.Task }[]; color: (id: number) => string; home?: string; open?: boolean }) => { const { t } = x, one = list.length === 1 ? list[0] : undefined, head = <h3><C.Icon name="setup" />{t('up_title')}</h3>
  if (one) return <div class="nd line" id="upkeep">{head}<p class="num">{t('up_n1', { t: one.u.name, c: one.u.court })}{x.comma}{far(x, one.u)}</p><Done x={x} v={one.v} u={one.u} home={home ?? one.v.slug} /></div>
  return <Need id="upkeep" icon="setup" title={t('up_title')} sum={t('up_n', { n: list.length })} open={open}>
    <ul class="rm-in upks">{list.map(({ v, u }) => <li><b>{u.name}</b><CourtTag c={{ name: u.court, sport: u.sport }} color={color(u.court_id)} /><span class="soft num">{far(x, u)}</span><Done x={x} v={v} u={u} home={home ?? v.slug} /></li>)}</ul></Need> }

/** Names to start from. How often is up to the venue, so nothing is filled in as if it were a rule. */
const IDEAS: Record<string, string[]> = { soccer: ['up_i_turf', 'up_i_net'], padel: ['up_i_sand', 'up_i_net'], tennis: ['up_i_net'], default: ['up_i_floor'] }
/** In the court's own drawer, under its other settings. */
export const Upkeep = ({ x, v, c, list, children }: { x: C.Ctx; v: V.Venue; c: V.Court; list: K.Task[]; /** Other rare things about the court. */ children?: Child }) => { const { t } = x, id = `upk-${c.id}`, ideas = [...(IDEAS[c.sport] ?? IDEAS.default!), 'up_i_lights'].map((k) => t(k)).filter((n) => !list.some((u) => u.name === n))
  return <div class="upkeep">{list.length > 0 && <><h4>{t('up_title')}</h4><ul class="upks">{list.map((u) => <li><b>{u.name}</b>
      <div class="num"><span>{u.due && <><b class="wait">{t('up_due')}</b>{x.comma}</>}{far(x, u)}</span><Meter x={x} part={share(u.gone, u.every)} /></div>
      <Done x={x} v={v} u={u} />
      <details><summary>{t('up_log')}</summary><div class="f-more stack">{u.done.length ? <ul class="uplog num">{u.done.map((d) => <li>{C.fmtDay(d.at, x.lang, v.tz, t)}{x.comma}{C.fmtTime(d.at, x.lang, v.tz)}{d.who && <span class="soft">{x.comma}{d.who}</span>}{d.played_min > 0 && <span class="soft">{x.comma}{t('up_after', { n: Math.round(d.played_min / 60) })}</span>}</li>)}</ul> : <p class="soft">{t('up_never')}</p>}
        <C.Post to={`/manage/${v.slug}/upkeep/${u.id}/off`} label={t('up_off')} cls="quiet sm" /></div></details></li>)}</ul></>}
    <div class="rares"><details name={`rare-${c.id}`}><summary><C.Icon name="setup" /><span><b>{t('up_add')}</b><small>{t('up_add_l', { t: ideas[0]! })}</small></span></summary><form class="f f-more" method="post" action={`/manage/${v.slug}/upkeep`} data-new><input type="hidden" name="court" value={String(c.id)} />
      <label>{t('up_what')}<input name="name" maxlength={60} list={id} placeholder={ideas[0]} autocomplete="off" required /></label><datalist id={id}>{ideas.map((n) => <option value={n}></option>)}</datalist>
      <div class="inline"><label>{t('up_every')}<input name="every" type="number" min={1} max={5000} inputmode="numeric" required /></label><Pills name="by" legend={t('up_every')} bare value="hours" options={[['hours', t('up_hours')], ['days', t('up_days')]]} /></div>
      <button class="btn">{t('up_add')}</button></form></details>{children}</div></div> }

export function registerUpkeep(app: App, { db, me, form, go, id }: Kit) {
  app.post('/manage/:slug/upkeep', async (c) => { const f = await form(c), v = await V.getVenue(db, c.req.param('slug')); await K.addTask(db, me(c), v, { court_id: Number(f.court), name: f.name ?? '', every: f.every, by: f.by ?? '' }); return go(c, settingUrl(v.slug, `court-${Number(f.court)}`), 'up_added') })
  app.post('/manage/:slug/upkeep/:id/:what{done|off}', async (c) => {
    const f = await form(c), user = me(c), v = await V.getVenue(db, c.req.param('slug')), what = c.req.param('what'), u = (await K.upkeep(db, user, v)).find((k) => k.id === id(c))
    if (what === 'done') await K.doneTask(db, user, v, id(c), Number(f.seen) || undefined); else await K.endTask(db, user, v, id(c))
    return go(c, f.back ? deskOf(f.back, v) : settingUrl(v.slug, `court-${u!.court_id}`), what === 'done' ? 'up_did' : 'up_offed')
  })
}
