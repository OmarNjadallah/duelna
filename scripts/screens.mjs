// The screen check: every page at every width, from the smallest phone to the widest desk.
// It opens each page once as a phone and once as a computer and pulls the window through all the widths in WIDTHS, because a page
// breaks between two devices more often than on one. It lists what is out of line, and at which widths, and takes pictures on real devices.
//   npm run demo                                  (in one window)
//   node scripts/screens.mjs [folder] [en|ar] [pages that start with this, with commas]    (in another; needs Playwright with a Chromium)
//   PICTURES=0 leaves the pictures out, WIDTHS=320,390 looks at these widths only.
// It ends with an error when it finds something, so an agent or a script can wait for "Nothing found".
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const load = () => { for (const from of [import.meta.url, '/root/']) try { return createRequire(from)('playwright') } catch { /* the next place */ } return createRequire(import.meta.url)('playwright-core') }
const { chromium } = load(), [out = 'screens', lang = 'en', only = ''] = process.argv.slice(2), base = process.env.BASE ?? 'http://localhost:3000', pictures = process.env.PICTURES !== '0'
mkdirSync(out, { recursive: true })

/** Width and height. Both sides of every width at which the styles change, and the devices people have. */
const PHONE = [[320, 480], [320, 568], [344, 742], [360, 560], [375, 553], [390, 664], [412, 760], [430, 740], [480, 800], [540, 720], [568, 320], [600, 900], [667, 375], [719, 900], [720, 900], [768, 1024], [820, 1100], [844, 390], [859, 1100], [932, 430], [1024, 1366]]
const DESK = [[720, 800], [768, 800], [800, 800], [860, 800], [900, 800], [960, 800], [1000, 800], [1024, 700], [1080, 800], [1100, 800], [1180, 800], [1220, 800], [1280, 640], [1366, 650], [1440, 800], [1536, 750], [1680, 940], [1920, 950], [2560, 1300], [3440, 1300]]
const wanted = process.env.WIDTHS?.split(',').map(Number), some = (list) => (wanted ? list.filter(([w]) => wanted.includes(w)) : list)
/** The devices whose pictures somebody looks at. */
const SHOTS = { phone: { 'small-phone': [320, 568], phone: [390, 664], sideways: [844, 390], tablet: [768, 1024] }, desk: { laptop: [1280, 640], screen: [1920, 950], wide: [2560, 1300] } }

const one = 'sample-racket-club', set = (open) => `/manage/${one}/setup?open=${open}`
const press = (sel) => async (p) => { await p.locator(sel).filter({ visible: true }).first().click({ timeout: 5000 }); await p.waitForTimeout(600) }
/** Who looks, at what, and what they press first. */
const PAGES = {
  venue: {
    home: '/manage/home', bookings: '/manage', 'bookings-one': `/manage/${one}`, 'bookings-list': `/manage/${one}?view=list`, 'bookings-week': '/manage?view=week', 'bookings-month': '/manage?view=month', 'bookings-weekly': '/manage?view=weekly', 'bookings-add': ['/manage', press('[data-add], .phonenav button, .phonenav a[href*=add]')], 'bookings-open': ['/manage', press('.bk')],
    customers: '/manage/customers', customer: `/manage/${one}/customers/3`, offers: `/manage/${one}/offers`, packages: `/manage/${one}/customers?packs=1`, coaches: '/manage?view=coaches', prices: '/manage/prices', 'prices-one': `/manage/prices?venue=${one}`, money: '/manage/money', history: '/manage/history', cash: `/manage/${one}/cash`, booking: `/manage/${one}/bookings/1`, alerts: '/alerts',
    settings: '/manage/settings?open=rules', ...Object.fromEntries(['hours', 'link', 'found', 'desk', 'about', 'people', 'period', 'remind', 'deposit', 'court-1', 'tax', 'coaches', 'shop'].map((k) => [`set-${k}`, set(k)])), 'new-venue': '/manage/new', profile: '/me/profile',
    'book-day': [`/b/${one}?style=pro&start=840`, 2000], lesson: `/b/${one}/lesson`, 'lesson-last': [`/b/${one}/lesson`, press('.le-times a')], 'book-night': [`/b/${one}?style=night&start=1200`, 2000],
  },
  desk: { counter: '/desk', 'counter-open': ['/desk', async (p) => { const half = p.locator('.dk-tabs [data-half]').last(); if (await half.isVisible()) await half.click(); await press('.bk')(p) }], 'counter-cash': ['/desk', press('[popovertarget=drawer]')] },
  booker: { map: ['/venues', 2000], 'map-venue': [`/venues#${one}`, 2500], 'map-day': [`/venues#${one}`, 2500, press('.dl-day2')], 'map-last-step': [`/venues#${one}`, 2500, press('.talk > .btn.go')], 'shop-sheet': [`/b/${one}`, async (p) => { await p.waitForTimeout(2000); await press('.talk > .btn.go')(p); await p.waitForTimeout(700); await press('.shopopen')(p) }], mine: '/mine', cards: '/me', loyalty: ['/me', press('.ly-mine a')], 'loyalty-walk': '/card/tour' },
  visitor: { front: '/', login: '/login', 'login-venue': '/login?as=venue', 'login-desk': '/login?next=/desk', 'map-visitor': ['/venues?sport=padel', 2000], 'by-phone': '/venues/cedar-padel-club', 'for-venues': '/for-venues?q=padel', 'venue-claim': '/for-venues/claim/cedar-padel-club', 'venue-add': '/for-venues/add', 'venue-sent': '/for-venues/sent', duels: '/duels', 'public-court': '/public/lantern-park', score: '/score', 'score-padel': '/score?sport=padel', privacy: '/privacy', try: '/try', 'not-found': '/nothing-here' },
  admin: { admin: '/admin', 'admin-outreach': '/admin/outreach', 'admin-people': '/admin/people', 'admin-weekly': `/admin/weekly?open=${one}`, 'admin-messages': '/admin/messages', 'admin-stats': '/admin/stats', 'admin-map': '/admin/map', 'admin-feedback': '/admin/feedback', 'admin-costs': '/admin/costs', test: '/test' },
}

