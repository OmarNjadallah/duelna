// The comment mode of the dev environment. Press a part of the page, speak or write, save. A numbered pin stays there.
const bar = document.getElementById('cbar'), words = JSON.parse(bar.dataset.words), start = bar.querySelector('[data-comment]'), whole = bar.querySelector('[data-page]')
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e }
// Panels of the page lie above everything else, so what belongs to commenting is lifted above them too.
const layer = document.body.appendChild(el('div', 'cpins')), top = document.body.appendChild(el('div', 'ctop')), ring = top.appendChild(el('div', 'cring')), hint = top.appendChild(el('p', 'chint', words.hint))
top.popover = 'manual'; ring.hidden = hint.hidden = layer.hidden = true
const lift = () => { if (top.matches(':popover-open')) top.hidePopover(); if (on || box) top.showPopover() }
// On a phone the button makes room while somebody reads on, and comes back with a small move up or at the end of the page.
let last = scrollY
addEventListener('scroll', () => { if (box?.about) outline(box.about); const y = scrollY, end = innerHeight + y > document.documentElement.scrollHeight - 40; if (Math.abs(y - last) < 8 && !end) return; bar.classList.toggle('away', y > last && y > 60 && !end); last = y }, { passive: true })
// On a phone it never lies on a field of a form or on a button of the page: it moves up, or to the other side, or waits until the page is moved.
const written = (n, r) => { const words = document.createRange(); words.selectNodeContents(n); return [...words.getClientRects()].some((w) => w.left < r.right && w.right > r.left && w.top < r.bottom && w.bottom > r.top) }
const covers = (text) => { const r = bar.getBoundingClientRect(), xs = [r.left + 3, (r.left + r.right) / 2, r.right - 3], ys = [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3]; return xs.some((x) => ys.some((y) => document.elementsFromPoint(x, y).some((n) => !bar.contains(n) && ((text && n.matches('main :is(p, h1, h2, h3, small)') && written(n, r)) || n.closest('main form')?.contains(n.closest('a, button, input, select, textarea, label, summary')) || n.closest('main :is(.btn, summary):not(.booking *), nav.tabs'))))) }
function dodge() {
  bar.style.translate = bar.style.visibility = ''
  if (on || !matchMedia('(max-width: 719px)').matches || document.querySelector('.pop:popover-open') || !bar.offsetWidth || bar.offsetWidth >= innerWidth - 2) return
  const side = (innerWidth - bar.offsetWidth - 32) * (document.dir === 'rtl' ? -1 : 1)
  if (!covers()) return
  // Once it has to move, it first looks for a place without words under it.
  for (const text of [true, false]) for (const [x, y] of [[side, 0], [0, -60], [side, -60], [0, -120], [side, -120]]) { bar.style.translate = `${x}px ${y}px`; if (!covers(text)) return }
  // For whoever tries the site it is the way back to their steps, so it is never gone.
  if (bar.querySelector('p')) bar.style.translate = ''; else bar.style.visibility = 'hidden'
}
let settled = 0
const later = () => { clearTimeout(settled); settled = setTimeout(dodge, 180) }
for (const type of ['scroll', 'resize', 'load']) addEventListener(type, later, { passive: true })
for (const type of ['toggle', 'focusin', 'change', 'swapped']) document.addEventListener(type, later, true)
const ours = (n) => n instanceof Element && !!n.closest('#cbar, .cpins, .ctop, .toasts')
let on = false, box = null, list = []

// The nearest part that means something to a person, not the letter or line inside a drawing.
const part = (n) => n.closest('a, button, input, select, textarea, label, summary, h1, h2, h3, p, li, td, th, dt, dd, svg, img, canvas') ?? n
const nth = (n) => [...n.parentElement.children].filter((s) => s.tagName === n.tagName).indexOf(n) + 1
function path(n) {
  const steps = []
  for (; n && n !== document.body; n = n.parentElement) {
    if (n.id) { steps.unshift('#' + CSS.escape(n.id)); break }
    steps.unshift(`${CSS.escape(n.localName)}:nth-of-type(${nth(n)})`)
  }
  return steps.join(' > ') || 'body'
}
const label = (n) => (n.getAttribute('aria-label') || n.placeholder || (n.localName === 'select' ? n.selectedOptions[0]?.text : n.innerText) || n.closest('label')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90)
const find = (s) => { try { return s ? document.querySelector(s) : null } catch { return null } }

