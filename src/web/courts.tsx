/** The courts of a venue on their settings page: a row for each with what it is and how it can be booked, and the ways to add, join and place them. Hours and prices are the bars above. */
import * as R from '../core/rules.ts'
import { upkeep } from '../core/upkeep.ts'
import * as V from '../core/venues.ts'
import type { User } from '../core/base.ts'
import type { Db } from '../db.ts'
import type { Child } from 'hono/jsx'
import { Court as Drawing, Mark } from './court.tsx'
import { Hours, usualHours } from './hours.tsx'
import { dayNames } from './i18n.ts'
import { Named, madeOf } from './manage.tsx'
import { Quick } from './quick.tsx'
import { Box, CourtForm, JoinForm, Rest, Row, canJoin } from './setup.tsx'
import * as C from './ui.tsx'
import { Upkeep } from './upkeep.tsx'
import { Logo } from './venuebar.tsx'

/** Where each court stands. A new one is added on the free ground, in a small panel over the map. */
const CourtMap = ({ x, v, courts, color }: { x: C.Ctx; v: V.Venue; courts: V.Court[]; color: (id: number) => string }) => { const { t } = x, boxes = V.layout(courts), big = V.wholes(courts), room = V.freeSpot([...boxes.values()], boxes.get(courts.at(-1)!.id)!); return <>
  <form class="stack wideform" method="post" action={`/manage/${v.slug}/map`}><p class="soft hint">{t('map_help')}</p>
    <div class="vmap edit hued" dir="ltr" data-courtmap style={`aspect-ratio:${V.MAP_W}/${V.MAP_H};--cw:${V.MAP_W};--ch:${V.MAP_H}`}>{courts.map((c) => { const b = boxes.get(c.id)!; if (big.includes(c)) return <div class={`vcourt whole${big.some((o) => o.parts.length > c.parts.length && c.parts.every((p) => o.parts.includes(p))) ? ' inner' : ''}`} tabindex={0} role="button" aria-label={`${c.name}${x.comma}${madeOf(x, c, courts)}`} data-parts={c.parts.join(',')} style={`--x:${b.x};--y:${b.y};--w:${b.w};--h:${b.h};--c:${color(c.id)}`}><span dir={x.lang === 'ar' ? 'rtl' : 'ltr'}><b>{c.name} <i>{madeOf(x, c, courts)}</i></b></span></div>; return <div class="vcourt" tabindex={0} role="button" aria-label={`${c.name}${x.comma}${t(c.sport)}`} data-court={String(c.id)} style={`--x:${b.x};--y:${b.y};--w:${b.w};--h:${b.h};--c:${color(c.id)}`}><Drawing sport={c.sport} total={0} filled={0} tall={b.h > b.w} color={color(c.id)} /><span dir={x.lang === 'ar' ? 'rtl' : 'ltr'}><Named x={x} c={c} /></span><i class="grip" aria-hidden="true"></i><input type="hidden" name={`c${c.id}`} value={[b.x, b.y, b.w, b.h].join(',')} /></div> })}
      <button type="button" class="plus" popovertarget="map-court" hidden={!room} style={room && `--x:${room.x};--y:${room.y};--w:${room.w};--h:${room.h}`}><C.Icon name="plus" /><span>{t('new_court')}</span></button></div>
    <div class="row"><button class="btn">{t('done_map')}</button><button type="button" class="btn quiet" data-noroom popovertarget="map-court" hidden={!!room}>+ {t('new_court')}</button></div></form>
  <div id="map-court" class="pop" popover="auto"><h3>{t('new_court')}</h3><CourtForm x={x} v={v} all={courts} back="map" color={color} /></div></> }

export const courtsOf = async (db: Db, user: User, v: V.Venue) => ({ v, all: await V.courts(db, v.id, true), rules: await R.listRules(db, v), upkeep: await upkeep(db, user, v) })
export const Courts = ({ x, d: { v, all, rules, upkeep }, open: on, color }: { x: C.Ctx; d: Awaited<ReturnType<typeof courtsOf>>; /** The drawer the address asks for. */ open?: string; color: (id: number) => string }) => {
  const { t } = x, used = all.filter((c) => c.active), at = (id: string) => ({ id, of: v.slug, open: on === id }), names = dayNames(x.lang), week = [...new Set(rules.filter((r) => r.weekday !== null).map((r) => r.weekday!))]
  /** The courts, each with the smaller ones that lie on it folded under it. */
  const rows = (list: V.Nest<V.Court>[]): Child => list.map(({ c, depth, kids }) => <><Row {...at(`court-${c.id}`)} depth={depth} face={<><i class="gi pic" aria-hidden="true"><Mark sport={c.sport} color={c.active ? color(c.id) : undefined} /></i><span class="cname"><Named x={x} c={c} />{!c.active && <span class="tag">{t('ct_out')}</span>}</span></>}><CourtForm x={x} v={v} c={c} all={all} color={color} />{c.active && <Upkeep x={x} v={v} c={c} list={upkeep.filter((u) => u.court_id === c.id)}><Rest x={x} v={v} c={c} /></Upkeep>}</Row>
    {kids.length > 0 && <details class="skids" id={`parts-${c.id}-${kids.length}`} style={`--d:${depth + 1}`} open={on === `court-${c.id}` || holds(kids)}><summary><span>{t(V.isJoined(c, all) ? 'ct_joins' : V.CUTS.some((n) => n === kids.length) ? `ct_kids${kids.length}` : 'ct_kids')}</span><small>{kids.map((k) => k.c.name).join(x.comma)}</small><C.Icon name="down" /></summary>{rows(kids)}</details>}</>)
  const holds = (l: V.Nest<V.Court>[]): boolean => l.some((k) => on === `court-${k.c.id}` || holds(k.kids))
  return <Box id="courts" title={t('courts')}>
    {rows(V.nest(all))}
    {all.length ? <Row {...at('new-court')} add icon="plus" name={t('new_court')} value={t('ct_add_s')}><CourtForm x={x} v={v} all={all} color={color} /></Row> : <Row {...at('new-court')} add open icon="plus" name={t('qk_title')}><Quick x={x} v={v} /></Row>}
    {canJoin(all) && <Row {...at('join')} add icon="join" name={t('jo_t')} value={t('jo_s')}><JoinForm x={x} v={v} all={all} color={color} /></Row>}
    {used.length > 0 && <Row {...at('hours')} icon="clock" name={t('hr_title')} value={[usualHours(x, used), week.length > 0 && t('hr_but', { d: week.map((n) => names[n]).join(x.comma) })].filter(Boolean).join(x.comma)}><Hours x={x} v={v} courts={used} rules={rules} color={color} /></Row>}
    {used.length > 0 && !x.practice && <Row {...at('map')} icon="map_l" name={t('map_l')} value={t('nv_map_s')}><CourtMap x={x} v={v} courts={used} color={color} /></Row>}</Box> }
/** Several venues: each leads to its own courts, on this same page. */
export const CourtsAll = ({ x, list, to }: { x: C.Ctx; list: { v: V.Venue; courts: V.Court[] }[]; to: (slug: string) => string }) => <Box id="courts" title={x.t('courts')} text={x.t('cs_all')}>{list.map(({ v, courts }) => <a class="srow" data-soft data-to="#courts" href={`${to(v.slug)}#courts`}><span class="sven"><Logo x={x} v={v} /><span class="sname"><b>{C.venueName(x, v)}</b><small>{courts.length ? courts.map((c) => C.solid(c.name)).join(x.comma) : x.t('o_do_court')}</small></span></span><i class="sgo" aria-hidden="true"><C.Icon name="down" /></i></a>)}</Box>
