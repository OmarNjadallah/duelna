// Everything works without this file. It only saves a tap.
document.addEventListener('change', (e) => {
  const form = e.target.closest('form[data-auto]')
  if (form) form.requestSubmit()
  const kind = e.target.closest('input[name=kind]')
  if (kind) document.querySelectorAll('[data-kind]').forEach((el) => { el.hidden = el.dataset.kind !== kind.value })
})
const kinds = () => document.querySelectorAll('input[name=kind]:checked').forEach((k) => k.dispatchEvent(new Event('change', { bubbles: true })))
kinds(); document.addEventListener('swapped', kinds)
// A price of 0 lets customers play for nothing, so that is asked before it is saved. The tick in <noscript> is a real element on a page put in without loading, so only the hidden yes counts.
addEventListener('submit', (e) => {
  const f = e.target, by = e.submitter, zero = (i) => i.value.trim() !== '' && Number(i.value.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace('٫', '.')) === 0 && !(i.dataset.price !== undefined && i.value === i.defaultValue)
  const typed = () => [...f.querySelectorAll('prices' in f.dataset ? '[data-price]' : 'input[inputmode=decimal]:enabled')].find(zero)
  if (!f.dataset.free || f.querySelector('[name=free][type=hidden]') || !typed()) return
  e.preventDefault(); e.stopImmediatePropagation()
  const [ask, text, no, yes] = JSON.parse(f.dataset.free), make = (tag, words, cls = '') => Object.assign(document.createElement(tag), { textContent: words, className: cls }), box = make('dialog', '', 'leaving'), row = make('div', '', 'row'), h = make('h2', ask), keep = make('button', no, 'btn'), free = make('button', yes, 'btn quiet')
  h.id = 'free-h'; box.setAttribute('aria-labelledby', h.id); row.append(keep, free); box.append(h, make('p', text), row); document.body.append(box); box.showModal(); keep.focus()
  keep.onclick = () => box.close(); free.onclick = () => box.close('free')
  box.onclose = () => { const go = box.returnValue === 'free'; box.remove(); if (!go) { const i = typed(), step = i?.closest('.gstep'); if (step) f.querySelector(`.gway [data-goto="${step.dataset.n}"]`).click(); return i?.focus() } const ok = Object.assign(document.createElement('input'), { type: 'hidden', name: 'free', value: '1' }); f.append(ok); f.requestSubmit(by); ok.remove() }
}, true)
document.addEventListener('submit', (e) => {
  // Stops a double tap from sending the same form twice.
  if (e.target.dataset.sent) return e.preventDefault()
  if (e.target.method === 'post') e.target.dataset.sent = '1'
})
// A code goes off by itself with its last digit, so nobody looks for the button. Correcting a digit in the middle does the same.
document.addEventListener('input', (e) => {
  const i = e.target, n = Number(i.dataset?.full), f = i.form
  if (!n || !new RegExp(`^[0-9٠-٩]{${n}}$`).test(i.value.trim()) || !f.checkValidity() || f.dataset.sent) return
  f.requestSubmit(f.querySelector('button.btn:not([name], [type=button])') ?? undefined)
})
addEventListener('pageshow', () => document.querySelectorAll('form').forEach((f) => delete f.dataset.sent))

// The switch between somebody's roles opens right under its button.
addEventListener('beforetoggle', (e) => { if (!e.target.matches?.('.pop.drop') || e.newState !== 'open') return; const r = document.querySelector(e.target.id === 'roles' ? '.rolesw' : `[data-drop][popovertarget="${e.target.id}"]`)?.getBoundingClientRect(); if (r) { e.target.style.setProperty('--drop', `${Math.round(r.bottom + 6)}px`); e.target.style.setProperty('--dropx', `${Math.max(12, Math.round(document.dir === 'rtl' ? r.left : document.documentElement.clientWidth - r.right))}px`) } }, true)

// ---- Staying on the page ----
// A press saves, the parts that changed are changed in place, and a note says what happened. Without this file the page simply loads again.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const read = (html) => new DOMParser().parseFromString(html, 'text/html')
const notes = document.createElement('div')
notes.className = 'toasts'; notes.setAttribute('role', 'status'); notes.popover = 'manual'; document.body.append(notes)
/** A note of the page: its words, or all of it where it has buttons. */
const noteOf = (n) => n.matches('.tells') ? document.importNode(n, true) : n.textContent
function toast(text, bad, gone, form) {
  const pop = [...document.querySelectorAll('.pop:popover-open')].at(-1)
  document.querySelectorAll('.flash.inform').forEach((p) => p.remove())
  // What went wrong with a form in an open panel stands in the form, above its button: over it, it would hide the button.
  const go = bad && form && pop?.contains(form) && [...form.querySelectorAll('button:not([type=button])')].findLast((b) => b.getClientRects().length)
  if (go) {
    const p = document.createElement('p'); p.className = 'flash err inform'; p.setAttribute('role', 'alert'); p.textContent = text
    let at = go; while (at.parentElement !== form && at.parentElement.matches('.row, .savebar')) at = at.parentElement
    at.before(p); go.scrollIntoView({ block: 'nearest' }); if (notes.matches(':popover-open')) notes.hidePopover()
    return
  }
  // Inside the open panel, so that a press on the note doesn't close it.
  ;(pop ?? document.body).append(notes)
  // A note with something to press on it comes whole, and stays longer.
  const told = text instanceof Element ? text : null, p = told ?? document.createElement('p'); if (!told) { p.className = bad ? 'flash err' : gone ? 'flash gone' : 'flash'; p.textContent = text }
  p.addEventListener('click', (e) => { if (e.target.closest('a, button')) return; p.remove(); notes.hidePopover() })
  notes.replaceChildren(p)
  // Shown last, so it lies on top of an open panel.
  if (notes.matches(':popover-open')) notes.hidePopover()
  notes.showPopover()
  if (!bad) setTimeout(() => { if (p.isConnected) { p.remove(); notes.hidePopover() } }, told ? 30_000 : 4500)
}
try { const left = JSON.parse(sessionStorage.getItem('toast')); sessionStorage.removeItem('toast'); if (left) toast(left[3] ? read(left[3]).body.firstElementChild : left[0], left[1], left[2]) } catch { /* Nothing was left. */ }
{ const done = document.querySelector('main > .flash:not(.err)'); if (done) { done.remove(); toast(noteOf(done), false, done.classList.contains('gone')) } }

/** Sets up a part of a page: now, and again whenever another page brings one. `signal` ends what was put on the document once the part is gone. */
const parts = []
function each(sel, start) { const p = { sel, start, on: new Map() }; parts.push(p); arrive(p) }
function arrive({ sel, start, on }) {
  for (const [el, ends] of on) if (!el.isConnected) { on.delete(el); ends.abort() }
  for (const el of document.querySelectorAll(sel)) if (!on.has(el)) { const ends = new AbortController(); on.set(el, ends); start(el, ends.signal) }
}
// Every form says whose page it is on, so a tab left open does nothing in the name of who signed in later.
document.addEventListener('formdata', (e) => { if (e.target.getAttribute('method')?.toLowerCase() === 'post') e.formData.set('page_of', document.body.dataset.account ?? '') })
/** What was typed and chosen in a form that was refused. It is put back as it was, whatever the new page suggests.
 *  A code that was wrong is not: the next one starts in an empty field. */
function hold(form) {
  const was = [...form.elements].filter((f) => f.name && f.type !== 'hidden' && f.type !== 'file' && f.localName !== 'button').map((f) => ({ f, value: f.value, checked: f.checked, own: f.dataset.own }))
  return () => { for (const { f, value, checked, own } of was) { if (!f.isConnected) continue; if (f.dataset.full) { f.value = ''; f.focus(); continue } if (own) f.dataset.own = own; if (f.type === 'checkbox' || f.type === 'radio') f.checked = checked; else if (f.localName !== 'select' || [...f.options].some((o) => o.value === value && !o.disabled)) f.value = value } }
}
let looking = false
/** Fades out what is gone, so the eye can follow. Not while somebody only looks at something else. */
function leave(n) {
  if (calm || looking || n.nodeType !== 1 || !n.matches('li, .bk') || !n.getClientRects().length) return n.remove()
  n.leaving = true; n.removeAttribute('id'); n.inert = true
  const h = n.offsetHeight, s = getComputedStyle(n)
  n.style.overflow = 'hidden'
  const end = n.matches('.bk') ? { opacity: 0, transform: 'scale(.9)' } : { opacity: 0, height: 0, paddingBlock: 0 }
  n.animate([n.matches('.bk') ? { opacity: 1 } : { opacity: 1, height: `${h}px`, paddingBlock: s.paddingBlock }, end], { duration: 260, easing: 'ease' }).onfinish = () => n.remove()
}
const usual = (list) => Math.max(0, [...list.options].findIndex((o) => o.defaultSelected))
/** Makes one part of the page look like the new one, and keeps what the person opened, typed or scrolled. */
function morph(old, now) {
  // Something drawn by a script, such as a map, has nothing to compare with.
  if (old.nodeType === 1 && old.hasAttribute('data-still')) return
  if (old.nodeType !== 1) { if (old.data !== now.data) old.data = now.data; return }
  const field = old.matches('input, textarea, select'), typed = field && (old.type === 'checkbox' || old.type === 'radio' ? old.checked !== old.defaultChecked : old.localName === 'select' ? old.selectedIndex !== usual(old) : old.value !== old.defaultValue)
  const ours = (name) => (name === 'open' && old.localName === 'details') || (name === 'hidden' && old.classList.contains('js')) || name === 'data-seen' || name === 'data-at' || name === 'data-sent'
  for (const a of [...old.attributes]) if (!now.hasAttribute(a.name) && !ours(a.name)) old.removeAttribute(a.name)
  for (const a of now.attributes) if (old.getAttribute(a.name) !== a.value && !ours(a.name)) old.setAttribute(a.name, a.value)
  const chose = typed && old.localName === 'select' ? old.value : undefined
  morphKids(old, now)
  // The new page may suggest another choice. The one somebody made stays while it can be chosen.
  if (chose !== undefined && [...old.options].some((o) => o.value === chose)) old.value = chose
  if (field && !typed) {
    if (old.type === 'checkbox' || old.type === 'radio') old.checked = now.defaultChecked
    else if (old.localName === 'select') old.selectedIndex = usual(now)
    else if (old.value !== now.defaultValue) old.value = now.defaultValue
  }
}
/** Read as it is written: in a form with a field called id, `form.id` is that field. */
const idOf = (n) => n.nodeType === 1 && n.getAttribute('id')
function morphKids(old, now) {
  // What a script puts into a form, such as the button of pick.js or the courts of calendar.js, is not part of any page the server sends. Taken for a part of it, it pushed out the fields and what was typed in them.
  const left = new Set([...old.childNodes].filter((n) => !n.leaving && n.localName !== 'pick-box' && !n.dataset?.drawn)), named = new Map([...left].filter(idOf).map((n) => [idOf(n), n]))
  let at = old.firstChild
  const next = () => { while (at && (at.leaving || !left.has(at))) at = at.nextSibling }
  for (const n of [...now.childNodes]) {
    next()
    const same = idOf(n) ? named.get(idOf(n)) : [...left].find((o) => !idOf(o) && o.nodeName === n.nodeName && (n.localName !== 'input' || o.name === n.name))
    if (same && left.has(same) && same.nodeName === n.nodeName) {
      if (same === at) at = at.nextSibling; else old.insertBefore(same, at)
      left.delete(same); morph(same, n)
    } else old.insertBefore(document.importNode(n, true), at)
  }
  for (const n of left) {
    // Of several folds only one is open. When that one is done and goes, the next one opens, as on a page that is loaded again.
    const next = n.localName === 'details' && n.open && n.id && [...now.children].find((d) => d.localName === 'details' && d.open && d.id && d.getAttribute('name') === n.getAttribute('name'))
    if (next) { n.removeAttribute('name'); document.getElementById(next.id).open = true }
    leave(n)
  }
}

