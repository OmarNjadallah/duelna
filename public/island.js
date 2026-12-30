// A venue as a floating island, built from its own court map. Lit courts are free today, a yellow sign is a lower price. The booking map opens it: the courts lift off the
// city, and sink back into it when somebody returns. All 3D is drawn here on a plain canvas, only when something changes.
import day, { choice, room as space } from '/day.js'
import { ROOF, STEP, courtLines, icon, siteOf } from '/venue-kit.js'

const D = JSON.parse(document.getElementById('venues-data').textContent), W = D.words, ar = D.lang === 'ar', calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const T = { en: { full: 'Nothing free today', back: 'Back to the map', was: 'instead of', near: 'Zoom in on the courts', far: 'Show all courts' }, ar: { full: 'لا أوقات متاحة اليوم', back: 'رجوع إلى الخريطة', was: 'بدلاً من', near: 'تقريب الملاعب', far: 'عرض كل الملاعب' } }[ar ? 'ar' : 'en']
const view = document.createElement('div'), wide = matchMedia('(min-width: 1001px), (min-width: 860px) and (min-height: 501px)'), dpr = Math.min(devicePixelRatio || 1, 2)
const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el }
const link = (cls, text, href, pic, out) => { const a = make('a', cls, text); a.href = href; if (pic) a.prepend(icon(pic)); if (out) { a.target = '_blank'; a.rel = 'noopener' } return a }
const lerp = (a, b, t) => a + (b - a) * t, RAD = Math.PI / 180

// ---- Colours ----
/** The professional look: the same courts as a plain model, without water. */
const PRO = D.style === 'pro'
/** The frame and the number of a chosen court: yellow on every colour a court can have, between two dark lines. */
const CHOSEN = '#ffd60a'
/** Which light is being drawn. The booking page has both, one picture over the other, and fades between them. */
let DAY = false
const tone = (proDay, proNight, day, night) => (PRO ? (DAY ? proDay : proNight) : DAY ? day : night)
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return `#${x.map((n, i) => Math.round(lerp(n, y[i], Math.max(0, Math.min(1, t)))).toString(16).padStart(2, '0')).join('')}` }
const fade = (h, a) => `rgba(${rgb(h).join(',')},${a})`

