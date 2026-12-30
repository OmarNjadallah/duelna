// The bell opens the news over the page somebody is on, and a booking opens in the same panel. Without this file each is a page of its own.
const box = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'pop alpop', popover: 'auto', id: 'news', tabIndex: -1 }))
box.setAttribute('role', 'dialog')
let bell, listed, at = '', asked = 0, changed = false, scrolled = 0
const venueSide = () => /^\/manage(\/|$)/.test(location.pathname)

/** Under the bell on a computer. On a phone every panel comes up from below. */
function place() {
  const r = bell?.isConnected && innerWidth >= 720 && bell.getBoundingClientRect(), rtl = document.dir === 'rtl'
  box.classList.toggle('under', !!r)
  if (r) { box.style.setProperty('--top', `${Math.max(8, r.bottom + 8)}px`); box.style.setProperty('--end', `${Math.max(12, rtl ? r.left : document.documentElement.clientWidth - r.right)}px`) }
}
addEventListener('resize', () => { if (box.matches(':popover-open')) place() })

function put(...kids) {
  box.replaceChildren(...kids); box.querySelectorAll('.js[hidden]').forEach((n) => { n.hidden = false })
  box.setAttribute('aria-labelledby', box.querySelector('h1, h2')?.id ?? '')
  if (!box.matches(':popover-open')) { place(); box.showPopover() }
}
async function load(url) {
  const r = await fetch(url), page = read(await r.text())
  if (!r.ok) throw new Error(url)
  return { page, url: r.url }
}
/** What was done is said once, and the number at the bell follows. */
function tell(page) {
  const note = page.querySelector('main > .flash'), top = page.querySelector('.top .bell'), old = document.querySelector('.top .bell')
  if (top && old) { old.setAttribute('aria-label', top.getAttribute('aria-label')); old.replaceChildren(...[...top.childNodes].map((n) => document.importNode(n, true))) }
  note?.remove()
  return note
}
const say = (note, form) => { if (note) toast(noteOf(note), note.classList.contains('err'), note.classList.contains('gone'), form) }

async function list(back) {
  const mine = ++asked, { page, url } = await load('/alerts'), note = tell(page), main = page.querySelector('main')
  if (mine !== asked) return
  // Signed out meanwhile: the page that comes instead is a page, not a panel.
  if (!page.querySelector('.al-h')) { location.assign(url); return }
  main.querySelector('[data-push]')?.remove(); at = ''
  put(...[...main.childNodes].map((n) => document.importNode(n, true))); say(note)
  if (back) { box.scrollTop = scrolled; box.querySelector(`#${back}`)?.querySelector('.al-w').focus({ preventScroll: true }) } else { box.scrollTop = 0; box.focus({ preventScroll: true }) }
}
/** The booking an alert is about. News about something else has its own page, and the panel is there again on the way back. */
async function booking(url, id, note, form) {
  const mine = ++asked, got = await load(url), line = got.page.querySelector('.bline'), more = tell(got.page)
  if (mine !== asked) return
  if (!line) { history.replaceState({ ...history.state, news: true }, ''); location.assign(got.url); return }
  await import('/calendar.js')
  line.removeAttribute('id'); at = got.url; listed = id
  const names = document.body.dataset, ul = document.createElement('ul'), top = document.createElement('div'), back = document.createElement('button'), x = document.createElement('button')
  top.className = 'al-top'; ul.className = 'list'; ul.append(document.importNode(line, true))
  back.type = x.type = 'button'; back.className = 'al-back'; back.dataset.newsList = ''; back.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>'; back.append(names.news)
  x.className = 'al-x'; x.dataset.newsShut = ''; x.setAttribute('aria-label', names.newsX); x.textContent = '×'
  const y = box.querySelector('.bline') ? box.scrollTop : 0
  top.append(back, x); put(top, ul); box.setAttribute('aria-label', line.querySelector('.bwho span')?.textContent ?? ''); box.removeAttribute('aria-labelledby'); box.scrollTop = y
  say(note ?? more, form); if (!y) back.focus({ preventScroll: true })
}

export async function open(from) {
  bell = from
  if (box.matches(':popover-open')) { box.hidePopover(); return }
  try { await list() } catch { location.assign('/alerts') }
}
box.addEventListener('toggle', (e) => {
  if (e.newState === 'open') return
  asked++
  // What was answered here shows on the page under it too.
  if (changed && venueSide()) visit(location.href, false)
  else if (changed && location.pathname === '/alerts') location.reload()
  changed = false; box.replaceChildren()
})
document.addEventListener('click', async (e) => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return
  const news = e.target.closest('a.al-w'), away = e.target.closest('[data-news-shut]')
  if (away) {
    if (box.contains(away)) { e.preventDefault(); box.hidePopover(); bell?.focus({ preventScroll: true }) }
    // On the page of its own, the way out leads to where somebody came from.
    else if (history.length > 1 && document.referrer.startsWith(`${location.origin}/`) && !document.referrer.includes('/alerts')) { e.preventDefault(); history.back() }
    return
  }
  if (e.target.closest('[data-news-list]')) { e.preventDefault(); try { await list(listed) } catch { location.assign('/alerts') } return }
  if (!news) return
  e.preventDefault(); scrolled = box.scrollTop
  if (!box.contains(news)) bell = document.querySelector('.top .bell')
  try { await booking(news.href, news.closest('.al').id) } catch { location.assign(news.href) }
}, true)
/** A press in the panel is saved, and the panel stays. */
document.addEventListener('submit', async (e) => {
  const form = e.target, by = e.submitter
  if (!box.contains(form) || e.defaultPrevented || form.getAttribute('method') !== 'post' || form.target || by?.dataset.say !== undefined) return
  e.preventDefault(); e.stopImmediatePropagation()
  if (form.dataset.sent) return
  form.dataset.sent = '1'; by?.classList.add('going')
  const one = form.elements.action?.value === 'split' && by?.value === '1'
  try {
    const r = await fetch(by?.getAttribute('formaction') ?? form.getAttribute('action'), { method: 'POST', headers: { 'x-soft': '1' }, body: new URLSearchParams(new FormData(form, by)) }), next = r.headers.get('content-type')?.includes('json') && new URL((await r.json()).to, location)
    if (!next || /\/card$/.test(next.pathname)) { location.assign(next || at || '/alerts'); return }
    changed = true
    if (!at) await list(); else { await booking(at, listed, undefined, form); if (one && box.querySelector('.till')?.dataset.step === '1') box.querySelector('.tl-ns [name=people][value="1"]')?.click() }
  } catch { toast(document.body.dataset.lost, true, false, form) } finally { delete form.dataset.sent; by?.classList.remove('going') }
}, true)
