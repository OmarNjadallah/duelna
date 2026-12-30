/** The courts of a venue that hasn't joined, drawn from public information. The words under the drawing say that the venue hasn't confirmed it. */
import { drawn } from '../core/drafts.ts'
import type { Venue } from '../core/venues.ts'
import { Lines, SURFACE } from './court.tsx'
import * as C from './ui.tsx'

export const Drafted = ({ x, v }: { x: C.Ctx; v: Pick<Venue, 'draft' | 'status'> }) => {
  if (!v.draft?.courts.length || v.status === 'live') return null
  const { t } = x, list = drawn(v.draft), x0 = Math.min(...list.map((b) => b.x)), y0 = Math.min(...list.map((b) => b.y)), w = Math.max(...list.map((b) => b.x + b.w)) - x0, h = Math.max(...list.map((b) => b.y + b.h)) - y0
  const says = v.draft.courts.map((c) => `${C.sportName(t, c.sport)} × ${c.count}`).join(x.comma)
  return <figure class="draft"><svg viewBox={`${x0 - .3} ${y0 - .3} ${w + .6} ${h + .6}`} role="img" aria-label={says}>{list.map((b) => { const tall = b.h > b.w
    return <g transform={tall ? `translate(${b.x + b.w - .1} ${b.y + .1}) rotate(90) scale(${(b.h - .2) / 240} ${(b.w - .2) / 120})` : `translate(${b.x + .1} ${b.y + .1}) scale(${(b.w - .2) / 240} ${(b.h - .2) / 120})`}><path d="M0 0h240v120H0z" fill={SURFACE[b.sport]?.[1] ?? '#7c86a6'} /><g class="draft-l"><Lines sport={b.sport} /></g></g> })}</svg>
    <figcaption><b>{says}{v.draft.more && ` ${t('rq_more')}`}</b><small>{t('rq_drawn')}{v.draft.boxes && <> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a></>}</small></figcaption></figure>
}
