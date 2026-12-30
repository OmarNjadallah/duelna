// The venue map: search, filters, distance, and a card for each place, all without reloading.
import '/screen.js'
import { Map as GL, Marker, NavigationControl, LngLatBounds, Popup } from '/map/maplibre-gl.mjs'
import { city, ground } from '/city.js'
import { NEAR, STEP, courtLayers, courtLines, icon, siteOf } from '/venue-kit.js'

const D = JSON.parse(document.getElementById('venues-data').textContent), W = D.words, ar = D.lang === 'ar', calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const $ = (s) => document.querySelector(s), sheet = $('[data-sheet]'), list = $('[data-list]'), card = $('[data-card]'), count = $('[data-count]'), box = $('.seek-v input[type=search]')
/** Where the list stands beside the map: on a computer, and on a phone that lies on its side. */
const wide = matchMedia('(min-width: 860px), (min-width: 560px) and (max-height: 500px)'), byId = new Map(D.venues.map((v) => [v.id, v])), rows = new Map([...list.children].map((li) => [li.dataset.id, li]))
const color = (v) => D.colors[v.sports[0]] ?? '#6572c4', placed = D.venues.filter((v) => v.lat !== undefined)
const want = { q: box.value, sport: D.sport, cover: '', near: false, open: false, games: false, live: false, sale: false }
let me, chosen, shown = D.venues
// Before anything can be pressed, what a press opens is there.
const island = D.book ? await import('/island.js') : undefined, atlas = $('.atlas')

