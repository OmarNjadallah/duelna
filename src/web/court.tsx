import type { Sport } from '../core/base.ts'

/**
 * The court drawing on each game. Solid dots are people who are in, open rings are
 * the spots still free, so a card shows what a game is missing at a glance.
 */
export const SURFACE: Record<string, [ground: string, inner: string]> = {
  padel: ['#2c5fcb', '#3b74e6'], soccer: ['#1f8553', '#2b9b64'], pickleball: ['#16819a', '#2296b0'], tennis: ['#bd5630', '#d26a42'], basketball: ['#bb7328', '#d1873a'],
  volleyball: ['#ab8322', '#c39a35'], rugby: ['#4c8232', '#5f9a42'], squash: ['#83508a', '#99649f'], badminton: ['#14807a', '#22968f'], cricket: ['#6b8a24', '#7fa034'],
}
const W = 240, H = 120

/** The lines of a sport, in a box of 240 by 120. */
export const Lines = ({ sport }: { sport: string }) => {
  switch (sport as Sport) {
    case 'padel': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 12v96M48 12v96M192 12v96M48 60h144" /></>
    case 'tennis': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 6v108M12 24h216M12 96h216M64 24v72M176 24v72M64 60h112" /></>
    case 'badminton': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 6v108M12 20h216M12 100h216M24 12v96M216 12v96M86 12v96M154 12v96M12 60h74M154 60h74" /></>
    case 'pickleball': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 6v108M86 12v96M154 12v96M12 60h74M154 60h74" /></>
    case 'volleyball': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 6v108M84 12v96M156 12v96" /></>
    case 'basketball': return <><rect x="12" y="12" width="216" height="96" /><path d="M120 12v96M12 42h42v36H12M228 42h-42v36h42M12 20h20a40 40 0 0 1 0 80H12M228 20h-20a40 40 0 0 0 0 80h20" /><circle cx="120" cy="60" r="14" /></>
    case 'rugby': return <><rect x="12" y="12" width="216" height="96" /><path d="M32 12v96M208 12v96M120 12v96M74 12v96M166 12v96" /><path d="M100 12v96M140 12v96" stroke-dasharray="5 5" /></>
    case 'squash': return <><rect x="12" y="12" width="216" height="96" /><path d="M132 12v96M132 60h96M132 34h26V12M132 86h26v22" /></>
    case 'cricket': return <><ellipse cx="120" cy="60" rx="108" ry="50" /><ellipse cx="120" cy="60" rx="62" ry="30" stroke-dasharray="5 5" /><rect x="92" y="53" width="56" height="14" /></>
    default: return <><rect x="12" y="12" width="216" height="96" /><path d="M120 12v96M12 34h30v52H12M228 34h-30v52h30" /><circle cx="120" cy="60" r="17" /></>
  }
}

/** Spreads each side over its own half, filling whole columns first. */
export function places(total: number) {
  const out: [number, number][] = []
  const sides = [Math.ceil(total / 2), Math.floor(total / 2)]
  sides.forEach((n, side) => {
    const cols = n <= 2 ? 1 : n <= 6 ? 2 : n <= 12 ? 3 : 4
    for (let c = 0, left = n; c < cols; c++) {
      const rows = Math.ceil(left / (cols - c))
      left -= rows
      for (let r = 0; r < rows; r++) {
        const x = 12 + ((c + 0.5) * 108) / cols, y = 12 + ((r + 0.5) * 96) / rows
        out.push([side ? W - x : x, y])
      }
    }
  })
  // Alternate sides, so the players who are in are shared between both halves.
  const a = out.slice(0, sides[0]), b = out.slice(sides[0])
  return a.flatMap((p, i) => (b[i] ? [p, b[i]!] : [p]))
}

/** Lighter above zero, darker below it. */
const shade = (hex: string, by: number) => `#${[1, 3, 5].map((i) => { const n = parseInt(hex.slice(i, i + 2), 16); return Math.round(by > 0 ? n + (255 - n) * by : n * (1 + by)).toString(16).padStart(2, '0') }).join('')}`
/** How much darker a court must be for white words on it to read well, from 0 to 1. */
export const dim = (hex: string) => {
  const light = (by: number) => [1, 3, 5].reduce((sum, i, n) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255 * (1 - by); return sum + (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][n]! }, 0)
  let by = .06; while (1.05 / (light(by) + .05) < 4.6) by += .02
  return by.toFixed(2)
}
const SHADES = [0, -0.34, 0.34, -0.18, 0.17, -0.5]
/** A colour always means the sport. Courts of the same sport are shades of it, the same on the map, in the calendar and in the lists.
 *  An owner's venues follow on from each other, so two courts in one calendar don't share a shade while there are enough. */
