// Putting a venue on the map. The pin is there from the start: drag it, press the map, find an area, paste a Google Maps link, or use where you are standing.
import { readPlace } from '/place.js'

/** Sets up one map. It is drawn the first time somebody sees it, because it may lie in a drawer that is still closed. */
function setUp(box) {
  const off = new AbortController()
  const D = box.dataset, words = JSON.parse(D.words), wait = box.querySelector('.pinwait'), form = box.closest('form'), { lat, lng, where } = form.elements
  const said = form.querySelector('.pinsay'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  let map, pin, bounds
  const say = (key, on, vars = {}) => { said.textContent = words[key].replace('{a}', vars.a ?? ''); said.classList.toggle('set', !!on); said.classList.toggle('bad', ['lost', 'short', 'away'].includes(key)) }
  const inside = (a, b) => !bounds || (b > bounds[0] && b < bounds[2] && a > bounds[1] && a < bounds[3])
  /** The pin stands where the form says, or in the middle of the map while nothing is chosen. */
  const show = () => {
    if (!map) return
    const set = !!lat.value, el = pin.getElement()
    el.classList.toggle('unset', !set); el.firstChild.hidden = set
    // The city's edge holds the map, but not when the venue lies outside it.
    map.setMaxBounds(bounds && (!set || inside(+lat.value, +lng.value)) ? [[bounds[0], bounds[1]], [bounds[2], bounds[3]]] : null)
    pin.setLngLat(set ? [+lng.value, +lat.value] : map.getCenter()).addTo(map)
  }
  const keep = (a, b) => { lat.value = a.toFixed(6); lng.value = b.toFixed(6); show(); say(inside(a, b) ? 'set' : 'out', true) }
  const look = (a, b, zoom) => map?.easeTo({ center: [b, a], zoom: Math.max(zoom, map.getZoom()), duration: calm ? 0 : 500 })

  // ---- The field on top: an area by name, or a place pasted from Google Maps ----
  const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const areas = [...form.querySelectorAll('#areas option')].map((o) => ({ name: o.value, id: o.dataset.also, keys: [plain(o.value), plain(o.dataset.also)], at: o.dataset.at.split(',').map(Number) }))
  /** The area found on the map is the venue's area too, unless somebody typed another one. */
  const { area } = form.elements; let filled = ''
  function find(done) {
    const text = where.value.trim()
    if (!text) return
    const place = readPlace(text)
    if (place?.short) return say('short')
    if (place) { keep(place.lat, place.lng); look(place.lat, place.lng, 16); return }
    const q = plain(text), hit = areas.find((a) => a.keys.includes(q)) ?? (done && q.length > 1 ? areas.find((a) => a.keys.some((k) => k.startsWith(q))) ?? areas.find((a) => a.keys.some((k) => k.includes(q))) : undefined)
    if (hit && area && (!area.value.trim() || area.value === filled)) area.value = filled = hit.id
    // An area is not the exact place, so it moves the map and leaves a pin that was set.
    if (hit && map) { look(...hit.at, 14); if (!lat.value) { pin.setLngLat([hit.at[1], hit.at[0]]); say('near', false, { a: hit.name }) } } else if (done) say(map ? 'lost' : 'nogl')
  }
  where.addEventListener('input', () => find(false)); where.addEventListener('change', () => find(true))
  where.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(true) } })
  // Once the pin was moved by hand, a link pasted before no longer counts.
  const byHand = (a, b) => { where.value = ''; keep(a, b) }

  const noPlace = !navigator.geolocation || !isSecureContext, trim = () => { if (noPlace) form.querySelector('[data-here]')?.remove() }
  trim(); form.addEventListener('click', (e) => e.target.closest('[data-here]') && navigator.geolocation.getCurrentPosition(
    (p) => { byHand(p.coords.latitude, p.coords.longitude); look(p.coords.latitude, p.coords.longitude, 16.5) },
    () => say('away', !!lat.value), { enableHighAccuracy: true, timeout: 15_000 }))

  // After a save, or a mistake elsewhere in the form, the page is changed around the map. The pin and the words follow the form.
  document.addEventListener('swapped', () => { if (!box.isConnected) { map?.remove(); map = undefined; return off.abort() } trim(); show(); if (lat.value !== lat.defaultValue) say(inside(+lat.value, +lng.value) ? 'set' : 'out', true) }, { signal: off.signal })

  new IntersectionObserver((seen, eye) => { if (seen.some((s) => s.isIntersecting)) { eye.disconnect(); draw() } }, { rootMargin: '200px' }).observe(box)
  async function draw() {
    try {
      // Without streets there is nothing to aim at, so the place comes from a pasted link.
      if (!D.map) throw new Error('This city has no street map')
      const [{ Map: GL, Marker, NavigationControl }, { city, ground, awake }] = await Promise.all([import('/map/maplibre-gl.mjs'), import('/city.js')])
      const ready = awake()
      bounds = D.map.split(',').map(Number)
      // A hand that shakes a little still presses. Only a real pull moves the map.
      const at = lat.value ? [+lng.value, +lat.value] : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2], m = new GL({ container: box.querySelector('div'), attributionControl: false, center: at, zoom: lat.value ? 16 : 11, minZoom: 7, clickTolerance: 10,
        // The page scrolls over the map. Two fingers, or Ctrl with the wheel, move the map itself.
        cooperativeGestures: true, locale: { 'CooperativeGesturesHandler.WindowsHelpText': words.wheel, 'CooperativeGesturesHandler.MacHelpText': words.wheel.replace('Ctrl', '⌘'), 'CooperativeGesturesHandler.MobileHelpText': words.two },
        style: { version: 8, sources: { city: { type: 'vector', tiles: [`${location.origin}/map/${D.pin}/{z}/{x}/{y}`], maxzoom: 14, bounds } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': ground } }, ...city(document.documentElement.lang)] } })
      map = m
      map.addControl(new NavigationControl({ showCompass: false }), document.documentElement.dir === 'rtl' ? 'top-left' : 'top-right')
      const el = document.createElement('b'), tip = document.createElement('span')
      el.className = 'pin'; tip.textContent = words.drag; tip.dir = 'auto'; el.append(tip)
      pin = new Marker({ element: el, anchor: 'bottom', draggable: true, clickTolerance: 3 })
      let pulled = 0
      pin.on('dragstart', () => { tip.hidden = true }); pin.on('dragend', () => { pulled = Date.now(); const c = pin.getLngLat().wrap(); byHand(c.lat, c.lng) })
      map.on('move', () => { if (!lat.value) pin.setLngLat(map.getCenter()) })
      map.on('click', (e) => {
        // Letting go of the pin is not a press on the map, and a press on the pin itself leaves it where it stands.
        if (Date.now() - pulled < 300) return
        const c = (el.contains(e.originalEvent.target) ? pin.getLngLat() : e.lngLat).wrap()
        byHand(c.lat, c.lng); if (map.getZoom() < 15) look(c.lat, c.lng, 15)
      })
      // Without a mouse: move the map with the arrows, then Enter puts the pin in the middle.
      map.getCanvas().addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const c = map.getCenter().wrap(); byHand(c.lat, c.lng) })
      // The box says what is going on until the streets are there, and says so when they don't come.
      map.once('load', () => wait.remove())
      let told = false
      const fail = () => { if (told) return; told = true; wait.textContent = words.slow; box.append(wait); wait.classList.add('bad') }
      map.on('error', (e) => { console.warn(e.error); if (e.sourceId) fail() })
      setTimeout(() => { if (wait.isConnected) fail() }, 10_000)
      ready(map); show()
    } catch (e) { console.warn('No map on this device', e); map = pin = undefined; box.classList.add('none'); box.querySelector('div').remove(); wait.textContent = words.nogl; box.append(wait); if (!lat.value) said.textContent = '' }
  }
}

const known = new WeakSet(), all = () => document.querySelectorAll('[data-pin]').forEach((box) => { if (!known.has(box)) { known.add(box); setUp(box) } })
all(); document.addEventListener('swapped', all)