// Parts with a life of their own are set up once, when a page loads. A page that brings a new one is loaded the usual way.
const ALIVE = ['[data-poll]', '[data-refresh]', '[data-win]', '[data-buzz]', '[data-push]', '[data-share]', '[data-sport]', '.atlas', '[data-duel]', '[data-count]']
let shown = location.pathname + location.search
const venueSide = (path) => /^\/manage(\/|$)/.test(path)
/** What a page is about, without the venue: the same for every venue and for all of them. */
const kind = (path) => { const [, , a, b, ...c] = path.split('/'); return !a ? 'desk' : ['home', 'customers', 'settings', 'prices', 'money', 'history', 'new', 'assistants'].includes(a) ? (b ? path : a) : !b ? 'desk' : b === 'setup' ? 'settings' : c.length ? path : b }
/** Another page or another venue. The venue tabs are the same ones and stay; what belongs to the page is new, so nothing typed or opened for one venue turns up at the next. */
function renew(main, fresh) {
  const bar = main.querySelector(':scope > .vbar'), next = fresh.querySelector(':scope > .vbar'), take = (list) => list.map((n) => document.importNode(n, true)), kids = [...fresh.childNodes], at = kids.indexOf(next)
  for (const a of [...main.attributes]) main.removeAttribute(a.name)
  for (const a of fresh.attributes) main.setAttribute(a.name, a.value)
  if (!bar || !next) { main.replaceChildren(...take(kids)); return }
  const strip = bar.querySelector(':scope > .vstrip')
  morph(strip, next.querySelector(':scope > .vstrip'))
  for (const n of [...bar.childNodes]) if (n !== strip) n.remove()
  bar.append(...take([...next.childNodes].filter((n) => !n.classList?.contains('vstrip'))))
  for (const n of [...main.childNodes]) if (n !== bar) n.remove()
  bar.before(...take(kids.slice(0, at))); bar.after(...take(kids.slice(at + 1)))
  // On a phone the open tab may lie outside the strip.
  if (strip.scrollWidth > strip.clientWidth) { const tab = strip.querySelector('.here, [aria-current]'), s = strip.getBoundingClientRect(), r = tab?.getBoundingClientRect(); if (r && (r.left < s.left || r.right > s.right)) tab.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }) }
}
/** Whether a page that was fetched comes from a newer version of the site than this one. */
const updated = (page) => (page.body.dataset.build ?? '') !== (document.body.dataset.build ?? '')
/** A file that a page brings along runs once per address, so each time gets its own. */
let runs = 0
/** Puts a loaded page in place of this one. Answers true, or the text of what went wrong. `whole` when it is another page and not a change on this one. */
function swap(page, url, form, whole) {
  const main = document.querySelector('main'), fresh = page.querySelector('main'), note = fresh?.querySelector(':scope > .flash'), bad = !!note?.classList.contains('err'), other = (page.body.dataset.account ?? '') !== (document.body.dataset.account ?? '')
  // A form in the strip above the page changes the strip too, and only <main> is replaced here.
  const outside = form && !form.closest('main')
  // Somebody else is signed in now. What was typed for the one before goes with their page.
  if (other) form?.reset()
  // The site was updated since this page was loaded. Its scripts don't fit the new page, so the page is loaded again, except where that would lose what was typed.
  const old = updated(page) && !unsaved()
  if (!main || !fresh || other || outside || old || ALIVE.some((s) => page.querySelector(s) && (whole || !document.querySelector(s)))) {
    if (note) sessionStorage.setItem('toast', JSON.stringify([note.textContent, bad, note.classList.contains('gone'), note.matches('.tells') && note.outerHTML]))
    location.assign(url)
    // Only the part after # differs, so the browser would stay where it is.
    if (new URL(url, location).pathname + new URL(url, location).search === location.pathname + location.search) location.reload()
    return !bad
  }
  note?.remove(); main.querySelector(':scope > .flash')?.remove()
  // What went wrong before has gone right now.
  if (form && !bad) for (const e of notes.querySelectorAll('.err')) e.remove()
  const files = whole ? [...fresh.querySelectorAll('script[src]')].map((f) => { f.remove(); return f.getAttribute('src') }) : []
  const back = bad && form?.isConnected && !whole ? hold(form) : undefined
  if (whole) renew(main, fresh); else morph(main, fresh)
  back?.()
  document.body.dataset.account = page.body.dataset.account ?? ''
  const top = document.querySelector('.top'), newTop = page.querySelector('.top')
  if (top && newTop) morph(top, newTop)
  document.title = page.title
  document.body.classList.toggle('ops', page.body.classList.contains('ops'))
  document.querySelectorAll('.js[hidden]').forEach((el) => { el.hidden = false })
  document.querySelectorAll('.flash.inform').forEach((p) => p.remove())
  if (!bad && form?.isConnected) { form.reset(); const box = form.closest('details.unfold'); if (box) box.open = false }
  if (note) toast(noteOf(note), bad, note.classList.contains('gone'), form)
  shown = location.pathname + location.search
  for (const f of files) import(`${f}?again=${++runs}`)
  parts.forEach(arrive)
  if (document.querySelector('[data-keep], [data-peek], .till')) import('/calendar.js')
  document.dispatchEvent(new Event('swapped'))
  // What moves when a page opens has no reason to move now: the person is still on it.
  if (whole) for (const a of main.getAnimations({ subtree: true })) if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish()
  return !bad
}
let turn = 0
/** A step of a booking folds, and the next one slides in under it. Everything else changes where it stands. */
const glide = async (from, change) => { if (from?.closest('[data-steps]') && !calm && document.startViewTransition) await document.startViewTransition(change).updateCallbackDone; else change() }

