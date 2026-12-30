/** Three pictures an owner reads without a sentence: today court by court, the week hour by hour, and a month next to the one before. Dark is booked, full or now, everywhere. */
import { at } from '../core/base.ts'
import { uses } from '../core/bookings.ts'
import type * as E from '../core/empty.ts'
import type { Glance } from '../core/owner.ts'
import { percent, type Column } from './chart.tsx'
import { CourtTag } from './court.tsx'
import { dayNames } from './i18n.ts'
import * as C from './ui.tsx'
import { weekStart } from './venues.tsx'

export const clockOf = (x: C.Ctx, min: number) => C.fmtTime(new Date(Date.UTC(2026, 0, 1, 0, min)), x.lang, 'UTC').replace(/:00/, '')

/** Today, one line for every court: what is booked is dark, what can still be sold is light, and a line stands at the hour it is now. */
export const Today = ({ x, all, color, desk, now = new Date() }: { x: C.Ctx; all: Glance[]; color: (id: number) => string; /** The bookings page, which a court opens. */ desk: string; now?: Date }) => {
  const { t } = x, rows = all.filter((g) => g.venue.status === 'live').flatMap((g) => {
    const zero = +at(g.day, 0, g.venue.tz), min = (d: Date | number) => (+d - zero) / 60_000, clock = min(now)
    return g.courts.filter((c) => !c.parts.length && !c.off).map((c) => {
      const inside = (b: { starts: Date; ends: Date }) => [Math.max(c.open_min, min(b.starts)), Math.min(c.close_min, min(b.ends))] as const, here = [...g.early, ...g.bookings].filter((b) => uses(c, b.court_id)).map((b) => ({ shut: b.kind === 'block', at: inside(b) })).filter((b) => b.at[1] > b.at[0])
      const left = Math.max(0, c.close_min - Math.max(c.open_min, clock)) - here.reduce((n, b) => n + Math.max(0, b.at[1] - Math.max(b.at[0], clock)), 0)
      return { g, c, here, clock, left: Math.max(0, left), booked: here.reduce((n, b) => n + (b.shut ? 0 : b.at[1] - b.at[0]), 0) }
    })
  })
  if (!rows.length) return null
  const from = Math.floor(Math.min(...rows.map((r) => r.c.open_min)) / 60) * 60, to = Math.ceil(Math.max(...rows.map((r) => r.c.close_min)) / 60) * 60, part = (m: number) => (100 * (m - from)) / (to - from), span = ([a, b]: readonly [number, number]) => `inset-inline-start:${part(a)}%;width:${part(b) - part(a)}%`
  const clock = rows[0]!.clock, hours = (m: number) => t('o_hours', { n: Math.round(m / 30) / 2 }), step = [120, 180, 240, 360].find((n) => (to - from) / n <= 4) ?? 480, ticks = Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step).filter((m) => part(m) < 88)
  return <div class="strips">{clock > from && clock < to && <p class="nowat" aria-hidden="true"><span style={`inset-inline-start:${part(clock)}%`}>{t('pc_nowat')}</span></p>}<ul aria-label={t('pc_today')}>{rows.map((r) => <li><a data-soft href={`${desk}?date=${r.g.day}#calendar`} aria-label={`${r.c.name}${x.comma}${t('pc_row', { b: hours(r.booked), f: hours(r.left) })}`}><CourtTag c={r.c} color={color(r.c.id)} />
    <span class="strip" aria-hidden="true"><i class="free" style={span([r.c.open_min, r.c.close_min])}></i>{r.here.map((b) => <i class={b.shut ? 'shut' : 'busy'} style={span(b.at)}></i>)}{clock > r.c.open_min && <i class="gone" style={span([r.c.open_min, Math.min(r.c.close_min, clock)])}></i>}{clock > from && clock < to && <i class="at" style={`inset-inline-start:${part(clock)}%`}></i>}</span></a></li>)}</ul>
    <p class="hours num" aria-hidden="true">{ticks.map((m) => <span style={`inset-inline-start:${part(m)}%`}>{clockOf(x, m)}</span>)}</p>
    <p class="keys" aria-hidden="true"><span><i class="busy"></i>{t('pc_booked')}</span><span><i class="free"></i>{t('pc_free')}</span>{clock > from && <span><i class="gone"></i>{t('pc_past')}</span>}</p></div>
}