export const courtColors = (courts: { id: number; venue_id: number; sport: string }[], mine: { id: number; hue?: Record<string, number> }[] = []) => {
  const all = [...courts].sort((a, b) => a.id - b.id)
  return (id: number) => {
    const c = all.find((k) => k.id === id)
    if (!c) return '#5a6373'
    const n = all.filter((k) => k.venue_id === c.venue_id && k.sport === c.sport).indexOf(c) + (mine.find((v) => v.id === c.venue_id)?.hue?.[c.sport] ?? 0)
    return shade((SURFACE[c.sport] ?? SURFACE.soccer!)[1], SHADES[n % SHADES.length]!)
  }
}

/** The small picture of a sport's court. The only one: use it wherever a sport or a court is named. */
export const Mark = ({ sport, color }: { sport: string; /** The shade of one court. Without it, the colour of the sport. */ color?: string }) => <svg class="mark" viewBox="0 0 36 24" aria-hidden="true"><rect width="36" height="24" rx="3.500" fill={color ?? (SURFACE[sport] ?? SURFACE.soccer!)[1]} /><path d={MARKS[sport] ?? MARKS.soccer} fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
/** A court under a roof, or under the sun. Its ground has the colour of the chosen sport (`--court`). The browser draws the same in public/venue-kit.js. */
export const Roof = ({ kind }: { kind: string }) => <svg class="roofpic" viewBox="0 0 30 24" aria-hidden="true"><path class="rp-court" d="M6 15h18l3 6.500H3z" /><path class="rp-line" d="M15 15v6.500" />{kind === 'indoor' ? <path class="rp-roof" d="M2.500 21.500V13a12.500 10.500 0 0 1 25 0v8.500M9 4.300V13M21 4.300V13M2.500 13h25" /> : <path class="rp-sun" d="M15 4.500a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM15 .8v1.400M8.300 7.500h1.400M20.300 7.500h1.400M10.300 2.800l1 1M19.700 2.800l-1 1" />}</svg>
const EDGE = 'M4 4h28v16H4z'
const MARKS: Record<string, string> = {
  padel: `${EDGE}M18 4v16M10 4v16M26 4v16M10 12h16`, soccer: `${EDGE}M18 4v16M4 8.500h4.500v7H4M32 8.500h-4.500v7H32M21 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0`, pickleball: `${EDGE}M18 2.500v19M13 4v16M23 4v16M4 12h9M23 12h9`,
  tennis: `${EDGE}M18 2.500v19M4 7h28M4 17h28M11 7v10M25 7v10M11 12h14`, basketball: `${EDGE}M18 4v16M4 9h6v6H4M32 9h-6v6h6M20 12a2 2 0 1 1-4 0a2 2 0 1 1 4 0`, volleyball: `${EDGE}M18 2.500v19M13 4v16M23 4v16`,
  rugby: `${EDGE}M18 4v16M8 4v16M28 4v16M13 4v16M23 4v16`, squash: `${EDGE}M20 4v16M20 12h12M20 8h4V4M20 16h4v4`, badminton: `${EDGE}M18 2.500v19M4 6.500h28M4 17.500h28M14 6.500v11M22 6.500v11`, cricket: 'M33 12a15 8.500 0 1 1-30 0a15 8.500 0 1 1 30 0M13 10h10v4H13z',
}
/** A court by name, with its picture in front. */
export const CourtTag = ({ c, color }: { c: { name: string; sport: string }; color?: string }) => <span class="ctag"><Mark sport={c.sport} color={color} /><span>{c.name}</span></span>

export const Court = ({ sport, total, filled, names = [], bySide, tall, color }: { /** Instead of the colour of the sport. */ color?: string; sport: string; total: number; filled: number; names?: (string | null)[]; bySide?: boolean; /** Stands on its short side. */ tall?: boolean }) => {
  const [ground, inner] = color ? [shade(color, -0.14), color] : SURFACE[sport] ?? SURFACE.soccer!
  const r = total <= 4 ? 9 : total <= 14 ? 7 : 5
  return (
    <svg class="court" viewBox={tall ? `0 0 ${H} ${W}` : `0 0 ${W} ${H}`} aria-hidden="true" style={`background:${ground}`}><g transform={tall ? `translate(${H}) rotate(90)` : undefined}>
      <rect width={W} height={H} style={`fill:${ground}`} />
      <rect x="12" y="12" width="216" height="96" style={`fill:${inner}`} />
      <g fill="none" stroke="#fff" stroke-width="1.5" stroke-opacity=".85"><Lines sport={sport} /></g>
      {places(total).map(([x, y], i) => (bySide ? x < W / 2 : i < filled)
        ? <><circle cx={x} cy={y} r={r + (names[i] ? 2 : 0)} fill="#fff" />{names[i] && <text x={x} y={y + 0.5} font-size={r + 3} font-weight="650" fill="#0f2038" text-anchor="middle" dominant-baseline="central">{[...names[i]!][0]!.toUpperCase()}</text>}</>
        : <circle cx={x} cy={y} r={r - 1} fill={inner} stroke="#e4ff1a" stroke-width="2.5" stroke-dasharray="4 2.6" />)}
    </g></svg>
  )
}
