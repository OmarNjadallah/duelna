// The still picture of a city's map on the front page: light and dark, with names in English and in Arabic. Run it again when the map or its colours change.
//   npm run demo                               (in one window)
//   npx tsx scripts/map-picture.mjs [city]        (in another; needs a Chromium, in CHROMIUM if Playwright has none)
// What part it shows stands in src/web/front-map.ts, which puts the venues on it.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const load = () => { for (const from of [import.meta.url, '/root/']) try { return createRequire(from)('playwright-core') } catch { /* the next place */ } throw new Error('Playwright is not installed: npm i') }
const { FRAMES } = await import('../src/web/front-map.ts'), city = process.argv[2] ?? 'amman', frame = FRAMES[city], base = process.env.BASE ?? 'http://localhost:3000'
const browser = await load().chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
// The small one shows the same part on a phone's measure, so its names can still be read there.
const sizes = [['', frame.w, .72], ['-small', 430, .7]]
await Promise.all(['en', 'ar'].flatMap((lang) => ['light', 'dark'].flatMap((look) => sizes.map(async ([name, w, quality]) => {
  const h = Math.round(frame.h * w / frame.w), page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })).newPage()
  await page.goto(`${base}/privacy?look=${look}`)
  await page.evaluate(async ({ lang, city, frame, zoom }) => {
    const [{ Map: GL }, { look }] = await Promise.all([import('/map/maplibre-gl.mjs'), import('/city.js')]), { ground, city: layers } = look()
    document.documentElement.style.cssText = 'overflow:hidden;scrollbar-gutter:auto'; const box = document.createElement('div'); box.style.cssText = 'position:fixed;inset:0;z-index:999'; document.body.append(box)
    // A name that only exists in the other script is left out, so the picture reads as one language.
    const base = layers(lang).filter((l) => l.id !== 'streets').map((l) => l.id === 'names' ? { ...l, filter: ['all', ['has', lang], ['in', ['get', 'k'], ['literal', ['city', 'town', 'area']]]] } : l)
    const map = new GL({ container: box, attributionControl: false, interactive: false, fadeDuration: 0, center: [frame.lng, frame.lat], zoom, style: { version: 8, sources: { city: { type: 'vector', tiles: [`${location.origin}/map/${city}/{z}/{x}/{y}`], maxzoom: 14 } }, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': ground } }, ...base] } })
    await new Promise((done) => map.once('idle', done))
    // A name too near the side would be cut in half.
    const near = map.queryRenderedFeatures({ layers: ['names'] }).filter((f) => { const p = map.project(f.geometry.coordinates), n = f.properties[lang].length * 5; return p.x < n || p.x > box.clientWidth - n || p.y < 14 || p.y > box.clientHeight - 14 }).map((f) => f.properties[lang])
    if (near.length) { map.setFilter('names', ['all', map.getFilter('names'), ['!', ['in', ['get', lang], ['literal', near]]]]); await new Promise((done) => map.once('idle', done)) }
  }, { lang, city, frame, zoom: frame.zoom + Math.log2(w / frame.w) })
  // The browser itself writes the webp, twice as fine for sharp screens.
  const shot = (await page.screenshot({ type: 'png' })).toString('base64')
  const data = await page.evaluate(async ({ shot, w, h, quality }) => { const i = new Image(); i.src = `data:image/png;base64,${shot}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, w, h); return c.toDataURL('image/webp', quality) }, { shot, w: w * 2, h: h * 2, quality })
  writeFileSync(`public/map-${city}-${lang}-${look}${name}.webp`, Buffer.from(data.split(',')[1], 'base64'))
}))))
await browser.close()
