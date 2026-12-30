// Changing a booking without filling out a form: press a day, drag the booking to another time or court, pull its ends, press the price up or down.
// The form of the server lies underneath and keeps the answer, so it still works where this script doesn't.
const root = document.documentElement, ar = root.lang === 'ar', HALF = 30, DAY = 864e5
const fmt = (o) => { const f = new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-GB', { ...o, timeZone: 'UTC' }); return (day, min = 0) => f.format(Date.parse(day) + min * 6e4) }
const week = fmt({ weekday: 'short' }), long = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), time = new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }), hour = new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-US', { hour: 'numeric', timeZone: 'UTC' })
const clock = (min) => time.format(min * 6e4), plus = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10), two = (n) => String(n).padStart(2, '0')
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; if (tag === 'button') n.type = 'button'; return n }

function build(form) {
  const ed = form.querySelector('.ed'), f = form.elements, D = ed.dataset, part = (k) => ed.querySelector(`[data-${k}]`), rows = [...ed.querySelectorAll('.ed-row')], save = form.querySelector('.btn.ed-save'), rooms = new Map()
  const first = { day: D.day, court: D.court, start: +D.start, len: +D.len, price: f.amount?.value }, at = { day: first.day, court: first.court, start: first.start, len: first.len }
  let room, from = 0, to = 1440, page = 0, asked = 0, hold = null
  form.dataset.built = ''; ed.hidden = false

  // ---- What is free ----
  const court = (id) => room?.courts.find((c) => String(c.id) === id)
  /** Where it was is always possible again, also when that is outside the opening hours. */
  const fits = (id, start, len) => { const c = court(id); return !!c && len >= HALF && start + len > room.now && ((at.day === first.day && id === first.court && start === first.start && len === first.len) || (!c.off && start >= c.open && start + len <= c.close && !c.busy.some(([a, b]) => start < b && a < start + len))) }
  /** Nobody has that half hour. */
  const free = (id, min) => { const c = court(id), m = Math.floor(min / HALF) * HALF; return !!c && !c.off && m + HALF > room.now && m >= c.open && m + HALF <= c.close && !c.busy.some(([a, b]) => min >= a && min < b) }
  /** The nearest time that is free, first on the same court. */
  const nearest = (start, len, ids = [at.court, ...rows.map((r) => r.dataset.c).filter((c) => c !== at.court)]) => {
    for (const id of ids) { let best; const c = court(id); if (!c) continue; for (let m = Math.ceil(c.open / HALF) * HALF; m + len <= c.close; m += HALF) if (fits(id, m, len) && (best === undefined || Math.abs(m - start) < Math.abs(best - start))) best = m; if (best !== undefined) return { court: id, start: best } }
  }

  // ---- The picture: one line for each court, and the booking on it ----
  const block = make('button', 'ed-block'), name = make('b'), ends = ['a', 'b'].map((k) => { const i = make('i'); i.dataset.end = k; return i }), pc = (min) => `${((min - from) / (to - from)) * 100}%`
  block.append(ends[0], name, ends[1]); block.setAttribute('aria-describedby', part('hint').id = `edh${Math.random().toString(36).slice(2)}`)
  function draw() {
    const open = room.courts.filter((c) => !c.off), all = open.length ? open : room.courts
    from = Math.floor(Math.max(Math.min(...all.map((c) => c.open), at.start), Math.min(room.now, at.start)) / 60) * 60; to = Math.ceil(Math.max(...all.map((c) => c.close), at.start + at.len) / 60) * 60
    const axis = part('axis'), step = Math.max(1, Math.ceil((to - from) / 60 / (ed.clientWidth < 480 ? 5 : 8))) * 60; axis.replaceChildren()
    for (let m = Math.ceil(from / 60) * 60; m < to; m += step) { const s = make('span', '', hour.format(m * 6e4)); s.style.insetInlineStart = pc(m); axis.append(s) }
    for (const r of rows) {
      const c = court(r.dataset.c), track = r.querySelector('.ed-track'), taken = !c || c.off ? [[from, to]] : [[from, Math.max(c.open, Math.ceil(room.now / HALF) * HALF)], ...c.busy, [c.close, to]]
      track.querySelectorAll('u').forEach((n) => n.remove()); track.style.setProperty('--hour', `${(60 / (to - from)) * 100}%`)
      for (const [a, b] of taken) if (Math.min(b, to) > Math.max(a, from)) { const u = make('u'); u.style.insetInlineStart = pc(Math.max(a, from)); u.style.inlineSize = `${((Math.min(b, to) - Math.max(a, from)) / (to - from)) * 100}%`; track.append(u) }
    }
  }
  function put(id = at.court, start = at.start, len = at.len, ok = true) {
    const track = rows.find((r) => r.dataset.c === id)?.querySelector('.ed-track'); if (!track) return
    const focus = document.activeElement === block; if (block.parentElement !== track) { track.append(block); if (focus) block.focus({ preventScroll: true }) }
    block.style.insetInlineStart = pc(start); block.style.inlineSize = `${(len / (to - from)) * 100}%`; block.classList.toggle('no', !ok); name.textContent = D.name
    say(id, start, len, ok)
  }
  function say(id, start, len, ok = true) {
    const label = `${clock(start)} – ${clock(start + len)}`
    part('time').textContent = label; part('time').classList.toggle('bad', !ok); part('where').textContent = [long(at.day), rows.find((r) => r.dataset.c === id)?.dataset.name].filter(Boolean).join(ar ? '، ' : ', ')
    block.setAttribute('aria-label', `${part('where').textContent}, ${label}`)
  }

  // ---- The answer, in the fields of the form ----
  const changed = () => at.day !== first.day || at.court !== first.court || at.start !== first.start || at.len !== first.len
  function keep() {
    f.date.value = at.day; f.time.value = `${two(Math.floor((at.start % 1440) / 60))}:${two(at.start % 60)}`
    if (![...f.minutes.options].some((o) => +o.value === at.len)) f.minutes.add(new Option(at.len, at.len)); f.minutes.value = at.len
    if (f.court instanceof RadioNodeList || f.court.type === 'radio') { for (const r of form.querySelectorAll('[name=court]')) r.checked = r.value === at.court } else f.court.value = at.court
    for (const b of part('lens').children) b.setAttribute('aria-pressed', String(+b.dataset.len === at.len))
    for (const b of ed.querySelectorAll('[data-go]')) b.disabled = !step(+b.dataset.go)
    ready(); usual()
  }
  const ready = () => { save.disabled = waits || !part('none').hidden || (!changed() && ![...form.querySelectorAll('input:not([type=hidden], [type=radio])')].some((n) => n.value !== n.defaultValue)) }
  /** Half an hour on, over whatever is taken. */
  const step = (n) => { const c = court(at.court); if (!c) return; for (let m = at.start + n * HALF; m >= c.open && m + at.len <= c.close; m += n * HALF) if (fits(at.court, m, at.len)) return m }
  const hint = part('hint'), help = hint.textContent, tell = (text) => { hint.textContent = text ?? help; hint.classList.toggle('wait', !!text); hint.classList.toggle('soft', !text); if (text) hint.scrollIntoView({ block: 'nearest' }) }
  const set = (o) => { Object.assign(at, o); tell(); part('none').hidden = true; block.hidden = false; put(); keep() }

  // ---- The days ----
  function days() {
    const box = part('days'), start = plus(D.min, page * 7); box.replaceChildren()
    for (let i = 0; i < 7; i++) { const d = plus(start, i), b = make('button', d === D.today ? 'now' : ''); b.dataset.d = d; b.disabled = d > D.max; b.append(make('small', '', week(d).replace(/^ال/, '')), make('b', 'num', String(+d.slice(8)))); b.setAttribute('aria-label', long(d)); b.setAttribute('aria-pressed', String(d === at.day)); box.append(b) }
    ed.querySelector('[data-page="-1"]').disabled = page < 1; ed.querySelector('[data-page="1"]').disabled = plus(start, 7) > D.max
  }
  async function go(day) {
    const mine = ++asked, was = at.day; at.day = day; days(); ed.classList.add('wait')
    try {
      if (!rooms.has(day)) { const r = await fetch(`${form.dataset.room}?date=${day}`); if (!r.ok) throw new Error(); rooms.set(day, await r.json()) }
      if (mine !== asked) return
      room = rooms.get(day); draw()
      const spot = fits(at.court, at.start, at.len) ? {} : nearest(at.start, at.len)
      if (spot) { draw(); set(spot) } else { part('none').hidden = false; block.hidden = true; part('time').textContent = ''; part('where').textContent = long(day); ready() }
    } catch { if (mine === asked) { at.day = was; days(); part('none').hidden = false; part('none').textContent = document.body.dataset.lost } } finally { if (mine === asked) ed.classList.remove('wait') }
  }

  // ---- The price ----
  const big = f.amount && +f.amount.value >= 100 ? 5 : 1, price = () => Number(f.amount.value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.')) || 0
  let sum = 0, waits = false, typed = false, most = Infinity, normal
  const write = (n) => { f.amount.value = String(Math.round(Math.max(0, Math.min(most, n)) * 1000) / 1000); limits(); ready() }
  const limits = () => {
    if (!f.amount) return
    // The price stays in sight above, where the field may be further down.
    part('cost').textContent = waits ? '…' : D.cash.replace(/0([.٫]0+)?/, String(price()))
    form.querySelector('[data-by="-1"]').disabled = price() <= 0; form.querySelector('[data-by="1"]').disabled = price() >= most
    // What that hour costs others is offered when it is another price.
    const b = form.querySelector('[data-usual]'); b.hidden = !normal || normal.raw === price() || normal.raw > most; if (normal) { b.textContent = `${b.dataset.usual} ${normal.say}`; b.dataset.n = normal.raw }
  }
  /** Another length or another sport has another price, which goes into the field unless somebody chose one. */
  async function usual() {
    if (!f.amount) return
    const mine = ++sum; waits = true; limits(); ready()
    try {
      const r = await fetch(`${form.dataset.room.replace(/room$/, 'price')}?${new URLSearchParams({ court: at.court, date: at.day, time: f.time.value, minutes: at.len })}`), p = await r.json(); if (mine !== sum || !r.ok) return
      most = p.most === undefined ? Infinity : +p.most; normal = changed() ? { raw: +p.usual_raw, say: p.usual } : undefined
      if (!typed) f.amount.value = p.raw; else if (price() > most) f.amount.value = String(most)
    } catch { normal = undefined } finally { if (mine === sum) { waits = false; limits(); ready() } }
  }

  // ---- Pressing and dragging ----
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.page) { page += +b.dataset.page; days() }
    else if (b.dataset.d) go(b.dataset.d)
    else if (b.dataset.go) { const m = step(+b.dataset.go); if (m !== undefined) set({ start: m }) }
    else if (b.dataset.len) { const len = +b.dataset.len, spot = fits(at.court, at.start, len) ? {} : nearest(at.start, len); if (spot) set({ ...spot, len }); else { part('none').hidden = false; block.hidden = true; at.len = len; keep() } }
    else if (b.dataset.by) { const n = price(), by = +b.dataset.by * big; typed = true; write(n % big ? (by < 0 ? Math.floor(n / big) * big : Math.ceil(n / big) * big) : n + by) }
    else if (b.dataset.n) { typed = true; write(+b.dataset.n) }
  })
  form.addEventListener('input', (e) => { if (e.target === f.amount) typed = true; limits(); ready() })
  const board = part('board')
  board.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true })
  const under = (e) => { const box = rows.reduce((a, r) => { const q = r.querySelector('.ed-track').getBoundingClientRect(), far = Math.abs(e.clientY - (q.top + q.bottom) / 2); return !a || far < a.far ? { r, q, far } : a }, null), k = ar ? (box.q.right - e.clientX) / box.q.width : (e.clientX - box.q.left) / box.q.width; return { id: box.r.dataset.c, min: from + k * (to - from) } }
  board.addEventListener('pointerdown', (e) => {
    if (!room || e.button || hold || !e.target.closest('.ed-track')) return
    const p = under(e), end = e.target.closest('[data-end]')?.dataset.end, on = e.target.closest('.ed-block')
    if (on) { e.preventDefault(); block.focus({ preventScroll: true }) }
    // Beside the booking, a press puts it there. A finger that moves then scrolls the page.
    hold = { id: e.pointerId, end, on: !!on, off: end === 'b' ? p.min - at.start - at.len : on ? p.min - at.start : at.len / 2, x: e.clientX, y: e.clientY, was: { ...at }, good: null }
    if (on) { board.setPointerCapture(e.pointerId); ed.classList.add('drag') }
  })
  const aim = (e) => {
    const p = under(e), snap = (m) => Math.round(m / HALF) * HALF, base = hold.was.start % HALF, near = (m) => snap(m - base) + base
    if (hold.end === 'a') { const start = Math.min(near(p.min - hold.off), at.start + at.len - HALF); return { court: at.court, start, len: hold.was.start + hold.was.len - start } }
    if (hold.end === 'b') return { court: at.court, start: hold.was.start, len: Math.max(HALF, near(p.min - hold.off) - hold.was.start) }
    return { court: p.id, start: Math.max(from, Math.min(to - at.len, near(p.min - hold.off))), len: at.len }
  }
  board.addEventListener('pointermove', (e) => { if (hold?.id !== e.pointerId || !hold.on) return; if (!hold.moved && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 4) return; hold.moved = true; const n = aim(e), ok = fits(n.court, n.start, n.len); if (ok) hold.good = n; put(n.court, n.start, n.len, ok); hold.last = ok; hold.at = n.start })
  const drop = (e) => {
    if (hold?.id !== e.pointerId) return
    const h = hold; ed.classList.remove('drag')
    if (e.type === 'pointerup' && !h.on && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 9) { 
      const n = aim(e), { min } = under(e), spot = fits(n.court, n.start, n.len) ? n : nearest(n.start, n.len, [n.court]); hold = null
      // A time that is taken moves nothing. In a gap the booking goes where it covers the time that was pressed.
      if (!free(n.court, min)) return tell(D.taken.replace('{t}', clock(Math.floor(min / HALF) * HALF)))
      if (!spot || min < spot.start || min >= spot.start + n.len) return tell(D.tight)
      return set(spot)
    }
    hold = null
    // Let go over a taken time: it goes back to where it was.
    if (h.moved && h.last && e.type === 'pointerup') set(h.good); else if (h.on) { put(); if (h.moved && !h.last && e.type === 'pointerup') tell(D.taken.replace('{t}', clock(h.at))) }
  }
  board.addEventListener('pointerup', drop); board.addEventListener('pointercancel', drop)
  block.addEventListener('keydown', (e) => {
    const side = { ArrowRight: ar ? -1 : 1, ArrowLeft: ar ? 1 : -1 }[e.key], up = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!side && !up) return
    e.preventDefault()
    if (side && e.shiftKey) { const len = at.len + side * HALF; if (fits(at.court, at.start, len)) set({ len }) }
    else if (side) { const m = step(side); if (m !== undefined) set({ start: m }) }
    else for (let i = rows.findIndex((r) => r.dataset.c === at.court) + up; rows[i]; i += up) if (fits(rows[i].dataset.c, at.start, at.len)) { set({ court: rows[i].dataset.c }); break }
  })
  page = Math.max(0, Math.floor((Date.parse(at.day) - Date.parse(D.min)) / DAY / 7)); limits(); save.disabled = true; go(at.day < D.today ? D.today : at.day)
}
// The part opens inside the booking's panel. On a computer it becomes wider, and must not leave the screen.
document.addEventListener('toggle', (e) => {
  const d = e.target; if (!d.matches?.('details.bl-edit')) return
  const pop = d.closest('.pop'), form = d.querySelector('form'); pop?.classList.toggle('editing', d.open)
  if (pop && innerWidth >= 720 && pop.style.left) pop.style.left = `${Math.max(8, Math.min(parseFloat(pop.style.left), innerWidth - pop.offsetWidth - 12))}px`
  if (d.open && pop) pop.scrollTop = 0
  if (d.open && form.querySelector('.ed') && form.dataset.built === undefined) build(form)
}, true)
