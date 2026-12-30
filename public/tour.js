/** The walk through a loyalty card: one press after the other, on either phone. */
const box = document.querySelector('[data-tour]'), beats = [...box.querySelectorAll('[data-beat]')], dots = [...box.querySelectorAll('.ly-dots i')], back = box.querySelector('[data-back]'), next = box.querySelector('.ly-go [data-next]'), word = next.textContent
let at = 0
const show = (n) => {
  at = (n + beats.length) % beats.length
  beats.forEach((b, i) => { b.hidden = i !== at }); dots.forEach((d, i) => d.classList.toggle('on', i === at))
  back.disabled = at === 0; next.textContent = at === beats.length - 1 ? next.dataset.again : word
}
box.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.wallet) { box.dataset.in = b.dataset.wallet; for (const w of box.querySelectorAll('[data-wallet]')) w.setAttribute('aria-pressed', String(w === b)) }
  else if ('next' in b.dataset) { show(at + 1); if (b !== next) next.focus({ preventScroll: true }) }
  else if ('back' in b.dataset) show(at - 1)
})