// ---- Typed and not saved ----
const touched = new Set()
// A press on plus or minus changes a field too.
for (const k of ['input', 'change', 'click']) document.addEventListener(k, (e) => { const f = e.isTrusted && (k === 'click' ? e.target.closest?.('button[type=button]')?.form : e.target.form); if (f && f.getAttribute('method') === 'post' && f.closest('main')) touched.add(f) })
document.addEventListener('submit', (e) => touched.delete(e.target))
const same = (f) => { const a = f.value.trim(), b = f.defaultValue.trim(); return a === b || (f.inputMode === 'decimal' && a !== '' && b !== '' && Number(a) === Number(b)) }
const differs = (f) => f.type === 'checkbox' || f.type === 'radio' ? f.checked !== f.defaultChecked : f.localName === 'select' ? f.selectedIndex !== usual(f) : f.type === 'hidden' ? f.dataset.was !== undefined && f.dataset.was !== f.value : f.localName !== 'button' && f.value !== undefined && f.defaultValue !== undefined && !same(f)
/** The form somebody is in the middle of. One in a panel that was closed is done with. */
const unsaved = () => { for (const f of touched) { if (!f.isConnected) touched.delete(f); else if (!f.closest('[popover]:not(:popover-open)') && [...f.elements].some(differs)) return f } }
addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault() })
// A browser fills in what was typed before the page was loaded again. That was left on purpose, so the page shows what is saved.
addEventListener('pageshow', (e) => { if (!e.persisted && document.body.classList.contains('ops')) for (const f of document.querySelectorAll('main form[method=post]')) if (!touched.has(f) && !f.closest('[data-still], .panel.adder') && [...f.elements].some(differs)) f.reset() })
/** What a field is called on the page. */
const called = (f) => { const l = f.type === 'radio' ? f.closest('fieldset')?.querySelector('legend') : f.labels?.[0], b = l?.querySelector('b') ?? l?.cloneNode(true); if (b && b !== l?.querySelector('b')) b.querySelectorAll('input, select, template, pick-box, textarea, small, button').forEach((n) => n.remove()); return (b?.textContent.trim() || f.getAttribute('aria-label') || '').replace(/[?؟]$/, '') }
/** The drawer or the box a form is in, by its name. */
const drawer = (f) => { const d = f.closest('details.srow'), p = f.closest('[popover]'); return ((p?.querySelector('h3') ?? d?.querySelector('.sname b, .cname') ?? f.closest('section')?.querySelector('h2, h3'))?.textContent ?? '').trim() }
const changed = (f) => [...new Set([...f.elements].filter(differs).filter((e) => e.type !== 'radio' || e.checked).map(called).filter(Boolean))]
// A closed drawer says that something in it waits to be saved, and the form offers to put it back. A form that adds
// something has nothing to go back to: there the button stood where the finger was going, and wiped what was typed.
const mark = () => {
  for (const d of document.querySelectorAll('main details.srow')) {
    const on = [...touched].some((f) => f.isConnected && d.contains(f) && !f.closest('[popover]:not(:popover-open)') && [...f.elements].some(differs)), was = d.querySelector(':scope > summary .unsaved')
    if (on && !was) d.querySelector(':scope > summary .sgo').before(Object.assign(document.createElement('span'), { className: 'unsaved', textContent: JSON.parse(document.body.dataset.leave)[4] })); else if (!on) was?.remove()
  }
  for (const f of document.querySelectorAll('main details.srow form[method=post]')) {
    const on = touched.has(f) && [...f.elements].some(differs), was = f.querySelector('.putback')
    if (on && !was && f.dataset.guide !== 'court' && !f.closest('.unfold, [data-new]')) { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn quiet putback', textContent: JSON.parse(document.body.dataset.leave)[5] }); b.onclick = () => { f.reset(); f.dispatchEvent(new Event('putback', { bubbles: true })); touched.delete(f); setTimeout(() => { f.querySelectorAll('input').forEach((i) => i.dispatchEvent(new Event('input', { bubbles: true }))); mark() }) }; const save = [...f.querySelectorAll('button.btn:not([type=button])')].at(-1); if (save?.parentElement.matches('.row, .gnav')) save.after(b); else if (save) { const row = document.createElement('div'); row.className = 'row saver'; save.before(row); row.append(save, b) } } else if (!on) was?.remove()
  }
}
let marking; for (const k of ['input', 'change', 'click', 'swapped', 'submit']) document.addEventListener(k, () => { cancelAnimationFrame(marking); marking = requestAnimationFrame(mark) })
/** Asks before typed things are lost, and says which. */
function mayLeave() {
  const f = unsaved()
  if (!f) return true
  const [title, text, stay, go] = JSON.parse(document.body.dataset.leave), box = document.createElement('dialog'), make = (tag, words, cls = '') => Object.assign(document.createElement(tag), { textContent: words, className: cls })
  const row = make('div', '', 'row'), no = make('button', stay, 'btn'), yes = make('button', go, 'btn quiet'), h = make('h2', title)
  box.className = 'leaving'; h.id = 'leaving'; box.setAttribute('aria-labelledby', h.id); row.append(no, yes); const at = drawer(f), what = changed(f).filter((w) => w !== at); box.append(h, make('p', text.replace('{a}', at && what.length ? `${at} (${what.join(document.dir === 'rtl' ? '، ' : ', ')})` : at || what.join(', '))), row); document.body.append(box); box.showModal(); no.focus()
  return new Promise((done) => { no.onclick = () => box.close(); yes.onclick = () => box.close('go'); box.onclose = () => { const go = box.returnValue === 'go'; box.remove(); if (go) touched.clear(); else { for (let d = f.closest('details'); d; d = d.parentElement.closest('details')) d.open = true; const first = [...f.elements].find((e) => differs(e) && e.getClientRects().length) ?? f; first.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' }); first.focus?.({ preventScroll: true }) } done(go) } })
}

// ---- From page to page ----
// Where somebody was on a page is kept with its place in the browser's history, for the way back.
let resting
const rest = () => { clearTimeout(resting); if (history.scrollRestoration === 'manual') history.replaceState({ ...history.state, y: Math.round(scrollY) }, '') }
addEventListener('scroll', () => { clearTimeout(resting); resting = setTimeout(rest, 120) }, { passive: true })
addEventListener('pagehide', () => { if (history.scrollRestoration === 'manual') { rest(); history.scrollRestoration = 'auto' } })
addEventListener('pageshow', (e) => { if (e.persisted && history.state?.y !== undefined) history.scrollRestoration = 'manual' })
const spoken = document.body.appendChild(Object.assign(document.createElement('p'), { className: 'sr' })); spoken.setAttribute('role', 'status')
/** The keyboard goes on from the page when what it was on is gone. */
const refocus = () => { if (document.activeElement && document.activeElement !== document.body) return; const m = document.querySelector('main'); m.tabIndex = -1; m.focus({ preventScroll: true }) }
/** Another day, another view, another venue or another page of the venue's side: only what differs changes, under a new address. */
async function visit(url, push = true, from, back) {
  const mine = ++turn, to = new URL(url, location), slow = setTimeout(() => document.documentElement.classList.add('loading'), 500)
  try {
    let r
    try { r = await fetch(to) } catch { if (mine === turn) toast(document.body.dataset.lost, true); return }
    const got = new URL(r.url), html = r.headers.get('content-type')?.includes('text/html') && r.ok ? await r.text() : ''
    if (mine !== turn) return true
    const page = html && read(html), was = new URL(shown, location), whole = got.pathname !== was.pathname || got.searchParams.get('venue') !== was.searchParams.get('venue'), root = document.documentElement, now = page?.documentElement
    // Something else than a page, a page of the other side, or one in another language or look: the browser does that itself.
    if (!page || now.lang !== root.lang || now.dataset.look !== root.dataset.look || (whole && !(venueSide(got.pathname) && venueSide(was.pathname) && page.body.classList.contains('ops')))) { touched.clear(); location.assign(to); return }
    got.hash = to.hash
    const y = scrollY, stay = kind(got.pathname) === kind(was.pathname) && !got.searchParams.has('before')
    if (push) { if (venueSide(was.pathname)) { history.scrollRestoration = 'manual'; rest() } history.pushState({ y }, '', got); step = undefined }
    if (whole) document.querySelectorAll('[popover=auto]:popover-open').forEach((p) => p.hidePopover())
    try { looking = true; await glide(from, () => { const box = from?.closest('.bills'), at = box?.getBoundingClientRect().top; swap(page, got.href, null, whole); if (box?.isConnected && !whole) scrollBy({ top: box.getBoundingClientRect().top - at, behavior: 'instant' }) }) } catch (e) { console.error(e); touched.clear(); location.reload(); return } finally { looking = false }
    if (back) { if (whole || back.y !== undefined) scrollTo({ top: back.y ?? 0, behavior: 'instant' }) }
    else if (to.hash) { aim(); if (from) document.getElementById(decodeURIComponent(to.hash.slice(1)))?.scrollIntoView({ behavior: whole || calm ? 'instant' : 'smooth', block: 'start' }) }
    // An old address leads to a drawer (?open=hours), and what stood after # is lost on the way there.
    else if (whole) { const d = !stay && document.getElementById(got.searchParams.get('open') ?? ''); if (d) d.scrollIntoView({ behavior: 'instant' }); else scrollTo({ top: stay ? y : 0, behavior: 'instant' }) }
    if (whole) { refocus(); const name = document.title.split(' · ')[0], tab = document.querySelector('.vstrip .here b, .vstrip .all[aria-current]')?.textContent; spoken.textContent = tab && !name.includes(tab) ? `${name}, ${tab}` : name }
    return true
  } finally { clearTimeout(slow); if (mine === turn) document.documentElement.classList.remove('loading') }
}
/** On a phone a panel is a step of its own, so Back closes it and the page stays. A step whose panel was closed already is passed over. */
const panels = '.pop:popover-open, .cfil:popover-open'
let step = history.state?.pop && location.href
document.addEventListener('toggle', (e) => {
  if (e.newState !== 'open' || !e.target.matches?.('.pop[popover], .cfil') || innerWidth >= 720 || !/^\/(manage|desk)(\/|$)/.test(location.pathname)) return
  if (!history.state?.pop) history.pushState({ ...history.state, pop: true }, '')
  step = location.href
}, true)
addEventListener('popstate', async (e) => {
  const left = step === location.href && !e.state?.pop; step = e.state?.pop && location.href
  if (left) { const open = document.querySelectorAll(panels); open.forEach((p) => p.hidePopover()); if (!open.length) history.back(); return }
  // The map writes its own places into the history and answers for them itself.
  if (location.pathname + location.search === shown || document.querySelector('.atlas')) return
  const here = shown
  if (unsaved() && !(await mayLeave())) { history.pushState(null, '', here); return }
  visit(location.href, false, null, e.state ?? {})
})
/** A link that another page of the venue's side answers. Files, other windows and places on this page are left to the browser. */
const inside = (a) => { const to = new URL(a.href, location); return venueSide(location.pathname) && venueSide(to.pathname) && to.origin === location.origin && !/\.\w+$/.test(to.pathname) && !a.target && !a.hasAttribute('download') && !!a.closest('main, .top .nav, .top .more, .top .brand, .top .tool') && !(to.hash && to.pathname + to.search === location.pathname + location.search) }
document.addEventListener('click', async (e) => {
  const a = e.target.closest?.('a[href]')
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !('soft' in a.dataset || inside(a))) return
  e.preventDefault()
  const to = new URL(a.href, location), here = to.pathname === location.pathname && to.searchParams.get('venue') === new URLSearchParams(location.search).get('venue')
  // A change on this page keeps what was typed. Another page or venue doesn't.
  if (!here && unsaved() && !(await mayLeave())) return
  // Several courts can be chosen one after the other, so their sheet stays open.
  if (!a.closest('.courts')) a.closest('[popover]')?.hidePopover()
  const aimAt = a.dataset.to
  if ((await visit(to, to.href !== location.href, a)) && aimAt) {
    const el = document.querySelector(aimAt) ?? document.getElementById('calendar')
    el?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center', inline: 'center' }); el?.dispatchEvent(new Event('aimed', { bubbles: true }))
  }
})
/** Saves something and opens WhatsApp with its message, in one press. The window has to open with the press itself, so it waits empty for the address. What was saved stands on this page, and so does what went wrong. */
async function say(e, form, by) {
  e.preventDefault()
  const chat = open('', '_blank')
  try {
    const r = await fetch(form.getAttribute('action'), { method: 'POST', headers: { 'x-soft': '1' }, body: new URLSearchParams(new FormData(form, by)) }), to = new URL((await r.json()).to, location), out = to.origin !== location.origin
    turn++
    if (!out) chat?.close(); else if (chat) { chat.opener = null; chat.location = to }
    swap(read(await (await fetch(location.href)).text()), location.href, form)
    if (out && !chat) location.assign(to)
  } catch { chat?.close(); toast(document.body.dataset.lost, true, false, form) } finally { delete form.dataset.sent }
}
/** An answered line leaves its list and the next one slides under the finger. A second quick press on the same spot was meant for the first line. */
{
  let last = {}, moved = 0
  const whose = (el) => el.closest('main form')?.getAttribute('action')
  document.addEventListener('click', (e) => {
    const by = e.detail && e.target.closest?.('button'); if (!by) return
    if (performance.now() - moved < 800 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30 && last.to && whose(by) && whose(by) !== last.to) { e.preventDefault(); e.stopImmediatePropagation(); return }
    last = { x: e.clientX, y: e.clientY, to: whose(by) }
  }, true)
  document.addEventListener('swapped', () => { moved = performance.now() })
}
document.addEventListener('submit', async (e) => {
  const form = e.target, by = e.submitter
  // A form can have a field called action or method, so these are read as written.
  const attr = (name) => by?.getAttribute(`form${name}`) ?? form.getAttribute(name)
  if (!e.defaultPrevented && by?.dataset.say !== undefined) return say(e, form, by)
  if (e.defaultPrevented || attr('target') || attr('enctype') === 'multipart/form-data') { if (attr('target')) setTimeout(() => { delete form.dataset.sent; look?.() }, 1500); if ('next' in form.dataset) onward(); return }
  const to = new URL(attr('action') || location.href, location), data = new URLSearchParams(new FormData(form, by))
  if (to.origin !== location.origin) return
  if ((attr('method') ?? 'get').toLowerCase() !== 'post') {
    if (!form.closest('main') || (to.pathname !== location.pathname && !(venueSide(to.pathname) && venueSide(location.pathname)))) return
    e.preventDefault(); to.search = data; to.hash = ''; visit(to)
    return
  }
  e.preventDefault()
  // Dev's wanderer has never been here, so the browser keeps nothing either.
  if (to.pathname === '/demo/as' && data.get('who') === 'wanderer') try { localStorage.clear(); sessionStorage.clear() } catch { /* This browser keeps nothing. */ }
  try {
    const r = await fetch(to, { method: 'POST', headers: { 'x-soft': '1' }, body: data }), html = await r.text()
    turn++
    if (!r.headers.get('content-type')?.includes('json')) {
      // An answer of its own, such as the page that asks for the code.
      if (swap(read(html), to.href)) scrollTo(0, 0)
      document.querySelector('main [autofocus]')?.focus()
      return
    }
    const next = new URL(JSON.parse(html).to, location)
    // Another file may show that page in a small panel instead.
    if (!document.dispatchEvent(new CustomEvent('leaving', { cancelable: true, detail: next }))) return
    if (next.origin !== location.origin || next.pathname !== location.pathname) { if (next.origin !== location.origin || !venueSide(next.pathname) || !venueSide(location.pathname) || !(await visit(next, true))) location.assign(next); return }
    // The calendar stays on the day and the view that are open. Other pages go where the answer says.
    const keep = document.querySelector('[data-keep]'), at = keep ? new URL(location.href) : next
    // A booking that was just confirmed can be on another day. The calendar goes there, and calendar.js shows which one it is.
    const made = keep?.id === 'calendar' && next.searchParams.get('new')
    // The list goes on over all days, so it stays where it is.
    const list = at.searchParams.get('view') === 'list' && (at.searchParams.get('date') ?? '') <= next.searchParams.get('date')
    if (made) { if (!list) at.searchParams.set('date', next.searchParams.get('date')); at.searchParams.set('new', made); if (next.searchParams.has('go')) at.searchParams.set('go', '1'); if (!list && /month|list|weekly|unpaid/.test(at.searchParams.get('view'))) at.searchParams.delete('view'); history.replaceState(null, '', at) }
    const back = await fetch(at)
    if (new URL(back.url).pathname !== location.pathname) { location.assign(back.url); return }
    const page = read(await back.text()), ok = !page.querySelector('main > .flash.err')
    // The question about a move is asked again by moving again, so it closes either way.
    if (form.closest('.cq')) { /* How the count came out takes the place of the question, in the same panel. */ } else if (ok || form.closest('#mv')) form.closest('[popover]')?.hidePopover(); else touched.add(form)
    if (!keep && next.search !== location.search) history.replaceState(null, '', next)
    swap(page, at.href, form)
    refocus()
    // What the press changed, with Undo beside it, stays in sight.
    if (!keep && next.hash) document.querySelector(`[data-land]${next.hash}`)?.scrollIntoView({ block: 'nearest' })
  } catch { toast(document.body.dataset.lost, true, false, form) } finally { delete form.dataset.sent }
})

{ const day = document.querySelector('.daypick [aria-current]'), row = day?.parentElement; if (row && row.scrollWidth > row.clientWidth) day.scrollIntoView({ block: 'nearest', inline: 'center' }) }

/** An offer was opened in WhatsApp. The server has written that down, so the same address now shows the next person, at the latest when somebody comes back. */
function onward() {
  const next = () => visit(location.href, false), back = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', back); next() }
  setTimeout(next, 1600); document.addEventListener('visibilitychange', back)
}
// An offer: a group ticks its people, the people tick their group, and the line and the button say who it is for. With nobody ticked the button opens the choice.
const offer = (from) => {
  const f = document.querySelector('[data-offer]'), go = f?.querySelector('[data-send]')
  if (!go) return
  const people = [...f.querySelectorAll('[name=to]')], of = (g) => people.filter((p) => p.dataset.in.split(' ').includes(g.value)), who = f.querySelector('[data-who]'), names = []
  if (from?.name === 'group') for (const p of of(from)) p.checked = from.checked
  const on = people.filter((p) => p.checked), n = on.length, rest = new Set(on)
  for (const g of f.querySelectorAll('[name=group]')) {
    const all = of(g), some = all.filter((p) => p.checked).length; g.checked = some === all.length; g.indeterminate = g.value === 'all' && some > 0 && !g.checked
    if (g.checked && all.some((p) => rest.has(p))) { names.push(g.nextElementSibling.textContent); all.forEach((p) => rest.delete(p)) }
  }
  who.textContent = names.length ? names.join(who.dataset.comma) + (rest.size ? ` + ${rest.size}` : '') : n ? who.dataset.own : who.dataset.none
  f.querySelector('[data-n]').textContent = n || ''; f.querySelector('[data-names]').textContent = on.map((p) => p.nextElementSibling.querySelector('bdi').textContent).join(who.dataset.comma)
  go.textContent = n ? n === 1 ? go.dataset.one : go.dataset.many.replace('{n}', n) : go.dataset.none
  go.type = n ? 'submit' : 'button'; go.popoverTargetElement = n ? null : document.getElementById('of-pick')
}
// Enter in the search is not the wish to go on.
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('[data-offer] [type=search]')) e.preventDefault() })
// The list of who comes after whom is kept at the person it is at.
const turns = () => { const l = document.querySelector('.turns'), on = l?.querySelector('[aria-current]'); if (on) l.scrollTop = on.offsetTop - on.offsetHeight }
turns(); document.addEventListener('swapped', turns)
document.addEventListener('change', (e) => { if (e.target.closest('[data-offer]')) offer(e.target) })
// The map opened for one sport is named after it. With another sport chosen it has its usual question again.
document.addEventListener('change', (e) => { const h = e.target.closest('[data-kind]') && document.querySelector('[data-where]'); if (h) { h.textContent = h.dataset.where; delete h.dataset.where } })
offer(); document.addEventListener('swapped', () => offer()); addEventListener('pageshow', () => offer())

// Buttons that need this file stay hidden without it.
document.querySelectorAll('.js[hidden]').forEach((el) => { el.hidden = false })

// The owner's pages keep themselves up to date. A part you are using is left alone until you are done with it.
let look
if (document.body.classList.contains('ops') || document.querySelector('[data-live]')) {
  const busy = (el) => el.contains(document.activeElement) || el.querySelector('details[open], :popover-open, .pickb[aria-expanded=true]') || document.documentElement.matches('.dragging, .loading, .glimpse')
  let asking = false
  const fresh = async () => {
    if (document.hidden || asking || !document.querySelector('[data-live]') || document.querySelector('[data-sent]')) return
    asking = true
    const then = turn
    try {
      const r = await fetch(location.href, { headers: { 'x-live': '1' } })
      if (r.ok && !r.redirected && then === turn) {
        const page = new DOMParser().parseFromString(await r.text(), 'text/html')
        // After an update the old page is left as it is until nobody is in the middle of something, and is then loaded again.
        if (updated(page)) { if (!unsaved() && !document.querySelector(':popover-open') && !document.activeElement?.matches('input, textarea, select') && !document.documentElement.matches('.dragging, .loading, .glimpse')) location.reload(); return }
        document.querySelectorAll('[data-live]').forEach((old) => {
          const now = page.querySelector(`[data-live="${old.dataset.live}"]`)
          if (!now || busy(old) || now.innerHTML === old.dataset.seen) return
          const first = old.dataset.seen === undefined; old.dataset.seen = now.innerHTML
          if (first && now.innerHTML === old.innerHTML) return
          const before = [...old.querySelectorAll('dd, .big')].map((d) => d.textContent), side = old.scrollLeft
          morph(old, now); old.scrollLeft = side
          old.querySelectorAll('dd, .big').forEach((d, i) => { if (before[i] !== undefined && before[i] !== d.textContent) d.classList.add('new') })
        })
        document.dispatchEvent(new Event('fresh'))
      }
    } catch { /* Offline for a moment. The next check tries again. */ } finally { asking = false }
  }
  look = fresh
  setInterval(fresh, 10_000 + Math.random() * 2000)
  document.addEventListener('visibilitychange', fresh)
}

// The whole title of the calendar opens the date, not only the small arrow.
document.addEventListener('click', (e) => { const f = e.target.closest?.('.datepick')?.querySelector('input'); if (f?.showPicker) { e.preventDefault(); try { f.showPicker() } catch { f.focus() } } })
document.addEventListener('click', (e) => { const b = e.target.closest('[data-fill]'); if (b) { const f = b.closest('form').elements.amount; f.value = b.dataset.fill; f.focus() } })
// A link to one booking or one group of settings opens it.
const aim = () => { const el = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1))), box = el && el.closest('details'); if (box && document.querySelector('main')?.contains(box)) { for (let d = box; d; d = d.parentElement?.closest('details')) d.open = true; el.scrollIntoView() } }
aim(); addEventListener('hashchange', aim)

