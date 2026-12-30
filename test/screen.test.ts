/** public/screen.js, with a phone whose bars and keyboard come and go. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import vm from 'node:vm'

/** A page of this height, of which this much is seen. */
async function phone(full: number, seen: number) {
  const said = new Map<string, string>(), heard: Record<string, ((e: object) => void)[]> = {}, on = (where: string) => (e: string, f: (e: object) => void) => { (heard[where + e] ??= []).push(f) }
  const all = { offsetHeight: full, style: {}, setAttribute() {} }, view = { height: seen, offsetTop: 0, scale: 1, addEventListener: on('view ') }, field = { matches: () => true, scrollIntoView() {} }
  let resized = () => {}
  const document = { documentElement: { style: { setProperty: (k: string, v: string) => said.set(k, v) }, classList: { toggle() {} } }, body: { appendChild: () => all }, createElement: () => all, activeElement: undefined as object | undefined, addEventListener: on('page ') }
  vm.runInNewContext(await readFile(new URL('../public/screen.js', import.meta.url), 'utf8'), { document, window: { visualViewport: view }, addEventListener: on('window '), requestAnimationFrame: (f: () => void) => f(), setTimeout: () => 0, clearTimeout() {}, ResizeObserver: class { constructor(f: () => void) { resized = f } observe() {} } })
  return { all, view, document, field, resized: () => resized(), hear: (e: string, what = {}) => heard[e]!.forEach((f) => f(what)), low: () => said.get('--low'), seen: () => said.get('--seen') }
}

test('a sheet comes down again when the page shrinks after the part that is seen', async () => {
  const p = await phone(738, 738)
  assert.equal(p.low(), '0px')
  // The bars come back: first less is seen, then the page itself gets smaller.
  p.view.height = 600; p.hear('view resize'); assert.equal(p.low(), '138px')
  p.all.offsetHeight = 600; p.resized(); assert.deepEqual([p.low(), p.seen()], ['0px', '600px'])
})

test('a sheet that opens measures the screen again, and stands above the keyboard', async () => {
  const p = await phone(738, 600)
  p.view.height = 738; p.hear('page beforetoggle', { newState: 'open' }); assert.equal(p.low(), '0px')
  p.document.activeElement = p.field; p.view.height = 400; p.hear('page focusin'); assert.deepEqual([p.low(), p.seen()], ['338px', '400px'])
})
