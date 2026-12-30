// A small still picture of where the venue is. Pressing it opens the directions, so the map itself doesn't move.
const box = document.querySelector('[data-spot]')
if (box) new IntersectionObserver(async (seen, eye) => {
  if (!seen.some((s) => s.isIntersecting)) return
  eye.disconnect()
  try {
    const [{ Map: GL }, { look, awake }] = await Promise.all([import('/map/maplibre-gl.mjs'), import('/city.js')]), D = box.dataset, home = document.createElement('div')
    box.prepend(home)
    const style = () => { const { ground, city } = look(); return { version: 8, sources: { city: { type: 'vector', tiles: [`${location.origin}/map/${D.spot}/{z}/{x}/{y}`], maxzoom: 14, bounds: D.edges.split(',').map(Number) } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': ground } }, ...city(document.documentElement.lang)] } }
    const map = awake()(new GL({ container: home, interactive: false, attributionControl: false, center: [+D.lng, +D.lat], zoom: 14.6, style: style() }))
    // The booking page turns from day to night with the time somebody chooses.
    document.addEventListener('sky', () => map.setStyle(style()))
  } catch (e) { console.warn('No map on this device', e) }
}, { rootMargin: '200px' }).observe(box)
