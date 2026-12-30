// Public courts on the map of the city: a small green place with a tree, so it never looks like a court to book, and who is waiting there for players.
import { Marker } from '/map/maplibre-gl.mjs'

const TREE = '<svg viewBox="0 0 40 60" aria-hidden="true"><path d="M18 34h4v25h-4z" fill="#6d5a45"/><circle cx="20" cy="22" r="17" fill="#4c7d54"/><circle cx="13" cy="27" r="11" fill="#437049"/><circle cx="25" cy="16" r="9" fill="#5b8f62"/></svg>'
const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el }

/** `o` is what the map has: its data, the map itself, the box around everything, the list, and how much room the list takes. */
export function grounds({ D, map, atlas, sheet, wide, calm, plain, pad, MID, away }) {
  const W = D.words, all = D.publics, marks = new Map(), rows = new Map(), byId = new Map(all.map((p) => [p.id, p]))
  for (const p of all) p.text = plain([p.name, p.also, p.area, p.kinds.join(' '), p.sports.join(' '), W.du_public].join(' '))
  const shut = make('button', 'x', '×'), body = make('div', 'pubin'), box = make('aside', 'pubwin'); shut.type = 'button'; shut.setAttribute('aria-label', W.v_close); box.append(shut, body); box.hidden = true; atlas.append(box)
  const css = make('link'); css.rel = 'stylesheet'; css.href = '/duels.css'; document.head.append(css)

  // The list has them under a heading that opens, between the venues to book and the ones to call. Each has the same line as a venue.
  const pics = [...(sheet.querySelector('.oneline template[data-pics]')?.content.children ?? [])], drawn = (sport) => pics.find((i) => i.dataset.v === sport)?.firstElementChild?.cloneNode(true) ?? ''
  const part = make('details', 'publist'), head = make('summary'), count = make('em', 'num', all.length), list = make('ul', 'vlist'); head.className = 'vpart'; head.append(make('b', '', W.du_public), count); part.append(head, list)
  for (const p of all) { const li = make('li'), a = make('a'), pic = make('i', 'vlogo'), says = make('span'), end = make('strong', 'how', p.game ? p.game.needs : W.du_nofee); a.href = `/public/${p.id}`; pic.append(drawn(p.sports[0])); says.append(make('b', '', p.name), make('small', '', [p.kinds.join(D.lang === 'ar' ? '، ' : ', '), p.area].filter(Boolean).join(' · '))); if (p.game) says.append(make('small', '', p.game.when)); a.append(pic, says, end); li.append(a); li.dataset.pub = p.id; list.append(li); rows.set(p.id, li) }
  const calls = sheet.querySelector('[data-callers]') ?? sheet.querySelector('.sheetend'); calls?.before(part)
  list.addEventListener('click', (e) => { const li = e.target.closest('li'); if (!li || e.metaKey || e.ctrlKey) return; e.preventDefault(); open(li.dataset.pub) })

  if (map) {
    for (const p of all) {
      if (p.lat === undefined) continue
      const el = make('button', `pubspot${p.game ? ' wants game' : ''}`), tile = make('i'); el.type = 'button'; el.setAttribute('aria-label', [p.name, W.du_public1, p.game?.needs].filter(Boolean).join(', ')); tile.style.setProperty('--c', p.c); tile.innerHTML = TREE; el.append(tile, make('span', '', p.name))
      if (p.game) { const n = make('b', 'num', `${p.game.in}/${p.game.of}`); n.dir = 'ltr'; el.append(n) }
      el.addEventListener('click', (e) => { e.stopPropagation(); open(p.id) })
      marks.set(p.id, new Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map))
    }
    // A venue's court, name and percent sign come first. Where they are, the number of players goes to the other side, and with no room there it waits until the map is closer.
    const touch = (a, b) => a.width && b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const room = () => {
      const taken = [...document.querySelectorAll('.vspot, .vspot > :is(span, small)')].map((e) => e.getBoundingClientRect()), free = (e) => { const r = e.getBoundingClientRect(); return !taken.some((t) => touch(t, r)) }
      for (const p of all) { const el = marks.get(p.id)?.getElement(), n = el?.querySelector('.num'); if (!n) continue; el.classList.add('wants'); el.classList.remove('other'); if (free(n)) continue; el.classList.add('other'); if (!free(n)) el.classList.remove('wants') }
    }
    map.on('idle', room)
    const near = () => atlas.classList.toggle('pubnear', map.getZoom() >= MID); map.on('zoom', near); near()
  }

  let on, turn = 0, from
  /** The map goes there, and the court opens with the people who are in. */
  async function open(id, push = true) {
    const p = byId.get(id); if (!p || on === id) return
    away(); on = id; const mine = ++turn; from = document.activeElement
    if (push) history.pushState({ public: id }, '', `#public=${id}`)
    const card = fetch(`/public/${id}?card=1`, { headers: { 'x-live': '1' } }).then((r) => { if (!r.ok) throw 0; return r.text() }).catch(() => undefined)
    if (map && p.lat !== undefined) map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15.6), pitch: 55, padding: wide.matches ? pad() : { top: 60, left: 0, right: 0, bottom: Math.round(innerHeight * .66) }, duration: calm ? 0 : 1100 })
    const [html] = await Promise.all([card, new Promise((ok) => setTimeout(ok, calm ? 0 : 650))])
    if (mine !== turn) return
    if (!html) { location.assign(`/public/${id}`); return }
    body.innerHTML = html; box.hidden = false; box.scrollTop = 0; sheet.inert = true; atlas.classList.add('pubon'); shut.focus({ preventScroll: true, focusVisible: false })
  }
  function close() {
    if (!on) return
    on = undefined; turn++; box.hidden = true; body.replaceChildren(); sheet.inert = false; atlas.classList.remove('pubon'); from?.isConnected && from.focus({ preventScroll: true, focusVisible: false })
  }
  const back = () => history.state?.public ? history.back() : (history.replaceState(null, '', location.pathname + location.search), close())
  const asked = () => /^#public=([a-z0-9-]+)$/.exec(location.hash)?.[1]
  shut.addEventListener('click', back); addEventListener('keydown', (e) => { if (e.key === 'Escape' && on) back() }); addEventListener('popstate', () => { const id = asked(); if (id) open(id, false); else close() })
  map?.on('click', () => { if (on) back() })
  if (asked()) map ? map.once('load', () => open(asked(), false)) : open(asked(), false)

  return { close, /** What is chosen for the venues holds here too. A public court is never on sale, and it has a roof only where we know of one: nowhere. */ filter(want, words) {
    let n = 0
    for (const p of all) { const yes = !want.sale && want.cover !== 'in' && want.cover !== 'indoor' && (!want.sport || p.sports.includes(want.sport)) && words.every((w) => p.text.includes(w)); rows.get(p.id).hidden = !yes; const m = marks.get(p.id); if (m) m.getElement().hidden = !yes; if (yes) n++ }
    part.hidden = !n; count.textContent = n
    // Whoever searched wants to see what was found.
    if (words.length) part.open = n > 0 && n < 9
  } }
}