// Quick match and power cards change while you look at them, so check for news.
const poll = document.querySelector('[data-poll]')
if (poll) {
  let last
  const check = async () => {
    if (document.hidden) return
    try {
      // Only a found game loads the page again. Somebody else joining the queue just changes the numbers.
      const { key, count, text } = await (await fetch(poll.dataset.poll)).json()
      if (last !== undefined && key !== last) return location.reload()
      last = key
      const show = (sel, value) => { const el = poll.querySelector(sel); if (el && value && el.textContent !== value) el.textContent = value }
      show('.count', count); show('[data-waiting]', text)
    } catch { /* Offline for a moment. The next check tries again. */ }
  }
  check(); setInterval(check, 7000 + Math.random() * 2000)
}
addEventListener('click', (e) => { const b = e.target.closest?.('[data-shut]'), box = b?.closest('details'); if (box) { box.open = false; box.querySelector('summary').focus() } })
// Whoever signs out leaves nothing behind in this browser.
addEventListener('submit', (e) => { if (/\/(logout|test\/end)$/.test(e.target.getAttribute('action') ?? '')) try { sessionStorage.clear() } catch { /* Nothing is kept here. */ } }, true)
// A page kept by the browser may belong to somebody who has signed out since. It is fetched again.
addEventListener('pageshow', (e) => { if (e.persisted && 'in' in document.body.dataset) location.reload() })
// Arabic keyboards write ٢٠٫٥ for 20.5. A field for a number turns it at once, so every sum on the page and every check understands it.
addEventListener('input', (e) => {
  const f = e.target; if (!f.matches?.('input:is([inputmode=decimal], [inputmode=numeric])') || !/[٠-٩٫]/.test(f.value)) return
  const at = f.selectionStart; f.value = f.value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.'); try { f.setSelectionRange(at, at) } catch { /* This kind of field has no cursor to put back. */ }
}, true)
const fresh = document.querySelector('[data-refresh]')
if (fresh) setInterval(() => { if (!document.hidden && !document.activeElement?.closest('form') && !document.querySelector('.sure[open], [data-refresh] details[open], :popover-open, .cbox, .commenting')) location.reload() }, fresh.dataset.refresh * 1000)
// A question that opens at the edge of the screen, or of its panel, comes into view with both of its answers, once it has its full height.
document.addEventListener('toggle', (e) => { if (e.target.matches?.('.sure[open]')) setTimeout(() => e.target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 340) }, true)

// A level from another padel app only matters for padel.
const sportPick = document.querySelector('select[name=sport]'), held = document.querySelector('[data-sport]')
if (sportPick && held) {
  const show = () => { held.hidden = sportPick.value !== held.dataset.sport; held.querySelector('input').disabled = held.hidden }
  sportPick.addEventListener('change', show); show()
}

// Alerts on this phone.
const pushBox = document.querySelector('[data-push]')
if (pushBox) {
  const show = (state) => { pushBox.hidden = !state; for (const s of ['ask', 'home', 'on', 'blocked']) pushBox.querySelectorAll(`[data-${s}]`).forEach((el) => { el.hidden = s !== state }) }
  const send = (path, fields) => fetch(path, { method: 'POST', body: new URLSearchParams(fields) }).then((r) => { if (!r.ok) throw new Error(r.status) })
  const save = (sub) => { const { endpoint, keys } = sub.toJSON(); return send('/push', { endpoint, ...keys }) }
  const look = async () => {
    if (!('PushManager' in window && 'serviceWorker' in navigator)) return show(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone ? 'home' : null)
    if (Notification.permission === 'denied') return show('blocked')
    const sub = await (await navigator.serviceWorker.register('/sw.js')).pushManager.getSubscription()
    if (sub) await save(sub)
    show(sub ? 'on' : 'ask')
  }
  pushBox.querySelector('button[data-ask]').addEventListener('click', async () => {
    try {
      if ((await Notification.requestPermission()) === 'granted') {
        const { key } = await (await fetch('/push/key')).json()
        await save(await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
      }
    } catch (e) { console.error(e) }
    look()
  })
  pushBox.querySelector('button[data-on]').addEventListener('click', async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    if (sub) { await send('/push/remove', { endpoint: sub.endpoint }); await sub.unsubscribe() }
    look()
  })
  look()
}
// Signing out also stops alerts on this phone, so the next person to use it doesn't get them.
document.querySelector('form[action="/logout"]')?.addEventListener('submit', async (e) => {
  if (!('serviceWorker' in navigator && 'PushManager' in window)) return
  e.preventDefault()
  try { await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe() } catch { /* Sign out either way. */ }
  e.target.submit()
})

// The result card goes straight to the phone's share sheet. Without one, the link downloads it.
const card = document.querySelector('[data-share]')
if (card && navigator.canShare) {
  // Fetched before the tap, because phones only open the share sheet right after one.
  let file
  const ready = fetch(card.href).then((r) => r.blob()).then((b) => { file = new File([b], card.download, { type: 'image/png' }) }).catch(() => {})
  card.addEventListener('click', async (e) => {
    if (!file || !navigator.canShare({ files: [file] })) return
    e.preventDefault()
    await ready
    navigator.share({ files: [file] }).catch(() => {})
  })
}

// A win is worth a moment. Once for each game, and never for people who asked for less motion.
const win = document.querySelector('[data-win]')
if (win && !calm && !localStorage.getItem(`won-${win.dataset.win}`)) {
  localStorage.setItem(`won-${win.dataset.win}`, '1')
  const cv = win.appendChild(document.createElement('canvas')), g = cv.getContext('2d'), r = win.getBoundingClientRect(), k = devicePixelRatio, W = (cv.width = r.width * k), H = (cv.height = r.height * k)
  const colors = ['#e4ff1a', '#ff4a63', '#ffffff', '#a26bff', '#93a8ff']
  const bits = Array.from({ length: 130 }, (_, i) => { const a = Math.random() * Math.PI * 2, v = (2 + Math.random() * 9) * k; return { x: W / 2, y: H * 0.42, vx: Math.cos(a) * v * 1.4, vy: Math.sin(a) * v - 3 * k, s: (3 + Math.random() * 5) * k, c: colors[i % 5], t: Math.random() * 6 } })
  let n = 0
  const tick = () => {
    g.clearRect(0, 0, W, H)
    for (const b of bits) { b.x += b.vx; b.y += b.vy; b.vy += 0.16 * k; b.vx *= 0.985; b.t += 0.16; g.save(); g.globalAlpha = Math.max(0, 1 - n / 130); g.translate(b.x, b.y); g.rotate(b.t); g.fillStyle = b.c; g.fillRect(-b.s / 2, (-b.s / 2) * Math.cos(b.t), b.s, b.s * Math.cos(b.t)); g.restore() }
    if (++n < 130) requestAnimationFrame(tick); else cv.remove()
  }
  tick()
}
if (document.querySelector('[data-buzz]') && navigator.userActivation?.hasBeenActive) navigator.vibrate?.([80, 60, 160])

// A padel level from another app stands in for ours, so ours stops being needed once it is typed.
document.addEventListener('input', (e) => {
  if (e.target.name !== 'outside') return
  const ours = e.target.form?.elements.level
  if (ours) ours.required = !e.target.value.trim()
})