const typed = () => box?.querySelector('textarea')?.value.trim() && !box.dataset.done
function close() { hush?.(); box?.remove(); box = null; ring.hidden = true; if (on) hint.hidden = false; else lift() }
// The panels that were open when Comment was pressed. The press would close them, and they may be what the comment is about.
let panels = []
addEventListener('pointerdown', (e) => { if (!on && start.contains(e.target)) panels = [...document.querySelectorAll('[popover]:popover-open')].filter((p) => p.popover === 'auto').map((p) => [p, p.style.cssText]) }, true)
function hold(v) {
  for (const [p, css] of panels) {
    const open = p.matches(':popover-open')
    p.popover = v ? 'manual' : 'auto'
    // It comes back as it was, with what was typed in it, also when commenting ends.
    if (p.isConnected && (v || open)) { if (!p.matches(':popover-open')) p.showPopover(); p.addEventListener('toggle', () => setTimeout(() => { p.style.cssText = css }), { once: true }) }
  }
  if (!v) panels = []
}
function mode(v) {
  // The pins of earlier comments show only while commenting, so they never cover the page.
  on = v; close(); hint.hidden = whole.hidden = layer.hidden = !v; hold(v); if (v) pins()
  bar.popover = 'manual'; if (bar.matches(':popover-open')) bar.hidePopover(); if (v) bar.showPopover(); else bar.removeAttribute('popover')
  lift()
  document.documentElement.classList.toggle('commenting', v)
  bar.style.translate = bar.style.visibility = ''; later()
  start.setAttribute('aria-pressed', v); start.textContent = v ? words.stop : words.start
}
// An open panel of the page would lie above the button, so the button is lifted over it, and set down when the panel closes.
document.addEventListener('toggle', (e) => {
  if (on || !e.target.matches?.('.pop')) return
  if (e.newState === 'open') { if (bar.popover !== 'manual') bar.popover = 'manual'; if (bar.matches(':popover-open')) bar.hidePopover(); bar.showPopover() }
  else if (!document.querySelector('.pop:popover-open')) bar.removeAttribute('popover')
}, true)
function outline(n) {
  const r = n.getBoundingClientRect()
  // It stays inside the window, or the page would grow and slide away under it.
  const from = Math.max(0, r.left - 4), to = Math.min(document.documentElement.clientWidth, r.right + 4)
  Object.assign(ring.style, { left: from + scrollX + 'px', top: r.top + scrollY - 4 + 'px', width: Math.max(0, to - from) + 'px', height: r.height + 8 + 'px' }); ring.hidden = false
}
function open(x, y) {
  hush?.(); box?.remove(); box = top.appendChild(el('div', 'cbox')); box.setAttribute('role', 'dialog'); hint.hidden = true; lift()
  return () => {
    const w = box.offsetWidth, h = box.offsetHeight, room = y + 14 + h < scrollY + innerHeight - 8
    box.style.left = Math.max(8, Math.min(x - w / 2, document.documentElement.clientWidth - w - 8)) + 'px'
    box.style.top = Math.max(scrollY + 8, room ? y + 14 : y - h - 14) + 'px'
  }
}
const send = (to, data) => fetch(to, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams(data) }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
const button = (text, cls, act) => { const b = el('button', `btn sm ${cls}`, text); b.type = 'button'; b.addEventListener('click', act); return b }
/** Runs a save once at a time and says so when it did not work. */
const tryTo = (b, work) => async () => {
  if (b.dataset.busy) return
  b.dataset.busy = '1'
  try { await work() } catch { if (b.isConnected) { b.querySelector('.err')?.remove(); const p = el('p', 'flash err', words.fail); p.setAttribute('role', 'alert'); b.append(p) } }
  delete b.dataset.busy
}

