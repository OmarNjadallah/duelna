// The look check before a release. It opens every venue page and the booking page of the demo, on a computer and a phone,
// in light and dark, takes a picture of each and lists what usually makes a page look generated:
// a box in a box in a box, things that lie over each other, cut-off words, tiny words, and a page wider than the screen.
//   npm run demo                                  (in one window)
//   node scripts/look-check.mjs [folder] [en|ar] [pages that start with this]  (in another; needs Playwright with a Chromium)
// The list is for the machine to find. Look at the pictures too: docs/how-it-works.md, "The look check", has the questions to ask.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const load = () => { for (const from of [import.meta.url, '/root/']) try { return createRequire(from)('playwright') } catch { /* the next place */ } throw new Error('Playwright is not installed: npm i -g playwright') }
const { chromium, devices } = load(), out = process.argv[2] ?? 'look', lang = process.argv[3] ?? 'en', base = process.env.BASE ?? 'http://localhost:3000', only = process.argv[4]
mkdirSync(out, { recursive: true })
const one = 'sample-racket-club', pages = {
  home: '/manage/home', 'home-one': `/manage/home?venue=${one}`, bookings: '/manage', venue: `/manage/${one}`, list: `/manage/${one}?view=list`, week: '/manage?view=week', repeating: '/manage?view=weekly', customers: '/manage/customers', customer: `/manage/${one}/customers/3`,
  alerts: '/alerts', prices: '/manage/prices', 'prices-one': `/manage/prices?venue=${one}`, 'prices-court': `/manage/prices?venue=${one}&open=court-1`, 'prices-new': `/manage/prices?venue=${one}&open=new-court`, money: '/manage/money', settings: '/manage/settings?open=rules',
  hours: `/manage/prices?venue=${one}&open=hours`, link: `/manage/${one}/setup?open=link`, found: `/manage/${one}/setup?open=found`, desk: `/manage/${one}/setup?open=desk`, tax: `/manage/${one}/setup?open=tax`, about: `/manage/${one}/setup?open=about`, new: '/manage/new', history: '/manage/history', 'book-pro-day': `/b/${one}?style=pro&start=840`, 'book-pro-evening': `/b/${one}?style=pro&start=1200`, 'book-gamey-day': `/b/${one}?style=night&start=840`, 'book-gamey-evening': `/b/${one}?style=night&start=1200`,
}
// The dashboard of whoever runs the site.
const desk = { 'admin-today': '/admin', 'admin-outreach': '/admin/outreach', 'admin-people': '/admin/people', 'admin-weekly': '/admin/weekly?open=sample-racket-club', 'admin-messages': '/admin/messages', 'admin-stats': '/admin/stats', 'admin-map': '/admin/map', 'admin-map-page': '/admin/map?page=prices&part=venuebar:VenueBar', 'admin-feedback': '/admin/feedback', 'admin-site': '/admin/feedback?show=site', 'admin-costs': '/admin/costs' }
/** What somebody without an account comes in by. */
const doors = { front: '/', login: '/login', 'login-venue': '/login?as=venue', 'login-desk': '/login?next=/desk', map: '/venues', 'map-padel': '/venues?sport=padel', 'by-phone': '/venues/cedar-padel-club', 'for-venues': '/for-venues?q=padel', 'venue-claim': '/for-venues/claim/cedar-padel-club', 'venue-add': '/for-venues/add', 'venue-sent': '/for-venues/sent', 'my-bookings': '/mine', duels: '/duels', 'public-court': '/public/lantern-park', score: '/score', 'score-padel': '/score?sport=padel' }
/** Runs in the page. */
const look = () => {
  const found = [], seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && !e.closest('[hidden], .sr, [popover]:not(:popover-open), .cbar, .atlas, .maplibregl-map, svg') && e.checkVisibility({ opacityProperty: true }) }
  const name = (e) => `${e.localName}${e.id ? `#${e.id}` : ''}.${[...e.classList].join('.')} "${(e.innerText ?? e.value ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`
  const press = 'a, button, input, select, textarea, label, summary, .step, .seg, .switch, .chips, .rows', box = (e) => { const s = getComputedStyle(e); return ['Top', 'Bottom', 'Left', 'Right'].every((k) => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Color`] !== 'rgba(0, 0, 0, 0)') && !e.matches(press) && !e.closest('.board') }
  if (document.documentElement.scrollWidth > innerWidth) found.push(`wider than the screen by ${document.documentElement.scrollWidth - innerWidth}`)
  const all = [...document.querySelectorAll('main *')].filter(seen)
  for (const e of all) {
    if (box(e)) { let deep = 0; for (let p = e.parentElement; p; p = p.parentElement) if (box(p)) deep++; if (deep >= 2) found.push(`box in a box in a box: ${name(e)}`) }
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()), s = getComputedStyle(e)
    if (own && parseFloat(s.fontSize) < 12) found.push(`tiny words, ${s.fontSize}: ${name(e)}`)
    // A booking in the calendar is as wide as its court, and opens with everything in it. A link to copy may be longer than its field.
    if ((own || e.matches('input:not([readonly])')) && s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 2 && !e.closest('.board')) found.push(`cut off: ${name(e)}`)
  }
  // Only the outer part of something to press counts, and a big link that covers its row is meant to lie over it.
  const keys = all.filter((e) => e.matches('a, button, select, .btn, .seg') && !e.parentElement.closest('a, button, .btn, .seg')).map((e) => [e, e.getBoundingClientRect()])
  // The row of buttons at the bottom of a phone stands still while the page moves under it.
  for (const [i, [a, r]] of keys.entries()) for (const [b, q] of keys.slice(i + 1)) if (!a.contains(b) && !a.matches('.whole') && !b.matches('.whole') && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 3 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 8 && !a.closest('.board, .bs, .vstrip, .calbar') && !b.closest('.board, .bs, .vstrip, .calbar') && !!a.closest('nav.tabs') === !!b.closest('nav.tabs')) found.push(`over each other: ${name(a)} and ${name(b)}`)
  return [...new Set(found)]
}
const browser = await chromium.launch()
let count = 0
await Promise.all(Object.entries({ computer: { viewport: { width: 1470, height: 900 } }, phone: devices['iPhone 13'] }).map(async ([kind, frame]) => {
  const page = await (await browser.newContext({ ...frame, reducedMotion: 'reduce' })).newPage()
  page.on('pageerror', (e) => { count++; console.log(`${kind}: script error: ${e.message}`) })
  await page.goto(`${base}/login?switch=1&lang=${lang}`)
  await page.locator('form[action="/demo/as"]:has([value=venue]) button').first().click(); await page.waitForURL('**/manage/home')
  // What somebody who only books sees: the map, and one venue open on it.
  const booker = await (await browser.newContext({ ...frame, reducedMotion: 'reduce' })).newPage()
  await booker.goto(`${base}/login?switch=1&lang=${lang}`); await booker.locator('form[action="/demo/as"]:has([value=booker]) button').click(); await booker.waitForURL('**/venues')
  if (!only) for (const what of ['map', 'day', 'days', 'sure']) {
    const mode = 'dark'; await booker.goto('about:blank'); await booker.goto(`${base}/venues`); if (what !== 'map') { await booker.goto('about:blank'); await booker.goto(`${base}/venues#${one}`) } await booker.waitForTimeout(2500)
    if (what === 'days') await booker.locator('.dl-day2').click(); if (what === 'sure') { await booker.locator('.talk > .btn.go').click(); await booker.locator('.dl-form form').waitFor(); await booker.waitForTimeout(600) }
    await booker.screenshot({ path: `${out}/${what}-${kind}-${mode}-${lang}.jpg`, type: 'jpeg', quality: 80 })
    for (const l of await booker.evaluate(look)) { count++; console.log(`${what}, ${kind}: ${l}`) }
    // Every sport can be read once it is chosen, also on a small phone.
    if (what === 'map') {
      if (kind === 'phone') await booker.setViewportSize({ width: 360, height: 664 })
      for (const l of await booker.evaluate(() => { const s = document.querySelector('[data-kind]'), cut = []; for (const o of s.options) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); if ([...document.querySelectorAll('.oneline .pickb, .oneline .pickb *')].some((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)) cut.push(`cut off: the sport "${o.text}"`) } return cut })) { count++; console.log(`${what}, ${kind}: ${l}`) }
      await booker.setViewportSize(frame.viewport)
    }
  }
  // The counter, as the cashier sees it.
  if (!only || 'counter'.startsWith(only)) {
    const counter = await (await browser.newContext({ ...frame, reducedMotion: 'reduce' })).newPage()
    await counter.goto(`${base}/login?switch=1&lang=${lang}`); await counter.locator('form[action="/demo/desk"] button').first().click(); await counter.waitForURL('**/desk'); await counter.waitForTimeout(500)
    await counter.screenshot({ path: `${out}/counter-${kind}-light-${lang}.jpg`, fullPage: true, type: 'jpeg', quality: 80 }); for (const l of await counter.evaluate(look)) { count++; console.log(`counter, ${kind}: ${l}`) }
  }
  // Without an account.
  const visitor = await (await browser.newContext({ ...frame, reducedMotion: 'reduce' })).newPage()
  for (const mode of ['light', 'dark']) {
    await visitor.goto(`${base}/for-venues?look=${mode}`); await visitor.goto(`${base}/login?lang=${lang}`)
    for (const [what, path] of Object.entries(doors)) {
      if (only && !what.startsWith(only)) continue
      const answer = await visitor.goto(base + path), list = answer.ok() ? await visitor.evaluate(look) : [`answered ${answer.status()}`]
      await visitor.screenshot({ path: `${out}/${what}-${kind}-${mode}-${lang}.jpg`, fullPage: true, type: 'jpeg', quality: 80 })
      if (mode === 'light') for (const l of list) { count++; console.log(`${what}, ${kind}: ${l}`) }
    }
  }
  const boss = await (await browser.newContext({ ...frame, reducedMotion: 'reduce' })).newPage()
  boss.on('pageerror', (e) => { count++; console.log(`${kind}: script error: ${e.message}`) })
  await boss.goto(`${base}/login?switch=1&lang=${lang}`); await boss.locator('form[action="/demo/as"]:has([value=admin]) button').first().click(); await boss.waitForURL((u) => !u.pathname.startsWith('/login'))
  for (const mode of ['light', 'dark']) for (const [who, home, list] of [[page, '/manage', pages], [boss, '/admin', desk]]) {
    await who.goto(`${base}${home}?look=${mode}`)
    for (const [what, path] of Object.entries(list)) {
      if (only && !what.startsWith(only)) continue
      const answer = await who.goto(base + path); await who.waitForTimeout(what.startsWith('book-') ? 2200 : 350)
      const found = answer.ok() ? await who.evaluate(look) : [`answered ${answer.status()}`]
      await who.screenshot({ path: `${out}/${what}-${kind}-${mode}-${lang}.jpg`, fullPage: true, type: 'jpeg', quality: 80 })
      if (mode === 'light') for (const l of found) { count++; console.log(`${what}, ${kind}: ${l}`) }
    }
  }
}))
await browser.close()
console.log(`${only ? Object.keys({ ...pages, ...desk, ...doors }).filter((k) => k.startsWith(only)).length : Object.keys({ ...pages, ...desk, ...doors }).length + 5} pages, pictures in ${out}/. ${count ? `${count} things to look at.` : 'Nothing found.'}`)