// Booking links: copy, and print the poster.
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-print]')) return print()
  const b = e.target.closest('[data-copy] button')
  if (!b) return
  const f = b.parentElement.querySelector('input, textarea'), was = b.textContent
  f.select()
  try { await navigator.clipboard.writeText(f.value) } catch { if (!document.execCommand('copy')) return }
  b.textContent = b.dataset.done; setTimeout(() => { b.textContent = was }, 1500)
})
// The weekly email opens in the admin's own mail with the words as they are on the page now.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-mailto]'), f = a?.closest('form')
  if (!f) return
  if (!f.elements.email.reportValidity()) return e.preventDefault()
  a.href = `mailto:${f.elements.email.value.trim()}?subject=${encodeURIComponent(f.elements.subject.value)}&body=${encodeURIComponent(f.elements.body.value.replace(/\r?\n/g, '\r\n'))}`
})
// The booking link beside a venue's name: a press copies it. Without this file, or with Ctrl, it opens the page.
document.addEventListener('click', async (e) => {
  const a = e.target.closest('a[data-link]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return
  e.preventDefault()
  try { await navigator.clipboard.writeText(a.href) } catch { const f = Object.assign(document.createElement('textarea'), { value: a.href }); document.body.append(f); f.select(); const ok = document.execCommand('copy'); f.remove(); a.focus(); if (!ok) return open(a.href, '_blank', 'noopener') }
  toast(a.dataset.link)
})
document.querySelector('.daypick [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })

// A part that was left open or closed is the same the next time, in this browser.
document.addEventListener('toggle', (e) => { const k = e.target.dataset?.keep; if (k && !e.target.sliding) document.cookie = `open-${k}=${e.target.open ? 1 : 0}; path=/manage; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}` }, true)

// Browsers that cannot slide a part open in CSS get the same drawer from here. Without it the part opens at once.
if (!calm && !CSS.supports('interpolate-size', 'allow-keywords')) document.addEventListener('click', (e) => {
  const s = e.target.closest?.('.ops details > summary'), d = s?.parentElement
  if (!d || e.defaultPrevented || e.target.closest('a, button, input')) return
  e.preventDefault()
  if (d.sliding) return
  const from = d.offsetHeight, opens = !d.open
  let to
  // Its own fade in CSS would get in the way of measuring.
  d.classList.add('slides')
  if (opens) { d.open = true; to = d.offsetHeight } else { d.open = false; to = d.offsetHeight; d.open = true }
  const end = () => { d.sliding = false; d.open = opens; d.classList.remove('slides') }
  if (from === to) return end()
  d.sliding = true; d.style.overflow = 'clip'
  d.animate({ height: [`${from}px`, `${to}px`] }, { duration: 320, easing: 'cubic-bezier(.3, .8, .3, 1)' }).finished.catch(() => {}).then(() => { d.style.overflow = ''; end() })
})

// The calendar has its own file, because only venues use it.
if (document.querySelector('[data-keep], [data-peek], .till')) import('/calendar.js')

// A search over a list that is already on the page.
// In a list of courts to tick, a big court goes with all that lies on it, and in the form for an hour's price it says what it costs.
document.addEventListener('change', (e) => {
  const list = e.target.closest?.('.cticks'), all = list ? [...list.querySelectorAll('[data-over]')] : [], of = (b) => b.dataset.over.split(' '), box = (id) => list.querySelector(`input[value="${id}"]`)
  if (!all.length) return
  if (e.target.dataset.over) for (const id of of(e.target)) if (box(id)) box(id).checked = e.target.checked
  for (const b of all) b.checked = of(b).every((id) => box(id)?.checked ?? true)
})
document.addEventListener('input', (e) => {
  const f = e.target.name === 'amount' && e.target.closest('form[data-hour]'); if (!f) return
  const n = Number(e.target.value.replace(',', '.')), [, at, unit] = f.dataset.hour.match(/^(\w+) (.*)$/)
  for (const s of f.querySelectorAll('[data-sum]')) { s.hidden = !(n > 0); const cost = String(+(n * s.dataset.sum).toFixed(3)); s.textContent = at === 'first' ? `${unit} ${cost}` : `${cost} ${unit}` }
})
document.addEventListener('input', (e) => { const f = e.target.closest?.('[data-find]'); if (!f) return; const q = f.value.trim().toLocaleLowerCase(); for (const li of document.querySelectorAll(f.dataset.find)) li.hidden = !!q && !li.textContent.toLocaleLowerCase().includes(q) })

// The columns of a chart are one stop for the keyboard. Arrows walk along them, in the direction the page reads.
document.addEventListener('keydown', (e) => {
  const col = e.target.closest?.('.col'), way = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
  if (e.key === 'Escape') return col?.blur()
  if (!col || !way) return
  const all = [...col.closest('.columns').querySelectorAll('.col')], next = all[all.indexOf(col) + way * (document.dir === 'rtl' ? -1 : 1)]
  if (!next) return
  e.preventDefault(); col.tabIndex = -1; next.tabIndex = 0; next.focus()
})

// == Prices, round 7 ==
// Booking step by step: a new step comes into view, and a screen reader starts at its heading.
{
  let at = document.querySelector('[data-steps]')?.dataset.steps
  document.addEventListener('swapped', () => {
    const now = document.querySelector('[data-steps]')?.dataset.steps
    if (!now || now === at) return
    at = now
    const h = document.querySelector('.bk-step.now h2'), y = h.getBoundingClientRect().top
    h.focus({ preventScroll: true })
    if (y < 70 || y > innerHeight / 3) scrollTo({ top: scrollY + y - 90, behavior: 'instant' })
  })
}

/* == Venue, round 7 == */
// The open venue's tab is in sight, also when the tabs are wider than the phone.
for (const k of ['load', 'swapped']) (k === 'load' ? window : document).addEventListener(k, () => {
  const strip = document.querySelector('.vstrip'), tab = strip?.querySelector('.here, [aria-current]')?.closest('.vtab')
  if (!tab || strip.scrollWidth <= strip.clientWidth) return
  // It stands right after "All venues", which stays in its place on a phone.
  const all = strip.querySelector('.all'), s = strip.getBoundingClientRect(), b = tab.getBoundingClientRect(), pad = parseFloat(getComputedStyle(strip).paddingInlineStart) + (all && all !== tab ? all.offsetWidth + 6 : 0)
  strip.scrollLeft += getComputedStyle(strip).direction === 'rtl' ? b.right - s.right + pad : b.left - s.left - pad
})
// A venue's logo is made small here before it is sent, and shown at once. Without this file the picture goes as it is.
const logoBox = () => document.querySelector('[data-logo]')
/** The page sends the small picture as text, so the form stays soft like every other. After a change of the page, what was chosen is shown again. */
const logoReady = () => {
  const box = logoBox()
  if (!box) return
  const form = box.closest('form'), data = form.elements.logo_data, off = form.elements.logo_off
  form.removeAttribute('enctype')
  if (data.value) face(box, data.value)
  box.classList.toggle('off', !!off?.checked && !data.value)
}
const face = (box, url) => { box.querySelector('.vlogo').replaceChildren(Object.assign(new Image(), { src: url, alt: '' })); const say = box.querySelector('[role=status]'); say.textContent = ''; say.classList.remove('bad') }
document.addEventListener('change', async (e) => {
  const box = e.target.closest?.('[data-logo]')
  if (!box) return
  if (e.target.name === 'logo_off') { if (e.target.checked) { e.target.form.elements.logo_data.value = ''; box.querySelector('[role=status]').textContent = '' } return logoReady() }
  const file = e.target.files?.[0], say = box.querySelector('[role=status]'), form = e.target.form
  if (!file) return
  try {
    // Only these three, also when something else was dropped. The server looks inside once more.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error(file.type)
    const pic = await createImageBitmap(file), k = Math.min(1, 400 / Math.max(pic.width, pic.height)), cv = document.createElement('canvas')
    cv.width = Math.max(16, Math.round(pic.width * k)); cv.height = Math.max(16, Math.round(pic.height * k)); cv.getContext('2d').drawImage(pic, 0, 0, cv.width, cv.height)
    form.elements.logo_data.value = cv.toDataURL('image/webp', 0.9)
    if (form.elements.logo_off) form.elements.logo_off.checked = false
    face(box, form.elements.logo_data.value); logoReady()
  } catch { say.textContent = box.dataset.bad; say.classList.add('bad') }
  e.target.value = ''
})
for (const [type, on] of [['dragover', true], ['dragleave', false], ['drop', false]]) document.addEventListener(type, (e) => e.target.closest?.('.drop')?.classList.toggle('over', on))
logoReady(); document.addEventListener('swapped', logoReady)

// The whole box of an amount takes the cursor, also the empty part beside the number.
document.addEventListener('mousedown', (e) => { const f = e.target.closest?.('.cash')?.querySelector('input'); if (f && e.target !== f) { e.preventDefault(); f.focus() } })

// == Settings, round 7 ==
// A number goes up and down in steps, and the sentence beside a rule follows it.
{
  const says = (form) => form?.querySelectorAll('[data-says]').forEach((s) => {
    const f = form.elements[s.closest('label').htmlFor], of = s.dataset.says, n = Number(f.value)
    if (of === 'switch') { s.textContent = f.checked ? s.dataset.any : s.dataset.none; return }
    if (f.value.trim() === '' && s.dataset.keep) { s.textContent = s.dataset.keep; return }
    if (f.value.trim() === '' || !Number.isFinite(n)) return
    const say = new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { style: 'unit', unit: of, unitDisplay: of === 'percent' ? 'short' : 'long' }).format(n)
    s.textContent = !n && s.dataset.none ? s.dataset.none : s.dataset.any.replace('#', say)
  })
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-num] button'), box = b?.parentElement, f = box?.querySelector('input')
    if (!f) return
    const by = b.dataset.by * box.dataset.step, was = Number(f.value), whole = Number.isInteger(by) && !Number.isInteger(was) // From 17.5 the next price is 18, so that 20 can be reached.
    const n = f.value.trim() ? (whole ? (by > 0 ? Math.floor(was) : Math.ceil(was)) : was) + by : Number(box.dataset.start ?? by)
    f.value = String(Math.min(Number(box.dataset.max ?? 1e9), Math.max(Number(box.dataset.min), Math.round(n * 1000) / 1000)))
    f.dispatchEvent(new Event('input', { bubbles: true }))
  })
  document.addEventListener('input', (e) => { if (e.target.form?.querySelector('[data-says]')) says(e.target.form) })
  // The courts of a new venue: a sport is asked for its price once it has a court.
  const quick = (box) => {
    const all = [...box.querySelectorAll('[data-quick-sport]')], has = (s) => Number(s.querySelector('[name^=n_]').value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))) > 0
    for (const s of all) { const on = has(s), price = s.querySelector('[data-quick-price]'); price.hidden = !on; price.querySelector('[name^=p_]').required = on; for (const i of price.querySelectorAll('input')) i.disabled = !on }
    all[0].querySelector('[name^=n_]').setCustomValidity(all.some(has) ? '' : box.dataset.none)
  }
  const quicks = () => document.querySelectorAll('[data-quick]').forEach(quick)
  document.addEventListener('input', (e) => { const box = e.target.closest?.('[data-quick]'); if (box) quick(box) })
  quicks(); document.addEventListener('swapped', quicks); addEventListener('pageshow', quicks)
  // The parts of a court's day are as wide as their hours.
  document.addEventListener('input', (e) => {
    const day = e.target.closest?.('[data-day]'), f = e.target.form
    if (!day || !/^(around|open|close|peak_from)$/.test(e.target.name)) return
    const min = (k) => { const [h, m] = f.elements[k].value.split(':').map(Number); return h * 60 + m }, all = f.elements.around.checked, open = all ? 0 : min('open'), late = (m) => m < open ? m + 1440 : m, close = all || min('close') === open ? open + 1440 : late(min('close')), cut = Math.min(close, late(min('peak_from')))
    if (Number.isFinite(open + close + cut)) { day.style.setProperty('--x', `${cut - open}fr`); day.style.setProperty('--y', `${close - cut}fr`) }
  })
}

// ---- Things to add to a booking: how many of each, what they come to, and what was chosen ----
{
  const cash = (minor, cur) => { const d = new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; return new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { style: 'currency', currency: cur, minimumFractionDigits: minor % 10 ** d ? Math.min(2, d) : 0, maximumFractionDigits: d }).format(minor / 10 ** d) }
  const many = (i) => Math.min(Number(i.dataset.max), Number(i.value.replace(/\D/g, '')) || 0)
  const draw = (box) => {
    const cur = box.dataset.cur, rows = [...box.querySelectorAll('[data-item]')].map((li) => { const i = li.querySelector('input'), n = many(i); li.classList.toggle('picked', n > 0); li.querySelector('[data-step="-1"]').disabled = !n; li.querySelector('[data-step="1"]').disabled = n >= Number(i.dataset.max); return { li, n, cost: n * Number(li.dataset.price) } }), sum = rows.reduce((n, r) => n + r.cost, 0), on = rows.filter((r) => r.n)
    for (const el of box.querySelectorAll('[data-shopsum]')) el.textContent = sum ? cash(sum, cur) : ''
    for (const el of box.querySelectorAll('[data-all]')) el.textContent = cash(Number(box.dataset.base) + sum, cur)
    const say = box.querySelector('[data-say]')
    if (!say) return
    say.textContent = on.map(({ li, n }) => box.dataset.qty.replace('{n}', n).replace('{i}', () => `\u2068${li.dataset.name}\u2069`)).join(box.dataset.and)
    box.classList.toggle('has', !!on.length); box.dataset.sum = sum
    box.dispatchEvent(new CustomEvent('shop', { detail: sum }))
    // Friends who pay together share this too.
    const each = box.closest('form')?.querySelector('[data-each]'), coin = Number(each?.dataset.coin)
    if (each) for (const o of each.options) o.textContent = each.dataset.each.replace('{n}', o.value).replace('{p}', cash(Math.ceil((Number(each.dataset.price) + sum) / Number(o.value) / coin) * coin, cur))
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-step]'), box = b?.closest('[data-shop]'); if (!box) return
    const i = b.parentElement.querySelector('input'); i.value = Math.max(0, Math.min(Number(i.dataset.max), many(i) + Number(b.dataset.step))); draw(box)
    // The button they pressed can't go further, so the keyboard goes on from the other one.
    if (b.disabled) b.parentElement.querySelector('[data-step]:enabled')?.focus()
  })
  document.addEventListener('input', (e) => { const box = e.target.closest?.('[data-item]')?.closest('[data-shop]'); if (box) draw(box) })
  document.addEventListener('toggle', (e) => { if (e.newState !== 'open') return; const box = e.target.closest?.('[data-shop]'); if (box) draw(box) }, true)
}
/* == Book, round 7 == */
// A long list with a search over names, phones and courts. The total says what is still to collect in what was found.
{
  const FROM = 'أإآةى٠١٢٣٤٥٦٧٨٩', TO = 'اااهي0123456789', plain = (s) => [...s.toLowerCase()].map((c) => { const i = FROM.indexOf(c); return i < 0 ? c : TO[i] }).join('')
  const cash = (minor, cur, lang) => { const d = new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; return new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { style: 'currency', currency: cur, minimumFractionDigits: minor % 10 ** d ? Math.min(2, d) : 0, maximumFractionDigits: d }).format(minor / 10 ** d) }
  const find = (box) => {
    const field = box.querySelector('input[type=search]'), sum = box.querySelector('[data-sum]'), list = box.querySelector('.rows')
    if (!field || !list) return
    const q = plain(field.value.trim()), words = q.split(/\s+/), digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '').replace(/^0+/, '') : ''
    let n = 0, left = 0
    for (const li of list.children) {
      const hit = !q || words.every((w) => li.dataset.q?.includes(w)) || (!!digits && !!li.dataset.tel?.includes(digits))
      li.hidden = !hit; if (hit) { n++; left += +li.dataset.left }
    }
    list.classList.toggle('finding', !!q); box.querySelector('[data-nothing]').hidden = !!n
    const all = box.querySelector('.showall'); if (all) all.hidden = !!q
    if (q) { sum.dataset.was ??= sum.textContent; sum.textContent = sum.dataset.found.replace('{n}', n).replace('{p}', cash(left, box.dataset.cur, box.dataset.lang)) } else if (sum.dataset.was !== undefined) { sum.textContent = sum.dataset.was; delete sum.dataset.was }
  }
  document.addEventListener('input', (e) => { const box = e.target.type === 'search' && e.target.closest('.bills'); if (box) find(box) })
  // The page brought itself up to date, so the rows and the total are new.
  for (const k of ['swapped', 'fresh']) document.addEventListener(k, () => document.querySelectorAll('.bills').forEach((box) => { if (box.querySelector('input[type=search]')?.value) find(box) }))
}