/** Runs in the page. Gives one line for each thing that is out of line. */
const look = ([vw, touch]) => {
  const found = new Set(), root = document.documentElement, rtl = getComputedStyle(root).direction === 'rtl'
  const drawn = '.sr, .cbar, .demo, .atlas, .maplibregl-map, svg, canvas, [aria-hidden=true]'
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest(drawn) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }
  const name = (e) => `${e.localName}${e.id ? `#${e.id}` : ''}${[...e.classList].slice(0, 3).map((c) => `.${c}`).join('')} "${(e.innerText || e.value || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').replace(/\d+/g, '0').slice(0, 32)}"`
  /** The nearest part around it that scrolls or cuts off by itself. What lies outside of that is meant to. */
  const holder = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return p }
  const all = [...document.body.querySelectorAll('*')].filter(seen)
  if (root.scrollWidth > vw + 1) found.add(`page wider than the screen by ${root.scrollWidth - vw} px`)
  for (const e of all) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e), own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
    if ((own || e.matches('button, input, select, img')) && (r.right > vw + 1 || r.left < -1) && !holder(e)) found.add(`sticks out of the screen: ${name(e)}`)
    if (own && s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 2 && !e.closest('.board') && !/auto|scroll/.test(s.overflowX)) found.add(`cut off: ${name(e)}`)
    if (own && parseFloat(s.fontSize) < 11.5 && !/^(dev)$/i.test(e.innerText.trim())) found.add(`tiny words, ${s.fontSize}: ${name(e)}`)
    // A number, a price or a time stays on one line.
    if (own && e.matches('.num, time, bdi') && s.display === 'inline' && e.innerText.trim().length < 12 && new Set([...e.getClientRects()].map((q) => Math.round(q.top / 9))).size > 1) found.add(`a number broken over two lines: ${name(e)}`)
  }
  // Words that lie on other words.
  const words = []
  for (const e of all) { if (e.closest('.board, .vstrip, .bs, .phonenav, nav.tabs')) continue; for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) { const g = document.createRange(); g.selectNodeContents(n); const size = parseFloat(getComputedStyle(e).fontSize); /* The letters themselves, without the air over and under them. */ for (const q of g.getClientRects()) if (q.width > 3) { const air = Math.max(0, (q.height - size * .8) / 2); words.push([e, { left: q.left, right: q.right, top: q.top + air, bottom: q.bottom - air }]) } } }
  const layer = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) if (/fixed|sticky/.test(getComputedStyle(p).position) || p.matches('dialog, [popover]')) return p }
  words.sort((a, b) => a[1].top - b[1].top)
  for (let i = 0; i < words.length; i++) for (let k = i + 1; k < words.length && words[k][1].top < words[i][1].bottom - 3; k++) {
    const [a, r] = words[i], [b, q] = words[k]
    if (a !== b && !a.contains(b) && !b.contains(a) && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 3 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 3 && layer(a) === layer(b)) { if (holder(a) === holder(b)) found.add(`words on words: ${name(a)} and ${name(b)}`) }
  }
  // Things to press that stand side by side have one height and one line.
  // A field without a border sits inside the frame of its − and +, and a link is part of its sentence.
  const bare = (e) => { const s = getComputedStyle(e); return !parseFloat(s.borderTopWidth) && (e.matches('input') || /transparent|, 0\)$/.test(s.backgroundColor)) }
  const key = 'button, .btn, select, .pickb, input:not([type=checkbox], [type=radio], [type=range], [type=hidden])'
  for (const p of all) {
    const kids = [...p.children].filter((e) => seen(e) && getComputedStyle(e).position !== 'absolute'), d = getComputedStyle(p).display
    if (/flex|grid/.test(d) && !p.closest('.board')) {
      const keys = kids.map((e) => (e.matches(key) ? e : e.matches('form, label, div, span') && e.querySelectorAll(key).length === 1 ? [...e.querySelectorAll(key)].find(seen) : undefined)).filter((e) => e && !bare(e)).map((e) => [e, e.getBoundingClientRect()])
      for (let i = 1; i < keys.length; i++) {
        const [a, r] = keys[i - 1], [b, q] = keys[i], shared = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top)
        if (shared < Math.min(r.height, q.height) / 2) continue
        if (Math.abs(r.height - q.height) > 1.5) found.add(`side by side, ${Math.round(r.height)} and ${Math.round(q.height)} px high: ${name(a)} and ${name(b)}`)
        else if (Math.abs(r.top - q.top) > 1.5) found.add(`side by side, ${Math.round(Math.abs(r.top - q.top))} px out of line: ${name(a)} and ${name(b)}`)
      }
    }
    // Blocks under each other start on one line. A few pixels beside it is a mistake, more is meant.
    if (p.matches('main, section, form, .panel, .stack') && !p.closest('.board')) {
      const edge = kids.map((e) => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.height > 8 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).position === 'static' && !e.matches('.chips')).map(([e, r]) => [e, rtl ? r.right : r.left, r])
      for (let i = 1; i < edge.length; i++) { const off = Math.abs(edge[i][1] - edge[i - 1][1]); if (off > .9 && off < 7 && edge[i][2].top >= edge[i - 1][2].bottom - 1) found.add(`almost in line, ${off.toFixed(1)} px beside: ${name(edge[i][0])} under ${name(edge[i - 1][0])}`) }
    }
  }
  for (const e of all) if (e.matches('.btn, button') && !e.closest('.board')) {
    const g = document.createRange(); g.selectNodeContents(e); const lines = new Set([...g.getClientRects()].filter((q) => q.width > 2 && q.height > 9).map((q) => Math.round(q.top / 12)))
    if (touch && e.getBoundingClientRect().height < 31 && getComputedStyle(e).display !== 'inline') found.add(`low to press with a finger, ${Math.round(e.getBoundingClientRect().height)} px: ${name(e)}`)
    if (e.matches('.btn') && lines.size > 2 && e.children.length === 0) found.add(`button in three lines: ${name(e)}`)
  }
  // At the very end of the page nothing to press may lie under a bar that stands still.
  const was = scrollY; scrollTo(0, 1e6)
  if (!document.querySelector('dialog[open], :popover-open')) for (const e of document.querySelectorAll('main a, main button, main input, main select')) {
    if (!seen(e)) continue
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; const box = e.closest('.board, .sheet, .vstrip')?.getBoundingClientRect(); if (box && (y > box.bottom || y < box.top)) continue
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
    const on = document.elementFromPoint(x, y), bar = on && layer(on)
    if (bar && !bar.contains(e) && !bar.matches('.cbar') && !bar.closest('.cbar') && bar.getBoundingClientRect().top > innerHeight / 2) found.add(`under the bar at the end of the page: ${name(e)}`)
  }
  scrollTo(0, was)
  // On the map the sign of a lower price never lies on another venue's name.
  for (const sign of document.querySelectorAll('.vspot.named > small')) for (const n of document.querySelectorAll('.vspot.named > span')) {
    const r = sign.getBoundingClientRect(), q = n.getBoundingClientRect(), left = Math.max(r.left, q.left), top = Math.max(r.top, q.top), w = Math.min(r.right, q.right) - left, h = Math.min(r.bottom, q.bottom) - top
    if (n.parentElement !== sign.parentElement && w > 0 && h > 0 && document.elementFromPoint(left + w / 2, top + h / 2) === sign) found.add(`a price sign on a venue's name: ${name(n)}`)
  }
  // Lines that are too long to read on a big screen.
  for (const e of all) if (e.matches('p, li') && !e.children.length) { const size = parseFloat(getComputedStyle(e).fontSize), g = document.createRange(); g.selectNodeContents(e); const long = Math.max(0, ...[...g.getClientRects()].map((q) => q.width)); if (long > size * 66) found.add(`a line of ${Math.round(long / size * 2)} letters: ${name(e)}`) }
  return [...found]
}