// ---- The map ----
/** The professional look: a quiet street map, light by day and dark in the evening, without the columns of light. */
const PRO = D.style === 'pro', DARK = document.documentElement.dataset.look === 'dark'
/** Venues that haven't joined, with their courts as public information tells them. Pressing one opens its small window, because nobody books it here. */
const DRAFTS = (D.calls ?? []).filter((v) => v.draft && v.lat !== undefined).map((v) => ({ id: v.id, lng: v.lng, lat: v.lat, live: true, courts2: v.draft.map((c, i) => ({ ...c, id: `${v.id}-${i}`, color: c.c, name: '', slots: [1] })) })), drafted = new Map(DRAFTS.map((v) => [v.id, v]))
/** Where its name stands once the courts are drawn: at the foot of them. */
const foot = (v) => { const s = siteOf(v); return v.lat - ((s.h / 2) * STEP) / 110570 }
const src = 'city', base = D.map ? city(D.lang) : [], plan = D.book ? courtLayers([...placed, ...DRAFTS], PRO ? (DARK ? '#333333' : '#ffffff') : undefined) : { sources: {}, layers: [] }
const fc = (vs) => ({ type: 'FeatureCollection', features: vs.filter((v) => v.lat !== undefined).map((v) => ({ type: 'Feature', properties: { id: v.id, c: color(v), live: v.live ? 1 : 0, games: v.games.length }, geometry: { type: 'Point', coordinates: [v.lng, v.lat] } })) })
/** A thin column of light over each venue, like a floodlight you can see across the city. */
const beams = (vs) => ({ type: 'FeatureCollection', features: vs.filter((v) => v.lat !== undefined).map((v) => { const r = 0.00016, k = Math.cos((v.lat * Math.PI) / 180), p = Array.from({ length: 9 }, (_, i) => [v.lng + (r * Math.cos((i * Math.PI) / 4)) / k, v.lat + r * Math.sin((i * Math.PI) / 4)]); return { type: 'Feature', properties: { c: v.sale ? '#ffe44d' : v.live || v.games.length ? '#e4ff1a' : color(v), h: 260 + v.games.length * 220 + (v.live ? 200 : 0) }, geometry: { type: 'Polygon', coordinates: [p] } } }) })
/** The box most of them are in. A few far outside the city would otherwise shrink everything else. */
const around = (vs) => {
  if (vs.length < 12) return vs.reduce((b, v) => b.extend([v.lng, v.lat]), new LngLatBounds())
  const cut = (k) => { const s = vs.map((v) => v[k]).sort((a, b) => a - b), n = Math.floor(s.length * (wide.matches ? .08 : .14)); return [s[n], s.at(-1 - n)] }, x = cut('lng'), y = cut('lat')
  return new LngLatBounds([x[0], y[0]], [x[1], y[1]])
}
/** Places that take bookings by phone: a quiet dot, and their number in a small window over it. They have no island, because we know no free times there. */
const CALLS = D.calls ?? [], phones = $('[data-callers]'), lines = new Map([...(phones?.querySelectorAll('li') ?? [])].map((li) => [li.dataset.id, li])), dots = (vs) => ({ type: 'FeatureCollection', features: vs.filter((v) => v.lat !== undefined).map((v) => ({ type: 'Feature', properties: { id: v.id, name: v.name, ...(v.draft ? { d: `court ${v.draft[0].sport} ${v.draft[0].c}` } : {}) }, geometry: { type: 'Point', coordinates: [v.lng, v.lat] } })) }), feet = (vs) => dots(vs.filter((v) => v.draft && v.lat !== undefined).map((v) => ({ ...v, lat: foot(drafted.get(v.id)) })))
let calls = CALLS, note
/** Seen from further away the city is only dots, so that the venues to book stand out. From here on every place has its court and its name. */
const MID = 12.8
const label = { layout: { 'text-field': ['get', 'name'], 'text-font': ['Readex'], 'text-size': 13, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 11 }, paint: { 'text-color': PRO && !DARK ? '#2b2b2b' : PRO ? '#e8e8e8' : '#dfe5ff', 'text-halo-color': PRO && !DARK ? '#ffffff' : PRO ? '#161616' : '#0c1233', 'text-halo-width': 1.6 } }
/** One small court, for the map of the whole city. */
function small(sport, c) {
  const w = 90, h = 57, p = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d'), X = (n) => 9 + n * (w - 18), Y = (n) => 9 + n * (h - 18), { lines: all, ring } = courtLines(sport)
  p.fillStyle = PRO && !DARK ? '#ffffff' : PRO ? '#161616' : '#0c1233'; p.fillRect(0, 0, w, h); p.fillStyle = c; p.fillRect(4, 4, w - 8, h - 8); p.strokeStyle = '#ffffff'; p.lineWidth = 2.4; p.beginPath()
  for (const [a, b, d, e] of all) { p.moveTo(X(a), Y(b)); p.lineTo(X(d), Y(e)) } if (ring) { p.moveTo(w / 2 + ring * h, h / 2); p.arc(w / 2, h / 2, ring * h, 0, 7) } p.stroke()
  return p.getImageData(0, 0, w, h)
}
/** A place to call, small and quiet from far away. */
const dotted = (id, filter, more) => ({ id, type: 'circle', source: 'calls', filter, ...more, paint: { 'circle-color': PRO && !DARK ? '#6b6b6b' : PRO ? '#b5b5b5' : '#a9b6e6', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3, MID - .8, 4, 13.4, 7.5, 16, 11], 'circle-opacity': ['interpolate', ['linear'], ['zoom'], MID - .8, .75, 13.4, .9], 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], MID - .8, .75, 13.4, 1.5], 'circle-stroke-color': PRO && !DARK ? '#ffffff' : PRO ? '#161616' : '#0c1233' } })
const start = [...placed, ...CALLS.filter((v) => v.lat !== undefined)], bounds = around(start)
/** Room for the sheet, so what matters is never under it. */
const pad = () => (innerHeight <= 500 && wide.matches && D.book ? { top: 70, bottom: 24, [ar ? 'right' : 'left']: Math.min(innerWidth * .5, 440) + 40, [ar ? 'left' : 'right']: 60 } : wide.matches ? { top: D.book ? 90 : 60, bottom: D.book ? 130 : 40, [ar ? 'right' : 'left']: D.book ? 480 : 440, [ar ? 'left' : 'right']: 50 } : { top: 40, left: 30, right: 30, bottom: Math.round(innerHeight * 0.48), ...(D.book ? { top: 70, left: 30, right: 30, bottom: Math.min(sheet.offsetHeight, atlas.offsetHeight * 0.5) + 45 } : {}) })
let map
try {
  map = new GL({ container: 'map', attributionControl: false, maxPitch: 70, minZoom: 7, bounds: start.length ? bounds : D.map ?? [-170, -55, 170, 70], fitBoundsOptions: { padding: pad(), maxZoom: 13 },
    style: { version: 8, sources: { ...(D.map ? { [src]: { type: 'vector', tiles: [`${location.origin}/map/${D.city}/{z}/{x}/{y}`], maxzoom: 14, bounds: D.map } } : {}), v: { type: 'geojson', data: fc(shown), cluster: !D.book, clusterRadius: 38, clusterMaxZoom: 11 }, beams: { type: 'geojson', data: beams(shown) }, calls: { type: 'geojson', data: dots(CALLS) }, feet: { type: 'geojson', data: feet(CALLS) }, ...plan.sources },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': ground } }, ...base,
        dotted('calls', ['!', ['has', 'd']]), dotted('calldots', ['has', 'd'], { maxzoom: MID }),
        { id: 'callnames', type: 'symbol', source: 'calls', minzoom: MID, filter: ['!', ['has', 'd']], ...label },
        { id: 'draftnames', type: 'symbol', source: 'calls', minzoom: MID, maxzoom: NEAR, filter: ['has', 'd'], ...label },
        { id: 'drafts', type: 'symbol', source: 'calls', minzoom: MID, maxzoom: NEAR, filter: ['has', 'd'], layout: { 'icon-image': ['get', 'd'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], MID, .8, 15.6, 1.2] } },
        ...(PRO ? [] : [{ id: 'beams', type: 'fill-extrusion', source: 'beams', minzoom: 11.5, ...(D.book ? { maxzoom: 15.2 } : {}), paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.42 } },
        { id: 'halo', type: 'circle', source: 'v', paint: { 'circle-color': ['case', ['has', 'point_count'], '#e4ff1a', ['get', 'c']], 'circle-radius': ['case', ['has', 'point_count'], 34, 24], 'circle-blur': 1, 'circle-opacity': 0.55 } }]),
        { id: 'group', type: 'circle', source: 'v', filter: ['has', 'point_count'], paint: { 'circle-color': '#e4ff1a', 'circle-radius': ['step', ['get', 'point_count'], 15, 8, 19, 25, 24] } },
        { id: 'group-n', type: 'symbol', source: 'v', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Changa'], 'text-size': 16, 'text-allow-overlap': true }, paint: { 'text-color': '#10140a' } }, ...plan.layers, ...(DRAFTS.length ? [{ id: 'feet', type: 'symbol', source: 'feet', minzoom: NEAR, ...label, layout: { ...label.layout, 'text-offset': [0, .3] } }] : [])] } })
  map.setMissingStyleImageResolver((id) => { const [k, sport, c] = id.split(' '); if (k === 'court' && !map.hasImage(id)) map.addImage(id, small(sport, c), { pixelRatio: 3 }) })
} catch (e) { console.warn('No map on this device', e); $('.mapwait')?.remove(); $('.atlas').classList.add('flat') }

// Each venue is a small court in the colour of its sport. Where somebody has a booking, it says when.
const marks = new Map(), booked = new Map()
function mark(v) {
  const el = document.createElement('button')
  el.type = 'button'; el.className = `vspot${v.live ? ' live' : ''}${v.sale ? ' sale' : ''}${D.book ? ' named' : ''}`; el.style.setProperty('--c', color(v)); el.setAttribute('aria-label', [v.name, v.sale && `−${v.sale.percent}%`, booked.get(v.id)].filter(Boolean).join(', '))
  if (D.book) { const s = document.createElement('span'); s.textContent = v.name; el.append(s); if (v.sale) { const p = document.createElement('small'); p.className = 'num'; p.dir = 'ltr'; p.textContent = `−${v.sale.percent}%`; el.append(p) } if (booked.has(v.id)) { el.classList.add('mine'); const w = document.createElement('em'); w.className = 'num'; w.textContent = booked.get(v.id); s.append(w) } }
  if (v.games.length) { const n = document.createElement('b'); n.textContent = v.games.length; el.append(n) }
  el.addEventListener('click', (e) => { e.stopPropagation(); choose(v) })
  el.addEventListener('mouseenter', () => rows.get(v.id)?.classList.add('lit')); el.addEventListener('mouseleave', () => rows.get(v.id)?.classList.remove('lit'))
  return new Marker({ element: el, anchor: 'bottom' }).setLngLat([v.lng, v.lat])
}
/** Only venues that are not inside a group get a marker. */
function draw() {
  const now = new Set(map.querySourceFeatures('v', { filter: ['!', ['has', 'point_count']] }).map((f) => f.properties.id))
  if (chosen?.lat !== undefined) now.add(chosen.id)
  for (const [k, m] of marks) if (!now.has(k)) { m.remove(); marks.delete(k) }
  let added = false; for (const k of now) if (!marks.has(k)) { added = true; const m = mark(byId.get(k)); marks.set(k, m); m.addTo(map) }
  for (const [k, m] of marks) m.getElement().classList.toggle('on', k === chosen?.id)
  if (D.book && added) signs()
}
/** A lower price stands over its venue. Where another venue's name is there already, it goes beside it, and where that is no help the name stays in front. */
function signs() {
  const all = [...marks.values()].map((m) => m.getElement()), names = all.flatMap((el) => { const s = el.querySelector('span'); return s ? [{ el, r: s.getBoundingClientRect() }] : [] })
  const share = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  for (const { el } of names) el.style.zIndex = ''
  for (const el of all) { const sign = el.querySelector(':scope > small'); if (!sign) continue
    const put = (side) => { sign.classList.remove('right', 'left'); if (side) sign.classList.add(side); const r = sign.getBoundingClientRect(); return names.filter((n) => n.el !== el && share(n.r, r)).map((n) => ({ el: n.el, by: share(n.r, r) })) }
    const tries = ['', 'right', 'left'].map((side) => { const on = put(side); return { side, on, by: on.reduce((n, o) => n + o.by, 0) } }), best = tries.find((k) => !k.by) ?? tries.reduce((m, k) => k.by < m.by ? k : m)
    put(best.side); for (const { el: over } of best.on) over.style.zIndex = 4 }
  // Nor does the court of one venue cover the name of the next.
  for (const el of all) { const box = el.getBoundingClientRect(); for (const n of names) if (n.el !== el && share(n.r, box)) n.el.style.zIndex = 4 }
}
if (map) {
  // On a phone two fingers do this, and the map has no room to give away.
  if (wide.matches || !matchMedia('(pointer: coarse)').matches) map.addControl(new NavigationControl({ visualizePitch: true }), ar ? 'top-left' : 'top-right')
  map.on('load', () => { $('.mapwait')?.remove(); if (!calm) map.easeTo({ pitch: 48, bearing: ar ? 14 : -14, duration: 1800 }) })
  const near = () => map.getContainer().classList.toggle('near', map.getZoom() >= NEAR); map.on('zoom', near); near()
  // A press on a court opens its venue with that court chosen.
  if (D.book) { const hit = (e) => { const f = map.queryRenderedFeatures(e.point, { layers: ['courts'] })[0]; return f?.properties.id && placed.find((v) => v.id === f.properties.v) && { v: byId.get(f.properties.v), id: f.properties.id } }
    // A finger is wider than a dot.
    const places = (e, r) => [...new Set(map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['calls', 'calldots', 'drafts'] }).map((f) => f.properties.id))]
    const call = (e, r = 12) => places(e, r)[0] ?? drafted.get(map.queryRenderedFeatures(e.point, { layers: ['courts'] })[0]?.properties.v)?.id
    map.on('click', (e) => { if (chosen) return; const h = hit(e), k = h ? undefined : call(e)
      // Several places under one finger: closer first, so nobody gets a place they didn't mean.
      if (k && map.getZoom() < MID && places(e, 12).length > 1) { note?.remove(); map.easeTo({ center: e.lngLat, zoom: Math.max(MID + .2, map.getZoom() + 1.5), padding: pad(), duration: calm ? 0 : 700 }); return }
      if (h) choose(h.v, h.id); else if (k) dial(k) })
    map.on('mousemove', (e) => { const h = hit(e), k = h ? undefined : call(e, 4); map.getCanvas().style.cursor = h || k ? 'pointer' : ''; map.getCanvas().title = CALLS.find((v) => v.id === k)?.name ?? '' }) }
  // Not only when everything has loaded: on a slow phone the streets come seconds after the venues, and a sign would lie on a name until then.
  if (D.book) for (const e of ['idle', 'moveend']) map.on(e, signs)
  map.on('render', () => { if (map.isSourceLoaded('v')) draw() })
  // Moving the map brings what you can see to the top of the list.
  map.on('moveend', (e) => {
    if (!e.originalEvent || me || chosen) return
    const b = map.getBounds(), seen = (v) => v.lat !== undefined && b.contains([v.lng, v.lat]), inside = shown.filter(seen), on = new Set(inside)
    list.append(...[...inside, ...shown.filter((v) => !on.has(v))].map((v) => rows.get(v.id)))
    tell(count.dataset.view.replace('#', inside.length + calls.filter(seen).length))
  })
  map.on('click', 'group', async (e) => { const f = e.features[0], z = await map.getSource('v').getClusterExpansionZoom(f.properties.cluster_id); map.easeTo({ center: f.geometry.coordinates, zoom: z + 0.6, padding: pad() }) })
  for (const ev of ['mouseenter', 'mouseleave']) map.on(ev, 'group', () => { map.getCanvas().style.cursor = ev === 'mouseenter' ? 'pointer' : '' })
}