/* == menus, round 9 == */
// A form that opens lands under the pointer. The second half of a double press then reached the first field in it, so a menu opened or a choice changed by itself.
{
  let opened = null
  for (const k of ['mousedown', 'click']) document.addEventListener(k, (e) => {
    if (e.detail > 1 && opened?.open && opened.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); return }
    const d = e.target.closest?.('summary')?.parentElement
    if (k === 'click') opened = d && !d.open ? d : null
  }, true)
}
// A weekly open game says back what was chosen. Another sport brings its own number of players, unless a number was typed.
{
  const weekly = (f, by) => {
    const e = f.elements, day = f.querySelector('[name=weekday]:checked'), court = f.querySelector('[name=court]:checked') ?? f.querySelector('select[name=court]')?.selectedOptions[0], [one, two] = f.querySelectorAll('[data-sum]')
    if (['spots', 'need'].includes(by?.name)) f.dataset.own = '1'
    if (by?.name === 'court' && !f.dataset.own) { e.spots.value = court.dataset.spots; e.need.value = court.dataset.need }
    const put = (text, o) => text.replace(/\{(\w)\}/g, (_, k) => o[k]), ar = document.documentElement.lang === 'ar', [h, m] = e.time.value.split(':').map(Number), clock = (n) => new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(n * 60_000)
    const from = h * 60 + m, share = e.share.value.trim(), cash = Number(share), known = share !== '' && !Number.isNaN(cash)
    one.textContent = day && !Number.isNaN(from) ? put(one.dataset.sum, { d: day.dataset.full, a: clock(from), b: clock(from + +e.minutes.value), c: court.dataset.name }) : one.dataset.none
    two.textContent = put(known && !cash ? two.dataset.free : two.dataset.sum, { n: e.spots.value, m: e.need.value, p: known ? new Intl.NumberFormat(ar ? 'ar-u-nu-latn' : 'en-US', { style: 'currency', currency: f.dataset.cur, minimumFractionDigits: cash % 1 ? 2 : 0 }).format(cash) : two.dataset.equal })
  }
  const all = () => document.querySelectorAll('[data-weekly]').forEach((f) => weekly(f))
  for (const k of ['input', 'change']) document.addEventListener(k, (e) => { const f = e.target.closest?.('[data-weekly]'); if (f) weekly(f, e.target) })
  document.addEventListener('reset', (e) => { if (e.target.matches('[data-weekly]')) setTimeout(() => { delete e.target.dataset.own; weekly(e.target) }) })
  document.addEventListener('swapped', all); addEventListener('pageshow', all)
}

