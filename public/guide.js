// Forms that ask one thing after the other (src/web/guide.tsx). This file turns the steps and says on the last one what a save will do.
// Without it every step stands on the page, one under the other, and the form works the same.
const ar = document.documentElement.lang === 'ar', lang = ar ? 'ar-u-nu-latn' : 'en-US'
const guides = () => document.querySelectorAll('[data-guide]'), steps = (f) => [...f.querySelectorAll('.gstep')], at = (f) => Number(f.dataset.at) || 1
const put = (text, o) => text.replace(/\{(\w)\}/g, (_, k) => o[k] ?? ''), W = (f) => (f.words ??= JSON.parse(f.dataset.words))
const inside = (el) => [...el.querySelectorAll('input, select, textarea')]
/** The answer to one question. Of several buttons it is the chosen one. */
/** Numbers typed with Arabic digits count like the others. */
const western = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace('٫', '.')
const value = (f, name) => { const e = f.elements[name]; return !e || (name === 'peak_price' && f.elements.flat?.checked) ? '' : e.type === 'checkbox' ? (e.checked ? '1' : '0') : /^(decimal|numeric)$/.test(e.inputMode ?? '') ? western(e.value).trim() : (e.value ?? '').trim() }
const clock = (s) => { const [h, m] = s.split(':').map(Number); return new Intl.DateTimeFormat(ar ? lang : 'en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format((h * 60 + m) * 6e4) }
const date = (s) => new Intl.DateTimeFormat(ar ? lang : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(s))
const cash = (n, cur) => new Intl.NumberFormat(lang, { style: 'currency', currency: cur, minimumFractionDigits: n % 1 ? 2 : 0 }).format(n)
const unit = (n, of) => (of ? new Intl.NumberFormat(ar ? lang : 'en', { style: 'unit', unit: of, unitDisplay: of === 'percent' ? 'short' : 'long' }).format(n) : String(n))
const open = (f) => value(f, 'closed') === '1' ? W(f).closed : value(f, 'around') === '1' ? W(f).hr_24 : value(f, 'open') && value(f, 'close') ? `${clock(value(f, 'open'))} – ${clock(value(f, 'close'))}` : ''
/** What a court is made of: the courts that were chosen, and the new ones typed under them. */
const made = (box) => box ? [...[...box.querySelectorAll('[name=parts]:checked')].map((i) => i.closest('label').textContent.trim()), ...[...box.querySelectorAll('[data-piece]:not([hidden]) input[name^=piece]:first-child')].filter((i) => i.value.trim()).map((i) => { const p = Number(i.parentElement.querySelector('[data-like=price]').value), cur = i.form.dataset.cur; return cur && p ? `${i.value.trim()} (${cash(p, cur)})` : i.value.trim() })] : []
/** The price of a part, or of a court that joins others, until somebody types another. shareOf in src/core/venues.ts does the same. */
function share(f) {
  const n = Number(value(f, 'cut')); if (n) for (const [to, from] of [['part_price', 'price'], ['part_peak', 'peak_price']]) { const i = f.elements[to], whole = Number(value(f, from)); if (i && !i.dataset.own) i.value = whole ? String(Math.max(1, Math.round(whole / n * 2)) / 2) : '' }
}
/** Two courts or more, of one sport, unless they share a floor. */
function joining(f) {
  const ticks = [...f.querySelectorAll('[name=parts]')], mixed = f.elements.mixed?.checked, of = (i) => i.closest('[data-jo-sport]').dataset.joSport, first = ticks.find((i) => i.checked)
  for (const i of ticks) { i.disabled = !mixed && !!first && of(i) !== of(first) || ticks.some((o) => o !== i && o.checked && !i.checked && o.dataset.on.split(' ').some((n) => i.dataset.on.split(' ').includes(n))); if (i.disabled) i.checked = false }
  const on = ticks.filter((i) => i.checked), put = (k, v) => { const i = f.elements[k]; if (!i.dataset.own && i !== document.activeElement) i.value = on.length > 1 ? v : '' }, sum = (k) => String(on.reduce((n, i) => n + Number(i.dataset[k]), 0))
  put('name', on.map((i) => i.dataset.name).join(' + ').slice(0, 40)); put('price', sum('price')); put('peak_price', sum('peak'))
  ticks[0].setCustomValidity(on.length < 2 ? f.dataset.two : '')
}
/** The answer of a step in words. */
const SAY = {
  what: (f) => [value(f, 'name'), f.elements.sport.selectedOptions[0]?.text, value(f, `side_${value(f, 'sport')}`) && f.elements[`side_${value(f, 'sport')}`].selectedOptions[0].text, value(f, 'cover') && f.elements.cover.selectedOptions[0].text].filter(Boolean).join(ar ? '، ' : ', '),
  open,
  day: (f) => { const w = W(f), day = value(f, 'price'), late = value(f, 'peak_price'), say = (n) => (Number(n) ? cash(Number(n), f.dataset.cur) : w.p_free); return !day ? '' : `${open(f)}${ar ? '، ' : ', '}${late && Number(late) !== Number(day) ? put(w.gd_price2, { a: say(day), b: say(late), c: clock(value(f, 'peak_from') || '17:00') }) : put(w.gd_price, { a: say(day) })}` },
  parts: (f) => { const b = f.querySelector('[name=cut]:checked'), n = Number(value(f, 'part_price')); return b.closest('label').textContent.trim() + (b.value !== '0' && n ? ` (${cash(n, f.dataset.cur)})` : '') },
  when: (f) => { const a = value(f, 'from'), b = value(f, 'to'); return !a ? '' : [value(f, 'name'), a === b || !b ? date(a) : `${date(a)} – ${date(b)}`].filter(Boolean).join(': ') },
}
/** What a save changes at one venue, as lines. Nothing is said about what stays. */
function changes(f, now, fields, was) {
  const w = W(f), out = []
  if (f.dataset.guide === 'period') return open(f) === was ? [] : [put(w.gd_instead, { b: open(f), a: was })]
  for (const [k, o] of Object.entries(fields)) {
    const to = value(f, k), from = String(now[k] ?? '')
    if (to === '' || (k === 'pay_to' && !Number(value(f, 'deposit')))) continue
    const word = (v) => { const radio = [...f.querySelectorAll(`input[type=radio][name="${k}"]`)].find((r) => r.value === v); return radio ? radio.closest('label').querySelector('b').textContent : o.none && !(o.unit ? Number(v) : v) ? o.none : o.unit ? unit(Number(v), o.unit) : v }
    if (o.unit ? Number(to) === Number(from) : to === from) continue
    out.push(put(w.gd_from, { c: o.l, b: word(to), a: word(from) }))
  }
  return out
}
/** Smaller courts of a combined one, in the form of a new court and in that of one that is there. New ones begin with an equal share of the price, until somebody types another. */
function pieces(f) {
  const box = f.querySelector('[data-parts-of]'); if (!box) return
  const rows = [...box.querySelectorAll('[data-piece]')], add = box.querySelector('[data-piece-add]'), ticks = [...box.querySelectorAll('[name=parts]')]
  // Courts of the court's own sport stand first, all others under the fold.
  const main = box.querySelector('[data-sp-main]'), rest = box.querySelector('[data-sp-rest]')
  if (main) { for (const g of box.querySelectorAll('[data-sp]')) { const to = g.dataset.sp === value(f, 'sport') ? main : rest; if (g.parentElement !== to) to.append(g) }
    const t = box.querySelector('[data-sp-t]'); if (t) t.hidden = !main.children.length; box.querySelector('[data-sp-else]').hidden = !rest.children.length }
  if (!box.dataset.on) { box.dataset.on = 1; rows.forEach((r) => { r.hidden = ![...r.querySelectorAll('input')].some((i) => i.value) }); box.querySelectorAll('.js').forEach((b) => { b.hidden = false }) }
  // The courts of a chosen combined court come with it.
  const under = ticks.filter((i) => i.checked && i.dataset.of).flatMap((i) => i.dataset.of.split(' ').map((n) => [n, i]))
  for (const i of ticks) { i.disabled = under.some(([n, o]) => o !== i && (i.dataset.of ? i.dataset.of.split(' ').length < o.dataset.of.split(' ').length && i.dataset.of.split(' ').every((k) => o.dataset.of.split(' ').includes(k)) : n === i.value)); if (i.disabled) i.checked = false }
  const on = rows.filter((r) => !r.hidden), all = on.length + ticks.filter((i) => i.checked).length
  if (add) { box.querySelector('.pc-head').hidden = !on.length; add.hidden = on.length === rows.length }
  for (const r of on) for (const i of r.querySelectorAll('[data-like]')) {
    const whole = Number(value(f, i.dataset.like)); if (!i.dataset.own) i.value = whole && all ? String(Math.round(whole / Math.max(2, all))) : ''
    if (i.dataset.like === 'price') i.required = !!r.querySelector('input').value.trim()
  }
  const alone = !on.length && !ticks.some((i) => i.checked), first = on[0]?.querySelector('input') ?? add
  for (const i of rows.map((r) => r.querySelector('input'))) i.setCustomValidity('')
  ticks[0]?.setCustomValidity('')
  if (!alone && made(box).length < 2) (on.map((r) => r.querySelector('input')).find((i) => !i.value.trim()) ?? ticks.find((i) => !i.disabled) ?? first).setCustomValidity?.(box.dataset.two)
}
document.addEventListener('click', (e) => {
  const add = e.target.closest?.('[data-piece-add]'), off = e.target.closest?.('[data-piece-off]'), f = (add ?? off)?.closest('form'); if (!f) return
  const box = f.querySelector('[data-parts-of]')
  if (add) { const list = [...box.querySelectorAll('[data-piece]')].filter((r) => r.hidden), n = list.length === box.querySelectorAll('[data-piece]').length && !box.querySelector('[name=parts]:checked') ? 2 : 1; for (const r of list.slice(0, n)) r.hidden = false; list[0].querySelector('input').focus() }
  else { const r = off.closest('[data-piece]'); r.hidden = true; for (const i of r.querySelectorAll('input')) { i.value = ''; delete i.dataset.own; i.required = false; i.setCustomValidity('') } box.querySelector('[data-piece-add]').focus() }
  f.dispatchEvent(new Event('input', { bubbles: true })); f.matches('[data-guide]') ? tell(f) : pieces(f)
})
/** One more court of the pressed sport: its hours, prices and next name are written in the form, where each can still be changed. */
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-like-court]'), f = b?.closest('form'); if (!f) return
  for (const o of b.parentElement.children) o.setAttribute('aria-pressed', String(o === b))
  for (const [k, v] of Object.entries(JSON.parse(b.dataset.likeCourt))) { const i = f.elements[k]; if (!i) continue
    if (i.type === 'checkbox') i.checked = v; else i.value = v
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })) }
  tell(f)
})
function tell(f) {
  // Half a padel court is no game, so a sport like that is not asked how it is divided.
  const cut = f.querySelector('[data-splits]')
  if (cut) { const can = cut.dataset.splits.split(' ').includes(value(f, 'sport')); cut.closest('.gstep').dataset.skip = can ? '' : '1'; f.querySelector(`.gway [data-goto="${cut.closest('.gstep').dataset.n}"]`).closest('li').hidden = !can; [...f.querySelectorAll('.gway li:not([hidden]) i')].forEach((i, n) => { i.textContent = n + 1 }); if (!can) cut.querySelector('[name=cut][value="0"]').checked = true }
  // A deposit has to say where it is sent, when a venue has nothing written down yet.
  for (const i of f.querySelectorAll('[data-needs]')) i.required = Number(value(f, i.dataset.needs)) > 0
  pieces(f); share(f)
  const w = W(f), last = steps(f).at(-1), save = f.querySelector('[data-save]')
  // The hours of a closed period, and what a court is made of, are only asked when they count.
  for (const el of f.querySelectorAll('[data-if]')) { const [k, v] = el.dataset.if.split('='); el.hidden = value(f, k) !== v }
  const eg = f.querySelector('[data-eg]'); if (eg) { const n = Number(value(f, 'tax')), all = 20; eg.hidden = !(n > 0); eg.textContent = put(w.gd_tax_eg, { a: cash(all, f.dataset.cur), b: cash(Math.round((all - all / (1 + n / 100)) * 100) / 100, f.dataset.cur) }) }
  const sum = f.querySelector('[data-gsum]')
  if (sum) {
    sum.hidden = false
    sum.replaceChildren(...steps(f).slice(0, -1).flatMap((s) => {
      const text = !s.dataset.skip && SAY[s.dataset.k]?.(f); if (!text) return []
      const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd'), b = document.createElement('button')
      dt.textContent = f.querySelector(`.gway [data-goto="${s.dataset.n}"] span`).textContent; dd.textContent = text; b.type = 'button'; b.className = 'bk-link'; b.dataset.goto = s.dataset.n; b.textContent = w.gd_change; b.setAttribute('aria-label', `${w.gd_change}: ${dt.textContent}`); row.append(dt, dd, b); return [row]
    }))
  }
  const eff = last.querySelector('.geff'); if (!eff) return
  const fields = JSON.parse(eff.dataset.fields); let some = false
  for (const s of eff.querySelectorAll('[data-effect]')) {
    const on = s.closest('label')?.querySelector('input').checked ?? true, list = on ? changes(f, JSON.parse(s.dataset.effect), fields, s.dataset.was) : []
    if (list.length) some = true
    s.classList.toggle('new', list.length > 0)
    s.replaceChildren(...(list.length ? list : [put(w.gd_same, { a: s.dataset.was })]).map((text) => Object.assign(document.createElement('span'), { textContent: text })))
  }
  // A save that would change nothing is not offered.
  save.disabled = !some
}
function show(f, n, move) {
  const all = steps(f); n = Math.max(1, Math.min(all.length, n)); f.dataset.at = n
  for (const s of all) s.hidden = Number(s.dataset.n) !== n
  for (const b of f.querySelectorAll('.gway button')) { const k = Number(b.dataset.goto); b.toggleAttribute('data-done', k < n); if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current') }
  f.querySelector('.gnav [data-goto=back]').hidden = n === 1; f.querySelector('.gnav [data-goto=next]').hidden = n === all.length; f.querySelector('[data-save]').hidden = n !== all.length
  tell(f)
  if (move) all[n - 1].querySelector('h4').focus({ preventScroll: true })
}
/** The first step before `n` with an answer that is missing or wrong. */
const stuck = (f, n) => { tell(f); return steps(f).slice(0, n - 1).find((s) => inside(s).some((i) => !i.closest('[data-if][hidden]') && !i.checkValidity())) }
function go(f, n) {
  // A step that has nothing to ask is passed over, in both directions.
  tell(f); if (steps(f)[n - 1]?.dataset.skip) n += n > at(f) ? 1 : -1
  const bad = n > at(f) && stuck(f, n)
  if (!bad) return show(f, n, true)
  show(f, Number(bad.dataset.n)); inside(bad).find((i) => !i.closest('[data-if][hidden]') && !i.checkValidity())?.reportValidity()
}
document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-goto]'), f = b?.closest('[data-guide]'); if (!f) return; const to = b.dataset.goto; go(f, to === 'next' ? at(f) + 1 : to === 'back' ? at(f) - 1 : Number(to)) })
// Enter goes on to the next step, and saves only on the last one.
document.addEventListener('keydown', (e) => { const f = e.target.closest?.('[data-guide]'); if (e.key === 'Enter' && f && e.target.matches('input') && at(f) < steps(f).length) { e.preventDefault(); go(f, at(f) + 1) } })
for (const k of ['input', 'change']) document.addEventListener(k, (e) => {
  if (e.target.dataset?.like) { if (e.target.value) e.target.dataset.own = 1; else delete e.target.dataset.own }
  const plain = e.target.closest?.('form:not([data-guide])'); if (plain) { if ('join' in plain.dataset) return joining(plain); share(plain); return pieces(plain) }
  const f = e.target.closest?.('[data-guide]'); if (!f) return
  // A period of one day needs one date.
  if (e.target.name === 'from' && k === 'change') { const to = f.elements.to; if (to && e.target.value && (!to.value || to.value < e.target.value)) to.value = e.target.value }
  tell(f)
})
document.addEventListener('reset', (e) => { if (e.target.matches('[data-guide]')) setTimeout(() => show(e.target, 1)) })
const all = () => { guides().forEach((f) => show(f, at(f))); document.querySelectorAll('form:not([data-guide]) [data-parts-of]').forEach((b) => pieces(b.closest('form'))); document.querySelectorAll('form[data-join]').forEach(joining) }
all(); document.addEventListener('swapped', all); addEventListener('pageshow', all)