const browser = await chromium.launch(), results = new Map(), kinds = { phone: { isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, desk: {} }
const note = (page, line, w, kind) => { const k = `${page}: ${line.replace(/\d+(\.\d+)? px|by \d+|of \d+/g, (m) => m.replace(/[\d.]+/, '#'))}`, had = results.get(k) ?? { page, line, at: [] }; had.at.push([kind, w]); results.set(k, had) }
/** The widths in few words: 320-390 is every width we looked at between those two. */
const spans = (at) => Object.entries({ phone: PHONE, desk: DESK }).flatMap(([kind, list]) => {
  const all = some(list).map(([w]) => w), has = new Set(at.filter(([k]) => k === kind).map(([, w]) => w)), parts = has.has(0) ? ['any width'] : []; let from
  all.forEach((w, i) => { if (has.has(w)) { from ??= w; if (!has.has(all[i + 1])) { parts.push(from === w ? `${w}` : `${from}-${w}`); from = undefined } } })
  return parts.length ? [`${kind === 'phone' ? 'touch' : 'computer'} ${parts.join(', ')}`] : []
}).join('; ')
const states = {}
await Promise.all(Object.entries({ venue: '/demo/as"]:has([value=venue])', booker: '/demo/as"]:has([value=booker])', admin: '/demo/as"]:has([value=admin])', desk: '/demo/desk"]', visitor: '' }).map(async ([who, form]) => {
  const c = await browser.newContext(), p = await c.newPage(); await p.goto(`${base}/login?switch=1&lang=${lang}`)
  if (form) { await p.locator(`form[action="${form} button`).first().click(); await p.waitForURL((u) => !u.pathname.startsWith('/login')) }
  await p.goto(`${base}/for-venues?look=light`); states[who] = await c.storageState(); await c.close()
}))
const want = (n) => !only || only.split(',').some((k) => n.startsWith(k)), jobs = []
for (const [who, list] of Object.entries(PAGES)) for (const [page, to] of Object.entries(list)) if (want(page)) for (const kind of ['phone', 'desk']) jobs.push({ who, page, to: [to].flat(), kind })
const total = jobs.length / 2, still = '.cbar,.demo{display:none!important}'
await Promise.all(Array.from({ length: +(process.env.WINDOWS ?? 8) }, async () => {
  for (let job; (job = jobs.shift());) {
    const { who, page, to: [path, ...steps], kind } = job, sizes = some(kind === 'phone' ? PHONE : DESK), shots = Object.entries(SHOTS[kind]); if (!sizes.length) continue
    const c = await browser.newContext({ ...kinds[kind], storageState: states[who], reducedMotion: 'reduce', viewport: { width: sizes[0][0], height: sizes[0][1] } }), p = await c.newPage()
    p.on('pageerror', (e) => note(page, `script error: ${e.message}`, p.viewportSize().width, kind))
    const open = async () => {
      await p.goto('about:blank'); const a = await p.goto(base + path); if (a && a.status() >= 400 && page !== 'not-found') { note(page, `answered ${a.status()}`, 0, kind); return false }
      await p.addStyleTag({ content: still }); await p.waitForTimeout(250)
      for (const s of steps) typeof s === 'number' ? await p.waitForTimeout(s) : await s(p); return true
    }
    try {
      if (pictures) for (const [device, [width, height]] of shots) { await p.setViewportSize({ width, height }); if (!(await open())) break; await p.screenshot({ path: `${out}/${page}-${device}-${lang}.jpg`, type: 'jpeg', quality: 70, fullPage: !steps.length }) }
      await p.setViewportSize({ width: sizes[0][0], height: sizes[0][1] })
      if (await open()) for (const [width, height] of sizes) { await p.setViewportSize({ width, height }); await p.waitForTimeout(steps.length ? 350 : 90); for (const l of await p.evaluate(look, [width, kind === 'phone'])) note(page, l, width, kind) }
    } catch (e) { note(page, `could not be checked: ${e.message.split('\n')[0]}`, p.viewportSize().width, kind) }
    await c.close()
  }
}))
await browser.close()
const lines = [...results.values()].sort((a, b) => a.page.localeCompare(b.page)).map(({ page, line, at }) => `${page} at ${spans(at)}: ${line}`)
writeFileSync(`${out}/found-${lang}.txt`, lines.join('\n') + '\n')
console.log(lines.join('\n')); console.log(`${total} pages${pictures ? `, pictures in ${out}/` : ''}. ${lines.length ? `${lines.length} things to look at.` : 'Nothing found.'}`)
process.exitCode = lines.length ? 1 : 0