/* == prices, round 10 == */
{
  const book = () => document.querySelector('[data-prices]'), $ = (s, el = book()) => el?.querySelector(s), $$ = (s, el = book()) => [...(el?.querySelectorAll(s) ?? [])]
  const tidy = (n) => Math.round(n * 1000) / 1000, nice = (n) => String(Math.max(0, tidy(n))), signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(tidy(n))}`
  const latin = (s) => s.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[٫,]/, '.'), amount = (v) => Number(v.replace('−', '-') || 0)
  const plain = (n) => n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 3 }), say = (text, by) => text.replace(/\{(\w)\}/g, (_, k) => by[k])
  const fields = () => $$('[data-price]'), all = () => $('[data-all]'), wrong = (f) => f.value.trim() === '' || !(Number(f.value) >= 0), changed = (f) => wrong(f) || Number(f.value) !== Number(f.defaultValue)
  // A price stops at 0 while the number behind it goes on, so going back up ends where it began.
  const behind = new WeakMap(), real = (f) => { const n = behind.get(f); return n !== undefined && nice(n) === f.value ? n : Number(f.value) || 0 }, put = (f, n) => { behind.set(f, n); f.value = nice(n) }
  let total = 0, open = null, finger = false, about = '', unsaved = 0

  const together = (n) => { for (const f of fields()) put(f, real(f) + n - total); total = tidy(n) }
  /** Shows what is different: the usual price crossed out beside a lower one, a small arrow on a higher one, and the bar to save. */
  const mark = () => {
    const form = book(); if (!form) return
    unsaved = 0
    for (const f of fields()) {
      const on = changed(f), now = wrong(f) ? NaN : Number(f.value), usual = Number(f.dataset.usual), el = f.closest('.dpart')
      if (on) unsaved++
      f.toggleAttribute('aria-invalid', wrong(f)); el.classList.toggle('edited', on); $('[data-was]', el).hidden = !(now < usual); $('[data-up]', el).hidden = !(now > usual)
    }
    unsaved += edges().filter(moved).length
    form.classList.add('ready'); form.classList.toggle('changed', unsaved > 0)
    const count = $('[data-count]'); if (count) count.textContent = count.dataset.count.replace('{n}', unsaved)
  }
  /* The ends of a bar, and where its evening starts, can be pulled. Each is a hidden field with the minutes since midnight. */
  const line = () => $('.dline'), edges = () => $$('input[data-was]'), moved = (i) => i.value !== i.dataset.was, clockOf = (m) => line().dataset.clock.split('|')[m / 15] ?? ''
  const edge = (li, k) => $(`input[data-was][name="${k}${li.dataset.court}"]`), rows = () => $$('li[data-court]').filter((li) => edge(li, 'o')), min = (li, k) => { const i = edge(li, k); return i ? +i.value : undefined }
  /** What was pulled and not saved, so it is still there on another day. */
  let pulled = new Map(), latest
  const draw = (li) => {
    const { first, last } = line().dataset, long = last - first, o = min(li, 'o'), c = min(li, 'c'), v = min(li, 'v'), bar = $('.dbar', li)
    bar.style.setProperty('--a', `${(o - first) / long * 100}%`); bar.style.setProperty('--w', `${(c - o) / long * 100}%`)
    if (v !== undefined) { const cut = Math.min(c, Math.max(o, v)); bar.style.setProperty('--x', `${Math.max(1, cut - o)}fr`); bar.style.setProperty('--y', `${Math.max(1, c - cut)}fr`) }
    for (const g of $$('.dgrip', li)) { const i = edge(li, g.dataset.edge), text = clockOf(+i.value); g.classList.toggle('moved', moved(i)); g.setAttribute('aria-valuenow', i.value); g.setAttribute('aria-valuetext', text); g.firstElementChild.textContent = text }
  }
  /** Puts one of a court's times where it was asked, or as near to it as the rest of its day and the page allow. */
  const pull = (li, k, to) => {
    const i = edge(li, k); if (!i) return
    const { first, last } = line().dataset, o = min(li, 'o'), c = min(li, 'c'), v = min(li, 'v'), eve = v > o && v < c ? v : undefined
    const [low, high] = k === 'o' ? [Math.max(+first, c - 1440), Math.min(1425, (eve ?? c - 30) - 30)] : k === 'c' ? [Math.max(o + 60, (eve ?? 0) + 30), Math.min(+last, o + 1440)] : [o + 30, c - 30]
    i.value = Math.max(low, Math.min(high, to))
    if (moved(i)) pulled.set(i.name, i.value); else pulled.delete(i.name)
    draw(li)
  }
  /** The times above the bars. Each moves every court that has it. */
  const marks = () => $$('.dticks .dmark')
  /** The marks never lie on each other, and an hour under one is not written. */
  const spread = () => {
    const box = $('.dticks')?.getBoundingClientRect(); if (!box?.width) return
    const gap = 6, turn = document.dir === 'rtl' ? -1 : 1, list = marks().map((el) => ({ el, w: el.offsetWidth, at: parseFloat(el.style.getPropertyValue('--a')) / 100 * box.width })).sort((a, b) => a.at - b.at)
    let from = 0, to = box.width
    for (const m of list) { m.x = Math.max(from, m.at - m.w / 2); from = m.x + m.w + gap }
    for (const m of list.toReversed()) { m.x = Math.min(m.x, to - m.w); to = m.x - gap; m.el.style.setProperty('--dx', `${(m.x + m.w / 2 - m.at) * turn}px`) }
    for (const s of $$('.dticks span:not(.dmark)')) { const r = s.getBoundingClientRect(), x = turn < 0 ? box.right - r.right : r.left - box.left; s.classList.toggle('under', list.some((m) => x < m.x + m.w + gap && x + r.width > m.x - gap)) }
  }
  const slide = (el, to) => {
    const k = el.dataset.edge, li = el.closest('li')
    if (li) { pull(li, k, to); latest = [k, li] }
    else {
      const was = el.dataset.now, held = rows().filter((r) => edge(r, k)?.dataset.was === was), { first, last } = line().dataset
      for (const r of held) pull(r, k, to)
      const at = held.length ? min(held[0], k) : +was
      el.style.setProperty('--a', `${(at - first) / (last - first) * 100}%`); $('b', el).textContent = clockOf(at); el.setAttribute('aria-valuenow', at); el.setAttribute('aria-valuetext', clockOf(at)); el.classList.toggle('moved', String(at) !== was); spread()
    }
    $('[data-alike]').hidden = !li || rows().length < 2
    mark()
  }
  /** As they are saved. */
  const settle = () => { for (const i of edges()) i.value = i.dataset.was; pulled.clear(); rows().forEach(draw); for (const m of marks()) slide(m, +m.dataset.now); const b = $('[data-alike]'); if (b) b.hidden = true }
  let drag = null
  document.addEventListener('pointerdown', (e) => {
    const g = e.button === 0 && e.target.closest?.('[data-prices] [data-edge]'); if (!g) return
    e.preventDefault(); show(null); g.focus({ preventScroll: true }); g.setPointerCapture(e.pointerId)
    const li = g.closest('li'), now = li ? min(li, g.dataset.edge) : +g.getAttribute('aria-valuenow'), box = (li ? $('.dtrack', li) : $('.dticks')).getBoundingClientRect()
    drag = { g, id: e.pointerId, x: e.clientX, now, per: (line().dataset.last - line().dataset.first) / box.width * (document.dir === 'rtl' || getComputedStyle(g).direction === 'rtl' ? -1 : 1) }
    g.classList.add('held')
  })
  document.addEventListener('pointermove', (e) => { if (drag?.id !== e.pointerId) return; const by = (e.clientX - drag.x) * drag.per; if (Math.abs(by) >= 8) slide(drag.g, Math.round((drag.now + by) / 30) * 30) })
  for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(k, (e) => { if (drag?.id === e.pointerId) { drag.g.classList.remove('held'); drag = null } })
  const clear = () => { settle(); for (const f of fields()) { behind.delete(f); f.value = f.defaultValue } if (all()) all().value = '0'; total = 0 }
  /** The minus and plus of a short part reach over its sides, but never past the end of the day. */
  const show = (part) => {
    if (part === open) return
    open?.classList.remove('opened'); open = part
    if (!part) return
    part.classList.add('opened')
    const step = $('.step', part), day = part.closest('.dtrack')?.getBoundingClientRect()
    step.style.removeProperty('--dx')
    if (!day) return
    const b = step.getBoundingClientRect(), dx = Math.max(0, day.left - b.left) - Math.max(0, b.right - day.right)
    if (Math.abs(dx) > 0.5) step.style.setProperty('--dx', `${dx}px`)
  }
  const step = (f, way) => {
    const by = way * f.closest('.step').dataset.step
    if (f === all()) { together(total + by); f.value = signed(total) } else put(f, real(f) + by)
    mark()
    const part = f.closest('.dpart'); if (part) $('[data-say]').textContent = `${part.title}: ${f.value}`
  }
  /** Listens for what happens in the prices, also when they came with a later page. */
  const on = (type, run) => document.addEventListener(type, (e) => { if (e.target.closest?.('[data-prices]')) run(e) })

  on('pointerdown', (e) => { finger = e.pointerType === 'touch' })
  // The number keeps the keyboard while its buttons are pressed.
  on('mousedown', (e) => { if (e.target.closest('.dpart button')) e.preventDefault() })
  on('click', (e) => {
    const b = e.target.closest('button'), part = e.target.closest('.dpart')
    if (b && 'alike' in b.dataset && latest) { const to = min(latest[1], latest[0]); for (const r of rows()) pull(r, latest[0], to); b.hidden = true; return mark() }
    if (b?.dataset.by) return step($('input', b.parentElement), +b.dataset.by)
    if (b && 'reset' in b.dataset) { clear(); show(null); mark(); return document.getElementById('pfor').focus({ preventScroll: true }) }
    // With a finger the first press shows minus and plus. The keyboard comes only when the number itself is pressed.
    if (part && part !== open && finger) { e.preventDefault(); if (book().contains(document.activeElement)) document.activeElement.blur() }
    if (part) show(part)
  })
  document.addEventListener('pointerdown', (e) => { if (open && !e.target.closest?.('.dpart.opened')) show(null) })
  on('focusin', (e) => { const f = e.target; show(f.closest('.dpart')); if (f.matches('.step input')) f.select() })
  on('focusout', (e) => { if (e.relatedTarget && !open?.contains(e.relatedTarget)) show(null) })
  on('keydown', (e) => {
    const f = e.target, way = { ArrowUp: 1, ArrowDown: -1 }[e.key]
    if (f.dataset.edge) { const go = way ?? { ArrowRight: 1, ArrowLeft: -1 }[e.key] * (getComputedStyle(f).direction === 'rtl' ? -1 : 1); if (go) { e.preventDefault(); slide(f, +f.getAttribute('aria-valuenow') + go * 30) } return }
    if (!f.matches('.step input')) return
    if (e.key === 'Escape' && open) { f.blur(); show(null) }
    if (way) { e.preventDefault(); step(f, way) }
    // Enter goes on to the next court, like in a sheet, so it never puts half a list live.
    if (e.key === 'Enter') {
      e.preventDefault()
      const list = fields().filter((g) => g.name[0] === f.name[0]), next = f === all() ? fields()[0] : f.dataset.price === undefined ? undefined : list[list.indexOf(f) + 1]
      ;(next ?? (unsaved ? $('[data-save]') : f)).focus()
    }
  })
  on('input', (e) => {
    const f = e.target
    if (!f.matches('.step input')) return
    if (latin(f.value) !== f.value) f.value = latin(f.value)
    if (f === all() && !Number.isNaN(amount(f.value))) together(amount(f.value))
    mark()
  })
  /** Another page or other days. The fields stay for the same courts, and what was typed with them. */
  const start = () => {
    const form = book(); open = null
    if (!form) { unsaved = total = 0; about = ''; return }
    const now = $$(':scope > input[type=hidden]').map((i) => i.value).join()
    if (now !== about && all()) all().value = '0'
    total = all() ? amount(all().value) || 0 : 0; about = now
    for (const [name, to] of [...pulled]) { const i = $(`input[data-was][name="${name}"]`); if (i) pull(i.closest('li'), name[0], +to) }
    mark(); spread()
  }
  start(); document.addEventListener('swapped', start); addEventListener('pageshow', start); addEventListener('resize', spread); document.fonts?.ready.then(spread)

  // The days are chosen in a small window over the page, which goes away with the choice.
  const chosen = () => document.querySelectorAll('.whenask, .whenpop').forEach((p) => p.matches(':popover-open') && p.hidePopover())
  document.addEventListener('submit', (e) => { if (e.target.matches('.pdates')) chosen() })
  document.addEventListener('click', (e) => { if (e.target.closest?.('.whenask a')) chosen() })
}
/* == desk, round 10 == */
// The front desk's link carries its secret after the #, where only this page sees it. It goes into the form and out of the address at once.
{
  const f = document.querySelector('[data-connect]'), code = /^#([\w-]{32})$/.exec(location.hash)?.[1]
  if (f) addEventListener('hashchange', () => { if (location.hash.length > 30) location.reload() })
  if (f && code) {
    // Another language or look starts over, so the way there keeps it.
    const keep = () => { if (document.querySelector('[name=ready], [data-connect]')) document.querySelectorAll('.top .end a[href^="/"]').forEach((a) => { a.hash = code }) }
    keep(); document.addEventListener('swapped', keep)
    history.replaceState(null, '', location.pathname); f.elements.link.value = code; f.requestSubmit()
  }
}
// Signed in at a counter that others share: half an hour without a press signs them out, and a minute before it asks. The server
// counts by itself and hears of a press at most once a minute. The time is kept for all tabs of this browser together.
if (document.body.dataset.quiet) {
  const [left, title, text, stay] = JSON.parse(document.body.dataset.quiet), HALF = 1_800_000, saved = () => { try { return Number(localStorage.quiet) || 0 } catch { return 0 } }
  let until = Date.now() + left * 1000, box
  const end = () => Math.max(until, saved())
  const press = () => {
    if (end() - Date.now() > HALF - 60_000) return
    // Too late: the server has signed them out already, and the press must not land on a page that is no longer theirs.
    if (end() <= Date.now()) return check()
    until = Date.now() + HALF; try { localStorage.quiet = until } catch { /* This tab knows it anyway. */ }
    fetch('/still', { method: 'POST', keepalive: true }).then((r) => { if (r.status === 401) location.href = '/desk' }).catch(() => {})
  }
  function check() {
    const rest = end() - Date.now()
    if (rest <= -1000) return location.replace('/desk')
    if (rest > 60_000) return box?.close()
    if (box) return
    const h = Object.assign(document.createElement('h2'), { id: 'quiet', textContent: title }), b = Object.assign(document.createElement('button'), { className: 'btn', textContent: stay })
    box = Object.assign(document.createElement('dialog'), { className: 'leaving' }); box.setAttribute('aria-labelledby', 'quiet'); box.append(h, Object.assign(document.createElement('p'), { textContent: text }), b)
    b.onclick = () => box.close(); box.onclose = () => { box.remove(); box = undefined }
    document.body.append(box); box.showModal()
  }
  for (const k of ['pointerdown', 'keydown']) addEventListener(k, (e) => { if (e.isTrusted) press() }, true)
  setInterval(check, 5000); document.addEventListener('visibilitychange', check); check()
}
// The screen on the counter: it closes when a manager disconnects it, and left alone it goes back to today with nothing open.
if (document.querySelector('[data-desk]')) {
  let used = Date.now()
  for (const k of ['pointerdown', 'keydown', 'input']) addEventListener(k, () => { used = Date.now() }, true)
  const check = async () => {
    if (document.hidden) return
    try { if ((await fetch('/desk/alive')).status === 401) return location.reload() } catch { /* Offline for a moment. */ }
    const idle = Date.now() - used, pop = document.querySelector('.pop:popover-open')
    if (idle > 300_000) { pop?.hidePopover(); if (location.search) visit('/desk') }
    // A part somebody is using is not brought up to date, and a button pressed long ago is not being used.
    if (idle > 60_000 && !document.querySelector('.pop:popover-open')) document.activeElement?.blur?.()
  }
  setInterval(check, 15_000); document.addEventListener('visibilitychange', check)
}

/* == settings, round 10 == */
// Everything here listens on the document, so it also works for a drawer that comes with a later page.
// The address says which drawer to open (?open=hours). It is brought into view when nothing after # does that already.
{
  let was = null
  const ask = () => { const key = location.pathname.startsWith('/manage/') ? new URLSearchParams(location.search).get('open') : null, d = key && document.getElementById(key), fresh = `${location.pathname} ${key}` !== was; was = `${location.pathname} ${key}`; return fresh && d?.matches('details.srow') ? d : null }
  { const d = ask(); if (d && location.hash.length < 2) d.scrollIntoView() }
  document.addEventListener('swapped', () => { const d = ask(); if (d) d.open = true })
  // A new court stands in the list above, so the form it was made with closes.
  let made = null
  document.addEventListener('submit', (e) => { made = e.target.closest('#new-court, #join')?.id }, true)
  // The parts a court has just got lie open under it, so that it shows what the press did.
  let cut = null
  const folds = (row) => document.querySelector(`[id^="parts-${row.slice(6)}-"]`)
  document.addEventListener('submit', (e) => { const row = e.target.elements.cut && e.target.closest('.srow[id^=court-]')?.id; cut = row && !folds(row) ? row : null }, true)
  document.addEventListener('swapped', () => { const d = cut && folds(cut); if (d) d.open = true; cut = null })
  // The long form closes, and a phone would be left somewhere far below it. The new court is right above.
  document.addEventListener('swapped', () => { const d = made && document.getElementById(made); if (made === 'join' && !document.querySelector('.toasts .err')) document.getElementById('courts')?.scrollIntoView({ behavior: 'instant' })
    if (d && document.querySelectorAll('#courts .srow[id^=court-]').length && !document.querySelector('.toasts .err')) { d.open = false; const y = d.getBoundingClientRect().top; if (y < 200) scrollBy({ top: y - 200, behavior: 'instant' }) } made = null })
}
// The court map editor: drag a court, or its corner, or use the arrow keys.
{
  const grid = (map) => { const s = getComputedStyle(map); return [+s.getPropertyValue('--cw'), +s.getPropertyValue('--ch')] }, read = (el) => el.dataset.parts ? ['--x', '--y', '--w', '--h'].map((k) => +el.style.getPropertyValue(k)) : el.querySelector('input').value.split(',').map(Number)
  /** The parts of a big court, which move with it. */
  const partsOf = (el) => (el.dataset.parts?.split(',') ?? []).flatMap((n) => el.parentElement.querySelector(`[data-court="${n}"]`) ?? [])
  /** A big court is the ground around its parts, wherever they are now. */
  const wrap = (map) => map.querySelectorAll('[data-parts]').forEach((el) => { const l = partsOf(el).map(read); if (!l.length) return; const x = Math.min(...l.map((b) => b[0])), y = Math.min(...l.map((b) => b[1])); for (const [k, v] of Object.entries({ x, y, w: Math.max(...l.map((b) => b[0] + b[2])) - x, h: Math.max(...l.map((b) => b[1] + b[3])) - y })) el.style.setProperty(`--${k}`, v) })
  /** Moves a big court with everything on it, as far as the map goes. */
  const shift = (el, from, dx, dy) => { const [W, H] = grid(el.parentElement), [x, y, w, h] = from[0]; dx = Math.max(-x, Math.min(W - x - w, dx)); dy = Math.max(-y, Math.min(H - y - h, dy)); partsOf(el).forEach((p, i) => { const b = from[1][i]; set(p, b[0] + dx, b[1] + dy, b[2], b[3]) }) }
  const set = (el, x, y, w, h) => {
    const [W, H] = grid(el.parentElement)
    w = Math.max(2, Math.min(W, w)); h = Math.max(2, Math.min(H, h)); x = Math.max(0, Math.min(W - w, x)); y = Math.max(0, Math.min(H - h, y))
    for (const [k, v] of Object.entries({ x, y, w, h })) el.style.setProperty(`--${k}`, v)
    const kept = el.querySelector('input'); kept.dataset.was ??= kept.value; kept.value = [x, y, w, h].join(','); touched.add(kept.form); wrap(el.parentElement)
  }
  // The tile that adds a court always stands on free ground. With none left, a button under the map takes over. The first places are V.freeSpot's.
  const settle = (map) => {
    const plus = map.querySelector('.plus'), noroom = map.closest('form').querySelector('[data-noroom]'), [W, H] = grid(map)
    const all = [...map.querySelectorAll('.vcourt')].map(read), clear = (x, y, w, h) => !all.some(([a, b, c, d]) => x - 1 < a + c && a < x + w + 1 && y - 1 < b + d && b < y + h + 1)
    const now = ['--x', '--y', '--w', '--h'].map((k) => +plus.style.getPropertyValue(k)), last = all.at(-1)
    let spot = now[2] && clear(...now) ? now : undefined
    for (const [w, h] of [[last[2], last[3]], [6, 4], [4, 3]]) for (let y = 1; !spot && y + h < H; y++) for (let x = 1; !spot && x + w < W; x++) if (clear(x, y, w, h)) spot = [x, y, w, h]
    if (spot) ['--x', '--y', '--w', '--h'].forEach((k, i) => plus.style.setProperty(k, spot[i]))
    plus.hidden = !spot; noroom.hidden = !!spot
  }
  // "Undo changes" also puts courts back where they were.
  document.addEventListener('putback', (e) => { const map = e.target.querySelector('[data-courtmap]'); if (!map) return; for (const i of map.querySelectorAll('input[data-was]')) set(i.parentElement, ...i.dataset.was.split(',').map(Number)); settle(map); touched.delete(e.target) })
  // Adding a court keeps the places that were just changed.
  document.addEventListener('formdata', (e) => { if (e.target.closest('#map-court')) document.querySelectorAll('[data-courtmap] input').forEach((i) => e.formData.set(i.name, i.value)) })
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('[data-courtmap] .vcourt')
    if (!el || e.button) return
    const map = el.parentElement, [W, H] = grid(map), from = read(el), size = e.target.classList.contains('grip'), group = el.dataset.parts && [from, partsOf(el).map(read)], box = map.getBoundingClientRect(), sx = e.clientX, sy = e.clientY
    el.setPointerCapture(e.pointerId); el.classList.add('held'); el.focus({ preventScroll: true }); e.preventDefault()
    const move = (ev) => {
      const dx = Math.round(((ev.clientX - sx) / box.width) * W), dy = Math.round(((ev.clientY - sy) / box.height) * H), [x, y, w, h] = from
      group ? shift(el, group, dx, dy) : size ? set(el, x, y, Math.min(W - x, w + dx), Math.min(H - y, h + dy)) : set(el, x + dx, y + dy, w, h)
    }
    const stop = () => { el.classList.remove('held'); settle(map); el.removeEventListener('pointermove', move) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', stop, { once: true }); el.addEventListener('pointercancel', stop, { once: true })
  })
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('[data-courtmap] .vcourt'), d = el && { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!d) return
    e.preventDefault()
    const [x, y, w, h] = read(el)
    el.dataset.parts ? shift(el, [[x, y, w, h], partsOf(el).map(read)], ...d) : e.shiftKey ? set(el, x, y, w + d[0], h + d[1]) : set(el, x + d[0], y + d[1], w, h)
    settle(el.parentElement)
  })
}
// Get found on Google: after a step is ticked, the next one that is left opens.
{
  let ticked
  document.addEventListener('submit', (e) => { ticked = e.submitter?.matches('[data-step][value="1"]') ? e.target.closest('li')?.id : undefined }, true)
  document.addEventListener('swapped', () => {
    const li = ticked && document.getElementById(ticked); ticked = undefined
    if (!li?.matches('.done')) return
    const all = [...li.parentElement.children], left = [...all.slice(all.indexOf(li) + 1), ...all].find((s) => !s.matches('.done')), d = left?.querySelector('details')
    li.querySelector('details').open = false
    if (d) { d.open = true; d.querySelector('summary').focus() }
  })
}
// The map with the pin has its own file, which only comes when there is a pin to set.
{ const pins = () => { if (document.querySelector('[data-pin]')) import('/pin.js') }; pins(); document.addEventListener('swapped', pins) }

// ---- On a phone ----
// Long pages show their first part, and of the others only the title, which already says the number. A press opens one, and it stays open.
{ const small = matchMedia('(max-width: 719px)'), open = new Set()
  const folds = () => { for (const box of document.querySelectorAll('[data-fold]')) {
    const h = box.querySelector('h2'), on = open.has(box.dataset.fold); if (!h) continue
    box.toggleAttribute('data-open', on)
    if (small.matches) { h.tabIndex = 0; h.setAttribute('role', 'button'); h.setAttribute('aria-expanded', String(on)) } else if (h.getAttribute('role') === 'button') for (const a of ['role', 'tabindex', 'aria-expanded']) h.removeAttribute(a)
  } }
  /** A link to something inside a closed part opens that part first. */
  const reach = (hash) => { const box = hash.length > 1 && document.getElementById(decodeURIComponent(hash.slice(1)))?.closest('[data-fold]'); if (box) open.add(box.dataset.fold) }
  const press = (e) => { const h = small.matches && e.target.closest?.('[data-fold] h2[role=button]'); if (!h || e.target.closest('a, button')) return; e.preventDefault(); const k = h.closest('[data-fold]').dataset.fold; if (!open.delete(k)) open.add(k); folds() }
  document.addEventListener('click', press); document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') press(e) })
  document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href*="#"]'); if (a) { reach(new URL(a.href, location).hash); folds() } }, true)
  for (const k of ['swapped', 'fresh']) document.addEventListener(k, folds)
  addEventListener('hashchange', () => { reach(location.hash); folds() }); small.addEventListener('change', folds)
  reach(location.hash); folds(); aim()
}
// The counter has two halves on a phone. The one that was open stays open, also after a payment or a new booking.
{ const root = document.documentElement, half = (k) => { root.classList.toggle('half-cal', k === 'cal'); document.querySelectorAll('[data-half]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.half === k))) }
  const now = () => { if (document.querySelector('[data-half]')) half(new URLSearchParams(location.search).get('q') ? 'now' : sessionStorage.getItem('half') ?? 'now') }
  document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-half]'); if (!b) return; sessionStorage.setItem('half', b.dataset.half); half(b.dataset.half); b.blur(); scrollTo({ top: 0, behavior: 'instant' }) })
  for (const k of ['swapped', 'fresh']) document.addEventListener(k, now); now()
}
// A sheet that came up from below is pulled down again to close it. What scrolls inside it is first at its top.
if (document.body.classList.contains('ops')) {
  import('/screen.js')
  let pull
  document.addEventListener('touchstart', (e) => {
    const box = innerWidth < 720 && e.touches.length === 1 && e.target.closest?.('.pop:popover-open'); pull = undefined
    if (!box || box.scrollTop > 0 || e.target.closest('input, select, textarea')) return
    for (let n = e.target; n !== box; n = n.parentElement) if (n.scrollTop > 0) return
    pull = { box, x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, by: 0 }
  }, { passive: true })
  document.addEventListener('touchmove', (e) => {
    if (!pull) return
    const y = e.touches[0].clientY - pull.y
    if (!pull.by && (y < -4 || Math.abs(e.touches[0].clientX - pull.x) > Math.max(8, y))) { pull = undefined; return }
    if (y < 8) return
    if (e.cancelable) e.preventDefault()
    pull.by = y; pull.box.style.translate = `0 ${y}px`
  }, { passive: false })
  const done = (e) => {
    if (!pull) return
    const { box, by, t } = pull; pull = undefined
    if (by > 110 || (by > 40 && by / (e.timeStamp - t) > .5)) { box.hidePopover(); box.style.translate = '' } else box.style.translate = ''
  }
  document.addEventListener('touchend', done); document.addEventListener('touchcancel', done)
}

// ---- The film on the page for venues, and the list of languages on the front page ----
for (const box of document.querySelectorAll('[data-filmed]')) {
  const of = [...box.querySelectorAll('[data-film]')], key = box.querySelector('button'), at = (e) => (e.localName === 'source' ? 'srcset' : 'src'), still = of.map((e) => e.getAttribute(at(e))), line = navigator.connection
  let on = false
  const show = (want) => { on = want; of.forEach((e, i) => e.setAttribute(at(e), on ? e.dataset.film : still[i])); key.textContent = on ? key.dataset.pause : key.dataset.play }
  key.onclick = () => show(!on)
  show(false); key.hidden = false
  // By itself it plays only where it costs nobody anything: no wish for less movement or less data, and a line that isn't slow.
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !line?.saveData && !/^(slow-2g|2g|3g)$/.test(line?.effectiveType ?? '')) { const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting) { eye.disconnect(); if (!on) show(true) } }, { threshold: .4 }); eye.observe(box) }
}
addEventListener('click', (e) => { for (const d of document.querySelectorAll('.tongues[open]')) if (!d.contains(e.target)) d.open = false })
addEventListener('keydown', (e) => { const d = e.key === 'Escape' && document.querySelector('.tongues[open]'); if (d) { d.open = false; d.querySelector('summary').focus() } })

// The bell opens the news over the page, and a press on one stays there too.
const news = () => import('/alerts.js')
if (location.pathname === '/alerts') news()
else {
  document.addEventListener('click', (e) => {
    const bell = e.target.closest?.('a.bell')
    if (!bell || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); news().then((n) => n.open(bell), () => location.assign(bell.href))
  })
  // Back from the page of one of them: the news is open again.
  if (history.state?.news) { const { news: _, ...state } = history.state; history.replaceState(state, ''); const bell = document.querySelector('.top .bell'); if (bell) news().then((n) => n.open(bell)) }
}

// A tester opened how a task is done. The report says so.
document.addEventListener('toggle', (e) => { const d = e.target; if (!d.open || !d.dataset?.how || d.dataset.told) return; d.dataset.told = '1'; fetch('/test/how', { method: 'POST', body: new URLSearchParams({ task: d.dataset.how }) }).catch(() => {}) }, true)

/* == A new package or membership works out its own price == */
// The usual price, the number of games and the discount give the price. Somebody who types a price sees which discount it is.
{
  const get = (f, name) => { const own = f.elements[`${name}_own`]?.value.trim(); return own ? Number(own) : f.elements[name]?.value ? Number(f.elements[name].value) : undefined }
  /** Shows a number in its cell, or in the last one when none has it. Nothing at all leaves every cell open. */
  const set = (f, name, n) => { let hit = false; for (const r of f.querySelectorAll(`input[type=radio][name=${name}]`)) { r.checked = Number(r.value) === n; hit ||= r.checked } f.elements[`${name}_own`].value = hit || n === undefined ? '' : n }
  const work = (f, from) => {
    const d = JSON.parse(f.dataset.plan), pack = d.kind === 'package', sport = f.elements.sport?.value ?? '', les = f.elements.lessons?.value === '1', n = get(f, 'games'), off = get(f, 'off'), months = get(f, 'months'), price = f.elements.price, line = f.querySelector('[data-sum]')
    const digits = Math.round(Math.log10(d.unit)), rate = (pack ? d.usual[`${les ? 'l' : 'c'}|${sport}|${f.elements.minutes.value}`] : d.usual[`m|${sport}`]) ?? 0, whole = pack ? rate * n : (rate * off * months) / 100
    const cash = (m) => new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { style: 'currency', currency: d.cur, minimumFractionDigits: Math.round(m) % d.unit ? Math.min(2, digits) : 0, maximumFractionDigits: Math.min(2, digits) }).format(m / d.unit)
    f.querySelector('[data-calc]').hidden = !rate
    if (!(whole > 0)) { line.textContent = ''; return }
    if (from === 'open' && get(f, pack ? 'cut' : 'uses') !== undefined) { /* It opens with its numbers. */ } else if (from === 'price' || from === 'open') { const typed = Number(price.value.replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632).replace('٫', '.')) * d.unit
      if (pack) { const cut = Math.round(100 - (typed * 100) / whole); set(f, 'cut', typed > 0 && cut >= 0 ? cut : undefined) } else set(f, 'uses', typed > 0 ? Math.max(1, Math.round(typed / whole)) : undefined)
    } else { const by = get(f, pack ? 'cut' : 'uses'); if (by >= 0) { const m = pack ? (whole * (100 - Math.min(100, by))) / 100 : whole * by; price.value = String(+((m >= 10 * d.unit ? Math.round(m / d.unit) * d.unit : Math.round(m)) / d.unit).toFixed(digits)) } }
    const now = Number(price.value) * d.unit, put = (k, p) => d.say[k].replace('{p}', cash(p)), sep = document.documentElement.lang === 'ar' ? '، ' : ', '
    line.textContent = !(now > 0) ? '' : pack ? `${put(les ? 'pk_one_l' : 'pk_one', now / n)}${sep}${put(now / n > rate + .5 ? 'pk_more' : 'pk_was', rate)}` : put('pk_pays', (rate * off) / 100)
  }
  addEventListener('input', (e) => {
    const f = e.target.closest?.('form[data-plan]'), { name } = e.target; if (!f || name === 'name') return
    // The last cell and the others take turns.
    if (name.endsWith('_own')) { if (e.target.value.trim()) for (const r of f.querySelectorAll(`input[type=radio][name=${name.slice(0, -4)}]`)) r.checked = false } else if (e.target.type === 'radio' && f.elements[`${name}_own`]) f.elements[`${name}_own`].value = ''
    work(f, name === 'price' ? 'price' : name)
  })
  addEventListener('toggle', (e) => { const f = e.newState === 'open' && e.target.querySelector?.('form[data-plan]'); if (f) work(f, 'open') }, true)
}
