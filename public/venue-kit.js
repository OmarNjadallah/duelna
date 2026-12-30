/** What every view of the venue map shares: small pictures, and a venue's own courts drawn at their place in the city. */
const NS = 'http://www.w3.org/2000/svg'
const SHAPES = {
  zoomin: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="m15.500 15.500 5 5M7.500 10.500h6M10.500 7.500v6"/>', zoomout: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="m15.500 15.500 5 5M7.500 10.500h6"/>',
  camera: '<path d="M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM16.500 7.500v.1"/><circle cx="12" cy="12" r="3.700"/>',
  face: '<circle cx="12" cy="12" r="8.500"/><path d="M12.200 20.500v-9c0-2 1-3 3.200-2.800M9.500 13h5.300"/>',
  clip: '<path d="M7 3.500h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z"/><path d="m10 8.500 5 3.500-5 3.500z"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17"/>',
  book: '<path d="M5 5.500h14A1.500 1.500 0 0 1 20.500 7v12a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 19V7A1.500 1.500 0 0 1 5 5.500zM3.500 10.500h17M8 3v4M16 3v4M9 15.300l2.200 2.200 4-4.300"/>',
  way: '<path d="M12 21.500s7-6.200 7-11.700a7 7 0 0 0-14 0c0 5.500 7 11.700 7 11.700z"/><circle cx="12" cy="9.800" r="2.500"/>',
  phone: '<path d="M6.500 3.500h3l1.500 4-2 1.500a11 11 0 0 0 5.500 5.500l1.500-2 4 1.500v3a2 2 0 0 1-2.200 2A15.500 15.500 0 0 1 4.500 5.700a2 2 0 0 1 2-2.200z"/>',
  near: '<circle cx="12" cy="12" r="6.500"/><circle cx="12" cy="12" r="1.500"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5.300l3.500 2"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>', down: '<path d="M6 9.5l6 6 6-6"/>', back: '<path d="M14.500 6l-6 6 6 6"/>', next: '<path d="M9.500 6l6 6-6 6"/>',
}
/** One small line picture, in the colour of the words beside it. */
export function icon(name) { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ki'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = SHAPES[name] ?? ''; return s }

/** A court under a roof, or under the sun, as in src/web/court.tsx (Roof). */
export function roofPic(kind) { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 30 24'); s.setAttribute('class', 'roofpic'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = `<path class="rp-court" d="M6 15h18l3 6.500H3z"/><path class="rp-line" d="M15 15v6.500"/>${kind === 'indoor' ? '<path class="rp-roof" d="M2.500 21.500V13a12.500 10.500 0 0 1 25 0v8.500M9 4.300V13M21 4.300V13M2.500 13h25"/>' : '<path class="rp-sun" d="M15 4.500a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM15 .8v1.400M8.300 7.500h1.400M20.300 7.500h1.400M10.300 2.800l1 1M19.700 2.800l-1 1"/>'}`; return s }

// ---- A venue's courts ----
/** The lines inside each court, from one corner (0, 0) to the other (1, 1). The frame is always there. */
const LINES = {
  padel: [[.5, 0, .5, 1], [.16, 0, .16, 1], [.84, 0, .84, 1], [.16, .5, .84, .5]], tennis: [[.5, 0, .5, 1], [0, .13, 1, .13], [0, .87, 1, .87], [.24, .13, .24, .87], [.76, .13, .76, .87], [.24, .5, .76, .5]],
  pickleball: [[.5, 0, .5, 1], [.34, 0, .34, 1], [.66, 0, .66, 1], [0, .5, .34, .5], [.66, .5, 1, .5]], volleyball: [[.5, 0, .5, 1], [.33, 0, .33, 1], [.67, 0, .67, 1]], badminton: [[.5, 0, .5, 1], [.35, 0, .35, 1], [.65, 0, .65, 1], [0, .5, .35, .5], [.65, .5, 1, .5], [0, .08, 1, .08], [0, .92, 1, .92]],
  soccer: [[.5, 0, .5, 1], [0, .25, .15, .25], [.15, .25, .15, .75], [0, .75, .15, .75], [1, .25, .85, .25], [.85, .25, .85, .75], [1, .75, .85, .75]], basketball: [[.5, 0, .5, 1], [0, .32, .2, .32], [.2, .32, .2, .68], [0, .68, .2, .68], [1, .32, .8, .32], [.8, .32, .8, .68], [1, .68, .8, .68]],
}
const ROUND = { soccer: .16, basketball: .13 }
/** The lines of one court, for whoever draws it. Each is x1, y1, x2, y2 between 0 and 1. `ring` is the circle in the middle, as a part of the short side. */
export const courtLines = (sport) => ({ lines: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], ...(LINES[sport] ?? [[.5, 0, .5, 1]])], ring: ROUND[sport] ?? 0 })
/** The part of the venue's own court map that has courts on it. */
export const siteOf = (v) => { const c = v.courts2 ?? [], x = Math.min(...c.map((k) => k.x)), y = Math.min(...c.map((k) => k.y)); return { x: x - 1, y: y - 1, w: Math.max(...c.map((k) => k.x + k.w)) - x + 2, h: Math.max(...c.map((k) => k.y + k.h)) - y + 2 } }
/** Metres on the ground for one step of the court map. A little larger than life, so that courts can be read from above. */
export const STEP = 6.5
/** How high above the street the courts lie, in metres. */
export const ROOF = 16.8
/** The venues' own court maps as shapes at their place in the city: a floor, the courts on it, their lines, and a point for each name. */
export function sites(venues, /** The professional look has a white floor by day. */ floor = '#141c58') {
  const out = [], names = []
  for (const v of venues) {
    if (v.lat === undefined || !v.courts2?.length) continue
    const s = siteOf(v), cx = s.x + s.w / 2, cy = s.y + s.h / 2, k = Math.cos((v.lat * Math.PI) / 180), at = (x, y) => [v.lng + ((x - cx) * STEP) / (111320 * k), v.lat - ((y - cy) * STEP) / 110570]
    const box = (x0, y0, x1, y1, p) => out.push({ type: 'Feature', properties: { v: v.id, ...p }, geometry: { type: 'Polygon', coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]] } })
    box(s.x, s.y, s.x + s.w, s.y + s.h, { k: 'floor', c: v.live || floor !== '#141c58' ? floor : '#1b1f3c', a: 0, b: 16 })
    for (const c of v.courts2) {
      const col = v.live ? c.color : '#5a6080', T = .09, flip = c.h > c.w
      box(c.x, c.y, c.x + c.w, c.y + c.h, { k: 'court', id: c.id, c: col, a: 16, b: c.head ? 16.4 : ROOF })
      // A big court is the ground around its parts. Its name stands in the strip above them, and the lines are those of the parts.
      if (c.head) { names.push({ type: 'Feature', properties: { v: v.id, id: c.id, name: c.name, off: !v.live || !c.slots.length }, geometry: { type: 'Point', coordinates: at(c.x + c.w / 2, c.y + c.head / 2) } }); continue }
      const { lines, ring } = courtLines(c.sport), m = Math.min(c.w, c.h) * .09, X = (a) => c.x + m + a * (c.w - 2 * m), Y = (a) => c.y + m + a * (c.h - 2 * m)
      for (const [a, b, d, e] of lines) { const [x0, y0, x1, y1] = flip ? [X(b), Y(a), X(e), Y(d)] : [X(a), Y(b), X(d), Y(e)]; box(Math.min(x0, x1) - T / 2, Math.min(y0, y1) - T / 2, Math.max(x0, x1) + T / 2, Math.max(y0, y1) + T / 2, { k: 'line', c: '#ffffff', a: 16.8, b: 17.1 }) }
      if (ring) { const r = ring * Math.min(c.w, c.h), mx = c.x + c.w / 2, my = c.y + c.h / 2, go = (q) => Array.from({ length: 33 }, (_, i) => at(mx + q * Math.cos((i * Math.PI) / 16), my + q * Math.sin((i * Math.PI) / 16))); out.push({ type: 'Feature', properties: { v: v.id, k: 'line', c: '#ffffff', a: 16.8, b: 17.1 }, geometry: { type: 'Polygon', coordinates: [go(r + T / 2), go(r - T / 2).reverse()] } }) }
      names.push({ type: 'Feature', properties: { v: v.id, id: c.id, name: c.name, off: !v.live || !c.slots.length }, geometry: { type: 'Point', coordinates: at(c.x + c.w / 2, c.y + c.h / 2) } })
    }
  }
  return { shapes: { type: 'FeatureCollection', features: out }, names: { type: 'FeatureCollection', features: names } }
}
/** From here on the courts themselves are on the map. */
export const NEAR = 15.6
/** Sources and layers for the courts of all venues, to put on top of the city. A press on a court gives `courts` features with its id. */
export function courtLayers(venues, floor) {
  const { shapes, names } = sites(venues, floor)
  return { sources: { sites: { type: 'geojson', data: shapes }, courtnames: { type: 'geojson', data: names } }, layers: [
    { id: 'courts', type: 'fill-extrusion', source: 'sites', minzoom: NEAR - .6, paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-base': ['get', 'a'], 'fill-extrusion-height': ['get', 'b'], 'fill-extrusion-vertical-gradient': false, 'fill-extrusion-opacity-transition': { duration: 260 }, 'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], NEAR - .6, 0, NEAR, 1] } },
    { id: 'courtnames', type: 'symbol', source: 'courtnames', minzoom: 16.6, layout: { 'text-field': ['get', 'name'], 'text-font': ['Readex'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16.2, 11, 18, 16], 'text-max-width': 20 }, paint: { 'text-color': ['case', ['get', 'off'], '#c3c9e8', '#ffffff'], 'text-halo-color': 'rgba(5,8,32,.9)', 'text-halo-width': 1.8 } },
  ] }
}
/** The time of a list that begins when another court's does. A court that opens at one minute past still counts. */
export const alike = (list, min) => list.find((s) => s.min === min) ?? list.find((s) => Math.abs(s.min - min) < 10)