// ---- Search and filters ----
const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
/** Courts that belong to everybody. They are in a file of their own, because nobody books them. */
const pub = D.publics?.length ? (await import('/public-courts.js')).grounds({ D, map, atlas, sheet, wide, calm, plain, pad, MID, away: () => note?.remove() }) : undefined
for (const v of [...D.venues, ...CALLS]) v.text = plain([v.name, v.also, v.area, v.area2, v.address, v.kinds.join(' '), v.sports.join(' ')].join(' '))
const km = (v) => { if (!me || v.lat === undefined) return Infinity; const r = Math.PI / 180, a = Math.sin(((v.lat - me[1]) * r) / 2) ** 2 + Math.cos(v.lat * r) * Math.cos(me[1] * r) * Math.sin(((v.lng - me[0]) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(a)) }
const far = (n) => `\u2066${n < 1 ? `${Math.round(n * 20) * 50} m` : `${n.toFixed(n < 10 ? 1 : 0)} km`}\u2069`
let late = false
/** Its first court of the chosen sport and kind, one with a free time today before the others. */
const fits = (v) => { const l = (v.courts2 ?? []).filter((c) => (!want.sport || c.sport === want.sport) && (!want.cover || c.cover === want.cover)); return l.find((c) => c.slots.length) ?? l[0] }
function apply(fit) {
  // The small window of a place belongs to what was shown before.
  note?.remove()
  const words = plain(want.q).split(/\s+/).filter(Boolean)
  pub?.filter(want, words)
  shown = D.venues.filter((v) => (want.cover ? !!fits(v) : !want.sport || v.sports.includes(want.sport)) && (!want.open || v.open) && (!want.games || v.games.length) && (!want.live || v.live) && (!want.sale || v.sale) && words.every((w) => v.text.includes(w)))
  // Whether a place to call is cheaper today, nobody knows here. Its hours are known for some.
  calls = CALLS.filter((v) => (!want.open || v.open) && !want.sale && (!want.cover || v.covers?.includes(want.cover)) && (!want.sport || v.sports.includes(want.sport)) && words.every((w) => v.text.includes(w)))
  if (me) { shown = shown.toSorted((a, b) => km(a) - km(b)); calls = calls.toSorted((a, b) => km(a) - km(b)) }
  const on = new Set(shown.map((v) => v.id))
  for (const [k, li] of rows) li.hidden = !on.has(k)
  const ring = new Set(calls.map((v) => v.id)), all = shown.length + calls.length; for (const [k, li] of lines) li.hidden = !ring.has(k); if (phones) phones.hidden = !calls.length
  if (me) for (const v of [...shown, ...calls]) { const li = rows.get(v.id) ?? lines.get(v.id); li.parentNode.append(li); li.querySelector('em').textContent = v.lat === undefined ? '' : far(km(v)) }
  $('[data-hours]')?.toggleAttribute('hidden', !want.open); clear.hidden = !(want.q || want.sport || want.cover || want.open || want.sale || want.near || want.games || want.live)
  all ? tell(all === 1 ? count.dataset.one : count.dataset.n.replace('#', all)) : tell(W.v_none_free, true)
  if (!map) return
  const set = () => { map.getSource('calls').setData(dots(calls)); map.getSource('feet').setData(feet(calls)); map.getSource('v').setData(fc(shown)); map.getSource('beams').setData(beams(shown)) }
  map.getSource('v') ? set() : map.once('load', set)
  const here = [...shown, ...calls].filter((v) => v.lat !== undefined)
  // While the list covers the map there is no room to show anything on it. That comes when the list goes down.
  if (fit && !wide.matches && D.book && (sheet.dataset.sheet === 'full' || document.documentElement.classList.contains('keys'))) { late = true; return }
  if (fit) late = false
  if (fit && here.length) map.fitBounds((me && want.near ? here.toSorted((a, b) => km(a) - km(b)).slice(0, 5).reduce((b, v) => b.extend([v.lng, v.lat]), new LngLatBounds(me, me)) : around(here)), { padding: pad(), maxZoom: D.book && !want.q && !want.near ? CITY : 14.5, pitch: map.getPitch(), bearing: map.getBearing(), duration: calm ? 0 : 900 })
}
/** The pictures of indoor and outdoor have the colour of the chosen sport. */
const tint = () => { cover?.style.setProperty('--court', D.colors[want.sport] ?? '') }
/** A filter shows a part of the city, never a single street somewhere in it. */
const CITY = 13
let wait
box.addEventListener('input', () => { want.q = box.value; close(); clearTimeout(wait); wait = setTimeout(() => apply(true), 180) })
// On a phone the list goes up before the keyboard comes, so the search box is never under it. Left empty, the list goes back to where it was.
let rest
box.addEventListener('focus', () => { if (!D.book || wide.matches) return; note?.remove(); rest ??= sheet.dataset.sheet; sheet.dataset.sheet = 'full'; sheet.scrollTop = 0 })
box.addEventListener('blur', () => { if (rest && !box.value) sheet.dataset.sheet = rest; rest = undefined; setTimeout(() => { if (late && document.activeElement !== box) apply(true) }, 900) })
/** Everything again, as if nobody had searched. */
const clear = $('[data-clear]')
clear.addEventListener('click', () => {
  Object.assign(want, { q: '', sport: '', cover: '', near: false, open: false, games: false, live: false, sale: false }); me = undefined; $('.me-dot')?.remove(); box.value = ''; clearTimeout(wait)
  if (kind) { kind.value = ''; kind.dispatchEvent(new Event('change', { bubbles: true })) }
  under('')
  for (const b of only.children) b.setAttribute('aria-pressed', 'false')
  if (sports) for (const k of sports.children) k.dataset.v ? k.removeAttribute('aria-current') : k.setAttribute('aria-current', 'true')
  history.replaceState(null, '', location.pathname); close(); order(); apply(true)
})
/** The list as it came, by name. */
const order = () => { for (const all of [rows, lines]) for (const li of all.values()) { li.parentNode.append(li); li.querySelector('em').textContent = '' } }
$('.seek-v').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(wait); want.q = box.value; apply(true); box.blur(); if (D.book && !wide.matches && box.value) sheet.dataset.sheet = 'full'; if (shown.length === 1 && !calls.length) choose(shown[0]) })
const sports = $('[data-sports]'), kind = $('[data-kind]'), cover = $('[data-cover]')
/** Indoor or outdoor. A second press takes it back. */
const under = (k) => { want.cover = k; for (const b of cover?.children ?? []) b.setAttribute('aria-pressed', b.dataset.v === k) }
if (cover) { cover.hidden = false; tint() }
cover?.addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.v; if (!k) return; under(want.cover === k ? '' : k); close(); apply(true) })
kind?.addEventListener('change', () => { want.sport = kind.value; tint(); close(); history.replaceState(null, '', kind.value ? `?sport=${kind.value}` : location.pathname); apply(true) })
sports?.addEventListener('click', (e) => {
  const a = e.target.closest('a'); if (!a) return
  e.preventDefault(); want.sport = a.dataset.v; close()
  for (const k of sports.children) k === a ? k.setAttribute('aria-current', 'true') : k.removeAttribute('aria-current')
  history.replaceState(null, '', a.href); apply(true)
})
const only = $('[data-only]'); only.hidden = false
only.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return
  const k = b.dataset.v, set = (on) => { want[k] = on; b.setAttribute('aria-pressed', on); close(); apply(true) }
  if (k !== 'near' || want.near) { if (k === 'near') { me = undefined; $('.me-dot')?.remove(); order() } return set(!want[k]) }
  // Where someone is stays on their phone. It is only used here, to sort the list.
  navigator.geolocation?.getCurrentPosition((p) => {
    me = [p.coords.longitude, p.coords.latitude]
    if (map) { const el = document.createElement('i'); el.className = 'me-dot'; $('.me-dot')?.remove(); new Marker({ element: el }).setLngLat(me).addTo(map) }
    set(true)
  }, () => tell(W.v_away_s, true))
})

