/**
 * Whether a venue is open, from the hours we found for it, such as "08:00-02:00 daily".
 * Anything not plainly written gives null, because a wrong "open" sends someone to a locked door.
 */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const SPAN = String.raw`(\d{2}):(\d{2})-(\d{2}):(\d{2})`
type Span = [from: number, to: number]
function spanOn(note: string, day: number): Span | null {
  const s = note.trim().toLowerCase()
  if (s === '24 hours') return [0, 1440]
  const one = new RegExp(`^(?:courts )?${SPAN}(?: daily|, last booking [\\d:]+)?$`).exec(s)
  if (one) return toSpan(one.slice(1))
  for (const part of s.split(/,\s*/)) {
    const m = new RegExp(`^(${DAYS.join('|')})(?:-(${DAYS.join('|')}))? ${SPAN}$`).exec(part)
    if (!m) return null
    const a = DAYS.indexOf(m[1]!), b = m[2] ? DAYS.indexOf(m[2]) : a
    if (a <= b ? day >= a && day <= b : day >= a || day <= b) return toSpan(m.slice(3))
  }
  return null
}
const toSpan = (p: (string | undefined)[]): Span => { const [a, b, c, d] = p.map(Number) as [number, number, number, number], from = a * 60 + b, to = c * 60 + d; return [from, to <= from ? to + 1440 : to] }
/** min is minutes since midnight, day is 0 for Sunday. */
export function openAt(note: string | null, day: number, min: number): boolean | null {
  if (!note) return null
  const now = spanOn(note, day), before = spanOn(note, (day + 6) % 7)
  if (!now || !before) return null
  return (min >= now[0] && min < now[1]) || min + 1440 < before[1]
}
