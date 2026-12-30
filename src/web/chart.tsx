/** Our own few charts, drawn on the server. Each one is a list in words for a screen reader, and shows the exact numbers of a column on hover, focus or tap. */
import type { Child } from 'hono/jsx'
import type { Ctx } from './ui.tsx'

/** What part of the whole, from 0 to 100. */
export const share = (n: number, of: number) => (of > 0 ? Math.min(100, Math.max(0, (100 * n) / of)) : 0)
/** Whole percents, but something small is never called nothing and nearly all is never called all. */
export const percent = (n: number, of: number) => { const p = share(n, of), r = Math.round(p); return r === 0 && p > 0 ? 1 : r === 100 && p < 100 ? 99 : r }

/** Whole percents of parts that make one whole. Together they are always 100, so nobody has to wonder where the rest is. */
export const percents = (parts: number[]) => { const all = parts.reduce((a, n) => a + n, 0), out = parts.map((n) => percent(n, all)); if (all > 0) { const big = parts.indexOf(Math.max(...parts)); out[big]! += 100 - out.reduce((a, n) => a + n, 0) } return out }

export interface Column {
  /** Under the column. Left out where only the ends are named. */ name?: string
  value: number; /** Where a press on it goes. */ href?: string
  /** Written on top. */ cap?: string
  /** What it says when pointed at: the name first, then the numbers. */ tip: [string, ...string[]]
}
/** Standing on the ground, round on top. */
const bar = (at: number, w: number, h: number, H: number) => { const r = Math.min(4, h); return `M${at} ${H}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` }
/** Columns side by side, oldest first. The last one is now and is the dark one, as everywhere: dark is now, grey is before. Arrow keys walk along them, in app.js. */
export const Columns = ({ x, label, cols, high: H = 72 }: { x: Ctx; label: string; cols: Column[]; /** How high the highest one is. */ high?: number }) => {
  const top = Math.max(1, ...cols.map((c) => c.value)), tall = (n: number) => (n > 0 ? Math.max(3, Math.round((H * n) / top)) : 0), W = cols.length > 8 ? 22 : 34
  return <ul class="columns" aria-label={label} style={`--h:${H}px`}>{cols.map((c, i) => { const now = tall(c.value), mid = (cols.length - 1) / 2
    return <li class={i < mid ? 'a' : i > mid ? 'z' : undefined}><Col href={c.href} last={i === cols.length - 1} label={c.tip.join(x.comma)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H}>{now > 0 && <path class="now" d={bar(0, W, now, H)} />}</svg>
      {c.cap !== undefined && <b class="cap num" style={`--y:${now}px`}>{c.cap}</b>}{c.name && <span class="under">{c.name}</span>}
      <span class="tip num"><small>{c.tip[0]}</small>{c.tip.slice(1).map((s, n) => n ? <span>{s}</span> : <b>{s}</b>)}</span></Col></li> })}</ul>
}
/** One column: a picture, or a way to what is behind it. */
const Col = ({ href, last, label, children }: { href?: string; last: boolean; label: string; children?: Child }) => href ? <a class="col" data-soft data-to="#calendar" href={href} tabindex={last ? 0 : -1} aria-label={label}>{children}</a> : <div class="col" role="img" tabindex={last ? 0 : -1} aria-label={label}>{children}</div>

/** How full something is. The words next to it say the same, so the picture is left out for a screen reader. */
export const Meter = ({ x, part, tone, bare }: { x: Ctx; part: number; tone?: 'ok' | 'bad' | 'was'; /** Nothing to be full of: no track behind it. */ bare?: boolean }) => { const w = part > 0 ? Math.max(2, part) : 0
  return <svg class={`meter ${tone ?? ''}`} width="100%" height="8" aria-hidden="true">{!bare && <rect class="all" width="100%" height="8" rx="4" />}{w > 0 && <rect class="part" x={x.lang === 'ar' ? `${100 - w}%` : '0'} width={`${w}%`} height="8" rx="4" />}</svg> }

/** A ranking: every row says its name and its amount. All bars are on one scale and one colour, so they only say how much. The rows of one `whole` also say their percent, and the track behind a bar is that whole. Rows that only stand next to each other have no track: the longest is not "full". */
export const Ranks = ({ x, label, rows, whole }: { x: Ctx; label?: string; whole?: boolean; rows: { name: Child; n: number; /** The amount in words. */ say: Child; under?: Child; /** The one the others are compared with. */ quiet?: boolean }[] }) => { const top = Math.max(0, ...rows.map((r) => r.n)), parts = whole && rows.length > 1 && rows.every((r) => r.n >= 0) && top > 0 ? percents(rows.map((r) => r.n)) : undefined, all = rows.reduce((a, r) => a + r.n, 0)
  return <ul class="ranks" aria-label={label}>{rows.map((r, i) => <li class={r.quiet ? 'quiet' : undefined}><div class="rk"><span>{r.name}</span><b class="num">{r.say}{parts && <> <small class="soft">{parts[i]}%</small></>}</b></div><Meter x={x} part={share(r.n, parts ? all : top)} bare={!parts} />{r.under && <p class="soft num">{r.under}</p>}</li>)}</ul> }