// ---- Speaking in place of typing ----
const Ear = window.SpeechRecognition ?? window.webkitSpeechRecognition, voice = document.documentElement.lang === 'ar' ? 'ar-JO' : 'en-US'
let hush = null
const soon = (ms) => new Promise((done) => setTimeout(done, ms))
/** The browser's usual speech, not the one that stays on the computer: that one has to be fetched first, which often never ends, and it fails without a word. */
function speaker(mine, note) {
  const b = button(words.speak, 'quiet cmic', () => (hush ? hush() : begin())), say = el('p', 'small soft', ''), tell = (text, bad) => { say.textContent = text; say.classList.toggle('bad', !!bad) }
  say.setAttribute('role', 'status')
  // Over plain http, as on a phone at home, a page may not use the microphone. The phone's own keyboard can.
  if (!Ear || !isSecureContext) { tell(matchMedia('(pointer: coarse)').matches ? words.keys : words.no_talk); return { say } }
  const where = () => tell(words.far)
  where()
  const show = (v) => { b.textContent = v ? words.speak_end : words.speak; b.classList.toggle('live', v); b.setAttribute('aria-pressed', v) }
  function begin() {
    let over = false, ear = null, problem = ''
    const end = () => { over = true; hush = null; show(false); note.removeEventListener('input', typing); ear?.stop(); if (!problem) where() }
    // Typing takes over from talking.
    const typing = (e) => { if (e.isTrusted) end() }
    hush = end; show(true); note.addEventListener('input', typing)
    const turn = () => {
      const before = note.value.trim() ? note.value.trimEnd() + ' ' : '', mic = ear = new Ear()
      let heard = false
      // An iPhone that listens on and on never says what it heard, so there it listens sentence by sentence.
      mic.lang = voice; mic.interimResults = true; mic.continuous = !/iP(hone|ad|od)/.test(navigator.userAgent)
      // Some browsers have the button's inside but nothing behind it, and never answer.
      let awake = false; mic.onstart = () => { awake = true; tell(words.hear) }
      soon(8000).then(() => { if (!awake && !over && ear === mic) { problem = words.no_dict; tell(problem, true); end() } })
      mic.onresult = (e) => { if (over || !mine.isConnected) return; heard = true; note.value = before + [...e.results].map((r) => r[0].transcript.trim()).filter(Boolean).join(' '); note.scrollTop = note.scrollHeight }
      mic.onerror = (e) => {
        if (over || e.error === 'aborted' || (e.error === 'no-speech' && note.value.trim())) return
        problem = e.error === 'not-allowed' || e.error === 'audio-capture' ? words.no_mic : e.error === 'no-speech' ? words.no_sound : `${words.no_dict} (${e.error})`
        tell(problem, true)
      }
      // A browser stops listening after a pause. It goes on until the person presses Stop, or a whole turn stays silent.
      mic.onend = () => { if (over) return; if (heard && !problem) turn(); else end() }
      try { mic.start() } catch { problem = words.no_dict; tell(problem, true); end() }
    }
    tell(words.wait); turn()
  }
  return { b, say }
}

function write(n, e, old) {
  const r = n.getBoundingClientRect(), what = e.whole ? '' : label(n)
  // A press with the keyboard has no place of its own, so it means the middle.
  const px = e.clientX || r.left + r.width / 2, py = e.clientY || r.top + r.height / 2
  const at = (p, from, size) => (size ? Math.min(1, Math.max(0, (p - from) / size)) : 0.5)
  const place = open(px + scrollX, py + scrollY), mine = box
  if (!e.whole) { outline(n); mine.about = n }
  mine.append(el('p', 'small soft', e.whole ? words.page : `${words.about} ${what ? `«${what}»` : words.whole}`))
  const note = mine.appendChild(el('textarea')); note.rows = 4; note.maxLength = 2000; note.placeholder = words.ph; note.dir = 'auto'; note.setAttribute('aria-label', words.ph); if (old) note.value = old.note
  const data = { page: location.pathname, spot: e.whole ? '' : path(n), label: what, x: at(px, r.left, r.width), y: at(py, r.top, r.height), width: innerWidth }
  const save = tryTo(mine, async () => {
    hush?.()
    if (!note.value.trim()) return note.focus()
    if (old) { await send(`/comments/${old.id}`, { do: 'edit', note: note.value }); old.note = note.value.trim() } else list.push(await send('/comments', { ...data, note: note.value }))
    // Back to the page as it was. Staying in comment mode would leave every button dead.
    mine.dataset.done = '1'; mode(false); pins(); toast(words.saved)
  })
  note.addEventListener('keydown', (k) => { if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) save() })
  const row = mine.appendChild(el('div', 'row')); const mic = speaker(mine, note); row.append(button(words.save, '', save)); if (mic.b) row.append(mic.b); row.append(button(words.cancel, 'quiet', () => (old ? close() : mode(false)))); mine.append(mic.say)
  place(); note.focus({ preventScroll: true })
  // The keyboard of a phone covers half the page.
  if (matchMedia('(pointer: coarse)').matches) setTimeout(() => mine.isConnected && mine.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350)
}
function read(c, pin) {
  const r = pin.getBoundingClientRect(), place = open(r.left + r.width / 2 + scrollX, r.bottom + scrollY - 10), mine = box, n = find(c.spot)
  if (n) outline(n)
  if (c.tester) mine.append(el('p', 'small soft', c.tester))
  const text = mine.appendChild(el('p', '', c.note)); text.dir = 'auto'; text.style.whiteSpace = 'pre-wrap'
  if (c.done) { mine.append(el('p', 'small soft', words.fixed)); if (c.answer) { const a = mine.appendChild(el('p', 'flash', c.answer)); a.dir = 'auto' } }
  const act = tryTo(mine, async () => {
    await send(`/comments/${c.id}`, { do: c.done ? 'reopen' : 'delete' })
    if (c.done) c.done = false; else list = list.filter((o) => o !== c)
    close(); pins()
  })
  const row = mine.appendChild(el('div', 'row')); if (!c.done) row.append(button(words.edit, '', () => write(n ?? document.querySelector('main'), { clientX: r.left + r.width / 2, clientY: r.bottom - 10, whole: !n }, c)))
  row.append(button(c.done ? words.reopen : words.delete, 'quiet', act), button(words.close, 'quiet', close))
  place(); row.firstChild.focus({ preventScroll: true })
}
function pins() {
  const lost = document.querySelector('main') ?? document.body
  let stray = 0
  const taken = new Map()
  layer.replaceChildren(...list.map((c, i) => {
    const part = find(c.spot), panel = part?.closest('[popover]')?.id
    // Inside a panel that is closed, the pin waits on the button that opens it.
    const n = part?.getClientRects().length || !panel ? part : document.querySelector(`[popovertarget="${CSS.escape(panel)}"]`), seen = n?.getClientRects().length, r = (seen ? n : lost).getBoundingClientRect()
    const b = el('button', c.done ? 'cpin done' : 'cpin', String(i + 1)); b.type = 'button'; b.title = (c.tester ? `${c.tester}: ` : '') + c.note; b.classList.toggle('theirs', !!c.tester)
    // A part that is gone or folded away leaves its pin at the top of the page.
    // On something to press, the pin sits on its corner, or nobody could press it any more.
    const corner = n?.closest('a, button, input, select, textarea, label, summary') || r.height < 60, side = seen && corner ? (taken.get(n) ?? 0) : 0
    if (seen) taken.set(n, side + 1)
    const x = !seen ? r.left + 24 + 32 * stray++ : corner ? (document.dir === 'rtl' ? r.left + side * 20 : r.right - side * 20) : r.left + r.width * c.x, y = !seen ? r.top + 14 : corner ? r.top - 4 : r.top + r.height * c.y
    // A part scrolled out of sight sideways, as in the calendar on a phone, leaves its pin at the edge, so the page never gets wider.
    let from = 0, to = document.documentElement.clientWidth
    for (let p = seen && n.parentElement; p && p !== document.body; p = p.parentElement) if (p.scrollWidth > p.clientWidth && getComputedStyle(p).overflowX !== 'visible') { const q = p.getBoundingClientRect(); from = Math.max(from, q.left); to = Math.min(to, q.right) }
    b.style.left = Math.max(from + 16, Math.min(to - 16, x)) + scrollX + 'px'; b.style.top = y + scrollY + 'px'
    b.addEventListener('click', () => read(c, b))
    return b
  }))
}

