/** Courts as the columns of a calendar. A big court has no column of its own: its name stands over the courts it is made of, and its bookings reach across them. */
import type { Child } from 'hono/jsx'
import * as V from '../core/venues.ts'
import type { Court } from '../core/venues.ts'

export interface Columns<K> { cols: { c: K; depth: number }[]; /** The big courts over them: from which column, over how many, in which line. */ over: { c: K; at: number; n: number; depth: number }[]; /** Lines of names above the columns' own. */ deep: number }
export function columnsOf<K extends Court>(list: K[]): Columns<K> {
  const cols: Columns<K>['cols'] = [], over: Columns<K>['over'] = []
  const walk = (l: V.Nest<K>[]) => { for (const { c, depth, kids } of l) { if (!kids.length) { cols.push({ c, depth }); continue } const big = { c, at: cols.length, n: 0, depth }; over.push(big); walk(kids); big.n = cols.length - big.at } }
  walk(V.nest(list))
  return { cols, over, deep: Math.max(0, ...over.map((o) => o.depth + 1)) }
}
/** The columns a booking takes, in runs that lie next to each other. `taken` is a court that is only in use because of it. */
export function reach(cols: { c: Court }[], court: number, all: Court[]): { at: number; n: number; taken: boolean }[] {
  const big = all.find((c) => c.id === court), out: { at: number; n: number; taken: boolean }[] = []
  for (const [i, { c }] of cols.entries()) {
    const own = c.id === court || (!!big && V.inside(c, big))
    if (!own && !c.ties.includes(court)) continue
    const last = out.at(-1)
    if (last && last.taken === !own && last.at + last.n === i) last.n++; else out.push({ at: i, n: 1, taken: !own })
  }
  return out
}
/** The names above the columns. `row` is the first line they stand in, `top` the first one with a time. */
export const Heads = <K extends Court>({ k, row, top, color, children }: { k: Columns<K>; row: number; top: number; color: (id: number) => string; /** What a court's name shows. */ children: (c: K) => Child }) => <>
  {k.over.map(({ c, at, n, depth }) => <div class="head over" data-whole={c.id} data-name={c.name} data-at={at + 2} data-n={n} style={`grid-area:${row + depth}/${at + 2}/auto/span ${n};--c:${color(c.id)}`}>{children(c)}</div>)}
  {k.cols.map(({ c, depth }, i) => <div class="head" data-col={c.id} data-name={c.name} style={`grid-area:${row + depth}/${i + 2}/${top};--c:${color(c.id)}`}>{children(c)}</div>)}</>