// ---- A place to call: its number, over its dot ----
/** What the list says about it, in a small window over the dot. */
function dial(id) {
  const v = CALLS.find((k) => k.id === id), li = lines.get(id), box = document.createElement('div'), what = li.querySelector('summary > span').cloneNode(true), shut = document.createElement('button'); note?.remove()
  what.className = 'callname'; shut.type = 'button'; shut.className = 'callshut'; shut.setAttribute('aria-label', W.v_close); shut.append(icon('close')); box.append(what, shut, li.querySelector('.callbox').cloneNode(true)); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', v.name)
  const pop = note = new Popup({ anchor: 'bottom', className: `callpop${PRO ? ' pro' : ''}`, closeButton: false, offset: 13, maxWidth: '330px' }).setLngLat([v.lng, v.lat]).setDOMContent(box).addTo(map); shut.addEventListener('click', () => pop.remove()); pop.on('close', () => { if (was) sheet.dataset.sheet = was; if (note === pop) note = undefined })
  // The dot moves to where the window has room. On a phone the list steps back for it, and returns after it.
  const was = wide.matches ? undefined : sheet.dataset.sheet; if (was) { sheet.dataset.sheet = 'peek'; sheet.scrollTop = 0 }
  const p = { ...pad(), ...(wide.matches ? {} : { bottom: 200 }) }, tall = map.getContainer().clientHeight, low = Math.max(pop.getElement().offsetHeight + 26, (p.top + tall - p.bottom) / 2 + 90)
  map.easeTo({ center: [v.lng, v.lat], offset: [0, low - (p.top + tall - p.bottom) / 2], padding: p, duration: calm ? 0 : 500 })
}
// Opened in the list, the map shows where it is.
phones?.addEventListener('toggle', (e) => { const v = e.target.open && CALLS.find((k) => k.id === e.target.closest('li')?.dataset.id); if (!v) return; const a = e.target.getBoundingClientRect(), s = sheet.getBoundingClientRect(), low = a.bottom - s.bottom + 74; if (low > 0) sheet.scrollBy({ top: Math.min(low, a.top - $('.find').getBoundingClientRect().bottom), behavior: calm ? 'auto' : 'smooth' }); if (v.lat === undefined || !map) return; note?.remove(); map.easeTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 14.5), padding: pad(), duration: calm ? 0 : 700 }) }, true)

