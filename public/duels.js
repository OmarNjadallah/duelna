// A game: its page brings itself up to date, and the counter keeps the score, also without a connection.
import { ahead, count, gain, letter, stake } from '/score.js'

const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const pop = (e) => { if (!still) e.animate?.([{ transform: 'scale(1.18)' }, { transform: 'none' }], { duration: 180 }) }
/** A set that its side lost is quiet. The one being played never is. */
const less = (s, n, i) => s.sets[n][i] <= s.sets[n][1 - i] && !(s.live && n === s.sets.length - 1)
const put = (e, tag, list) => e.replaceChildren(...list.map(([text, cls]) => Object.assign(document.createElement(tag), { textContent: text, className: cls })))

// ---- The page of a game ----
const page = document.querySelector('[data-duel]')
if (page) {
  // The points of the counter are safe on the server once the game has a score.
  if (!document.querySelector('[data-board]')) try { localStorage.removeItem(`score/${page.dataset.duel}`) } catch { /* A private window keeps nothing. */ }
  // What the game brought is shown once as it happens, and stands still after that.
  const won = page.querySelector('[data-won]')
  if (won && !still) try { const k = `won/${won.dataset.won}`; if (!localStorage.getItem(k)) { localStorage.setItem(k, '1'); won.classList.add('now') } } catch { /* The same. */ }
  /** The rows of the board, drawn again when a point was made. */
  const draw = (board, log) => {
    const s = count(board.dataset.board, log)
    for (const [i, tr] of [...board.querySelectorAll('tr')].entries()) {
      const pt = s.kind === 'rally' ? undefined : s.big[i], old = tr.querySelector('.pt')?.textContent
      for (const td of tr.querySelectorAll('td')) td.remove()
      for (const [n, q] of s.sets.entries()) tr.append(Object.assign(document.createElement('td'), { textContent: q[i], className: less(s, n, i) ? 'less' : '' }))
      if (pt !== undefined) { const td = Object.assign(document.createElement('td'), { textContent: pt, className: 'pt' }); tr.append(td); if (old !== pt) pop(td) }
    }
  }
  let drawn
  const look = async () => {
    if (document.hidden) return
    const now = await fetch(`/duels/${page.dataset.duel}/live`, { headers: { 'x-live': '1' } }).then((r) => r.ok ? r.json() : undefined).catch(() => undefined), board = document.querySelector('[data-board]')
    if (!now) return
    if (board && now.log !== drawn) draw(board, drawn = now.log)
    // Never while somebody is choosing or typing.
    if (now.key !== page.dataset.key && !document.querySelector('.asks :checked, .hand[open], .sure[open], .cbox, .commenting') && !document.activeElement?.closest('main form')) location.reload()
  }
  setInterval(look, page.dataset.soon ? 4000 : 9000); document.addEventListener('visibilitychange', look)
}

// ---- The counter ----
const box = document.querySelector('[data-count]')
if (box) {
  import('/screen.js')
  const D = JSON.parse(box.dataset.count), key = `score/${D.game ?? D.sport}`, says = box.querySelector('[data-says]'), usual = says.textContent, sure = box.querySelector('dialog')
  const kept = (() => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } })()
  // What this phone has goes first when it is the longer one: the last points may not have been sent.
  let log = kept && (!D.game || (kept.log.length > D.log.length && kept.log.startsWith(D.log))) ? kept.log : D.log, at = D.at ?? kept?.at ?? null, sending = false, sent = D.log
  const keep = () => { try { localStorage.setItem(key, JSON.stringify({ log, at })) } catch { /* A private window keeps nothing. */ } }
  // What to do is said until the first point.
  let cut = false; const tell = () => { const say = cut ? D.words.du_unsent : log ? '' : usual; if (says.textContent !== say) says.textContent = say }
  const send = async () => {
    if (!D.game || sending || log === sent) return
    sending = true; const what = log
    try {
      const r = await fetch(`/duels/${D.game}/score`, { method: 'POST', body: new URLSearchParams({ log: what }), headers: { accept: 'application/json', 'x-live': '1' } })
      // Somebody else counts now, or the game is over.
      if (r.status === 409 || r.status === 403) { localStorage.removeItem(key); location.assign(`/duels/${D.game}`); return }
      if (!r.ok) throw 0
      sent = what; cut = false
    } catch { cut = true } finally { sending = false; tell() }
    if (log !== sent && !cut) send()
  }
  const show = () => {
    const s = count(D.sport, log), next = stake(D.sport, log), sets = s.live && s.kind === 'rally' ? s.sets.slice(0, -1) : s.sets
    for (const [i, k] of ['a', 'b'].entries()) {
      const big = box.querySelector(`[data-big=${k}]`), past = box.querySelector(`[data-sets=${k}]`), say = box.querySelector(`[data-stake=${k}]`)
      if (big.textContent !== s.big[i]) { big.textContent = s.big[i]; pop(big) }
      big.dataset.n = Math.max(...s.big.map((n) => n.length))
      if (past) put(past, 'i', sets.map((q, n) => [q[i], less(s, n, i) ? 'less' : '']))
      const word = next[k] ? D.words[`du_${next[k]}`] : ''; if (say.textContent !== word) { say.textContent = word; if (word) pop(say) }
    }
    box.querySelector('[data-undo]').disabled = !log; box.querySelector('[data-end]').disabled = s.empty; tell(); return s
  }
  /** What the point brought jumps off the number. */
  const leap = () => {
    const g = gain(D.sport, log); if (!g || still) return
    const e = Object.assign(document.createElement('em'), { textContent: D.words[`du_got_${g.what}`] ?? g.what }); e.setAttribute('aria-hidden', 'true')
    for (const old of box.querySelectorAll('em')) old.remove()
    box.querySelector(`section.${g.side}`).append(e); e.addEventListener('animationend', () => e.remove())
  }
  const end = () => {
    const s = show(); if (s.empty) return
    sure.querySelector('h2').textContent = s.winner === 'draw' ? D.words.du_draw : D.words.du_won.replace('{s}', D.words[`du_${s.winner}`]); sure.querySelector('[data-text]').textContent = ahead(s)
    // After the last point there is nothing left to play, so the other way is to take that point back.
    sure.querySelector('[data-shut]').textContent = D.words[s.over ? 'du_undo' : 'du_more']
    const f = sure.querySelector('[name=log]'); if (f) f.value = log; sure.showModal()
  }
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.add) { if (count(D.sport, log).over) return end(); at ??= Date.now(); log += letter(b.dataset.add, +b.dataset.by); navigator.vibrate?.(12); keep(); const s = show(); leap(); if (s.over) end(); send() }
    else if ('undo' in b.dataset) { log = log.slice(0, -1); keep(); show(); send() }
    else if ('end' in b.dataset) end()
    else if ('shut' in b.dataset) { sure.close(); if (count(D.sport, log).over) { log = log.slice(0, -1); keep(); show(); send() } }
    else if ('new' in b.dataset) { log = ''; at = null; keep(); show(); sure.close() }
  })
  const tick = () => { const n = at ? Math.max(0, Math.floor((Date.now() - at) / 1000)) : 0; box.querySelector('[data-clock]').textContent = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` }
  setInterval(tick, 1000); setInterval(send, 5000); addEventListener('online', send); tick(); show(); send()
  // The screen stays on while somebody counts.
  const awake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}) }; awake(); document.addEventListener('visibilitychange', awake)
}
