// The bookings page: hover to see what belongs together, press or pull on the calendar, and small panels in place of new pages.
const root = document.documentElement, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, all = (s) => document.querySelectorAll(s)

// ---- One booking lights up everywhere: in the lists, on its court and in the calendar ----
let lit = ''
function light(el) {
  const b = el?.dataset.b, c = el?.dataset.c, key = el ? `${b}/${c}` : ''
  if (key === lit) return
  lit = key
  for (const n of all('.lit')) n.classList.remove('lit', 'under')
  root.classList.toggle('hush', !!el)
  if (!el) return
  // Courts booked in one go light up together.
  const more = el.dataset.p ? `, .bk[data-p="${CSS.escape(el.dataset.p)}"]` : ''
  for (const n of all(b ? `[data-b="${b}"]${more}, .vcourt[data-c="${c}"], .cfil [data-c="${c}"]` : `.bk[data-c="${c}"], .vcourt[data-c="${c}"], .month u[data-c="${c}"], .cfil [data-c="${c}"]`)) n.classList.add('lit')
  // A big court is the ground under its parts, so they stay to be seen, and so does the big one under a part.
  for (const w of all('.vcourt[data-parts]')) { const parts = w.dataset.parts.split(','), kids = () => parts.flatMap((id) => [...all(`.vcourt[data-c="${id}"]`)]); if (w.classList.contains('lit')) for (const n of kids()) n.classList.add('lit', 'under'); else if (kids().some((n) => n.matches('.lit'))) w.classList.add('lit', 'under') }
}
// A booking on a day that is not open has nothing to light up yet, so while the pointer rests on it the calendar shows its day.
let wait = 0, home = null, over = null
function glimpse(el) {
  if (el === over) return
  over = el; clearTimeout(wait)
  const day = el?.closest('[data-day]')?.dataset.day, b = el?.dataset.b, cal = document.getElementById('calendar')
  if (day && cal && !document.querySelector(`.bk[data-b="${b}"]`)) wait = setTimeout(async () => {
    const u = new URL(location); u.searchParams.set('date', day); if (/month|list|weekly/.test(u.searchParams.get('view'))) u.searchParams.delete('view')
    try {
      const page = new DOMParser().parseFromString(await (await fetch(u, { headers: { 'x-live': '1' } })).text(), 'text/html').getElementById('calendar')
      if (!page || over !== el || !el.isConnected || root.matches('.loading, .dragging')) return
      home ??= cal.cloneNode(true); root.classList.add('glimpse'); still(el, () => morph(cal, page)); lit = ''; light(el)
    } catch { /* The list still says when it is. */ }
  }, 220)
  else if (!day && home) wait = setTimeout(back, 260)
}
/** Changes what lies above without moving what the pointer is on. */
function still(el, change) { const top = el?.getBoundingClientRect().top; change(); if (el?.isConnected) scrollBy({ top: el.getBoundingClientRect().top - top, behavior: 'instant' }) }
function back() { if (!home) return; const cal = document.getElementById('calendar'); if (cal) still(document.getElementById('confirm'), () => morph(cal, home)); home = null; root.classList.remove('glimpse'); lit = ''; light(null) }
const about = (t) => (root.classList.contains('dragging') ? null : t.closest?.('[data-b], .vcourt[data-c], .cfil [data-c]'))
/** The booking that was just confirmed keeps the light while the mouse rests where it pressed, whatever line moves up under it. */
let held = 0, spot = null
document.addEventListener('pointerdown', (e) => { spot = { x: e.clientX, y: e.clientY } }, true)
const resting = (e) => { if (!held) return false; if (spot && Math.hypot(e.clientX - spot.x, e.clientY - spot.y) < 12) return true; clearTimeout(held); held = 0; return false }
document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch' || resting(e)) return; const el = about(e.target); light(el); glimpse(el) })
document.addEventListener('focusin', (e) => { if (e.target.matches?.(':focus-visible')) light(about(e.target)) })
document.addEventListener('focusout', () => { if (!held) light(null) })
// A finger cannot hover, so "See it in the calendar" lights the booking for a moment.
document.addEventListener('aimed', (e) => { lit = ''; light(about(e.target)); setTimeout(() => light(null), 3500) })
// The page brought itself up to date, which took the light off.
document.addEventListener('fresh', () => { if (!lit) return; const [b, c] = lit.split('/'), el = [...all('[data-c]')].find((n) => (n.dataset.b ?? 'undefined') === b && n.dataset.c === c); lit = ''; light(el) })
document.addEventListener('swapped', () => { clearTimeout(wait); home = null; root.classList.remove('glimpse'); lit = ''; root.classList.remove('hush'); tidy(); found() })
/** The booking that was just confirmed lights up for a moment on its day. */
function found() {
  const u = new URL(location), b = u.searchParams.get('new'); if (!b) return
  const go = u.searchParams.has('go'); u.searchParams.delete('new'); u.searchParams.delete('go')
  // The early hours were opened for it, and they stay open.
  if (document.querySelector('#calendar .foldrow[data-whole]')) u.searchParams.set('whole', '1'); history.replaceState(null, '', u)
  // Somebody who just added or moved it wants to see it. On a phone that means going from the list to the calendar.
  const tab = !go ? null : document.querySelector('[data-half=cal]'); if (tab?.getClientRects().length) tab.click()
  shine(b)
}
/** On a phone the calendar may be behind the list. Then it lights up when somebody goes there. */
let later = ''
const GLOW = 5000
function shine(b) {
  later = ''
  const el = document.querySelector(`#calendar .bk[data-b="${CSS.escape(b)}"]`); if (!el) return
  if (!el.getClientRects().length) { later = b; return }
  el.scrollIntoView({ block: innerWidth < 720 ? 'center' : 'nearest', inline: 'nearest' }); light(el); clearTimeout(held); held = setTimeout(() => { held = 0; light(null) }, GLOW)
  // The glow itself doesn't end when the mouse moves on, so it can be found.
  const off = '0 0 0 0 transparent', on = '0 0 0 3px var(--ring), 0 0 26px 8px var(--c)'
  for (const n of el.dataset.p ? all(`#calendar .bk[data-p="${CSS.escape(el.dataset.p)}"]`) : [el]) n.animate({ boxShadow: calm ? [on, on] : [off, on, '0 0 0 3px var(--ring), 0 0 8px 1px var(--c)', on, '0 0 0 3px var(--ring), 0 0 8px 1px var(--c)', on, off], zIndex: [3, 3] }, GLOW)
}
found()
document.addEventListener('click', (e) => { if (later && e.target.closest?.('[data-half]')) requestAnimationFrame(() => shine(later)) })