start.addEventListener('click', () => (typed() ? nudge() : mode(!on)))
whole.addEventListener('click', () => (typed() ? nudge() : write(document.querySelector('main') ?? document.body, { clientX: innerWidth / 2, clientY: Math.min(160, innerHeight / 4), whole: true })))
/** What is already written is not thrown away by a stray press, and the box says so. */
function nudge() { box.querySelector('textarea').focus(); box.animate([{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'none' }], { duration: 180, iterations: 2 }) }
addEventListener('beforeunload', (e) => { if (typed()) e.preventDefault() })
document.addEventListener('pointermove', (e) => { if (on && !box && e.target instanceof Element) { if (ours(e.target)) ring.hidden = true; else outline(part(e.target)) } })
// While commenting, a press only picks a part. Links, buttons, lists and forms stay still.
for (const type of ['pointerdown', 'mousedown', 'touchstart', 'submit']) addEventListener(type, (e) => { if (on && !ours(e.target)) { e.stopImmediatePropagation(); if (type !== 'touchstart') e.preventDefault() } }, { capture: true, passive: false })
addEventListener('click', (e) => {
  if (!on || ours(e.target) || !(e.target instanceof Element)) return
  e.preventDefault(); e.stopImmediatePropagation()
  if (typed()) return nudge()
  write(part(e.target), e)
}, true)
addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (typed()) nudge(); else if (box) close(); else if (on) mode(false) } })
const redraw = () => { if (on && !layer.contains(document.activeElement)) pins() }
addEventListener('resize', redraw)
let wait = 0
addEventListener('scroll', (e) => { if (e.target !== document && !wait) wait = requestAnimationFrame(() => { wait = 0; redraw() }) }, { capture: true, passive: true })
document.addEventListener('toggle', redraw, true)
// Another page came in place of this one, with comments of its own.
let page = location.pathname
document.addEventListener('swapped', () => { if (page === location.pathname) return redraw(); page = location.pathname; list = []; redraw(); load() })
new ResizeObserver(redraw).observe(document.body)
const load = () => { const of = location.pathname; return fetch('/comments.json?page=' + encodeURIComponent(of)).then((r) => r.json()).then((d) => { if (of === location.pathname) { list = d.comments; pins() } }).catch(() => { /* The page works without the pins. */ }) }
load()
