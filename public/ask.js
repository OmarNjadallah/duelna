// The request to a venue that hasn't joined, in two steps: what is asked for, then the message with its link. The person sends it from their own WhatsApp.
const box = document.getElementById('ask'), form = box.querySelector('form'), f = form.elements, ready = box.querySelector('[data-ready]'), go = ready.querySelector('[data-send]'), oops = form.querySelector('[data-oops-text]'), next = form.querySelector('button')
/** Hours of today that are over can't be asked for. */
function hours() {
  const today = f.day.selectedIndex === 0, now = Number(box.dataset.now)
  for (const o of f.start.options) o.disabled = today && Number(o.value) <= now
  if (f.start.selectedOptions[0]?.disabled ?? true) { const free = [...f.start.options].find((o) => !o.disabled); if (free) free.selected = true; else { f.day.selectedIndex = 1; for (const o of f.start.options) o.disabled = false } }
}
const step = (sent) => { form.hidden = sent; ready.hidden = !sent; box.scrollTop = 0 }
document.addEventListener('click', (e) => {
  const from = e.target.closest?.('[data-ask]'); if (!from) return
  f.venue.value = from.dataset.ask; document.getElementById('ask-t').textContent = from.dataset.name
  const plays = from.dataset.plays.split(' '), want = document.querySelector('[data-kind]')?.value
  for (const o of f.sport.options) o.hidden = o.disabled = !plays.includes(o.value)
  f.sport.value = plays.includes(want) ? want : plays[0]; f.sport.closest('label').hidden = plays.length < 2
  hours(); oops.hidden = true; step(false); box.showModal(); f.day.focus({ preventScroll: true })
})
form.addEventListener('input', hours)
form.addEventListener('submit', async (e) => {
  e.preventDefault(); if (next.disabled) return
  next.disabled = true; oops.hidden = true
  let r; try { r = await (await fetch(form.action, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams(new FormData(form)) })).json() } catch { /* no connection */ }
  next.disabled = false
  if (!r?.to) { oops.textContent = r?.error ?? box.dataset.oops; oops.hidden = false; return }
  ready.querySelector('output').textContent = r.text; go.href = r.to; ready.querySelector('[data-seen]').href = r.page; step(true); go.focus({ preventScroll: true })
})
box.querySelector('[data-ask-shut]').addEventListener('click', () => box.close())
box.addEventListener('click', (e) => { if (e.target === box) box.close() })