// ---- Small panels, next to what was pressed ----
let from = null
document.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY } }, true)
document.addEventListener('keydown', () => { from = null }, true)
function place(pop) {
  pop.style.inset = pop.style.margin = ''
  if (innerWidth < 720) return
  const at = from ?? (() => { const r = document.activeElement?.getBoundingClientRect(); return r?.width ? { x: r.left + r.width / 2, y: r.bottom } : { x: innerWidth / 2, y: innerHeight / 3 } })()
  // The till gets longer with every payment. It has the room for that from the start, so its buttons stay under the finger.
  const w = pop.offsetWidth, h = pop.querySelector('.tl-take') ? Math.min(innerHeight * .86, 720) : pop.offsetHeight, right = at.x + 16 + w < innerWidth
  Object.assign(pop.style, { margin: '0', inset: 'auto', left: `${Math.max(8, right ? at.x + 16 : at.x - 16 - w)}px`, top: `${Math.max(8, Math.min(at.y - 40, innerHeight - h - 12))}px` })
}
function hang(pop) {
  pop.style.inset = ''
  if (innerWidth < 720) return
  const r = document.querySelector(`[popovertarget="${pop.id}"]`).getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, low = innerHeight - r.bottom - 14
  Object.assign(pop.style, { inset: 'auto', left: `${Math.max(12, Math.min(root.dir === 'rtl' ? r.right - w : r.left, innerWidth - w - 12))}px`, top: `${Math.max(12, h > low ? innerHeight - h - 12 : r.bottom + 6)}px` })
}
document.addEventListener('toggle', (e) => {
  // This file stays when another page takes the place of the calendar. The panels there place themselves.
  if (!document.querySelector('[data-keep]') || e.target.closest?.('#news')) return // The alerts hang under the bell on every page.
  // What the bar on top opens hangs under its button.
  if (e.target.matches?.('#who, #drawer') && e.newState === 'open') return hang(e.target)
  if (e.target.matches?.('.pop') && e.newState === 'open') return place(e.target)
  // The courts to choose from hang under their button.
  if (e.target.matches?.('.cfil') && e.newState === 'open') return hang(e.target)
  // Something inside was opened, so the panel grew. It moves up to stay in view.
  const pop = e.target.closest?.('.pop:popover-open')
  if (pop && innerWidth >= 720) pop.style.top = `${Math.max(8, Math.min(pop.getBoundingClientRect().top, foot(pop) - pop.offsetHeight - 12))}px`
}, true)
// The add box and a booking's panel grow when more of them is asked for. They move up, so their buttons never slip under the edge.
/** Where a panel has to end. The testers' box to comment lies over everything, so a panel above it ends there. */
const foot = (p) => { const bar = document.getElementById('cbar')?.getBoundingClientRect(), r = p.getBoundingClientRect(); return bar?.height && bar.left < r.right && bar.right > r.left ? bar.top - 8 : innerHeight }
const grows = new ResizeObserver(([e]) => {
  const p = e.target; if (innerWidth < 720 || !p.matches(':popover-open')) return
  const end = foot(p); p.style.maxHeight = end < innerHeight ? `${end - 12}px` : ''
  if (p.getBoundingClientRect().bottom > end - 8) p.style.top = `${Math.max(8, end - p.offsetHeight - 12)}px`
})
import('/edit.js')
const show = (pop) => { if (pop.matches(':popover-open')) place(pop); else pop.showPopover() }

const peek = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'pop', popover: 'auto', role: 'dialog', tabIndex: -1 }))
grows.observe(peek)
let asked = 0, about_ = ''
/** The booking's own page has the same lines, so the panel is that page's middle. */
async function lineOf(href) {
  const r = await fetch(href), line = new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('.bline')
  if (!r.ok || !line) return
  // The page shows one day at a time. The panel stays on the day that is open.
  line.removeAttribute('id'); line.querySelectorAll('.js[hidden]').forEach((n) => { n.hidden = false })
  const several = location.pathname === '/manage/home' ? location.pathname + location.search : location.pathname === '/manage' ? 'home' : /^\/manage\/([^/]*,[^/]*)$/.exec(location.pathname)?.[1]
  if (several) line.querySelectorAll('form').forEach((f) => f.append(Object.assign(document.createElement('input'), { type: 'hidden', name: 'back', value: several })))
  line.querySelectorAll('a[data-series]').forEach((n) => { n.href = `${location.pathname === '/manage/home' ? new URL(href).pathname.replace(/\/bookings\/\d+$/, '') : location.pathname}?view=weekly#${n.dataset.series}`; n.dataset.soft = '' })
  return line
}
async function open(link, again) {
  const mine = ++asked, href = link.href ?? link
  try {
    const line = await lineOf(href)
    if (mine !== asked) return
    if (!line) { location.assign(href); return }
    about_ = href
    const ul = document.createElement('ul'); ul.className = 'list'; ul.append(line); peek.replaceChildren(ul); peek.setAttribute('aria-label', line.querySelector('.bwho span')?.textContent ?? ''); if (!again) { show(peek); peek.focus({ preventScroll: true }) }
  } catch { location.assign(href) }
}

