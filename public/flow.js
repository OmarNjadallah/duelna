// The lines on the map of the site: from each page to where people went next, thicker when more people did.
const box = document.querySelector('[data-flow]'), board = box.querySelector('.fmboard'), svg = board.querySelector('svg'), ways = JSON.parse(box.dataset.flow), NS = 'http://www.w3.org/2000/svg'
const wide = matchMedia('(min-width: 900px)')
function draw() {
  svg.replaceChildren()
  if (!wide.matches) return
  const b = board.getBoundingClientRect(), most = Math.max(1, ...ways.map((w) => w[2]))
  svg.setAttribute('viewBox', `0 0 ${b.width} ${b.height}`)
  const node = (id) => board.querySelector(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect()
  for (const [from, to, n] of ways) {
    const a = node(from), z = node(to)
    if (!a || !z) continue
    const y1 = a.top + a.height / 2 - b.top, y2 = z.top + z.height / 2 - b.top, same = Math.abs(a.left - z.left) < 4, right = z.left > a.left
    // Inside a column the line bends out to the side. Otherwise it goes from edge to edge.
    const x1 = (same || right ? a.right : a.left) - b.left, x2 = (same ? z.right : right ? z.left : z.right) - b.left, pull = same ? Math.min(34, 12 + Math.abs(y2 - y1) / 8) : (x2 - x1) / 2
    const line = document.createElementNS(NS, 'path')
    line.setAttribute('d', `M${x1} ${y1} C${x1 + pull} ${y1} ${same ? x2 + pull : x2 - pull} ${y2} ${x2} ${y2}`)
    line.setAttribute('stroke-width', String(1.5 + 4 * Math.sqrt(n / most)))
    const dot = document.createElementNS(NS, 'circle')
    dot.setAttribute('cx', x2); dot.setAttribute('cy', y2); dot.setAttribute('r', '4.5')
    svg.append(line, dot)
  }
}
new ResizeObserver(draw).observe(board)
wide.addEventListener('change', draw)
const sift = box.querySelector('[data-sift]')
if (sift) {
  sift.closest('label').hidden = false
  sift.addEventListener('input', () => { const q = sift.value.trim().toLowerCase(); for (const li of box.querySelectorAll('.fmwords li')) li.hidden = !li.firstChild.textContent.toLowerCase().includes(q) })
}
