/**
 * How a score is counted, for the counter on the phone and for the server. A game is kept as one letter for every
 * point: a and b are one point for each side, c and d two, e and f three. Taking back the last point is dropping a letter.
 */
const RULES = {
  padel: { kind: 'sets' }, tennis: { kind: 'sets', long: true },
  pickleball: { kind: 'rally', to: 11 }, squash: { kind: 'rally', to: 11 }, badminton: { kind: 'rally', to: 21 }, volleyball: { kind: 'rally', to: 25 },
  basketball: { kind: 'goals', by: [1, 2, 3] }, rugby: { kind: 'goals', by: [1, 2, 3] },
}
export const rulesOf = (sport) => RULES[sport] ?? { kind: 'goals', by: [1] }
export const isLog = (s) => typeof s === 'string' && /^[a-f]{0,3000}$/.test(s)
/** The letter for a point of a side. */
export const letter = (side, by = 1) => 'abcdef'[(by - 1) * 2 + (side === 'b' ? 1 : 0)]

const CALL = ['0', '15', '30', '40']
/** Where a game stands: the big number of each side, what lies behind it, who leads, and the score as people write it. */
export function count(sport, log) {
  const r = rulesOf(sport), now = [0, 0], sets = [], points = [0, 0]
  let games = [0, 0], over = false
  for (const ch of log) {
    if (over) break
    const n = 'abcdef'.indexOf(ch), s = n % 2, o = 1 - s, by = (n >> 1) + 1
    if (r.kind === 'goals') { now[s] += by; continue }
    if (r.kind === 'rally') { points[s]++; if (points[s] >= r.to && points[s] - points[o] >= 2) { sets.push([...points]); now[s]++; points[0] = points[1] = 0; if (now[s] === 2) over = true } continue }
    // Sets. At 40 all the next point wins the game, unless the sport plays on until somebody is two ahead. At 6 all, a tie-break to 7.
    points[s]++
    const tie = games[0] === 6 && games[1] === 6, won = tie ? points[s] >= 7 && points[s] - points[o] >= 2 : points[s] >= 4 && (!r.long || points[s] - points[o] >= 2)
    if (!won) continue
    games[s]++; points[0] = points[1] = 0
    if (tie || (games[s] >= 6 && games[s] - games[o] >= 2)) { sets.push(games); games = [0, 0]; now[s]++; if (now[s] === 2) over = true }
  }
  const open = r.kind === 'sets' ? games : points, going = !over && r.kind !== 'goals' && open[0] + open[1] > 0
  // Time ran out in the middle of a set: whoever leads it wins it, when the sets are level.
  const lead = now[0] !== now[1] ? now[0] - now[1] : r.kind === 'goals' ? 0 : open[0] - open[1]
  const say = () => {
    if (over) return now
    if (r.kind !== 'sets') return r.kind === 'goals' ? now : points
    if (games[0] === 6 && games[1] === 6) return points
    if (!r.long || Math.min(...points) < 3) return points.map((p) => CALL[Math.min(p, 3)])
    return points[0] === points[1] ? ['40', '40'] : points[0] > points[1] ? ['Ad', '40'] : ['40', 'Ad']
  }
  return { kind: r.kind, by: r.by ?? [1], big: say().map(String), sets: r.kind === 'goals' ? [] : over ? sets : [...sets, open], live: r.kind !== 'goals' && !over, won: now, over, winner: lead > 0 ? 'a' : lead < 0 ? 'b' : 'draw', text: r.kind === 'goals' ? `${now[0]}-${now[1]}` : [...sets, ...(going ? [open] : [])].map((k) => k.join('-')).join(', '), empty: !log }
}

/** The score as the side that leads would say it: their own number first. */
export const ahead = (s) => s.winner === 'b' ? s.text.replace(/(\d+)-(\d+)/g, '$2-$1') : s.text
/** What the next point would win for each side: the match, a set, or the game at 40 all where the next point decides. */
export function stake(sport, log) {
  const s = count(sport, log), of = (side) => {
    if (s.over || s.kind === 'goals') return ''
    const n = count(sport, log + letter(side)), i = side === 'a' ? 0 : 1
    return n.over ? 'match' : n.won[i] > s.won[i] ? 'set' : s.kind === 'sets' && !rulesOf(sport).long && s.big[0] === '40' && s.big[1] === '40' ? 'golden' : ''
  }
  return { a: of('a'), b: of('b') }
}
/** What the last point brought, for the number that jumps off: +2, +15, a game or a set. */
export function gain(sport, log) {
  if (!log) return undefined
  const was = count(sport, log.slice(0, -1)), s = count(sport, log), i = 'abcdef'.indexOf(log.at(-1)) % 2, side = i ? 'b' : 'a'
  if (s.over && was.over) return undefined
  if (s.won[i] > was.won[i] && s.kind !== 'goals') return { side, what: 'set' }
  if (s.kind === 'sets' && s.sets.at(-1)[i] > was.sets.at(-1)[i]) return { side, what: 'game' }
  const by = Number(s.big[i]) - Number(was.big[i])
  return by > 0 ? { side, what: `+${by}` } : undefined
}
/** A written score as sets again, the numbers of a before those of b. Nothing when it is not written that way, or says that somebody else won. */
export function parse(text, winner) {
  if (!/^\d+-\d+([, ]+\d+-\d+)*$/.test(text ?? '')) return undefined
  const sets = text.split(/[, ]+/).map((k) => k.split('-').map(Number)), a = sets.filter((k) => k[0] > k[1]).length, b = sets.filter((k) => k[1] > k[0]).length
  // The set that time cut short may go to the other side, so the winner has at least as many.
  return (winner === 'draw' ? a === b : winner === 'a' ? a && a >= b : b && b >= a) ? sets : undefined
}