// ---- The till: every press is saved, the panel stays, and nothing in it moves ----
document.addEventListener('submit', async (e) => {
  const form = e.target
  if (!peek.contains(form) || !form.elements.stay) return
  e.preventDefault(); e.stopImmediatePropagation()
  if (form.dataset.sent) return
  form.dataset.sent = '1'
  const href = about_, step = !!form.closest('[data-cardstep]'), by = e.submitter, one = form.elements.action?.value === 'split' && by?.value === '1'; by?.classList.add('going')
  try {
    const r = await fetch(form.getAttribute('action'), { method: 'POST', headers: { 'x-soft': '1' }, body: new URLSearchParams(new FormData(form, by)) }), next = new URL((await r.json()).to, location)
    delete form.dataset.sent
    if (isCard(next.pathname)) { await card(next); return }
    // What lies under the panel follows, without moving. Only a problem is said in a note: what went well stands in the panel itself.
    const [page, line] = [read(await (await fetch(location.href)).text()), await lineOf(href)], note = page.querySelector('main > .flash:not(.err)')
    note?.remove(); swap(page, location.href)
    if (!line || !peek.matches(':popover-open') || about_ !== href) return
    const old = peek.querySelector('.bline')
    if (step || !old) { const ul = document.createElement('ul'); ul.className = 'list'; ul.append(line); peek.replaceChildren(ul); peek.querySelector('.tl-by button, .parts2 button')?.focus({ preventScroll: true }) }
    else { old.querySelectorAll('.till form').forEach((f) => f.reset()); morph(old, line); if (one && old.querySelector('.till')?.dataset.step === '1') ask(old.querySelector('.till'), 3) }
  } catch { toast(document.body.dataset.lost, true) } finally { delete form.dataset.sent; by?.classList.remove('going') }
}, true)
// The till asks one question at a time. An answer leads to the next one, and Change goes back to it.
const ask = (till, n) => {
  const pick = till.querySelector('.tl-picks :checked'), typed = till.querySelector('.tl-other input[name=amount]'), other = till.querySelector('.tl-other :checked')
  if (n === 3 && other && !typed.value.trim()) return typed.focus()
  till.querySelector('[data-picked]').textContent = other ? `${typed.value.trim()} ${typed.placeholder}` : [...(pick?.closest('label').querySelectorAll('small, b') ?? [])].map((k) => k.textContent).join(document.dir === 'rtl' ? '، ' : ', ')
  // Another amount is one field above the ways to pay, and nothing else is asked.
  if (n === 4) till.querySelector('.tl-other [type=radio]').checked = true
  till.dataset.step = n; till.querySelector(n === 4 ? '.tl-other [name=amount]' : n === 1 ? '.tl-ns button' : n === 2 ? '.tl-picks input' : '.tl-by button')?.focus({ preventScroll: true })
}
document.addEventListener('click', (e) => {
  const till = e.target.closest?.('.till'); if (!till) return
  const go = e.target.closest('[data-tl]'), one = e.target.closest('.tl-ns [name=people]')
  if (go) return ask(till, Number(go.dataset.tl))
  // One person was the answer already, so nothing has to be saved for it.
  if (e.target.closest('[data-ways]')) { const rest = till.querySelector('.tl-rest'); rest.hidden = !rest.hidden; e.target.closest('[data-ways]').setAttribute('aria-expanded', String(!rest.hidden)); return }
  if (one?.value === '1' && one.form.dataset.n === '1') { e.preventDefault(); return ask(till, 3) }
  const label = e.target.closest('.tl-picks label'), radio = label?.querySelector('input'); if (label && e.target !== radio && !radio.disabled) { radio.checked = true; radio.form.elements.amount.value = ''; ask(till, 3) }
})
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.tl-other [name=amount]')) { e.preventDefault(); const till = e.target.closest('.till'); if (till.dataset.step !== '4') ask(till, 3); else if (e.target.value.trim()) till.querySelector('.tl-by button').focus() } })
// A typed amount is chosen by typing it, and forgotten when somebody else is chosen.
// Enter in the name would press the first way to pay.
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.tl-name input')) { e.preventDefault(); e.target.blur() } })
document.addEventListener('focusin', (e) => { const o = e.target.closest?.('.tl-other'); if (o && e.target.name === 'amount') o.querySelector('[type=radio]').checked = true })
document.addEventListener('change', (e) => { if (e.target.name !== 'pick') return; const f = e.target.form.elements.amount; if (e.target.value === 'other') f.focus(); else f.value = '' })

// The card machine is not connected, so a panel says what to type on it. Paid saves it, and closing it saves nothing.
const isCard = (path) => /^\/(manage\/[^/]+|desk)\/card$/.test(path)
async function card(to) {
  try {
    const step = new DOMParser().parseFromString(await (await fetch(to)).text(), 'text/html').querySelector('[data-cardstep]')
    if (!step) { location.assign(to); return }
    step.classList.remove('panel'); step.tabIndex = -1; step.setAttribute('role', 'dialog'); step.setAttribute('aria-labelledby', 'cd-t')
    asked++; peek.replaceChildren(step); if (!peek.matches(':popover-open')) show(peek); step.focus({ preventScroll: true })
  } catch { location.assign(to) }
}
document.addEventListener('leaving', (e) => { if (isCard(e.detail.pathname)) { e.preventDefault(); card(e.detail) } })
document.addEventListener('click', (e) => { if (!e.target.closest?.('[data-shut]') || !peek.contains(e.target)) return; e.preventDefault(); if (peek.querySelector('[name=stay]')) open(about_, true); else peek.hidePopover() })