// ---- One venue ----
const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el }
const link = (cls, text, href, out) => { const a = make('a', cls, text); a.href = href; if (out) { a.target = '_blank'; a.rel = 'noopener' } return a }
function choose(v, court) {
  if (D.book) return visit(v, court ?? (want.cover || want.sport ? fits(v)?.id : undefined))
  chosen = v
  const head = make('div', 'vhead'), shut = make('button', 'x', '×'); shut.type = 'button'; shut.setAttribute('aria-label', W.v_close); shut.addEventListener('click', close)
  const tags = make('p', 'row'); if (v.live) tags.append(make('span', 'tag spot', W.book_here)); if (v.open !== null) tags.append(make('span', `tag ${v.open ? 'ok' : 'bad'}`, v.open ? W.v_open : W.v_shut)); if (v.sample) tags.append(make('span', 'tag', W.sample))
  head.style.setProperty('--c', color(v)); head.append(shut, make('h2', '', v.name), make('p', 'soft', [v.kinds.join(ar ? '، ' : ', '), v.area, me && v.lat !== undefined ? far(km(v)) : ''].filter(Boolean).join(' · ')), tags)
  const acts = make('div', 'acts'); acts.append(link('btn go', W.v_play, v.play))
  const row = make('div', 'row'); if (v.call) row.append(link('btn quiet', W.v_call, `tel:${v.call}`)); if (v.wa) row.append(link('btn quiet', W.whatsapp, `https://wa.me/${v.wa}`, true)); if (v.book) row.append(link('btn quiet', W.v_online, v.book, true))
  row.append(link('btn quiet', v.lat !== undefined ? W.v_way : W.v_find, v.lat !== undefined ? `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name} ${v.area}`)}`, true))
  acts.append(row); card.replaceChildren(head, acts)
  if (v.free.length) { const s = make('div', 'slots'); for (const f of v.free) { const a = link('', '', f.href); a.append(make('b', 'num', f.at), make('small', '', `${f.court}, ${f.price}`)); s.append(a) } card.append(make('h3', '', W.v_free), s) }
  if (v.games.length) { const u = make('ul', 'list'); for (const g of v.games) { const li = make('li'), a = link('plain', '', g.href); a.append(make('b', '', g.what), make('small', 'soft', ` ${g.when}`)); li.append(a, link('btn sm', W.v_more, g.href)); u.append(li) } card.append(make('h3', '', W.v_games), u) }
  if (v.lat === undefined) card.append(make('p', 'note', W.v_lost))
  if (v.address || v.hours || v.courts) { const d = make('p', 'soft small'); d.dir = 'auto'; d.textContent = [v.address, v.hours, v.courts].filter(Boolean).join(' · '); card.append(d) }
  if (!v.live) card.append(make('p', 'soft small', W.v_unknown))
  card.append(link('', W.v_more, `/venues/${v.id}`))
  show(v); shut.focus({ preventScroll: true })
}
/** The card takes the place of the list, and the map flies there. */
function show(v) {
  card.hidden = false; list.hidden = true; $('.find').hidden = true; sheet.scrollTop = 0; if (sheet.dataset.sheet === 'peek') sheet.dataset.sheet = 'half'
  if (map && v.lat !== undefined) { map.flyTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 15.4), pitch: 60, bearing: map.getBearing() + 24, padding: pad(), duration: calm ? 0 : 1700 }); draw() }
}
// ---- For somebody who books: the map flies to the venue, and its courts rise out of the city as an island ----
let before
/** How the courts of a venue lie on the screen: where, how big a metre is, and from which side we look. */
const pose = (v) => () => { const p = map.project([v.lng, v.lat]); return { x: p.x, y: p.y, metre: (512 * 2 ** map.getZoom()) / (40075016.7 * Math.cos((v.lat * Math.PI) / 180)), yaw: -map.getBearing(), tilt: 90 - map.getPitch() } }
/** The courts on the ground fade while one venue floats above them, and their names are gone as soon as we fly. */
const floor = plan.layers.find((l) => l.id === 'courts')?.paint['fill-extrusion-opacity']
const lifted = (on) => { if (map?.getLayer('courts')) map.setPaintProperty('courts', 'fill-extrusion-opacity', on ? 0 : floor) }
const names = (on) => { if (map?.getLayer('courtnames')) map.setLayoutProperty('courtnames', 'visibility', on ? 'visible' : 'none') }
function visit(v, court) { history.pushState({ venue: v.id }, '', `#${encodeURIComponent(v.id)}`); enter(v, court) }
async function enter(v, court, still = calm, ask) {
  if (chosen === v) return
  pub?.close(); chosen = v; note?.remove(); atlas.classList.add('away'); sheet.inert = true; const on = map && v.lat !== undefined
  if (on) {
    before ??= { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() }
    const room = wide.matches && innerHeight <= 500 ? { top: 40, bottom: 0, [ar ? 'right' : 'left']: innerWidth / 2, [ar ? 'left' : 'right']: 0 } : wide.matches ? { top: 40, bottom: 40, [ar ? 'right' : 'left']: 465, [ar ? 'left' : 'right']: 0 } : { top: 50, left: 0, right: 0, bottom: Math.round(innerHeight * .42) }
    const there = { center: [v.lng, v.lat], zoom: wide.matches ? 17.4 : 16.6, pitch: 50, bearing: ar ? 16 : -16, padding: room }
    if (still) map.jumpTo(there); else { names(false); map.flyTo({ ...there, duration: 1500 }); await new Promise((ok) => { const t0 = performance.now(), look = () => { if (performance.now() - t0 > 950 || !map.isMoving()) { map.off('move', look); map.off('moveend', look); ok() } }; map.on('move', look); map.on('moveend', look) }) }
    if (chosen !== v) return
  }
  island.open(v, { pose: on ? pose(v) : undefined, court, still, ask, off: () => lifted(true) })
}
async function depart() {
  if (!chosen) return
  const v = chosen; chosen = undefined; const li = rows.get(v.id); map?.stop()
  lifted(false)
  mine(); await island.leave(() => { if (chosen) return; atlas.classList.remove('away'); sheet.inert = false; if (map && before) { map.easeTo({ ...before, duration: calm ? 0 : 1200 }); before = undefined } if (map) { draw(); names(true) } })
  if (chosen) return
  li?.scrollIntoView({ block: 'nearest' }); li?.querySelector('a').focus({ preventScroll: true, focusVisible: false })
}
/** Back leads to the map, from the button here and from the one on the phone. */
const home = () => (history.state?.venue ? history.go(history.state.form ? -2 : -1) : (history.replaceState(null, '', location.pathname + location.search), depart()))
/** Whoever comes back to a booking they had open on the map finds it open. */
const again = (still = calm) => { const b = history.state?.booked; return b ? [b.courts[0], still, { booked: b }] : [undefined, still] }
/** What stands beside the filters: a count, or what is wrong, which stays in sight on the smallest phones too. */
const tell = (text, says) => { count.textContent = text; count.classList.toggle('says', !!says) }
const named = () => byId.get(decodeURIComponent(location.hash.slice(1)))
if (island) { island.place(atlas, home); addEventListener('popstate', () => { const v = named(); if (v && v === chosen && island.stepped()) return; v ? enter(v, ...again()) : depart() }) }
function close() {
  if (!chosen || D.book) return
  const li = rows.get(chosen.id); chosen = undefined; card.hidden = true; list.hidden = false; $('.find').hidden = false
  li?.scrollIntoView({ block: 'nearest' }); li?.querySelector('a').focus({ preventScroll: true }); if (map) draw()
}
list.addEventListener('click', (e) => { const li = e.target.closest('li'); if (!li || e.metaKey || e.ctrlKey) return; e.preventDefault(); choose(byId.get(li.dataset.id)) })
list.addEventListener('pointerover', (e) => { const k = e.target.closest('li')?.dataset.id; for (const [i, m] of marks) m.getElement().classList.toggle('lit', i === k) })
addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (note) note.remove(); else if (!D.book) close(); else if (chosen && !$('.commenting')) home() })

