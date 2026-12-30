const src = 'city'
/**
 * The colours of a street map. Day and night lie quietly inside the venue's pages: soft land, roads with a fine edge, green parks, blue water,
 * and flat houses that only show once you are close. The city is the one players fly over at night, with houses that stand up.
 */
const LOOKS = {
  day: { land: '#f0efe8', green: '#cde7c4', pitch: '#a6d8ae', water: '#a9d1f2', small: '#ffffff', road: '#ffffff', edge: '#d6d3c9', main: '#f8ecd2', mainEdge: '#dfcfa9', house: '#e4e0d5', houseEdge: '#d5d0c2', street: '#6b6b6b', name: '#2b2b2b', hood: '#707070', halo: '#fbfaf7' },
  night: { land: '#1b1b1b', green: '#232b24', pitch: '#2c4a38', water: '#24313d', small: '#2a2a2a', road: '#333333', edge: '#131313', main: '#4a4a4a', mainEdge: '#131313', house: '#232323', houseEdge: '#2f2f2f', street: '#a8a8a8', name: '#f0f0f0', hood: '#a8a8a8', halo: '#161616' },
}
const wide = (w) => ['interpolate', ['exponential', 1.6], ['zoom'], 8, w * 0.25, 13, w, 17, w * 6]
const line = (id, min, r, paint) => ({ id, type: 'line', source: src, 'source-layer': 'roads', minzoom: min, filter: ['in', ['get', 'r'], ['literal', r]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint })
const fill = (id, layer, color, k, more = {}) => ({ id, type: 'fill', source: src, 'source-layer': layer, ...(k ? { filter: ['==', ['get', 'k'], k] } : {}), paint: { 'fill-color': color, ...more } })

/** The map of the venue's pages. */
function quiet(lang, c) {
  const label = ['coalesce', ['get', lang], ['get', 'ar'], ['get', 'en']]
  // Every road is drawn twice: first its edge, a little wider, then itself. All edges lie under all roads, so crossings stay open.
  const roads = [['r6', 14.2, [6], c.small, 1], ['r5', 12.6, [5], c.small, 1.5], ['r4', 11.5, [4], c.road, 2.1], ['r3', 10.2, [3], c.road, 2.7], ['r2', 8, [2], c.main, 2.9], ['r1', 7, [1], c.main, 3.3]]
  return [
    fill('green', 'land', c.green, 'green'), fill('water', 'water', c.water), fill('pitch', 'land', c.pitch, 'pitch'),
    { ...fill('homes', 'buildings', c.house, undefined, { 'fill-outline-color': c.houseEdge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 0, 15.4, 1] }), minzoom: 14.6 },
    ...roads.map(([id, min, r, , w]) => line(`${id}-edge`, Math.max(min, 11), r, { 'line-color': r[0] < 3 ? c.mainEdge : c.edge, 'line-gap-width': wide(w), 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 15, 1, 17, 1.4] })),
    ...roads.map(([id, min, r, color, w]) => line(id, min, r, { 'line-color': color, 'line-width': wide(w) })),
    { id: 'streets', type: 'symbol', source: src, 'source-layer': 'roads', minzoom: 13.4, filter: ['any', ['has', 'en'], ['has', 'ar']], layout: { 'symbol-placement': 'line', 'text-field': label, 'text-font': ['Readex'], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 11.5, 17, 14], 'symbol-spacing': 360, 'text-padding': 10 }, paint: { 'text-color': c.street, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } },
    { id: 'names', type: 'symbol', source: src, 'source-layer': 'places', filter: ['any', ['in', ['get', 'k'], ['literal', ['city', 'town', 'area']]], ['>=', ['zoom'], 11.9]], layout: { 'text-field': label, 'text-font': ['Readex'], 'text-size': ['match', ['get', 'k'], 'city', 18, 'town', 14.5, 'area', 14, 12.5], 'text-max-width': 7, 'text-padding': 16, 'symbol-sort-key': ['match', ['get', 'k'], 'city', 0, 'town', 1, 'area', 2, 3] }, paint: { 'text-color': ['match', ['get', 'k'], ['city', 'town', 'area'], c.name, c.hood], 'text-halo-color': c.halo, 'text-halo-width': 1.8 } },
  ]
}
/** The map players fly over: the same city at night under floodlights. */
function lit(lang) {
  const label = ['coalesce', ['get', lang], ['get', 'ar'], ['get', 'en']], dark = '#070a26', road = (id, min, r, col, w, more = {}) => line(id, min, r, { 'line-color': col, 'line-width': wide(w), ...more })
  return [
    fill('green', 'land', '#0b3a4a', 'green', { 'fill-opacity': 0.55 }), fill('water', 'water', '#1746c9'), fill('pitch', 'land', '#12a86a', 'pitch', { 'fill-opacity': 0.75 }),
    road('r6', 14, [6], '#1a2263', 0.9), road('r5', 12.5, [5], '#222c7d', 1.2), road('r4', 11, [4], '#2d3a9e', 1.7), road('r3', 9, [3], '#3a4bc4', 2.2),
    road('glow', 7, [1, 2], '#5b78ff', 9, { 'line-blur': 9, 'line-opacity': 0.42 }), road('r2', 8, [2], '#5870f5', 2.7), road('r1', 7, [1], '#a4b5ff', 2.6),
    { id: 'homes', type: 'fill-extrusion', source: src, 'source-layer': 'buildings', minzoom: 13.5, paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'h'], 6, '#161e5c', 25, '#2a36a0', 80, '#6f86ff'], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.6, ['get', 'h']], 'fill-extrusion-opacity': 0.88 } },
    { id: 'streets', type: 'symbol', source: src, 'source-layer': 'roads', minzoom: 13, filter: ['any', ['has', 'en'], ['has', 'ar']], layout: { 'symbol-placement': 'line', 'text-field': label, 'text-font': ['Readex'], 'text-size': 11.5, 'symbol-spacing': 420 }, paint: { 'text-color': '#aab4ea', 'text-halo-color': dark, 'text-halo-width': 1.6 } },
    { id: 'names', type: 'symbol', source: src, 'source-layer': 'places', layout: { 'text-field': label, 'text-font': ['Readex'], 'text-size': ['match', ['get', 'k'], 'city', 19, 'town', 15, 'area', 14, 12], 'text-max-width': 7, 'symbol-sort-key': ['match', ['get', 'k'], 'city', 0, 'town', 1, 'area', 2, 3] }, paint: { 'text-color': ['match', ['get', 'k'], ['city', 'town', 'area'], '#dfe5ff', '#97a3e6'], 'text-halo-color': dark, 'text-halo-width': 1.8 } },
  ]
}
/** Which of the three a page has: the working side is day or night, as its owner chose, and so is everybody's map. Only the gamey booking page follows the sun. */
export function look() {
  const { look, sky } = document.documentElement.dataset, c = document.querySelector('body.ops') ? (look === 'dark' ? LOOKS.night : LOOKS.day) : sky === 'day' ? LOOKS.day : undefined
  return { ground: c?.land ?? '#0a0e35', city: (lang) => (c ? quiet(lang, c) : lit(lang)) }
}
/** What lies under everything, and the streets, parks and houses of our own city maps on it. */
export const { ground, city } = look()
/** A browser that thinks nobody is looking gives out no frames, so a map stays an empty box until the first press. Until the map stands, a frame that doesn't come is replaced by a timer. Call it before making the map; the answer is called with the map. */
export function awake() {
  const raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame, timers = new Map(), back = () => { window.requestAnimationFrame = raf; window.cancelAnimationFrame = caf }
  window.requestAnimationFrame = (f) => { const once = (t) => { clearTimeout(timers.get(id)); if (timers.delete(id)) { caf.call(window, id); f(t) } }, id = raf.call(window, once); timers.set(id, setTimeout(() => once(performance.now()), 250)); return id }
  window.cancelAnimationFrame = (id) => { clearTimeout(timers.get(id)); timers.delete(id); caf.call(window, id) }
  setTimeout(back, 15_000)
  return (map) => map.once('idle', back)
}