const add = () => document.getElementById('add'), clock = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
/** Whether somebody pressed the court. One that the form proposed makes room for the first other one. */
let picked = false
const proposed = (box, f) => box.classList.toggle('nocourt', blocks(f) && !picked && innerWidth < 720 && ticks(box).length > 1 && f.court.options.length <= 12)
function book({ c, also = [], d, m, minutes = 60, weekly = false, ask = false, block = false, coach = '', v }) {
  const box = add(), f = box.querySelector('form').elements
  // A lesson starts with its coach, so it needs a court of the same venue.
  if (f.coach) f.coach.value = coach
  box.classList.toggle('lesson', !!coach)
  if (v && !c) { const near = document.querySelector(`.alsobox [data-v="${v}"] input`); if (near) f.court.value = near.value }
  // Repeating is asked for each time, so what one booking did is not carried over to the next. The front desk has no such field.
  if (f.weeks) { f.weeks.value = weekly ? '8' : '1'; box.querySelector('.morebox').open = weekly || !!(f.price.value || f.note.value) }
  if (f.block) f.block.value = block ? '1' : ''
  if (f.whole) f.whole.checked = false
  if (c) f.court.value = c
  picked = !!c
  for (const n of ticks(box)) n.checked = also.includes(n.value)
  const more = box.querySelector('.alsobox'); if (more) more.open = also.length > 0
  if (d) f.date.value = d
  if (m !== undefined) f.time.value = clock(+m)
  if (![...f.minutes.options].some((o) => +o.value === minutes)) { const o = new Option(f.minutes.options[0].text.replace(/[\d٠-٩]+/, minutes), minutes); f.minutes.add(o) }
  f.minutes.value = minutes; till(f, minutes)
  // Pressed on a court and a time: both are known, so only the line that says so is shown.
  box.querySelector('.whenbox').open = ask || !(c && m !== undefined)
  // What to close is chosen by whoever closes it. A court that is proposed looks chosen, and would leave again with the first press.
  proposed(box, f)
  tell(); start(box)
}
/** On a phone the keyboard would cover the choice between booking and blocking, and the name can stay empty, so it only comes when a field is pressed. */
const start = (box) => { const name = box.querySelector('[name=name]'), calm = innerWidth < 720 || innerHeight < 500 || blocks(box.querySelector('form').elements); name.autofocus = !calm; show(box); if (calm) { name.blur(); box.scrollTop = 0 } else name.focus() }
/** Time is being closed, not booked. Closing has a time it starts and one it ends, where a booking has a length. */
const blocks = (f) => f.block?.value === '1', mins = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m }
const till = (f, n) => { if (f.until && f.time.value) { f.until.value = clock(mins(f.time.value) + n); f.until.dataset.n = n } }
/** How long it takes. An end that isn't after the start is on the next day. */
const span = (f) => blocks(f) && f.until?.value ? (mins(f.until.value) - mins(f.time.value) + 1440) % 1440 || 1440 : +f.minutes.value
document.addEventListener('input', (e) => {
  const f = e.target.closest?.('.addbox')?.elements; if (!f?.until) return
  // From a booking to closing: the same time, with both of its ends in sight.
  if (e.target.name === 'block' && blocks(f)) { till(f, +f.minutes.value); e.target.closest('.addbox').querySelector('.whenbox').open = true }
  if (e.target.name === 'block' && !picked) proposed(add(), f)
  // Another start keeps how long it takes.
  if (e.target.name === 'time' && f.time.value) till(f, +f.until.dataset.n || +f.minutes.value)
  if (e.target.name === 'until' && f.until.value && f.time.value) f.until.dataset.n = span(f)
}, true)
const spoken = (day, min, o) => new Intl.DateTimeFormat(root.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { ...o, timeZone: 'UTC' }).format(Date.parse(day) + min * 60_000)
const ticks = (box) => box.querySelectorAll('.alsobox input')
/** More courts for the same time: only of the same venue, and never two on the same ground. */
function others(box, f) {
  const site = document.querySelector(`.alsobox input[value="${f.court.value}"]`)?.closest('[data-v]')?.dataset.v, on = [...ticks(box)].filter((n) => n.checked && n.value !== f.court.value && n.closest('[data-v]').dataset.v === site).map((n) => n.value)
  for (const n of ticks(box)) {
    const ties = n.dataset.ties.split(' '), group = n.closest('[data-v]')
    n.checked = on.includes(n.value); group.hidden = group.dataset.v !== site; n.closest('li').hidden = n.value === f.court.value
    n.disabled = !n.checked && [f.court.value, ...on].some((k) => ties.includes(k))
  }
  return [...ticks(box)].filter((n) => n.checked).map((n) => n.dataset.name)
}
/** On a phone every court is a button. A press adds it, and another press takes it away. The menu and the ticks stay in the form and keep the answer. */
function tiles(box, f) {
  const more = box.querySelector('.alsobox'), field = f.court.closest('label')
  if (!more || f.court.options.length > 12) return
  let part = box.querySelector('.ctiles')
  if (!part) {
    const make = (tag, set) => Object.assign(document.createElement(tag), set), head = make('div', { className: 'row between' }), every = make('button', { type: 'button', className: 'aslink onlyblock', textContent: more.dataset.all }), pics = field.querySelector('template[data-pics]')
    part = make('div', { className: 'ctiles' }); part.setAttribute('role', 'group'); part.setAttribute('aria-label', field.firstChild.textContent)
    every.dataset.every = ''; head.append(make('span', { textContent: field.firstChild.textContent }), every); part.append(head)
    for (const g of [f.court, ...f.court.querySelectorAll('optgroup')]) {
      const own = [...g.children].filter((o) => o.localName === 'option'); if (!own.length) continue
      if (g.label) part.append(make('b', { textContent: g.label }))
      const grid = part.appendChild(make('div', { className: 'ctgrid' }))
      for (const o of own) { const b = grid.appendChild(make('button', { type: 'button', value: o.value })), pic = [...pics.content.children].find((i) => i.dataset.v === o.value)?.firstElementChild?.cloneNode(true); b.append(...(pic ? [pic] : []), make('span', { textContent: o.text })) }
    }
    part.dataset.drawn = '1'; field.before(part); box.classList.add('tiled')
  }
  const none = box.classList.contains('nocourt'), on = none ? [] : [f.court.value, ...[...ticks(box)].filter((n) => n.checked).map((n) => n.value)]
  for (const b of part.querySelectorAll('.ctgrid button')) b.setAttribute('aria-pressed', String(on.includes(b.value)))
  // With no court there is nothing to book yet.
  if (none) { box.querySelector('[data-when]').textContent = more.dataset.none; priced = ''; box.querySelector('[data-cost]')?.setAttribute('hidden', '') }
  for (const b of box.querySelectorAll('form > .btn.full')) b.disabled = none
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.ctiles button'), box = b && add(); if (!b) return
  const f = box.querySelector('form').elements, list = [...ticks(box)], tick = (v) => list.find((n) => n.value === v)
  const on = box.classList.contains('nocourt') ? [] : [f.court.value, ...list.filter((n) => n.checked).map((n) => n.value)]
  let next = on
  // Every court of the venue that is chosen. Of courts on the same ground the first one stands for the others.
  if (b.dataset.every !== undefined) { const site = tick(on[0] ?? f.court.value).closest('[data-v]'); next = []; for (const n of list) if (site.contains(n) && !next.some((v) => n.dataset.ties.split(' ').includes(v))) next.push(n.value) }
  else if (!picked && !on.includes(b.value)) next = [b.value]
  // Of two courts on the same ground the one pressed last counts, and all are of one venue.
  else if (on.includes(b.value)) next = on.filter((v) => v !== b.value)
  else { const me = tick(b.value), ties = me.dataset.ties.split(' '), site = (n) => n.closest('[data-v]').dataset.v; next = [...on.filter((v) => !ties.includes(v) && site(tick(v)) === site(me)), b.value] }
  picked = true; box.classList.toggle('nocourt', !next.length); f.court.value = next[0] ?? f.court.value; for (const n of list) n.checked = next.slice(1).includes(n.value)
  tell()
})
/** The price of what is chosen, in the corner of the same line. The last answer stays until the next one is there. */
let priced = '', pricing = 0
function cost(box, f) {
  const out = box.querySelector('[data-cost]'); if (!out) return
  const q = String(new URLSearchParams({ courts: [f.court.value, ...[...ticks(box)].filter((n) => n.checked).map((n) => n.value)], date: f.date.value, time: f.time.value, minutes: span(f), price: f.price?.value ?? '', coach: f.coach?.value ?? '', ...(blocks(f) && f.whole?.checked && { whole: 1 }) }))
  if (q === priced) return
  priced = q; clearTimeout(pricing)
  pricing = setTimeout(async () => {
    let r = {}
    try { const a = await fetch(`${out.dataset.cost}?${q}`); if (a.ok) r = await a.json() } catch { /* Without an answer there is no price to show. */ }
    if (q !== priced || box.classList.contains('nocourt')) return
    if (!r.now) priced = ''
    out.hidden = !r.now; out.querySelector('b').textContent = r.now ?? ''; out.querySelector('s').textContent = r.was ?? ''; box.querySelector('.whenbox').classList.toggle('held', !!r.held && !(blocks(f) && f.whole?.checked))
  }, 60)
}
/** Only who teaches at the venue of the chosen court can be chosen. */
function coaches(f) {
  const site = f.coach && document.querySelector(`.alsobox input[value="${f.court.value}"]`)?.closest('[data-v]')?.dataset.v; if (!site) return
  for (const o of f.coach.options) if (o.dataset.v) { o.hidden = o.disabled = o.dataset.v !== site; if (o.hidden && o.selected) f.coach.value = '' }
  f.coach.closest('label').hidden = ![...f.coach.options].some((o) => o.value && !o.hidden)
}
/** The line on top: which court, which day, from when to when. */
let told = ''
function tell() {
  const box = add(), f = box?.querySelector('form').elements
  if (!f?.date.value || !f.time.value) return
  // Why the last try was refused holds for that court and time only.
  const now = [f.court.value, ...[...ticks(box)].filter((n) => n.checked).map((n) => n.value), f.date.value, f.time.value, span(f), blocks(f) && f.whole?.checked].join()
  if (told && now !== told) box.querySelector('.inform')?.remove()
  told = now
  const [h, m] = f.time.value.split(':').map(Number), from = h * 60 + m, hour = { hour: 'numeric', minute: '2-digit' }, n = span(f), site = f.court.selectedOptions[0]?.closest('optgroup')?.label
  const line = box.querySelector('[data-when]'), small = document.createElement('small')
  small.textContent = `${spoken(f.date.value, 0, { weekday: 'long', day: 'numeric', month: 'long' })}${site ? `, ${site}` : ''}${+f.weeks?.value > 1 ? `${root.lang === 'ar' ? '، ' : ', '}${f.weeks.selectedOptions[0].text}` : ''}`
  // The names keep their own direction, so Latin names don't turn an Arabic line around.
  line.replaceChildren(`\u2068${[f.court.selectedOptions[0]?.text, ...others(box, f)].join(' + ')}\u2069${root.lang === 'ar' ? '، ' : ', '}\u2068${blocks(f) && f.whole?.checked ? f.whole.parentElement.textContent : `${spoken(f.date.value, from, hour)} – ${spoken(f.date.value, from + n, hour)}`}\u2069`, small)
  coaches(f); cost(box, f); tiles(box, f)
  // The usual lengths are one press. Any other one is in the list behind the last button.
  const lens = box.querySelector('.lens'), label = f.minutes.closest('label')
  let pills = lens.querySelector('.pick')
  if (!pills) {
    pills = Object.assign(document.createElement('div'), { className: 'pick' })
    pills.dataset.drawn = '1'
    const pill = (value, textContent) => pills.append(Object.assign(document.createElement('button'), { type: 'button', value, textContent }))
    for (const o of f.minutes.options) if ([60, 90, 120].includes(+o.value)) pill(o.value, o.text)
    pill('', lens.dataset.other); label.before(pills)
    // Any other length: typed in minutes, or half an hour more or less with each press. The menu stays in the form and keeps the answer.
    const step = Object.assign(document.createElement('div'), { className: 'lenstep', hidden: true }), key = (by, text, name) => { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn quiet', textContent: text }); b.dataset.len = by; b.setAttribute('aria-label', name); return b }
    const field = Object.assign(document.createElement('input'), { type: 'text', inputMode: 'numeric', autocomplete: 'off', maxLength: 4 }); field.setAttribute('aria-label', lens.dataset.min)
    const unit = Object.assign(document.createElement('span'), { className: 'soft', textContent: lens.dataset.min }), box2 = Object.assign(document.createElement('label'), { className: 'lenval' }); box2.append(field, unit)
    step.dataset.drawn = '1'; step.append(key(-30, '−', lens.dataset.less), box2, key(30, '+', lens.dataset.more)); label.before(step)
    const halves = Object.assign(document.createElement('p'), { className: 'soft small lenhalf', textContent: lens.dataset.half, hidden: true }); halves.dataset.drawn = '1'; halves.setAttribute('role', 'status'); label.before(halves)
    const typed = () => Number(field.value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    field.addEventListener('change', (e) => { e.stopPropagation(); const n = typed(); halves.hidden = !n || n % 30 === 0; lengthen(n || +f.minutes.value) })
    // A length that can be booked shows at once in the line on top. Half a number waits.
    field.addEventListener('input', (e) => { e.stopPropagation(); const n = typed(); if (n && n % 30 === 0) lengthen(n) })
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); field.blur() } })
  }
  // A form that was refused comes back with its menu, so it is put away each time.
  label.hidden = true
  const step = lens.querySelector('.lenstep'); const len = +f.minutes.value; if (![...pills.children].some((b) => +b.value === len)) step.hidden = false
  step.querySelector('input').value = len
  for (const b of pills.children) b.setAttribute('aria-pressed', String(b.value ? +b.value === len && step.hidden : !step.hidden))
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.lens .pick button, [data-len]'), step = b && add()?.contains(b) && add().querySelector('.lenstep')
  if (!step) return
  add().querySelector('.lenhalf').hidden = true
  if (b.dataset.len) return lengthen(+add().querySelector('form').elements.minutes.value + +b.dataset.len)
  step.hidden = !!b.value; if (b.value) lengthen(+b.value); else tell()
})
// What was folded away opens behind the button that stays at the bottom, so it is brought into sight.
document.addEventListener('click', (e) => { const more = e.target.closest?.('.addbox .morebox > summary')?.parentElement; if (more) setTimeout(() => { if (!more.open) return; const grown = new ResizeObserver(() => add().scrollTo({ top: add().scrollHeight, behavior: 'instant' })); grown.observe(more); setTimeout(() => grown.disconnect(), 500) }) })
/** Whole half hours, from one of them to the longest there is. */
function lengthen(n) {
  const s = add().querySelector('[name=minutes]'), to = Math.max(30, Math.min(Math.max(...[...s.options].map((o) => +o.value)), Math.round(n / 30) * 30))
  if (![...s.options].some((o) => +o.value === to)) s.add(new Option(to, to)); s.value = String(to); tell()
}
for (const k of ['input', 'change']) document.addEventListener(k, (e) => { if (e.target.closest?.('.addbox')) tell() })
// After a refusal the panel stays, with the server's line on top. It says again what is chosen. The courts are drawn anew, because another page can have others.
document.addEventListener('swapped', () => { for (const n of all('.addbox .ctiles')) n.remove(); if (add()?.matches(':popover-open')) { priced = ''; tell() } })
// A press outside an open panel closes it and does nothing else. Pressing another booking still shows that one.
let shut = false
const panel = () => document.querySelector('[data-keep]') && document.querySelector('.pop:popover-open, .cfil:popover-open')
document.addEventListener('pointerdown', (e) => {
  const p = panel()
  shut = !!p && !e.target.closest?.('.pop, .cfil, .pickcourts, #cbar, .ctop, .toasts') && !(p === peek && e.target.closest?.('a.bk')) && !root.matches('.commenting')
  if (shut) { e.stopImmediatePropagation(); setTimeout(() => { if (p.matches(':popover-open')) p.hidePopover() }) }
}, true)
let pulled = false
document.addEventListener('click', (e) => {
  if (shut) { shut = false; e.preventDefault(); e.stopPropagation(); return }
  if (pulled) { pulled = false; e.preventDefault(); e.stopPropagation(); return }
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  // Courts can be chosen quickly one after the other: each press counts at once, before the page has answered.
  const chip = e.target.closest?.('.cfil a')
  if (chip) {
    const box = chip.closest('.cfil'), press = [...box.querySelectorAll('a[data-ids]')], ids = (n) => n.dataset.ids.split(' '), on = (n) => n.hasAttribute('aria-current')
    const some = new Set(press.filter((n) => on(n) && ids(n).length === 1).flatMap(ids)), was = chip.dataset.ids && on(chip)
    if (!chip.dataset.ids) some.clear(); else for (const n of ids(chip)) was ? some.delete(n) : some.add(n)
    for (const n of press) n.toggleAttribute('aria-current', ids(n).every((k) => some.has(k)))
    box.querySelector('[data-all-courts]').toggleAttribute('aria-current', !some.size)
    box.querySelectorAll('[aria-current=""]').forEach((n) => n.setAttribute('aria-current', 'true'))
    // Another day or view pressed right after keeps the choice too.
    for (const n of [chip, ...document.querySelectorAll('#calendar .chead a[data-soft]')]) { const u = new URL(n.href); if (some.size) u.searchParams.set('courts', [...some].join(',')); else u.searchParams.delete('courts'); n.href = u.search }
    return
  }
  const a = e.target.closest?.('a[data-add], a.bk, a[data-peek]')
  // The + of the phone's bar is on pages without the form too, and leads to it from there.
  if (!a || (a.dataset.add !== undefined && !add())) return
  e.preventDefault()
  a.closest('[popover]')?.hidePopover()
  if (a.dataset.add === undefined) open(a)
  else { const { c, d, m, n, repeat, ask, block, coach, v } = a.dataset; book({ c, d, m, coach, v, minutes: +n || 60, weekly: repeat !== undefined, ask: ask !== undefined, block: block !== undefined }) }
}, true)
/** Came here to add a booking: the form is the same small panel, and the address goes back to the plain day. */
function tidy() {
  const box = add()
  all('.adder, .court-pop').forEach((n) => grows.observe(n))
  if (!box || box.dataset.open === undefined) return
  delete box.dataset.open; box.className = 'pop adder'; box.popover = 'auto'; tell(); start(box)
  const u = new URL(location); for (const k of ['court', 'time', 'minutes', 'add', 'close', 'weekly', 'for']) u.searchParams.delete(k)
  u.hash = ''; history.replaceState(null, '', u)
}
tidy()