// ---- The sheet on phones: drag it, or tap the handle ----
/** Two places only: down at the bottom, or open to scroll through. */
const grab = $('.grab')
let from
grab.addEventListener('pointerdown', (e) => { from = { y: e.clientY, h: sheet.offsetHeight, moved: false }; grab.setPointerCapture(e.pointerId) })
grab.addEventListener('pointermove', (e) => { if (!from) return; const d = from.y - e.clientY; if (Math.abs(d) > 4) from.moved = true; if (from.moved) { sheet.classList.add('drag'); sheet.style.height = `${from.h + d}px` } })
grab.addEventListener('pointerup', () => {
  const grew = sheet.offsetHeight - from.h, open = sheet.dataset.sheet !== 'peek'
  sheet.classList.remove('drag'); sheet.style.height = ''
  sheet.dataset.sheet = (from.moved ? (Math.abs(grew) < 30 ? open : grew > 0) : !open) ? 'full' : 'peek'
  // Pulled down, the search box is what stays in sight.
  if (sheet.dataset.sheet === 'peek') sheet.scrollTop = 0
  from = undefined; if (late && sheet.dataset.sheet !== 'full') apply(true)
})
if (want.q || want.sport) apply(true)
const asked = named(), begin = () => (D.book ? enter(asked, ...again(true)) : choose(asked))
// ---- What somebody has booked shows on the whole map: a line over the list, and the time at the venue ----
/** Their own booking opens on the map: it flies there, and the courts and the booking come up together. Back leads to the map again. */
let own = []
function toMine(b) {
  const v = byId.get(b.id); if (!v?.live || !b.courts.every((id) => v.courts2?.some((c) => c.id === id))) return location.assign(b.to)
  history[chosen ? 'replaceState' : 'pushState']({ venue: v.id, booked: b }, '', `#${encodeURIComponent(v.id)}`); enter(v, b.courts[0], calm, { booked: b })
}
atlas.addEventListener('booking', (e) => { e.preventDefault(); toMine(e.detail) })
const bar = D.book && atlas.appendChild(Object.assign(document.createElement('a'), { className: 'dl-mine mapmine', hidden: true }))
async function mine() {
  try {
    const r = await fetch('/mine/next'); if (!r.ok) return
    const b = await r.json(); own = b.list; const see = document.createElement('b'), says = document.createElement('span'); booked.clear(); for (const k of b.list) if (!booked.has(k.id)) booked.set(k.id, k.when)
    bar.hidden = !b.to; if (b.to) { bar.href = b.to; says.textContent = b.says; see.textContent = W.v_mine; bar.replaceChildren(icon('book'), says, see) }
    for (const m of marks.values()) m.remove(); marks.clear(); if (map) draw()
  } catch { /* The map stays as it is. */ }
}
bar?.addEventListener?.('click', (e) => { if (!own.length || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); toMine(own[0]) })
/** They pressed "Keep it" while changing this booking, so it is what they come back to. A page the browser kept still has it open. */
const kept = () => { try { const to = sessionStorage.getItem('kept'); sessionStorage.removeItem('kept'); return D.book && to } catch { return undefined } }
const back = kept(), first = D.book && mine()
if (D.book) addEventListener('pageshow', (e) => { if (e.persisted) { kept(); mine() } })
async function begun() {
  if (back) { await first; const b = own.find((k) => k.to === back), v = b && byId.get(b.id); if (v?.live && b.courts.every((id) => v.courts2?.some((c) => c.id === id))) { history.replaceState({ venue: v.id, booked: b }, '', `#${encodeURIComponent(v.id)}`); return enter(v, ...again(true)) } }
  if (asked) begin()
}
if (asked || back) map ? map.once('load', begun) : begun()