/** The weeks of several venues as one. */
export const together = (weeks: E.Week[]): E.Week => {
  const sum = new Map<string, E.Cell>()
  for (const w of weeks) for (const c of w.cells) { const k = `${c.weekday}.${c.hour}`, o = sum.get(k); if (o) { o.open += c.open; o.full += c.full } else sum.set(k, { ...c }) }
  const cells = [...sum.values()], hours = cells.map((c) => c.hour)
  return { cells, first: Math.min(...hours), last: Math.max(...hours), days: Math.max(0, ...weeks.map((w) => w.days)) }
}
/** Five shades, the same on every page: empty, then a step darker for every quarter booked. */
const shade = (percent: number) => percent && Math.min(4, Math.ceil(percent / 25)) * 22 + 12
/** The hours of the week, a day on every line. */
export const WeekMap = ({ x, week, country, low }: { x: C.Ctx; week: E.Week; country: string; /** The emptiest stretch, which gets a line around it. */ low?: { d: number; from: number; to: number } }) => {
  const { t } = x, cells = week.cells.map((c) => ({ d: c.weekday, h: c.hour, open: c.open, full: c.full })), sum = new Map(cells.map((c) => [`${c.d}.${c.h}`, c])), p = (c: { open: number; full: number }) => percent(c.full, c.open), top = Math.max(0, ...cells.map(p))
  if (!top) return null
  const first = Math.min(...cells.map((c) => c.h)), last = Math.max(...cells.map((c) => c.h)), hours = Array.from({ length: last - first + 1 }, (_, i) => first + i), days = Array.from({ length: 7 }, (_, n) => (weekStart(country) + n) % 7), step = [3, 4, 6].find((n) => hours.length / n <= 4.3) ?? 8, names = dayNames(x.lang), long = dayNames(x.lang, 'long')
  const best = cells.reduce((a, c) => (p(c) > p(a) ? c : a)), say = (c: { d: number; h: number }) => `${long[c.d]!} ${clockOf(x, c.h * 60)}`
  return <div class="wmap" role="img" aria-label={`${t('pc_week')}. ${t('pc_best', { t: say(best), n: top })}`}><div class="wgrid num" style={`--n:${hours.length}`}>{days.map((d) => <><small>{names[d]!.replace(/^ال/, '')}</small>{hours.map((h) => { const c = sum.get(`${d}.${h}`); return c ? <i class={low && low.d === d && h >= low.from && h < low.to ? `least${h === low.from ? ' a' : ''}${h === low.to - 1 ? ' z' : ''}` : undefined} style={`--f:${shade(p(c))}`} title={t('eh_cell', { d: long[d]!, t: clockOf(x, h * 60), p: p(c) })}></i> : <i class="no"></i> })}</>)}
    <small></small>{hours.map((h, i) => <span>{i % step === 0 && i < hours.length - 1 - step / 4 ? clockOf(x, h * 60) : ''}</span>)}</div>
    <p class="keys"><span>{t('pc_empty')}</span>{[0, 1, 26, 51, 76].map((n) => <i class="step5" style={`--f:${shade(n)}`}></i>)}<span class="num">{t('pc_full', { n: 100 })}</span>{low && <span class="lowkey"><i></i>{t('pc_low')}</span>}</p></div>
}

/** Two months that grow day by day: this one dark, the one before grey. */
export const Months = ({ x, label, days, keys }: { x: C.Ctx; label: string; days: { now?: number; was?: number; name: string; tip: Column['tip'] }[]; keys: { name: string; say: string; quiet?: boolean }[] }) => {
  const H = 100, top = Math.max(1, ...days.flatMap((d) => [d.now ?? 0, d.was ?? 0])), n = days.length, X = (i: number) => (i + 0.5) / n * 100, Y = (v: number) => H - (Math.max(0, v) / top) * H, end = days.findLastIndex((d) => d.now !== undefined)
  const line = (k: 'now' | 'was') => days.flatMap((d, i) => d[k] === undefined ? [] : [`${X(i).toFixed(2)} ${Y(d[k]!).toFixed(2)}`]).join('L')
  return <figure class="months"><ul class="mkeys num">{keys.map((k) => <li class={k.quiet ? 'quiet' : undefined}><i aria-hidden="true"></i><span>{k.name}</span><b>{k.say}</b></li>)}</ul>
    <div class="mplot"><svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">{keys.length > 1 && <path class="was" d={`M${line('was')}`} />}{end >= 0 && <><path class="fill" d={`M${X(0)} ${H}L${line('now')}L${X(end)} ${H}z`} /><path class="now" d={`M${line('now')}`} /></>}</svg>
      {end >= 0 && <i class="dot" style={`inset-inline-start:${X(end)}%;top:${Y(days[end]!.now!)}%`}></i>}
      <ul class="columns over" aria-label={label}>{days.map((d, i) => <li class={i < n / 2 ? 'a' : 'z'}><div class="col" role="img" tabindex={i === Math.max(0, end) ? 0 : -1} aria-label={d.tip.join(x.comma)}><span class="tip num"><small>{d.tip[0]}</small>{d.tip.slice(1).map((s, k) => k ? <span>{s}</span> : <b>{s}</b>)}</span></div></li>)}</ul></div>
    <p class="hours num" aria-hidden="true">{days.map((d, i) => i === 0 || i === 9 || i === 19 || i === n - 1 ? <span class={i === n - 1 ? 'end' : undefined} style={`inset-inline-start:${X(i)}%`}>{d.name}</span> : null)}</p></figure>
}