// ---- Pulling, with a mouse or a finger: across free times to book, or a booking to another place ----
let drag = null
const cellAt = (x, y) => document.elementsFromPoint(x, y).find((n) => n.matches('a.cell[data-m]'))
const rowOf = (n) => parseInt(n.style.gridRowStart), colOf = (n) => parseInt(n.style.gridColumnStart)
function grab(target, x, y, touch) {
  const bk = target.closest?.('.bk[data-move]'), cell = bk ? null : target.closest?.('a.cell[data-m]')
  if (!bk && !cell) return null
  const box = bk?.getBoundingClientRect(), rows = bk && bk.dataset.move / 30
  // In the week a booking is one line of its day. It keeps its time and court, and goes to another day.
  if (bk && !bk.closest('.grid')) return { bk, x, y, list: true }
  // With a mouse its upper and lower edge are pulled to change how long it is.
  const end = bk && !touch && box.height > 22 ? (box.bottom - y < 8 ? 'b' : y - box.top < 6 ? 'a' : undefined) : undefined
  return { bk, cell, x, y, end, grab: bk ? Math.max(0, Math.min(rows - 1, Math.floor(((y - box.top) / box.height) * rows))) : 0 }
}
function stop() { cancelAnimationFrame(drag?.tick); drag?.ghost?.remove(); drag?.chip?.remove(); drag?.day?.classList.remove('aim'); drag?.bk?.classList.remove('going'); drag = null; root.classList.remove('dragging') }
/** How many courts a booking reaches across. */
const wideOf = (n) => parseInt(n.style.gridColumnEnd.replace('span', '')) || 1
/** The courts between two columns. A big court whose parts are all among them is booked whole; the others stand beside it. */
function between(grid, a, b) {
  const lo = Math.min(a, b), hi = Math.max(a, b), out = [], heads = [...grid.querySelectorAll('[data-col]')].map((n) => ({ id: n.dataset.col, name: n.dataset.name, at: colOf(n), n: 1 })), big = [...grid.querySelectorAll('[data-whole]')].map((n) => ({ id: n.dataset.whole, name: n.dataset.name, at: +n.dataset.at, n: +n.dataset.n }))
  for (const k of [...big.sort((p, q) => q.n - p.n), ...heads]) if (k.at >= lo && k.at + k.n - 1 <= hi && !out.some((o) => k.at < o.at + o.n && o.at < k.at + k.n)) out.push(k)
  return { at: lo, n: hi - lo + 1, courts: out.sort((p, q) => p.at - q.at) }
}
const minutes = (grid, row) => +grid.dataset.first + (row - grid.dataset.top) * 30, hour = { hour: 'numeric', minute: '2-digit' }
/** The outline that follows the pointer, and says from when to when. */
function lift() {
  if (drag.list) { root.classList.add('dragging'); light(null); drag.bk.classList.add('going'); drag.ghost = float(); return }
  const grid = (drag.bk ?? drag.cell).closest('.grid')
  drag.grid = grid; drag.ghost = grid.appendChild(Object.assign(document.createElement('div'), { className: 'bk ghost' })); root.classList.add('dragging'); light(null)
  if (drag.bk) { drag.bk.classList.add('going'); drag.ghost.style.setProperty('--c', drag.bk.style.getPropertyValue('--c')) }
}
/** What is carried to another day, under the pointer. */
function float() { const chip = drag.bk.cloneNode(true); chip.className = 'bk ghost chip'; for (const k of ['id', 'data-b', 'data-move', 'href']) chip.removeAttribute(k); chip.style.gridArea = ''; chip.style.inlineSize = `${Math.min(200, drag.bk.offsetWidth)}px`; return document.body.appendChild(chip) }
/** Days that can be dropped on: those of the week, and the row of days above one day. */
const dayAt = (x, y) => document.elementsFromPoint(x, y).map((n) => n.closest('[data-drop]')).find(Boolean)
function follow(x, y) {
  if (drag.bk && !drag.end) {
    const day = dayAt(x, y), chip = drag.list ? drag.ghost : day ? (drag.chip ??= float()) : undefined
    if (day !== drag.day) { drag.day?.classList.remove('aim'); drag.day = day; day?.classList.add('aim') }
    if (chip) { chip.style.left = `${x}px`; chip.style.top = `${y}px` } else if (drag.chip) { drag.chip.remove(); drag.chip = undefined }
    if (drag.ghost !== chip) drag.ghost.hidden = !!day
    if (day || drag.list) return
  }
  const { bk, cell, grid, ghost } = drag, over = cellAt(x, y)
  if (!over) return
  const col = colOf(over), wide = !bk && col !== colOf(cell) && cell.dataset.c ? between(grid, col, colOf(cell)) : undefined
  const say = (row, n) => { const m = minutes(grid, row), small = Object.assign(document.createElement('span'), { className: 'num', textContent: `${spoken(over.dataset.d, m, hour)} – ${spoken(over.dataset.d, m + n, hour)}` }), b = document.createElement('b'); b.textContent = bk?.querySelector('b').textContent ?? wide?.courts.map((k) => k.name).join(' + '); ghost.replaceChildren(...(bk || wide ? [b] : []), small) }
  if (drag.end) {
    const top = rowOf(bk), low = top + Math.ceil(bk.dataset.move / 30), row = rowOf(over), a = drag.end === 'a' ? Math.min(row, low - 1) : top, b = drag.end === 'b' ? Math.max(row + 1, top + 1) : low
    drag.over = bk; drag.stays = true; drag.row = a; drag.long = (b - a) * 30
    ghost.style.gridArea = `${a}/${colOf(bk)}/span ${b - a}/span ${wideOf(bk)}`; say(a, drag.long)
  } else if (bk) {
    // A booking stays with its venue: the price and the customer belong there.
    if (over.dataset.v !== undefined && over.dataset.v !== bk.dataset.v) return
    const row = Math.max(+grid.dataset.top, rowOf(over) - drag.grab)
    if (over === drag.over && row === drag.row) return
    drag.over = over; drag.row = row
    // Over its own courts a booking of a big court stays as wide as it is.
    const at = colOf(bk), wide = wideOf(bk), stays = col >= at && col < at + wide; drag.stays = stays
    ghost.style.gridArea = `${row}/${stays ? at : col}/span ${Math.ceil(bk.dataset.move / 30)}/span ${stays ? wide : 1}`; say(row, +bk.dataset.move)
  } else {
    // Several courts for one customer: on the same day, at the same venue.
    if (col !== colOf(cell) && (!wide || over.dataset.d !== cell.dataset.d || over.dataset.v !== cell.dataset.v)) return
    const a = Math.min(rowOf(over), rowOf(cell)), n = Math.abs(rowOf(over) - rowOf(cell)) + 1
    if (a === drag.a && n === drag.n && wide?.at === drag.wide?.at && wide?.n === drag.wide?.n) return
    drag.a = a; drag.n = n; drag.wide = wide
    ghost.style.gridArea = wide ? `${a}/${wide.at}/span ${n}/span ${wide.n}` : `${a}/${colOf(cell)}/span ${n}`; say(a, n * 30)
  }
}
function drop(x, y) {
  const d = drag, { grid } = d
  stop(); from = { x, y }
  // Shown after the browser has finished with this press, which would close it again.
  setTimeout(() => {
    if (d.cell) { if (d.n) book({ c: d.wide?.courts[0].id ?? d.cell.dataset.c, also: d.wide?.courts.slice(1).map((k) => k.id), d: d.cell.dataset.d, m: minutes(grid, d.a), minutes: d.n * 30 }); return }
    if (!d.day && (!d.over || d.list)) return
    const long = +d.bk.dataset.move, len = d.long ?? long, was = d.list ? +d.bk.dataset.m : minutes(grid, rowOf(d.bk)), m = d.day ? was : minutes(grid, d.row), c = d.day || d.stays ? d.bk.dataset.c : d.over.dataset.c ?? d.bk.dataset.c, day = d.day?.dataset.drop ?? d.over.dataset.d
    if (m === was && len === long && c === d.bk.dataset.c && day === d.bk.dataset.d) return
    const box = document.getElementById('mv'), form = box.querySelector('form'), f = form.elements, court = (id) => add().querySelector(`[name=court] option[value="${id}"]`)?.text ?? ''
    const say = (dd, min, id, n) => `${spoken(dd, min, { weekday: 'short', day: 'numeric', month: 'short', ...hour })} – ${spoken(dd, min + n, hour)}, ${court(id)}`
    form.setAttribute('action', d.bk.getAttribute('href'))
    f.date.value = day; f.time.value = clock(m); f.court.value = c; f.minutes.value = len
    box.querySelector('[data-from]').textContent = say(d.bk.dataset.d, was, d.bk.dataset.c, long); box.querySelector('[data-to]').textContent = say(day, m, c, len)
    cost2(box, `${d.bk.getAttribute('href').split('?')[0]}/price?${new URLSearchParams({ court: c, date: day, time: clock(m), minutes: len })}`)
    show(box)
  })
}
/** Another length or another sport has another price. The question says so before anything is saved. */
async function cost2(box, url) {
  const out = box.querySelector('[data-price]'); out.textContent = out.dataset.same; out.dataset.of = url
  try {
    const p = await (await fetch(url)).json(); if (out.dataset.of !== url) return
    if (!p.was) { if (p.usual_raw !== p.raw) out.textContent = `${out.dataset.same} ${out.dataset.usual} ${p.usual}`; return }
    const [s, b] = ['s', 'b'].map((n) => document.createElement(n)); s.textContent = p.was; b.textContent = p.now; out.replaceChildren(`${out.dataset.label}: `, s, ' ', b)
  } catch { /* The answer after saving says what it is. */ }
}
document.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && !e.button) drag = grab(e.target, e.clientX, e.clientY) })
document.addEventListener('pointermove', (e) => {
  if (!drag || drag.touch) return
  if (!drag.ghost) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return; lift() }
  follow(e.clientX, e.clientY)
})
document.addEventListener('pointerup', (e) => {
  if (drag?.touch) return
  if (!drag?.ghost) { drag = null; return }
  // The press that ends a pull is not a press on what lies under it.
  pulled = true; setTimeout(() => { pulled = false })
  drop(e.clientX, e.clientY)
})
document.addEventListener('pointercancel', () => { if (!drag?.touch) stop() })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) stop() })