// ---- An island: the venue's court map on a block of rock. x and y are steps of the court map, z is up. ----
/** Always the same "random" numbers for the same venue, so its island never changes shape. */
const dice = (text) => { let n = 7; for (const c of text) n = (n * 31 + c.charCodeAt(0)) >>> 0; return () => ((n = (n * 1664525 + 1013904223) >>> 0) / 4294967296) }
/** Which courts are lit. The panel can answer for the length and the time it shows. */
let shine
const lit = (v, c) => (shine ? !!shine(c) : v.live && c.slots.length > 0), less = (c) => (shine && typeof shine(c) === 'number' ? shine(c) : 0)
/** The shore: a line around all courts with some room, broken into uneven pieces. */
function shore(courts, r) {
  const M = 1.5, p = courts.flatMap((c) => [[c.x - M, c.y - M], [c.x + c.w + M, c.y - M], [c.x + c.w + M, c.y + c.h + M], [c.x - M, c.y + c.h + M]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const half = (q) => { const h = []; for (const k of q) { while (h.length > 1 && turn(h.at(-2), h.at(-1), k) <= 0) h.pop(); h.push(k) } h.pop(); return h }, hull = [...half(p), ...half(p.toReversed())], out = []
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / l, ny = (a[0] - b[0]) / l, cut = Math.min(.28 * l, .8 + r() * .7), n = Math.max(1, Math.round((l - 2 * cut) / 3.4))
    for (let j = 0; j <= n; j++) { const t = (cut + ((l - 2 * cut) * (j + (j && j < n ? (r() - .5) * .5 : 0))) / n) / l, o = j && j < n ? r() * .75 : r() * .25; out.push([lerp(a[0], b[0], t) + nx * o, lerp(a[1], b[1], t) + ny * o]) }
  })
  return out
}
/** The edge of the white model: a plain board with round corners. */
function board(s) {
  const out = [], r = 1.6, g = .5, c = [[s.x + s.w + g - r, s.y - g + r, -90], [s.x + s.w + g - r, s.y + s.h + g - r, 0], [s.x - g + r, s.y + s.h + g - r, 90], [s.x - g + r, s.y - g + r, 180]]
  for (const [x, y, from] of c) for (let k = 0; k <= 6; k++) { const a = (from + k * 15) * RAD; out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]) }
  return out
}
function island(v) {
  const courts = v.courts2 ?? [], s = courts.length ? siteOf(v) : { x: 0, y: 0, w: 11, h: 7 }, r = dice(v.id), edge = PRO ? board(s) : shore(courts.length ? courts : [{ x: 1, y: 1, w: 9, h: 5 }], r), N = edge.length, deep = PRO ? 1.5 : 3 + Math.sqrt(s.w * s.h) * .42
  const mx = edge.reduce((a, q) => a + q[0], 0) / N, my = edge.reduce((a, q) => a + q[1], 0) / N
  // Each ring of the rock is lower and smaller than the one above it.
  const rings = PRO ? [0, -1.5].map((z) => edge.map(([x, y]) => [x, y, z])) : [[1, 0], [1.012, -.6], [.9, -.3 * deep], [.62, -.66 * deep], [.17, -deep]].map(([k, z], j) => edge.map(([x, y]) => { const q = j > 1 ? k * (.88 + r() * .24) : k; return [mx + (x - mx) * q, my + (y - my) * q, j > 1 ? z * (.8 + r() * .4) : z] }))
  const rock = []
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < N; i++) { const a = rings[j][i], b = rings[j][(i + 1) % N], c = rings[j + 1][(i + 1) % N], d = rings[j + 1][i]; if (j) rock.push({ p: [a, b, c], n: r() }, { p: [a, c, d], n: r() }); else rock.push({ p: [a, b, c, d], n: .5, rim: true }) }
  for (const f of rock) { const [a, b, c] = f.p, u = b.map((n, i) => n - a[i]), w = c.map((n, i) => n - a[i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1; f.up = n.map((k) => -k / l) }
  // Floodlight masts stand behind the courts in the open and at the left, where they hide nothing. Each one lights the court nearest to it.
  const masts = [], near = (x, y) => courts.reduce((a, b) => (Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y) < Math.hypot(a.x + a.w / 2 - x, a.y + a.h / 2 - y) ? b : a))
  if (courts.length) for (const [k, e] of [[0, 0], [1, 0], [0, 1], ...(s.w > 15 ? [[.5, 0]] : [])]) { const x = s.x + 1 + k * (s.w - 2), y = s.y + 1 + e * (s.h - 2), c = near(x, y); if (c.cover !== 'indoor') masts.push({ x: k === .5 ? c.x + (x < c.x + c.w / 2 ? -.5 : c.w + .5) : c.x + (k ? c.w + .75 : -.75), y: c.y + (e ? c.h + .3 : -.55), c }) }
  const cheap = courts.filter((c) => v.live && c.slots.some((k) => k.was))
  return { v, courts, s, mx, my, top: rings[0], rock, masts, hot: cheap, on: courts.some((c) => lit(v, c)), size: Math.max(s.w, s.h), deep }
}
/** A camera: turn, tilt, scale, a little perspective, and the point of the picture where the middle of the island is. */
const lens = (m, c) => { const ca = Math.cos(c.yaw * RAD), sa = Math.sin(c.yaw * RAD), sp = Math.sin(c.tilt * RAD), cp = Math.cos(c.tilt * RAD); return (x, y, z = 0) => { const a = (x - m.mx) * ca - (y - m.my) * sa, b = (x - m.mx) * sa + (y - m.my) * ca, d = b * cp + z * sp, f = c.s / (1 - c.near * d); return [c.x + a * f, c.y + (b * sp - z * cp) * f, d, f] } }
const FONT = getComputedStyle(document.body).fontFamily, widths = new Map()
/** How wide a word is at size 1. It is measured once, and again when the letters have arrived. */
const width = (g, text) => { if (!widths.has(text)) { g.font = `800 100px ${FONT}`; widths.set(text, g.measureText(text).width / 100) } return widths.get(text) }
const TALL = 4.2, FLOOR = .3, SLAB = .85
/** How high the top of a court lies. The parts of a big court lie on it and rise with it, and it rises a little with them. */
const topOf = (m, up, c) => { const under = m.courts.find((o) => o.id === c.on); return (under ? topOf(m, up, under) + (c.head ? .2 : .3) : c.head ? .6 : SLAB) + (up[c.id] ?? 0) * .9 }
/** What a court stands on: the floor, or the top of the big court it is a part of. */
const footOf = (m, up, c) => { const under = m.courts.find((o) => o.id === c.on); return under ? topOf(m, up, under) : FLOOR }
/** The courts from the back to the front, each with the smaller ones that lie on it. They are drawn in this order, and the last one at a point is the one people see and press. */
const deepOf = (at, c) => at(c.x + c.w / 2, c.y + c.h / 2)[2]
const pile = (m, at, on) => m.courts.filter((c) => (on ? c.on === on.id : !c.on)).sort((a, b) => deepOf(at, a) - deepOf(at, b)).flatMap((c) => [c, ...pile(m, at, c)])
/** Where the words of a court stand: in its middle, or in the strip of a big one. */
/** Where along its strip a big court has its name: in the middle, or near the start when it lies on a bigger one, so the two names don't cover each other. */
const along = (c) => (c.head && c.on ? .2 : .5)
const spotOf = (c) => [c.x + c.w * along(c), c.y + (c.head ? c.head / 2 : c.h / 2)]
/** What stands over an indoor court: a white dome held up by air on the big pitches, a pleated roof that folds back on tennis, a hall with a pitched roof for the sports played in one, and glass over padel. */
const ROOFS = { soccer: 'air', rugby: 'air', cricket: 'air', tennis: 'pleats', pickleball: 'hall', basketball: 'hall', volleyball: 'hall', badminton: 'hall', squash: 'hall' }
const roofOf = (c) => (c.cover === 'indoor' && !c.head ? ROOFS[c.sport] ?? 'glass' : undefined)
/** How much of its court it covers, from one end: half of it, so everybody sees a court they can book. Once the court is chosen (`open` is 1) only a last piece is left. */
const farOf = (open) => lerp(.5, .12, open)
/** How far its roof is out of the way: all of it once this court is chosen, or the big one that it is a part of. */
const openOf = (up, c) => Math.max(up[c.id] ?? 0, up[c.on] ?? 0)
/** How high it is over its court. The glass is seen through, so nothing has to stand on it. The parts of a big court have a lower dome, so its own name stays in sight behind them. */
const roofHigh = (c) => { const k = roofOf(c), w = Math.min(c.w, c.h); return k === 'air' ? w * (c.on ? .28 : .46) : k === 'pleats' ? .7 + w * .2 : k === 'hall' ? 1 + w * .22 : 0 }
/** The sign of a big court floats over what stands on its parts. */
const signOf = (m, up, c) => Math.max(0, ...m.courts.filter((o) => o.on === c.id).map((o) => lerp(roofHigh(o), .9, up[o.id] ?? 0))) * .75
/** How far the island reaches from its middle, at scale 1. */
function reach(m, cam) {
  // On a phone the courts themselves fill the picture. The floor around them may reach over its edge, and there are no masts.
  const at = lens(m, { ...cam, s: 1, x: 0, y: 0, near: cam.near ?? 0 }), p = !wide.matches && m.courts.length ? m.courts.flatMap((c) => [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]].map((q) => at(...q, SLAB + (c.cover === 'indoor' ? Math.max(1, roofHigh(c)) : 0)))) : [...m.top, ...m.rock.flatMap((f) => f.p)].map((q) => at(...q)).concat(m.masts.map((k) => at(k.x, k.y, TALL + .5)), m.courts.filter((c) => c.cover === 'indoor').flatMap((c) => [at(c.x, c.y, TALL), at(c.x + c.w, c.y, TALL)])), X = p.map((q) => q[0]), Y = p.map((q) => q[1])
  return { l: -Math.min(...X), r: Math.max(...X), t: -Math.min(...Y), b: Math.max(...Y) }
}
const path = (g, p) => { g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath() }
/** Draws one island. `up` says how far each court is lifted (0 to 1), `pick` is the chosen court. */
function paint(g, m, cam, { up = {}, pick, grow = 1, flash = 0 } = {}) {
  const at = lens(m, cam), S = cam.s, { v } = m, dim = !m.on, tall = lerp(FLOOR, TALL, grow)
  // While it leaves the city, the rock, its shore and the masts grow out of the flat ground the courts lay on.
  const { s } = m, G = grow >= 1 ? (q) => q : ([x, y, z = 0]) => [lerp(Math.max(s.x, Math.min(s.x + s.w, x)), x, grow), lerp(Math.max(s.y, Math.min(s.y + s.h, y)), y, grow), z * grow]
  const box = (x0, y0, x1, y1, z0, z1, top, side) => {
    const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ca = Math.cos(cam.yaw * RAD), sa = Math.sin(cam.yaw * RAD)
    for (const [i, nx, ny] of [[0, 0, -1], [1, 1, 0], [2, 0, 1], [3, -1, 0]]) { if (nx * sa + ny * ca <= 0) continue; const a = c[i], b = c[(i + 1) % 4]; path(g, [at(...a, z1), at(...b, z1), at(...b, z0), at(...a, z0)]); g.fillStyle = mix(side, tone('#1d2850', '#04060f', '#5a3d1e', '#050820'), ny ? tone(.04, .1, .05, .12) : tone(.16, .34, .22, .42)); g.fill() }
    const p = c.map((q) => at(...q, z1)); path(g, p); g.fillStyle = top; g.fill(); return p
  }
  /** Soft light lying flat on the ground. */
  const pool = (x, y, z, r, color, a) => { const [px, py, , f] = at(x, y, z), R = r * f; g.save(); g.translate(px, py); g.scale(1, Math.sin(cam.tilt * RAD)); const q = g.createRadialGradient(0, 0, 0, 0, 0, R); q.addColorStop(0, fade(color, a)); q.addColorStop(.45, fade(color, a * .45)); q.addColorStop(1, fade(color, 0)); g.fillStyle = q; g.fillRect(-R, -R, 2 * R, 2 * R); g.restore() }
  g.lineJoin = 'round'; g.lineCap = 'round'

  // The rock, far sides first. Light comes from the top left, and a cold light from the sea below.
  const faces = m.rock.map((f) => { const p = f.p.map((q) => at(...G(q))); let a = 0; p.forEach((q, i) => { const n = p[(i + 1) % p.length]; a += q[0] * n[1] - n[0] * q[1] }); return { f, p, a, d: p.reduce((t, q) => t + q[2], 0) / p.length } }).filter((k) => k.a < 0).sort((a, b) => a.d - b.d)
  for (const { f, p } of faces) {
    const [nx, ny, nz] = f.up, ca = Math.cos(cam.yaw * RAD), sa = Math.sin(cam.yaw * RAD), a = nx * ca - ny * sa, l = Math.max(0, -a * .75 + (nx * sa + ny * ca) * .3) * .8 + f.n * .16 + Math.max(0, a) * .1, low = Math.min(1, -f.p[2][2] / (m.deep * 1.3))
    path(g, p); g.fillStyle = PRO ? mix(tone('#c2c2c2', '#1a1a1a'), tone('#f1f1f1', '#444444'), l * 1.3) : DAY ? (f.rim ? mix('#5c9a3c', '#93d162', l) : mix(mix('#a8764a', '#f6d8a8', l), '#6b4a45', low * .55)) : f.rim ? mix(dim ? '#1a2150' : '#27339a', dim ? '#2c3670' : '#5a6dff', l) : mix(mix(dim ? '#10163f' : '#1a2682', dim ? '#343e7c' : '#6378ff', l), '#070b30', low * .8); g.fill(); g.strokeStyle = g.fillStyle; g.lineWidth = .7; g.stroke()
  }
  const top = m.top.map((q) => at(...G(q))), [mx, my] = at(m.mx, m.my, 0), R = S * m.size * .7, ground = g.createRadialGradient(mx, my, 0, mx, my, R)
  ground.addColorStop(0, PRO ? tone('#ffffff', '#3c3c3c') : DAY ? '#abe07b' : dim ? '#1a2150' : '#2b39a8'); ground.addColorStop(1, PRO ? tone('#f5f5f5', '#2f2f2f') : DAY ? '#7dc656' : dim ? '#121842' : '#182272'); path(g, top); g.fillStyle = ground; g.fill(); g.strokeStyle = PRO ? tone('#fff', 'rgba(170,170,170,.55)') : DAY ? 'rgba(240,255,215,.95)' : dim ? 'rgba(120,134,205,.45)' : 'rgba(168,184,255,.95)'; g.lineWidth = Math.max(1, S * .07); g.stroke()
  g.save(); path(g, top); g.clip(); g.globalCompositeOperation = DAY ? 'source-over' : 'lighter'
  // Daylight throws a soft shadow beside each court.
  if (DAY) for (const c of m.courts) { g.save(); g.filter = `blur(${Math.max(2, S * .35)}px)`; path(g, [[c.x - .2, c.y + .5], [c.x + c.w + .9, c.y + .5], [c.x + c.w + .9, c.y + c.h + 1], [c.x - .2, c.y + c.h + 1]].map((q) => at(...q, 0))); g.fillStyle = PRO ? 'rgba(50,50,50,.26)' : 'rgba(30,70,30,.34)'; g.fill(); g.restore() }
  else for (const c of m.courts) if (lit(v, c)) pool(c.x + c.w / 2, c.y + c.h / 2, 0, Math.max(c.w, c.h) * .95, PRO ? '#ffe9b8' : '#8fa2ff', PRO ? .2 : .34)
  g.restore()
  for (const c of m.courts.filter((c) => !c.on).toSorted((a, b) => at(a.x + a.w / 2, a.y + a.h / 2)[2] - at(b.x + b.w / 2, b.y + b.h / 2)[2])) box(c.x - .75, c.y - .75, c.x + c.w + .75, c.y + c.h + .75, 0, FLOOR, PRO ? tone('#e9e9e9', '#464646') : DAY ? '#f4ead4' : dim ? '#171d47' : '#18216f', PRO ? tone('#d4d4d4', '#353535') : DAY ? '#dccba6' : dim ? '#141a40' : '#3547c8')
  if (!dim && !PRO && !DAY) { g.save(); g.globalCompositeOperation = 'lighter'; for (const c of m.courts) if (lit(v, c)) pool(c.x + c.w / 2, c.y + c.h / 2, FLOOR, Math.max(c.w, c.h) * .72, '#6f86ff', .42); g.restore() }

  /** The words painted on a court, lying on the ground like its lines: its mark, the sport under it, and in a corner how much less it costs now. */
  const write = (c, z, on, chosen, ground, /** Only the plain ground the words stand on. */ bare, /** How far they make room for a roof over one half: 1 is all the way. */ aside = 0) => {
    if (grow < .5 || !c.mark) return
    const h = c.head || c.h, mid = [c.x + c.w * (c.head ? along(c) : c.h > c.w ? .5 : .5 + .25 * aside), c.y + h * (c.h > c.w ? .5 + .25 * aside : .5)], [ox, oy] = at(...mid, z), [ax, ay] = at(mid[0] + 1, mid[1], z), [bx, by] = at(mid[0], mid[1] + 1, z), ink = on ? '#ffffff' : tone('#5b657e', '#8a96bd', '#5f5a48', '#8d98d0'), off = less(c)
    g.save(); g.globalAlpha = (grow - .5) * 2; g.transform(ax - ox, ay - oy, bx - ox, by - oy, ox, oy); g.scale(.01, .01); g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = ar ? 'rtl' : 'ltr'
    const put = (text, size, x, y, color) => { g.font = `800 ${size}px ${FONT}`; if (color === '#ffffff' && !chosen) { g.fillStyle = 'rgba(8,14,44,.38)'; g.fillText(text, x + size * .03, y + size * .12) } g.fillStyle = color; g.fillText(text, x, y + size * .06) }, long = (text, size) => width(g, text) * size
    const long2 = c.h > c.w, W = c.w * 100 * (long2 ? 1 : 1 - .5 * aside), H = h * 100 * (long2 ? 1 - .5 * aside : 1), fit = (text, size, room) => Math.min(size, (size * room) / long(text, size))
    // The mark of a chosen court stands on a disc. The strip of a big court has room for one line only.
    const mark = (size, x, y) => { if (chosen || c.head) { const w = Math.max(long(c.mark, size) + size * .5, size * 1.25); g.fillStyle = chosen ? (PRO ? CHOSEN : '#e4ff1a') : mix(c.color, '#000000', on ? .3 : .6); g.beginPath(); g.roundRect(x - w / 2, y - size * .62, w, size * 1.24, size * .62); g.fill() } put(c.mark, size, x, y, chosen ? '#10140a' : ink) }
    if (c.head) mark(fit(c.mark, H * .78, W * (c.on ? .3 : .5)), 0, 0)
    else { const a = fit(c.on_field, H * .22, W * .8), b = fit(c.mark, H * .42, W * .5); // The lines stop where the words are, as they would around paint on a real court.
      const r = Math.max(long(c.on_field, a) / 2 + a * .5, b * .7); g.fillStyle = ground; g.beginPath(); g.translate(0, -H * .035); g.roundRect(-r, -a * .62 - b * .66, 2 * r, b * 1.28 + a * 1.2, a); if (ground) g.fill(); if (bare) return g.restore()
      mark(b, 0, -a * .62); put(c.on_field, a, 0, b * .62 + a * .12, ink); g.translate(0, H * .035) }
    // On a chosen court the label turns dark, or it would run into the yellow number beside it.
    if (off && on) { const text = `\u2212${off}%`, size = c.head ? H * .62 : fit(text, h * 20, c.w * 36), w = long(text, size) + size * .7, right = W / 2 - w / 2 - h * 5, x = long2 ? right : lerp(right, -W / 2 - c.w * 25 * aside, aside), y = c.head ? 0 : -H / 2 + size * .75; g.save(); if (!chosen) { g.shadowColor = '#ffdf3d'; g.shadowBlur = (size / 100) * S * dpr } g.fillStyle = chosen ? '#161616' : '#ffe44d'; g.beginPath(); g.roundRect(x - w / 2, y - size * .62, w, size * 1.24, size * .3); g.fill(); g.restore(); g.direction = 'ltr'; put(text, size, x, y, chosen ? '#ffe44d' : '#2b2300') }
    g.restore()
  }
  /** The glass over an indoor padel court: a round roof on ribs over one half. It comes up as the island arrives, and slides to its end as the court is lifted, so nothing lies between somebody and the court they chose. */
  const hall = (c, z, on, flip) => {
    const open = openOf(up, c), l = flip ? c.h : c.w, w = flip ? c.w : c.h, wall = .75 * grow, high = w * .2 * grow, A = (a, b, h) => (flip ? at(c.x + b * w, c.y + a * l, z + h) : at(c.x + a * l, c.y + b * w, z + h))
    const arch = (a) => [A(a, 0, 0), ...Array.from({ length: 13 }, (_, i) => A(a, i / 12, wall + Math.sin((i / 12) * Math.PI) * high)), A(a, 1, 0)], far = farOf(open), [a, m1, b] = [0, far / 2, far].map(arch)
    const ink = PRO ? tone('rgba(96,104,116,.8)', 'rgba(225,230,238,.7)') : DAY ? 'rgba(70,92,140,.7)' : on ? 'rgba(214,226,255,.75)' : 'rgba(150,165,225,.35)', skin = (a) => (PRO ? tone(`rgba(246,249,253,${a})`, `rgba(205,216,232,${a * .55})`) : DAY ? `rgba(236,246,255,${a})` : `rgba(178,205,255,${a * .5})`)
    g.save(); g.lineWidth = Math.max(1, S * .06)
    const glass = (p, q, a) => { path(g, [...p, ...q.toReversed()]); g.fillStyle = skin(a); g.fill() }, line = (p) => { g.beginPath(); p.forEach((k, i) => (i ? g.lineTo(k[0], k[1]) : g.moveTo(k[0], k[1]))); g.strokeStyle = ink; g.stroke() }
    glass(a, m1, .42); glass(m1, b, .42); for (const p of [a, m1, b]) line(p); for (const k of [1, 7, 13]) line([a[k], b[k]])
    g.restore()
  }
  /** A roof nobody sees through. Light falls on each piece by the way it leans, and the pieces behind come first. `col` is the colour of the court under it. */
  const cover = (kind, c, z, on, flip) => {
    const open = openOf(up, c), l = flip ? c.h : c.w, w = flip ? c.w : c.h, H = roofHigh(c), far = farOf(open), faces = [], lamp = !DAY && on
    const V = (a, b, h) => (flip ? [c.x + b * w, c.y + a * l, z + h * grow] : [c.x + a * l, c.y + b * w, z + h * grow])
    const face = (p, bright = 0, color) => {
      const [i, j, k] = [p[0], p[1], p.at(-1)], u = j.map((n, q) => n - i[q]), v2 = k.map((n, q) => n - i[q]), n = [u[1] * v2[2] - u[2] * v2[1], u[2] * v2[0] - u[0] * v2[2], u[0] * v2[1] - u[1] * v2[0]], long = Math.hypot(...n) || 1, side = flip ? -1 : 1, [nx, ny, nz] = n.map((q) => (q * side) / long), s = p.map((q) => at(...q))
      const turn = s.reduce((sum, q, e) => { const r = s[(e + 1) % s.length]; return sum + q[0] * r[1] - r[0] * q[1] }, 0) * side
      faces.push({ s, front: turn > 0, deep: s.reduce((m, q) => m + q[2], 0) / s.length, light: Math.max(0, Math.min(1, .52 + nz * .34 - nx * .2 + ny * .12 + bright)), color })
    }
    const A = 10, B = 10, high = H * lerp(1, .5, open) * (1 + Math.sin(open * Math.PI * 4) * .12 * (1 - open)), dome = (a, b) => high * ((1 - (1 - a) ** 2.6) * (1 - Math.abs(2 * b - 1) ** 2)) ** .56
    // White cloth by day, and lit from inside in the evening. A court that is taken stays grey.
    const [dark, pale] = !on ? [tone('#c3c3c3', '#2f2f2f', '#c9c2ae', '#1a2150'), tone('#ececec', '#565656', '#efe8d4', '#39447f')] : lamp ? [tone('', '#8f8872', '', '#5a69b8'), tone('', '#fff8e4', '', '#f1f4ff')] : [kind === 'air' ? '#7f8fa8' : '#a9b4c4', '#ffffff']
    const seam = !on ? tone('rgba(120,120,120,.35)', 'rgba(150,150,150,.3)', 'rgba(120,110,80,.35)', 'rgba(140,155,225,.35)') : lamp ? 'rgba(96,86,60,.4)' : 'rgba(110,124,146,.45)'
    if (kind === 'air') {
      // Half a dome, open to the middle of the pitch. It draws back and gets lower as the pitch is chosen, with a little wobble.
      for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) face([[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => V((a / A) * far, b / B, dome(a / A, b / B))), i % 2 ? .035 : -.035)
    } else if (kind === 'pleats') {
      // The cloth hangs in folds. They push together at the end when the court is chosen.
      const N = 8, B = 8, wall = .7, h = (b, ridge) => wall + Math.sin(b * Math.PI) * (H - wall) + (ridge ? .16 + .22 * open : 0)
      for (let i = 0; i < N; i++) { const a0 = (i / N) * far, a1 = ((i + 1) / N) * far, r0 = i % 2, r1 = (i + 1) % 2; for (let j = 0; j < B; j++) face([V(a0, j / B, h(j / B, r0)), V(a1, j / B, h(j / B, r1)), V(a1, (j + 1) / B, h((j + 1) / B, r1)), V(a0, (j + 1) / B, h((j + 1) / B, r0))], r0 ? .1 : -.1)
        face([V(a0, 0, 0), V(a1, 0, 0), V(a1, 0, h(0, r1)), V(a0, 0, h(0, r0))], -.05); face([V(a0, 1, h(1, r0)), V(a1, 1, h(1, r1)), V(a1, 1, 0), V(a0, 1, 0)], -.05) }
      face([V(0, 0, 0), ...Array.from({ length: B + 1 }, (_, j) => V(0, j / B, h(j / B, 0))), V(0, 1, 0)])
    } else {
      // A hall that stands open in the middle, with a strip of glass along its ridge.
      const wall = 1, n = 5, glow = lamp ? '#ffe9a8' : on ? '#bcd6f2' : undefined, h = (b) => wall + (1 - Math.abs(2 * b - 1)) * (H - wall)
      for (let i = 0; i < n; i++) { const p = (far * i) / n, q = (far * (i + 1)) / n, strip = (b0, b1, ...more) => face([V(p, b0, h(b0)), V(q, b0, h(b0)), V(q, b1, h(b1)), V(p, b1, h(b1))], ...more)
        strip(0, .4); strip(.4, .5, .1, glow); strip(.5, .6, .1, glow); strip(.6, 1)
        face([V(p, 0, 0), V(q, 0, 0), V(q, 0, wall), V(p, 0, wall)]); face([V(p, 1, wall), V(q, 1, wall), V(q, 1, 0), V(p, 1, 0)]) }
      face([V(0, 0, 0), V(0, 0, wall), V(0, .5, H), V(0, 1, wall), V(0, 1, 0)])
    }
    g.save(); g.lineJoin = 'round'
    g.lineWidth = Math.max(.6, S * .03)
    for (const q of faces.toSorted((a, b) => a.front - b.front || a.deep - b.deep)) { g.globalAlpha = Math.min(1, grow * 1.5); path(g, q.s); g.fillStyle = q.color ? mix(q.color, '#ffffff', q.light * .4) : mix(dark, pale, q.front ? q.light : q.light * .5); g.fill(); g.strokeStyle = kind === 'air' ? g.fillStyle : seam; g.stroke() }
    if (kind === 'air') {
      // The nets that hold the cloth down, and the thick edge of the opening.
      const arc = (a, n = 20) => { g.beginPath(); for (let j = 0; j <= n; j++) { const q = at(...V(a * far, j / n, dome(a, j / n))); j ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]) } g.stroke() }
      g.strokeStyle = seam; g.lineWidth = Math.max(.7, S * .035); for (let i = 1; i < 5; i++) arc(i / 5)
      for (const [wide, color] of [[.4, dark], [.28, pale]]) { g.strokeStyle = color; g.lineWidth = Math.max(2, S * wide); arc(1) }
    }
    g.restore()
  }
  const court = (c) => {
    const on = lit(v, c), z = topOf(m, up, c), base = c.color, col = PRO ? mix(base, on ? '#ffffff' : tone('#e4e4e4', '#383838'), on ? .06 : .78) : DAY ? mix(base, on ? '#ffffff' : '#d8d2c0', on ? .1 : .74) : on ? mix(base, '#ffffff', .1) : mix(base, '#141a44', .74), flip = c.h > c.w, x1 = c.x + c.w, y1 = c.y + c.h, chosen = !!pick?.includes(c.id)
    const p = box(c.x, c.y, x1, y1, footOf(m, up, c), z, col, PRO ? mix(base, on ? '#161616' : tone('#cacaca', '#2a2a2a'), on ? tone(.22, .4) : .8) : DAY ? mix(base, on ? '#141a38' : '#b8b09a', on ? .24 : .8) : on ? mix(base, '#0a0f38', .28) : mix(base, '#0d1236', .82))
    if (on && !DAY) {
      // Bright where the lamps meet, deeper at the edges.
      g.save(); path(g, p); g.clip(); g.globalCompositeOperation = 'lighter'; const L = Math.max(c.w, c.h)
      pool(c.x + c.w * (flip ? .5 : .27), c.y + c.h * (flip ? .27 : .5), z, L * .5, '#fff3c8', PRO ? .15 : .22); pool(c.x + c.w * (flip ? .5 : .73), c.y + c.h * (flip ? .73 : .5), z, L * .5, '#fff3c8', PRO ? .15 : .22)
      g.restore()
    }
    const edge = () => { path(g, p); const w = Math.max(2.5, S * .13); if (flash) { g.save(); g.fillStyle = `rgba(255,255,255,${.5 * flash})`; g.fill(); g.shadowColor = g.strokeStyle = '#ffe44d'; g.shadowBlur = 26 * dpr * flash; g.lineWidth = w * (1 + 2.5 * flash); g.globalAlpha = flash; g.stroke(); g.stroke(); g.restore() } if (DAY || PRO) { g.strokeStyle = PRO ? '#161616' : '#141a38'; g.lineWidth = w * (PRO ? 2.3 : 2); g.stroke() } g.strokeStyle = PRO ? CHOSEN : '#e4ff1a'; g.lineWidth = PRO ? w * 1.5 : w; g.stroke() }
    // A big court is the ground its parts lie on. They come after it, and the line around it once it is chosen.
    if (c.head) { if (chosen) edge(); return }
    const mm = Math.min(c.w, c.h), q = mm * .09, X = (a) => c.x + q + a * (c.w - 2 * q), Y = (a) => c.y + q + a * (c.h - 2 * q), P = (a, b, h = 0) => (flip ? at(X(b), Y(a), z + h) : at(X(a), Y(b), z + h)), { lines, ring } = courtLines(c.sport)
    g.strokeStyle = on ? 'rgba(255,255,255,.95)' : DAY ? 'rgba(255,255,255,.9)' : 'rgba(170,182,235,.38)'; g.lineWidth = Math.max(.8, S * mm * .026); g.beginPath()
    for (const [a, b, d, e] of lines) { const i = P(a, b), j = P(d, e); g.moveTo(i[0], i[1]); g.lineTo(j[0], j[1]) }
    if (ring) for (let i = 0; i <= 36; i++) { const a = (i / 18) * Math.PI, k = at(c.x + c.w / 2 + Math.cos(a) * ring * mm, c.y + c.h / 2 + Math.sin(a) * ring * mm, z); i ? g.lineTo(k[0], k[1]) : g.moveTo(k[0], k[1]) }
    g.stroke()
    // What stands on the court: a net (until the words take its place), goals, hoops, or the glass of a padel court.
    const net = (h) => { if (grow >= .5 && c.mark) return; const w = [P(.5, -.03), P(.5, 1.03), P(.5, 1.03, h), P(.5, -.03, h)]; path(g, w); g.fillStyle = on ? 'rgba(255,255,255,.26)' : 'rgba(170,182,235,.12)'; g.fill(); g.lineWidth = Math.max(1, S * .07); g.strokeStyle = on ? '#fff' : 'rgba(170,182,235,.5)'; g.beginPath(); g.moveTo(w[0][0], w[0][1]); g.lineTo(w[3][0], w[3][1]); g.lineTo(w[2][0], w[2][1]); g.lineTo(w[1][0], w[1][1]); g.stroke() }
    const pane = (w) => { path(g, w); g.fillStyle = PRO ? tone('rgba(118,118,118,.13)', 'rgba(194,194,194,.1)') : DAY ? 'rgba(225,242,255,.3)' : on ? 'rgba(178,205,255,.13)' : 'rgba(150,165,225,.05)'; g.fill(); g.strokeStyle = PRO ? tone('rgba(91,91,91,.5)', 'rgba(208,208,208,.5)') : DAY ? 'rgba(255,255,255,.95)' : on ? 'rgba(214,226,255,.6)' : 'rgba(150,165,225,.25)'; g.lineWidth = Math.max(.7, S * .035); g.stroke() }
    if (c.sport === 'soccer') for (const [e, o] of [[0, -.045], [1, 1.045]]) {
      const h = mm * .17, f = [P(e, .37), P(e, .37, h), P(e, .63, h), P(e, .63)], k = [P(o, .37), P(o, .37, h * .6), P(o, .63, h * .6), P(o, .63)]
      for (const w of [[k[0], k[1], k[2], k[3]], [f[1], f[2], k[2], k[1]], [f[0], f[1], k[1], k[0]], [f[3], f[2], k[2], k[3]]]) { path(g, w); g.fillStyle = on ? 'rgba(255,255,255,.17)' : 'rgba(170,182,235,.08)'; g.fill() }
      g.beginPath(); f.forEach((w, i) => (i ? g.lineTo(w[0], w[1]) : g.moveTo(w[0], w[1]))); g.strokeStyle = PRO ? tone('#878787', '#d0d0d0') : on ? '#fff' : 'rgba(170,182,235,.5)'; g.lineWidth = Math.max(1.1, S * .09); g.stroke()
    } else if (c.sport === 'basketball') for (const [e, i] of [[-.02, .05], [1.02, .95]]) {
      const h = mm * .34, a = P(e, .5), b = P(e, .5, h), w = [P(i, .4, h * .85), P(i, .6, h * .85), P(i, .6, h * 1.25), P(i, .4, h * 1.25)]
      g.strokeStyle = PRO ? tone('#878787', '#d0d0d0') : DAY ? '#6b7698' : on ? '#dfe5ff' : 'rgba(170,182,235,.4)'; g.lineWidth = Math.max(1, S * .08); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); path(g, w); g.fillStyle = on ? 'rgba(255,255,255,.85)' : 'rgba(170,182,235,.25)'; g.fill()
    } else if (c.sport === 'padel') { const h = .95, k = (a, b, d, e) => pane([at(a, b, z), at(d, e, z), at(d, e, z + h), at(a, b, z + h)]); k(c.x, c.y, x1, c.y); k(c.x, c.y, c.x, y1); net(.45); k(x1, c.y, x1, y1) } else if (!['cricket', 'squash', 'rugby'].includes(c.sport)) net(c.sport === 'volleyball' || c.sport === 'badminton' ? .85 : .42)
    if (chosen) edge()
    // The words stay clear of the glass.
    const roof = roofOf(c), open = openOf(up, c)
    // The words stand on the open half, and move to the middle once the roof is out of the way.
    if (roof) { write(c, z, on, chosen, col, true, 1 - open); (roof === 'glass' ? hall(c, z, on, flip) : cover(roof, c, z, on, flip)); write(c, z, on, chosen, undefined, false, 1 - open) } else write(c, z, on, chosen, col)
  }
  const mast = ({ x, y, c }) => {
    g.globalAlpha = grow
    const on = lit(v, c), a = at(x, y, FLOOR), b = at(x, y, tall), w = Math.max(1, S * .1)
    g.strokeStyle = PRO ? tone('#adadad', '#616161') : DAY ? '#8a96b8' : on ? '#8d9cf0' : '#3a4480'; g.lineWidth = w; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke()
    if (on && !DAY) {
      const t = at(c.x + c.w / 2, c.y + c.h / 2, SLAB), dx = t[0] - b[0], dy = t[1] - b[1], l = Math.hypot(dx, dy) || 1, r = S * 1.5, q = g.createLinearGradient(b[0], b[1], t[0], t[1])
      g.save(); g.globalCompositeOperation = 'lighter'; q.addColorStop(0, 'rgba(255,247,205,.3)'); q.addColorStop(1, 'rgba(255,247,205,0)'); if (!PRO) path(g, [[b[0] - (dy / l) * w, b[1] + (dx / l) * w], [t[0] - (dy / l) * r, t[1] + (dx / l) * r], [t[0] + (dy / l) * r, t[1] - (dx / l) * r], [b[0] + (dy / l) * w, b[1] - (dx / l) * w]]); if (!PRO) { g.fillStyle = q; g.fill() }
      const h = g.createRadialGradient(b[0], b[1], 0, b[0], b[1], S * 1.1); h.addColorStop(0, `rgba(255,250,220,${PRO ? .7 : .95})`); h.addColorStop(.22, 'rgba(255,240,180,.4)'); h.addColorStop(1, 'rgba(255,230,150,0)'); g.fillStyle = h; g.fillRect(b[0] - S * 1.1, b[1] - S * 1.1, S * 2.2, S * 2.2); g.restore()
    }
    g.strokeStyle = DAY ? tone('#868686', '', '#5f6b92') : on ? '#fffbe0' : '#4a558f'; g.lineWidth = Math.max(2, S * .24); g.lineCap = 'butt'; g.beginPath(); g.moveTo(b[0] - S * .42, b[1]); g.lineTo(b[0] + S * .42, b[1]); g.stroke(); g.lineCap = 'round'; g.globalAlpha = 1
  }
  for (const k of [...m.courts.filter((c) => !c.on).map((c) => ({ d: deepOf(at, c), go: () => { const all = [c, ...pile(m, at, c)]; all.forEach(court); for (const k of all) if (k.head) write(k, topOf(m, up, k) + signOf(m, up, k) * grow, lit(v, k), !!pick?.includes(k.id), k.color) } })), ...(wide.matches ? m.masts : []).map((k) => ({ d: at(k.x, k.y)[2] + (k.y > m.my ? 9 : -9), go: () => mast(k) }))].sort((a, b) => a.d - b.d)) k.go()
}
// ---- The sea ----
/** Depth lines like on a sea chart, that run around all the islands together, and the light the islands throw on the water. */
function sea(cv, w, h, spots) {
  cv.width = w * dpr; cv.height = h * dpr; cv.style.width = `${w}px`; cv.style.height = `${h}px`; const g = cv.getContext('2d'); g.scale(dpr, dpr)
  // The professional look has no water, only the soft shadow under the model. In daylight the island throws one on the sea too.
  if (PRO || DAY) for (const k of spots) { g.save(); g.translate(k.x + k.r * .04, k.y + k.r * .1); g.scale(1, .5); const R = k.r * 1.45, q = g.createRadialGradient(0, 0, 0, 0, 0, R); const c = tone('60,60,60', '0,0,0', '8,70,120', ''), a = tone(.2, .5, .4); q.addColorStop(0, `rgba(${c},${a})`); q.addColorStop(.55, `rgba(${c},${a / 2})`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(-R, -R, 2 * R, 2 * R); g.restore() }
  if (PRO) return
  for (const k of spots) { if (!k.glow || DAY) continue; g.save(); g.translate(k.x, k.y); g.scale(1, .56); const R = k.r * 1.5, q = g.createRadialGradient(0, 0, 0, 0, 0, R); q.addColorStop(0, fade(k.glow, .5)); q.addColorStop(.4, fade(k.glow, .22)); q.addColorStop(1, fade(k.glow, 0)); g.fillStyle = q; g.fillRect(-R, -R, 2 * R, 2 * R); g.restore() }
  const step = 9, nx = Math.ceil(w / step) + 1, ny = Math.ceil(h / step) + 1, F = new Float32Array(nx * ny)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = i * step, y = j * step; let f = .05 * Math.sin(x * .011 + y * .013) + .04 * Math.sin(x * .023 - y * .031 + 2) + .018 * Math.sin(x * .061 + y * .052); for (const k of spots) { const a = (x - k.x) / k.r, b = (y - k.y) / (k.r * .56); f += Math.exp(-(a * a + b * b) * .85) } F[j * nx + i] = f }
  for (const [n, lv] of [.07, .13, .2, .29, .4, .54].entries()) {
    g.beginPath()
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = j * nx + i, a = F[o], b = F[o + 1], c = F[o + nx + 1], d = F[o + nx], p = [], X = i * step, Y = j * step
      if (a > lv !== b > lv) p.push([X + (step * (lv - a)) / (b - a), Y]); if (b > lv !== c > lv) p.push([X + step, Y + (step * (lv - b)) / (c - b)]); if (d > lv !== c > lv) p.push([X + (step * (lv - d)) / (c - d), Y + step]); if (a > lv !== d > lv) p.push([X, Y + (step * (lv - a)) / (d - a)])
      for (let k = 0; k + 1 < p.length; k += 2) { g.moveTo(...p[k]); g.lineTo(...p[k + 1]) }
    }
    g.strokeStyle = DAY ? `rgba(255,255,255,${.2 + n * .08})` : `rgba(112,136,255,${.09 + n * .045})`; g.lineWidth = 1; g.stroke()
  }
  // Small glints of light on the water.
  const r = dice('sea'); for (let i = 0; i < (w * h) / 5200; i++) { const x = r() * w, y = r() * h, l = 2 + r() * 7; g.fillStyle = `rgba(${DAY ? '255,255,255' : '150,170,255'},${(DAY ? .25 : .05) + r() * .2})`; g.fillRect(x, y, l, 1) }
}

