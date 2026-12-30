// How much of the screen a page that stays still really has. Safari on an iPhone lays its bar over the lower part, and the keyboard takes even more of it.
// The styles take the height from here (--seen, --from), so what lies at the bottom of the page is never under the bar or the keyboard.
const root = document.documentElement, view = window.visualViewport, all = document.body.appendChild(document.createElement('i'))
all.setAttribute('aria-hidden', 'true'); all.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1'
const writing = () => document.activeElement?.matches?.('input:not([type=checkbox], [type=radio], [type=button], [type=submit]), textarea') ?? false
let was = ''
function measure() {
  // Somebody who enlarges the page with two fingers looks at a part of it. The page itself keeps its size.
  if (view && Math.abs(view.scale - 1) > .02) return
  const full = all.offsetHeight, seen = Math.round(Math.min(full, view?.height ?? full)), keys = writing() && full - seen > 120, from = keys ? Math.max(0, Math.round(view.offsetTop)) : 0, low = Math.max(0, full - seen - from)
  // Low counts too: when an iPhone's bars come back, the page can shrink after the part that is seen, and what lies at the bottom would stay up in the air.
  const is = `${seen} ${from} ${low} ${keys}`
  if (!seen || was === is) return
  was = is; root.style.setProperty('--seen', `${seen}px`); root.style.setProperty('--from', `${from}px`); root.style.setProperty('--low', `${low}px`); root.classList.toggle('keys', keys)
  if (keys) requestAnimationFrame(() => document.activeElement?.scrollIntoView({ block: 'nearest' }))
}
measure(); new ResizeObserver(measure).observe(all)
// The bar and the keyboard come and go a moment after the page hears of it.
let later = []
const settle = () => { measure(); later.forEach(clearTimeout); later = [60, 350, 800].map((ms) => setTimeout(measure, ms)) }
for (const e of ['resize', 'scroll']) view?.addEventListener(e, settle)
for (const e of ['resize', 'orientationchange', 'pageshow']) addEventListener(e, settle)
for (const e of ['focusin', 'focusout']) document.addEventListener(e, settle)
// A sheet that opens stands on what is true at that moment.
document.addEventListener('beforetoggle', (e) => { if (e.newState === 'open') settle() }, true)