// A finger that moves at once scrolls, as everywhere. One that rests a moment picks up what is under it.
let hold = null
const letGo = () => { clearTimeout(hold?.timer); hold = null }
const quit = () => { letGo(); if (drag?.touch) stop() }
document.addEventListener('touchstart', (e) => {
  if (e.touches.length > 1) return quit()
  const { clientX: x, clientY: y } = e.touches[0], what = shut || root.matches('.commenting') ? null : grab(e.target, x, y, true)
  if (!what) return
  letGo()
  hold = { ...what, touch: true, timer: setTimeout(() => {
    const was = hold; hold = null
    // The page may have been brought up to date in the meantime.
    if (!(was.bk ?? was.cell).isConnected) return
    drag = { ...was, at: { x, y } }; lift(); follow(x, y); navigator.vibrate?.(12); drag.tick = requestAnimationFrame(edge)
  }, 350) }
}, { passive: true })
// Safari only lets a drag hold the page still when this listener is there from the start.
document.addEventListener('touchmove', (e) => {
  const { clientX: x, clientY: y } = e.touches[0]
  if (hold && Math.hypot(x - hold.x, y - hold.y) > 9) letGo()
  if (!drag?.touch) return
  if (e.cancelable) e.preventDefault()
  drag.at = { x, y }; drag.moved ||= Math.hypot(x - drag.x, y - drag.y) > 9
  if (drag.moved) follow(x, y)
}, { passive: false })
document.addEventListener('touchend', (e) => {
  letGo()
  if (!drag?.touch) return
  if (e.cancelable) e.preventDefault()
  const { moved, bk, cell, at } = drag
  if (moved) return drop(at.x, at.y)
  // A slow tap is still a tap.
  stop(); from = at; setTimeout(() => (bk ? open(bk) : book({ c: cell.dataset.c, d: cell.dataset.d, m: cell.dataset.m })))
}, { passive: false })
document.addEventListener('touchcancel', quit)
// Phones open a menu for a link that is held.
document.addEventListener('contextmenu', (e) => { if (hold || drag?.touch) e.preventDefault() })
/** Near an edge the page, or the calendar inside it, moves along under the finger. */
function edge() {
  if (!drag?.touch) return
  if (drag.list) { const { x, y } = drag.at, by = y < 130 ? -9 : y > innerHeight - 130 ? 9 : 0; if (drag.moved && by) { scrollBy({ top: by, behavior: 'instant' }); follow(x, y) } drag.tick = requestAnimationFrame(edge); return }
  const { x, y } = drag.at, board = drag.grid.parentElement, r = board.getBoundingClientRect(), rtl = root.dir === 'rtl', times = drag.grid.querySelector('.corner').offsetWidth
  const push = (at, low, high) => (at < low ? -Math.min(1, (low - at) / 50) : at > high ? Math.min(1, (at - high) / 50) : 0) * 11
  const down = drag.moved ? push(y, 130, innerHeight - 130) : 0, side = drag.moved && drag.bk ? push(x, Math.max(0, r.left) + 34 + (rtl ? 0 : times), Math.min(innerWidth, r.right) - 34 - (rtl ? times : 0)) : 0
  // On a phone many courts scroll in a box of their own. When that is at its end, the page goes on.
  const was = board.scrollTop; if (down) board.scrollTop += Math.sign(down) * Math.ceil(Math.abs(down))
  if (down && board.scrollTop === was) scrollBy({ top: down, behavior: 'instant' })
  if (side) board.scrollLeft += side
  if (down || side) follow(x, y)
  drag.tick = requestAnimationFrame(edge)
}
