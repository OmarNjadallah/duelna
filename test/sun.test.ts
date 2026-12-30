import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLight, sunOf, sunsOf } from '../src/core/sun.ts'
import { at } from '../src/core/base.ts'

const near = (got: number, h: number, m: number) => assert.ok(Math.abs(got - (h * 60 + m)) <= 5, `${got} is not near ${h}:${m}`)

test('sunrise and sunset are right to a few minutes, in winter and in summer', () => {
  // Published times for Amman, Riyadh and Dubai.
  for (const [date, tz, rise, set] of [['2026-12-21', 'Asia/Amman', [7, 32], [17, 35]], ['2026-06-21', 'Asia/Amman', [5, 30], [19, 45]], ['2026-12-21', 'Asia/Riyadh', [6, 32], [17, 8]], ['2026-06-21', 'Asia/Dubai', [5, 29], [19, 12]]] as const) { const [r, s] = sunOf(date, tz); near(r, rise[0], rise[1]); near(s, set[0], set[1]) }
  assert.deepEqual(sunOf('2026-06-21', 'Europe/Oslo', 78, 16), [360, 1080]); assert.deepEqual(sunOf('2026-06-21', 'Europe/Oslo'), [360, 1080])
  assert.equal(sunsOf('2026-12-25', 30, 'Asia/Amman').length, 31)
})

test('it is light at noon and dark in the evening and before the morning', () => {
  const D = '2026-12-25', tz = 'Asia/Amman'
  assert.deepEqual([720, 1200, 300, 1500].map((m) => isLight(at(D, m, tz), D, tz)), [true, false, false, false])
})