// ---- One island ----
const models = new Map(), model = (v) => models.get(v.id) ?? models.set(v.id, island(v)).get(v.id), glow = (m) => (m.on ? '#4560ff' : undefined)
const loupe = make('button', 'loupe'), deep = make('div', 'sea'), scene = make('div', 'scene'), panel = make('section', 'talk'), home = make('button', 'home', T.back)
view.className = 'island'; view.hidden = true; deep.setAttribute('aria-hidden', 'true')
const first = (v) => (v.live ? (v.courts2 ?? []).filter((c) => c.slots.length).sort((a, b) => a.slots[0].min - b.slots[0].min)[0] : undefined)
const price = (s, cls = 'fee') => { const p = make('span', cls); p.append(make('b', 'num', s.price)); if (s.was) { const w = make('s', 'num', s.was); w.setAttribute('aria-label', `${T.was} ${s.was}`); p.append(' ', w) } return p }
const stage = make('canvas'), noon = make('canvas'), water = make('canvas', 'dark'), bay = make('canvas', 'light'), signs = make('div', 'signs'); stage.setAttribute('aria-hidden', 'true'); noon.setAttribute('aria-hidden', 'true'); scene.append(noon, stage, signs); deep.append(bay, water)
let now, busy = 0

// ---- Day and night ----
/** How light it is: 1 by day, 0 at night. The booking page has a day, and so has the map in the professional look. The gamey map is always the city at night. */
const SKY = D.sky, root = document.documentElement, soft = (t) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k) }
/** The light at a minute of the n-th day. It turns within 40 minutes around sunrise and sunset. */
const lightAt = (n, min) => { const [rise, set] = SKY[n] ?? SKY.at(-1); return soft((min - rise + 20) / 40) * (1 - soft((min - set + 20) / 40)) }
/** The professional look keeps the light or dark that is chosen for every page. Only the gamey one turns with the time. */
const TURNS = SKY && !PRO
let sun = TURNS ? lightAt(0, D.today.min) : PRO && root.dataset.look !== 'dark' ? 1 : 0, aim = sun, turn = 0
function shade() {
  stage.style.opacity = water.style.opacity = 1 - sun; noon.hidden = bay.hidden = sun === 0
  if (!TURNS) return
  const is = sun >= .5 ? 'day' : 'night'; if (root.dataset.sky === is) return
  // The words change at once, half way, so they are never grey on grey.
  root.dataset.sky = is; document.dispatchEvent(new Event('sky'))
}
/** The light moves to that of another time. */
function brighten(to) {
  if (PRO) { root.dataset.hour = to >= .5 ? 'day' : 'night'; return }
  if (to === aim) return
  aim = to; const from = sun, id = ++turn, ms = calm || document.hidden ? 0 : 220; let t0, /** The picture by day and the one at night are both there, so from now on one only fades into the other. */ both = false
  const step = (t) => { if (id !== turn) return; t0 ??= t; const k = ms ? Math.min(1, (t - t0) / ms) : 1; sun = k === 1 ? to : lerp(from, to, soft(k)); shade(); if (now?.cam && (!ms || !both)) { draw(); both = sun > 0 && sun < 1 } if (k < 1) requestAnimationFrame(step) }
  ms ? requestAnimationFrame(step) : step(0)
}
/** Where the island stands once we have flown to it: beside the words on a computer, above them on a phone. */
function close(m) {
  // The last step shows all of it again, with the chosen courts lit.
  const { room, ...cam } = whole(m), z = last() ? undefined : now.zoom
  now.room = room; return z ? { ...cam, ...over(m, { ...cam, s: cam.s * z.k }, z) } : cam
}
const last = () => panel.matches('.dl-sure, .dl-done')
/** All of it in the room that is free. */
function whole(m) {
  // The last step can leave almost no room on a small phone, and a page that is still being laid out has no width yet. The island still needs a size.
  const w = view.clientWidth, h = view.clientHeight, free = space(wide.matches, panel), { side, top: topY } = free, low = free.low + (panel.querySelector('.dl-mine:not([hidden])') && !panel.matches('.dl-sure') ? 64 : 0), room = { x: ar ? 0 : side, w: w - side, y: topY, h: Math.max(60, h - topY - low) }
  const cam = { yaw: wide.matches ? 27 : 15, tilt: wide.matches ? 46 : 60, near: .008 }, e = reach(m, cam), s = Math.min(Math.max(60, room.w - (wide.matches ? 60 : 26)) / (e.l + e.r), room.h / (e.t + e.b), 62)
  return { ...cam, s, x: room.x + room.w / 2 + ((e.l - e.r) * s) / 2, y: room.y + e.t * s + Math.max(0, room.h - (e.t + e.b) * s) / 2, room }
}
// ---- Closer to the courts ----
/** The camera that has a point of the court map in the middle of the free room. */
const over = (m, cam, { x, y }) => { const [a, b] = lens(m, { ...cam, x: 0, y: 0 })(x, y, SLAB), { room } = now; return { ...cam, x: room.x + room.w / 2 - a, y: room.y + room.h / 2 - b } }
/** The point of the court map in the middle of the free room. The ground is a plane, so a few steps find it. */
function middle(m, cam) {
  const { room } = now, X = room.x + room.w / 2, Y = room.y + room.h / 2, at = lens(m, cam); let x = m.mx, y = m.my
  for (let i = 0; i < 12; i++) { const [a, b] = at(x, y, SLAB), [ax, ay] = at(x + .1, y, SLAB), [bx, by] = at(x, y + .1, SLAB), p = (ax - a) * 10, q = (bx - a) * 10, u = (ay - b) * 10, w = (by - b) * 10, det = p * w - q * u; x += ((X - a) * w - (Y - b) * q) / det; y += ((Y - b) * p - (X - a) * u) / det }
  return { x, y }
}
/** How small a court is to a finger: its shorter side on the screen, or the strip of a big one. */
const small = (c, s) => Math.min(c.w, (c.head || c.h) * Math.sin(now.to.tilt * RAD)) * s
const TINY = 34, EASY = 74, most = () => Math.max(1, ...now.m.courts.map((c) => EASY * 1.6 / small(c, whole(now.m).s)))
const hard = (c, s = now.to.s) => small(c, s) < (matchMedia('(pointer: coarse)').matches ? TINY : TINY / 2)
/** Closer by `k` times the whole, around a point of the court map. 1 is all of it again. */
function zoom(k, spot, ms = 420) {
  const { m } = now, { s } = m; k = Math.min(most(), k)
  now.zoom = k < 1.06 ? undefined : { k, x: Math.max(s.x, Math.min(s.x + s.w, spot.x)), y: Math.max(s.y, Math.min(s.y + s.h, spot.y)) }
  now.to = { ...close(m), yaw: now.cam.yaw }; if (now.zoom) now.to = { ...now.to, ...over(m, now.to, now.zoom) }
  lens2(); if (ms) { now.going = now.to; settle(ms) } else { now.going = undefined; now.cam = now.to; draw() }
}
/** So close that this court is easy to press, and still all in sight. */
function near(c) { const s = whole(now.m).s, { room } = now; zoom(Math.max(1.5, Math.min(EASY / small(c, s), (room.w * .8) / (c.w * s))), { x: c.x + c.w / 2, y: c.y + c.h / 2 }) }
/** The button for it, only where a court is too small to press. */
function lens2() {
  const on = !!now?.zoom && !last(); view.classList.toggle('near', on); loupe.hidden = !now?.v.live || last() || (!on && !now.m.courts.some((c) => hard(c))); if (loupe.hidden) return
  loupe.replaceChildren(icon(on ? 'zoomout' : 'zoomin')); loupe.setAttribute('aria-label', on ? T.far : T.near); loupe.title = on ? T.far : T.near; loupe.style.top = `${now.room.y + now.room.h - 48}px`
}
function draw() {
  const { m, cam, up, pick, tags, grow } = now
  for (const [cv, light, seen] of [[noon, true, sun > 0], [stage, false, sun < 1]]) { if (!seen) continue; DAY = light; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, view.clientWidth, view.clientHeight); paint(g, m, cam, { up, pick, grow, flash: now.flash }) }
  const at = lens(m, cam); for (const { c, el } of tags) { const [x, y] = at(...spotOf(c), topOf(m, up, c)); el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)` }
}
/** Runs `step` from 0 to 1. A newer run stops the one before it. */
const run = (ms, step) => { const id = ++busy; if (!ms || calm || document.hidden) { step(1); return Promise.resolve(true) } return new Promise((done) => { let t0; const tick = (t) => { if (id !== busy) return done(false); t0 ??= t; const k = Math.min(1, (t - t0) / ms); step(k); k < 1 ? requestAnimationFrame(tick) : done(true) }; requestAnimationFrame(tick) }) }
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const between = (a, b, t) => ({ yaw: lerp(a.yaw, b.yaw, t), tilt: lerp(a.tilt, b.tilt, t), near: lerp(a.near, b.near, t), s: a.s * (b.s / a.s) ** t, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) })
/** How the courts lie on the city map right now, so the island starts exactly on top of them. Without a map it comes up from a little below. */
const ground = () => {
  const p = now.pose?.(), { m } = now; if (!p) return { ...now.to, s: now.to.s * .55, y: now.to.y + 90 }
  const c = { yaw: p.yaw, tilt: p.tilt, near: 0, s: p.metre * STEP, x: 0, y: 0 }, [x, y] = lens(m, c)(m.s.x + m.s.w / 2, m.s.y + m.s.h / 2, SLAB - ROOF / STEP); return { ...c, x: p.x - x, y: p.y - y }
}
/** The island covers its courts on the ground, then the sea closes over the streets. */
const pass = (t) => { scene.style.opacity = Math.min(1, t * 6); deep.style.opacity = Math.max(0, Math.min(1, (t - .22) * 2)) }
function size() {
  const w = view.clientWidth, h = view.clientHeight; for (const cv of SKY ? [stage, noon] : [stage]) { cv.width = w * dpr; cv.height = h * dpr } now.to = close(now.m); tall(); lens2(); const e = reach(now.m, now.to)
  const spots = [{ x: now.to.x, y: now.to.y + now.to.s * now.m.deep * .8, r: (e.l + e.r) * now.to.s * .6, glow: glow(now.m) }]
  for (const [cv, light] of SKY ? [[bay, true], [water, false]] : [[water, false]]) { DAY = light; sea(cv, w, h, spots) }
}
/** Shows one venue. `pose` says how its courts lie on the map in this moment, `court` is one to start with, `still` skips the flight, `off` is called when the courts have left the ground. */
export async function open(v, { pose, court, still, off, ask } = {}) {
  // Without a wish of its own the page shows what was chosen here before.
  if (v.live && !ask?.booked && court === undefined && ask?.start === undefined && ask?.date === undefined) { const old = choice(v.id).get(); if (old) { court = old.court; ask = { ...ask, ...old, fresh: false, again: true } } }
  shine = undefined; const m = model(v), best = (v.live && m.courts.find((c) => c.id === court)) || m.hot[0] || first(v) || (v.live ? m.courts[0] : undefined)
  signs.replaceChildren(); view.hidden = false; view.classList.remove('landed'); view.classList.add('open')
  now = { m, v, pose, up: {}, pick: best && [best.id], grow: still ? 1 : 0, tags: m.courts.map((c) => { const el = make(v.live ? 'button' : 'span', c.head ? 'sign whole' : 'sign'); el.append(make('b', '', c.name)); if (v.live) { el.type = 'button'; el.append(' ', make('small')); el.setAttribute('aria-pressed', c === best); el.addEventListener('click', () => press(c)) } signs.append(el); return { c, el } }) }
  says(); fill(best, ask); now.pick = undefined; size(); panel.scrollTop = 0; now.cam = still ? now.to : ground(); draw(); pass(still ? 1 : 0)
  home.focus({ preventScroll: true, focusVisible: false }); let gone
  // While the map is still coming closer the island already stands on its courts and follows them, so it is all one movement.
  const ok = await run(still ? 0 : 1400, (t) => { const e = ease(t); now.cam = between(ground(), now.to, e); now.grow = Math.min(1, ease(Math.min(1, t * 1.35))); draw(); pass(t); if (!gone && t > .17) { gone = true; off?.() } })
  if (!ok) return
  if (!gone) off?.(); view.classList.add('landed'); if (best) raise(live?.chosen() ?? [best])
  // The panel is taller once its letters have arrived.
  document.fonts?.ready.then(() => { widths.clear(); if (now?.v === v) kit.resize() })
}
/** The island sinks back onto its place in the city. `free` is called while it is nearly down, so the map can already move on. */
export async function leave(free) {
  if (!now) return free?.()
  // The map has the light of now, whatever time was looked at.
  if (SKY) brighten(lightAt(0, D.today.min))
  loupe.hidden = true; const from = now.cam, up0 = { ...now.up }; view.classList.remove('landed', 'open'); now.pick = undefined; let told
  const ok = await run(950, (t) => { const e = ease(t); for (const i in up0) now.up[i] = up0[i] * (1 - e); now.cam = between(from, ground(), e); now.grow = 1 - ease(Math.max(0, (t - .3) / .7)); draw(); deep.style.opacity = Math.max(0, 1 - t * 1.7); scene.style.opacity = Math.min(1, (1 - t) * 5); if (!told && t > .72) { told = true; free?.() } })
  if (!ok) return
  if (!told) free?.(); now = undefined; view.hidden = true
}

// ---- The words under the island, and what the day line in day.js gets to work with ----
/** The short line under a court's name on the island. Without an answer it is when the court is free next. */
function says(of) { for (const { c, el } of now?.tags ?? []) { const s = of?.(c) ?? { text: c.slots[0]?.at ?? T.full, dark: !c.slots.length }, k = el.querySelector('small'); if (k) k.textContent = s.text ?? '';  } }
const kit = {
  W, ar, make, link, icon, price, pro: PRO, from: D.from, change: D.change,
  /** Logo, name and sports of the venue. */
  head(v) { const who = make('div', 'host'), k = make('div'); if (v.logo) { const i = new Image(); i.src = v.logo; i.alt = ''; who.append(i) } k.append(make('h2', '', v.name), make('p', '', [v.kinds.join(ar ? '، ' : ', '), v.area].filter(Boolean).join(ar ? '، ' : ', '))); who.append(k); return who },
  /** Directions to the venue, or a search when nobody knows its place. */
  way(v, cls = 'btn quiet') { const map = v.lat !== undefined; return link(cls, map ? W.v_way : W.v_find, map ? `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name} ${v.area}`)}`, 'way', true) },
  /** The venue's own pages elsewhere, as small pictures. */
  pages(v) { if (!v.links?.length) return ''; const all = make('nav', 'dl-pages'); all.setAttribute('aria-label', W.ln_find); for (const l of v.links) { const a = link('', '', l.url, l.pic, true); a.rel = 'noopener nofollow ugc'; a.title = l.name; a.setAttribute('aria-label', l.name); all.append(a) } return all },
  /** Lifts the chosen courts. */
  raise: (list) => raise(list),
  /** The chosen courts light up three times, for somebody who does not know how to go on. */
  async glow() { if (!now?.cam || now.going || !view.classList.contains('landed')) return false; const me = now, ok = await run(2100, (t) => { me.flash = t === 1 ? 0 : Math.max(0, Math.sin(t * 6 * Math.PI - Math.PI / 2) * .5 + .5); draw() }); return ok && now === me },
  /** What the courts on the island say: `(court) => ({ text, dark })`. */
  says,
  /** Which courts are lit: `(court) => false, true, or by how many percent it costs less`. */
  light(of) { shine = of; if (!now?.cam) return; const lit = now.m.courts.map(of).join(); if (lit !== now.lit) { now.lit = lit; draw() } },
  /** The time that is chosen: the page has the light of that hour. */
  sky(n, min) { if (SKY) brighten(lightAt(n, min)) },
  /** The panel has another height now: the island moves to where there is room. */
  resize() { if (!now?.cam || !view.classList.contains('landed')) return tall(); size(); now.going = now.to; settle(380) },
}
let live
/** Fills the panel for the venue that is open. A venue that takes no bookings says so and offers a call. */
function fill(c, ask) {
  const { v } = now; panel.classList.remove('dl-sure', 'dl-done', 'dl-tall', 'dl-empty'); panel.replaceChildren(); panel.setAttribute('aria-label', v.name); live = undefined; shine = now.lit = undefined
  if (v.live && c) { live = day(panel, kit, v); live.start(c, ask) } else { const acts = make('div', 'acts2'); if (v.live) acts.append(link('btn go', W.book_court, `/b/${v.id}`, 'book')); else if (v.call) acts.append(link('btn go', W.v_call, `tel:${v.call}`, 'phone')); acts.append(kit.way(v)); const pages = kit.pages(v); if (pages) acts.append(pages); panel.append(kit.head(v), make('p', 'off', v.live ? W.v_full : W.v_off), acts) }
  tall()
}
/** The comment button on a phone stands on top of the words. */
const tall = () => document.documentElement.style.setProperty('--talk', `${panel.offsetHeight}px`)
/** A press on a court. The day line decides what it means, because several can be chosen. */
const press = (c) => { if (now && view.classList.contains('landed')) live?.press(c) }
/** Everything on its way goes on from where it is: the chosen courts up, the others down, and the island to where there is room. A press can change both at once, and neither may stop the other. */
async function settle(ms) {
  now.flash = 0; const up = { ...now.up }, cam = now.cam, to = now.going, ids = now.pick ?? []
  if (await run(ms, (t) => { const e = 1 - (1 - t) ** 3; for (const k of now.m.courts) now.up[k.id] = lerp(up[k.id] ?? 0, ids.includes(k.id) ? 1 : 0, e); if (to && now.going === to) now.cam = between(cam, to, ease(t)); draw() }) && now) now.going = undefined
}
/** The chosen courts rise, the others go down. */
function raise(list) {
  if (!now || !view.classList.contains('landed')) return
  const ids = list.map((c) => c.id); now.pick = ids; for (const t of now.tags) t.el.setAttribute('aria-pressed', ids.includes(t.c.id)); tall()
  // A roof takes longer to open than a court takes to rise.
  settle(now.m.courts.some((c) => roofOf(c) && (ids.includes(c.id) || ids.includes(c.on)) !== openOf(now.up, c) > .5) ? 750 : 320)
}
// ---- Pressing and turning the island ----
const inside = (p, x, y) => { let on = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) on = !on; return on }
/** The court at this point: its top or one of its side walls. A finger that lands just beside a court still means that court. */
const under = (e) => {
  const { m, up } = now, at = lens(m, now.cam), r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
  const solids = pile(m, at).map((c) => { const [low, high] = [footOf(m, up, c), topOf(m, up, c)].map((z) => [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]].map((q) => at(...q, z))); return { c, faces: [high, ...high.map((p, i) => [p, high[(i + 1) % 4], low[(i + 1) % 4], low[i]])] } })
  // A press on a roof means the court under it.
  for (const c of m.courts) if (roofHigh(c)) { const far = farOf(openOf(up, c)), z = topOf(m, up, c), flip = c.h > c.w, w = flip ? c.w : c.w * far, d = flip ? c.h * far : c.h, [low, high] = [z, z + roofHigh(c) * .8].map((k) => [[c.x, c.y], [c.x + w, c.y], [c.x + w, c.y + d], [c.x, c.y + d]].map((q) => at(...q, k))); solids.find((k) => k.c === c).faces.push(high, ...high.map((p, i) => [p, high[(i + 1) % 4], low[(i + 1) % 4], low[i]])) }
  // The strip with the name of a big court counts first, because the domes of its parts can reach over it.
  for (const c of m.courts) if (c.head) { const z = topOf(m, up, c), high = z + signOf(m, up, c), strip = (x, w, z) => [[x, c.y], [x + w, c.y], [x + w, c.y + c.head], [x, c.y + c.head]].map((q) => at(...q, z)); solids.push({ c, faces: [strip(c.x, c.w, z), strip(c.x + c.w * (along(c) - .15), c.w * .3, high)] }) }
  const find = (dx, dy) => solids.findLast((k) => k.faces.some((f) => inside(f, x + dx, y + dy)))?.c
  let c = find(0, 0); if (e.pointerType === 'touch') for (let i = 0; i < 8 && !c; i++) c = find(9 * Math.cos((i * Math.PI) / 4 - Math.PI / 2), 9 * Math.sin((i * Math.PI) / 4 - Math.PI / 2))
  return c
}
/** Beside the island: nothing is drawn there but water and a little glow. */
const beside = (e) => { const r = stage.getBoundingClientRect(); return (sun > 0 ? noon : stage).getContext('2d').getImageData((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, 1, 1).data[3] < 90 }
let hold, out
/** Two fingers bring the courts closer. Then one finger moves them, and before that it turns them. */
const fingers = new Map(), spread = () => { const [a, b] = [...fingers.values()]; return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
/** Moves the picture by some pixels, and closer or further around one point of it. */
function shift(dx, dy, k = 1, X = 0, Y = 0) {
  if (last()) return
  const { m, cam } = now, base = whole(m).s, want = Math.max(1, Math.min(most(), (cam.s * k) / base)), f = (want * base) / cam.s
  zoom(want, middle(m, { ...cam, s: cam.s * f, x: X + (cam.x - X) * f + dx, y: Y + (cam.y - Y) * f + dy }), 0)
}
const spotIn = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
stage.addEventListener('pointerdown', (e) => {
  if (!now?.v || !view.classList.contains('landed')) return
  fingers.set(e.pointerId, spotIn(e)); stage.setPointerCapture(e.pointerId)
  hold = fingers.size === 2 ? { pinch: spread(), moved: true } : fingers.size > 2 ? undefined : { ...spotIn(e), yaw: now.cam.yaw, moved: false }
})
stage.addEventListener('pointermove', (e) => {
  if (!now || !view.classList.contains('landed')) return
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, spotIn(e))
  if (!hold) { if (!fingers.size) stage.style.cursor = now.v.live && under(e) ? 'pointer' : beside(e) ? 'default' : 'grab'; return }
  const p = spotIn(e); if (!hold.pinch && Math.hypot(p.x - hold.x, now.zoom ? p.y - hold.y : 0) > 6) hold.moved = true
  if (!hold.moved || hold.wait) return
  const h = hold; h.wait = true
  requestAnimationFrame(() => {
    h.wait = false; if (hold !== h || !now?.cam || !view.classList.contains('landed')) return
    if (h.pinch) { if (fingers.size !== 2) return; const n = spread(), o = h.pinch; h.pinch = n; return shift(n.x - o.x, n.y - o.y, n.d / o.d, o.x, o.y) }
    const q = fingers.values().next().value; if (!q) return
    if (now.zoom && !last()) { shift(q.x - (h.at ?? h).x, q.y - (h.at ?? h).y); h.at = q } else { now.cam = { ...now.cam, yaw: Math.max(-4, Math.min(56, h.yaw - (q.x - h.x) * .14)) }; now.to = { ...now.to, yaw: now.cam.yaw }; draw() }
  })
})
stage.addEventListener('pointerup', (e) => {
  const h = hold; fingers.delete(e.pointerId); hold = undefined
  // The finger that stays after two goes on moving the courts, and never presses one.
  if (h?.pinch && fingers.size === 1) { const q = fingers.values().next().value; hold = { ...q, yaw: now?.cam.yaw, moved: true }; return }
  if (!h || h.moved || !now) return
  const c = now.v.live && under(e)
  // A finger can't choose between courts this small, so the first press comes closer.
  if (c) !last() && hard(c) && now.zoom?.c !== c.id ? (near(c), now.zoom && (now.zoom.c = c.id)) : press(c); else if (beside(e)) now.zoom && !last() ? zoom(1) : out?.()
})
stage.addEventListener('pointercancel', (e) => { fingers.delete(e.pointerId); hold = undefined })
stage.addEventListener('wheel', (e) => { if (!now?.v || !view.classList.contains('landed') || (!e.ctrlKey && !loupe.offsetParent)) return; e.preventDefault(); const p = spotIn(e); shift(0, 0, Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0025)), p.x, p.y) }, { passive: false })
loupe.type = 'button'; loupe.addEventListener('click', () => { if (!now || !view.classList.contains('landed')) return; if (now.zoom) return zoom(1); const mine = now.m.courts.filter((c) => now.pick?.includes(c.id)); near((mine.length ? mine : now.m.courts).toSorted((a, b) => small(a, 1) - small(b, 1))[0]) })

// ---- Its place on the page ----
/** The address of what is chosen now. */
/** Back or forward in the browser: true when the panel answered, because it was about its form. */
export const stepped = () => live?.pop?.() ?? false
/** Puts the island over the map, once. `back` is what a press on the way back does. */
export function place(into, back) {
  out = back
  loupe.hidden = true; home.type = 'button'; home.prepend(icon('back')); home.hidden = !back; home.addEventListener('click', () => back()); view.prepend(deep, home, scene, loupe, panel); into.append(view); shade()
  document.addEventListener('visibilitychange', () => view.classList.toggle('idle', document.hidden))
  let wait, was = ''
  new ResizeObserver(() => { const is = `${view.clientWidth} ${view.clientHeight}`; if (!now || is === was) return; was = is; clearTimeout(wait); wait = setTimeout(() => { if (!now) return; size(); if (view.classList.contains('landed')) { now.cam = now.to; draw() } }, 150) }).observe(view)
}
