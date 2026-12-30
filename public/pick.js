// One menu for the whole site. Every <select> stays in its form and keeps its value, its name and its events. This file only draws
// a button in its place and the list that opens from it. Without it, or without popovers, the browser's own menu is there.
if ('showPopover' in HTMLElement.prototype) {
  const make = (tag, set = {}, attrs = {}) => { const e = Object.assign(document.createElement(tag), set); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e }
  const FROM = 'أإآةى٠١٢٣٤٥٦٧٨٩', TO = 'اااهي0123456789', plain = (s) => [...s.trim().toLowerCase()].map((c) => { const i = FROM.indexOf(c); return i < 0 ? c : TO[i] }).join('')
  /** With more options than this there is a search on top. */
  const MANY = 10, boxes = new WeakMap(), words = document.body.dataset
  const list = make('div', { className: 'picklist', popover: 'auto' })
  // open: the select whose list is shown. at: the option the keyboard is on.
  let open = null, at = null, was = null, typed = '', typing = 0, asks = false

  const nameOf = (s) => {
    if (s.getAttribute('aria-label')) return s.getAttribute('aria-label')
    const l = s.labels[0]?.cloneNode(true)
    l?.querySelectorAll('select, template, pick-box').forEach((n) => n.remove())
    return l?.textContent.trim() ?? ''
  }
  const picture = (s, value) => { const t = s.parentElement?.querySelector(':scope > template[data-pics]'); return t && [...t.content.children].find((i) => i.dataset.v === value)?.firstElementChild?.cloneNode(true) }
  const face = (s, o) => { const pic = picture(s, o.value); return [...(pic ? [pic] : []), make('span', { textContent: o.text || '–' })] }
  /** The button says what is chosen now. */
  function show(s) {
    const b = boxes.get(s)?.firstElementChild, o = s.selectedOptions[0]
    if (!b) return
    b.replaceChildren(...(o ? face(s, o) : []))
    b.disabled = s.disabled; b.setAttribute('aria-label', [nameOf(s), o?.text].filter(Boolean).join(': '))
  }
  function dress(s) {
    if (s.multiple || s.size > 1 || 'plain' in s.dataset) return
    let box = boxes.get(s)
    if (!box) {
      box = make('pick-box'); boxes.set(s, box)
      const b = box.appendChild(make('button', { type: 'button', className: 'pickb' }, { 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }))
      b.addEventListener('pointerdown', () => { was = open })
      // The press that closes the list must not open it again.
      b.addEventListener('click', () => { const same = was === s; was = null; if (!same) unfold(s) })
      b.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); unfold(s) } else if (letter(e) && e.key !== ' ') { e.preventDefault(); unfold(s); type(e.key) } })
      // The label, a check of the form or another script goes to the real one. The button takes over, and stays closed.
      s.addEventListener('focus', () => { if (!asks) b.focus({ preventScroll: true }) })
      s.addEventListener('invalid', () => { asks = true; setTimeout(() => { asks = false }) })
      s.addEventListener('change', () => show(s))
      // Scripts set a value without an event.
      for (const k of ['value', 'selectedIndex']) { const own = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, k); Object.defineProperty(s, k, { configurable: true, get() { return own.get.call(s) }, set(v) { own.set.call(s, v); show(s) } }) }
    }
    if (s.nextSibling !== box) s.after(box)
    s.classList.add('picked'); s.tabIndex = -1; s.setAttribute('aria-hidden', 'true')
    show(s)
  }
  const letter = (e) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey

  const rows = () => [...list.querySelectorAll('[role=option]')].filter((r) => !r.hidden && !r.parentElement.hidden)
  function go(row, scroll = true) {
    at?.classList.remove('at'); at = row ?? null
    const reads = list.querySelector('input') ?? list.querySelector('[role=listbox]')
    if (at) { at.classList.add('at'); reads?.setAttribute('aria-activedescendant', at.id); if (scroll) at.scrollIntoView({ block: 'nearest' }) } else reads?.removeAttribute('aria-activedescendant')
  }
  function type(key) {
    clearTimeout(typing); typing = setTimeout(() => { typed = '' }, 700)
    typed += plain(key) || ' '
    // The same letter again and again walks through everything that starts with it.
    const all = rows(), same = [...typed].every((c) => c === typed[0]), q = same ? typed[0] : typed, from = all.indexOf(at) + (same ? 1 : 0)
    const hit = [...all.slice(from), ...all.slice(0, from)].find((r) => plain(r.textContent).startsWith(q)); if (hit) go(hit)
  }
  function unfold(s) {
    const box = make('div', {}, { role: 'listbox', id: 'pick-l', tabindex: '-1', 'aria-label': nameOf(s) }), b = boxes.get(s).firstElementChild, all = [...s.options].filter((o) => !o.hidden)
    let n = 0
    const row = (o) => { const on = o.selected, r = make('div', { id: `pick-${n++}`, title: '' }, { role: 'option', 'aria-selected': on }); r.option = o; if (o.dataset.depth) r.style.setProperty('--d', o.dataset.depth); if (o.disabled) r.setAttribute('aria-disabled', 'true'); r.append(...face(s, o)); return r }
    for (const k of s.children) {
      if (k.localName !== 'optgroup') { if (!k.hidden) box.append(row(k)); continue }
      const g = box.appendChild(make('div', {}, { role: 'group', 'aria-label': k.label })); g.append(make('p', { textContent: k.label }, { 'aria-hidden': 'true' }), ...[...k.children].map(row))
    }
    list.replaceChildren(box)
    if (all.length > MANY) {
      const f = make('input', { type: 'search', placeholder: words.pickFind, autocomplete: 'off' }, { role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pick-l', 'aria-autocomplete': 'list', 'aria-label': words.pickFind }), none = make('p', { className: 'none', textContent: words.pickNone, hidden: true }, { role: 'status' })
      f.addEventListener('input', () => { const q = plain(f.value); for (const r of box.querySelectorAll('[role=option]')) r.hidden = !plain(r.textContent).includes(q); for (const g of box.querySelectorAll('[role=group]')) g.hidden = ![...g.querySelectorAll('[role=option]')].some((r) => !r.hidden); none.hidden = !!rows().length; go(rows()[0]); place() })
      list.prepend(f); list.append(none)
    }
    // Inside an open panel it belongs to that panel, or opening it would close the panel.
    const home = s.closest('[popover]') ?? document.body
    if (list.parentElement !== home) home.append(list)
    open = s; at = null; typed = ''
    b.setAttribute('aria-expanded', 'true'); b.setAttribute('aria-controls', 'pick-l')
    list.showPopover(); place()
    // On a phone the keyboard would cover the list, so it comes only when the search is pressed.
    const f = list.querySelector('input'); (f && !matchMedia('(pointer: coarse)').matches ? f : box).focus({ preventScroll: true })
    go(rows().find((r) => r.option.selected) ?? rows()[0]); if (at) box.scrollTop = at.offsetTop - box.clientHeight / 2 + at.offsetHeight / 2
  }
  /** Under its button, or above it where there is more room, and never outside the screen. */
  function place() {
    if (!open) return
    const r = boxes.get(open).getBoundingClientRect(), view = visualViewport, top = view?.offsetTop ?? 0, high = view?.height ?? innerHeight, wide = document.documentElement.clientWidth, gap = 6, edge = 8
    if (!r.width || r.bottom < top || r.top > top + high) return list.hidePopover()
    list.style.minWidth = `${Math.min(r.width, wide - 2 * edge)}px`; list.style.maxHeight = 'none'
    const full = list.offsetHeight, under = top + high - r.bottom - gap - edge, over = r.top - top - gap - edge, below = full <= under || under >= over
    const h = Math.min(full, below ? under : over, 470), w = list.offsetWidth, x = document.dir === 'rtl' || getComputedStyle(open).direction === 'rtl' ? r.right - w : r.left
    list.style.maxHeight = `${h}px`; list.style.left = `${Math.max(edge, Math.min(x, wide - w - edge))}px`; list.style.top = `${below ? r.bottom + gap : r.top - gap - h}px`
  }
  function take(row) {
    if (!row || row.getAttribute('aria-disabled')) return
    const s = open, o = row.option, new_ = !o.selected
    fold(s)
    if (!new_) return
    o.selected = true; show(s)
    for (const k of ['input', 'change']) s.dispatchEvent(new Event(k, { bubbles: true }))
  }
  function fold(s, back = true) {
    if (!s) return
    open = null
    if (list.matches(':popover-open')) list.hidePopover()
    const b = boxes.get(s).firstElementChild
    b.setAttribute('aria-expanded', 'false'); b.removeAttribute('aria-controls')
    // A press on another field keeps that field.
    const on = document.activeElement
    if (back && b.isConnected && (!on || on === document.body || list.contains(on) || on.matches('[popover]'))) b.focus({ preventScroll: true })
  }
  list.addEventListener('toggle', (e) => { if (e.newState === 'closed') fold(open) })
  list.addEventListener('click', (e) => { const r = e.target.closest('[role=option]'); if (r) take(r) })
  list.addEventListener('pointermove', (e) => { const r = e.pointerType !== 'touch' && e.target.closest('[role=option]'); if (r && r !== at) go(r, false) })
  // What is typed in the search is not an answer in the form around it.
  for (const k of ['input', 'change']) list.addEventListener(k, (e) => e.stopPropagation())
  list.addEventListener('keydown', (e) => {
    const all = rows(), i = all.indexOf(at), find = e.target.localName === 'input', to = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 8, PageUp: i - 8, ...(find ? {} : { Home: 0, End: all.length - 1 }) }[e.key]
    if (to !== undefined) go(all[Math.max(0, Math.min(all.length - 1, to))])
    else if (e.key === 'Enter' || (e.key === ' ' && !find && !typed)) take(at)
    else if (e.key === 'Escape') fold(open)
    // Back on the button first, so Tab goes on from there.
    else if (e.key === 'Tab') return fold(open)
    else if (!find && letter(e)) type(e.key)
    else return
    e.preventDefault(); e.stopPropagation()
  })
  let wait = 0
  const later = (e) => { if (open && !wait && !(e.target instanceof Node && list.contains(e.target))) wait = requestAnimationFrame(() => { wait = 0; place() }) }
  addEventListener('scroll', later, { capture: true, passive: true }); addEventListener('resize', later); visualViewport?.addEventListener('resize', later)

  // The words beside a menu lead to its button, and never open it.
  document.addEventListener('click', (e) => { const l = e.target.closest?.('label'), box = l && boxes.get(l.control); if (box && !box.contains(e.target)) { e.preventDefault(); box.firstElementChild.focus() } })
  const all = () => {
    document.querySelectorAll('pick-box').forEach((b) => { const s = b.previousElementSibling; if (!s || boxes.get(s) !== b) b.remove() })
    document.querySelectorAll('select').forEach(dress)
    if (open && !open.isConnected) fold(open, false)
  }
  all()
  // The page changed itself.
  for (const k of ['swapped', 'fresh']) document.addEventListener(k, all)
  addEventListener('pageshow', all)
  document.addEventListener('reset', (e) => setTimeout(() => e.target.querySelectorAll('select').forEach(show)))
}
