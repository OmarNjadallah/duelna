import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Court } from '../src/core/venues.ts'
import * as V from '../src/core/venues.ts'
import { columnsOf, reach } from '../src/web/columns.tsx'

const court = (id: number, parts: number[] = [], ties: number[] = [], sport = 'soccer') => ({ id, name: `C${id}`, sport, parts, ties, map_x: null, map_y: null, map_w: null, map_h: null }) as unknown as Court
// 1 is made of 2 and 3, and 4 stands alone. 5 is made of the pair 6 and 7 together with 8, and 9 is that pair.
const list = [court(4), court(2, [], [1]), court(1, [2, 3], [2, 3]), court(3, [], [1]), court(5, [6, 7, 8], [6, 7, 8, 9]), court(9, [6, 7], [5, 6, 7]), court(6, [], [5, 9]), court(7, [], [5, 9]), court(8, [], [5])]

test('smaller courts stand under the one they lie on, at any depth', () => {
  assert.deepEqual(V.nested(list).map((n) => [n.c.id, n.depth]), [[4, 0], [1, 0], [2, 1], [3, 1], [5, 0], [9, 1], [6, 2], [7, 2], [8, 1]])
})

test('choosing a combined court chooses its parts, and it is chosen only with all of them', () => {
  assert.deepEqual(V.ground(list, [1]).sort(), [1, 2, 3])
  assert.deepEqual(V.ground(list, [2]), [2])
  assert.deepEqual(V.ground(list, [1, 2]), [2])
  assert.deepEqual(V.ground(list, [2, 3]).sort(), [1, 2, 3])
  assert.deepEqual(V.ground(list, [6, 7]).sort(), [6, 7, 9])
})

test('in a calendar a combined court is a heading over its parts, and its bookings reach across them', () => {
  const k = columnsOf(list)
  assert.deepEqual(k.cols.map((x) => x.c.id), [4, 2, 3, 6, 7, 8])
  assert.deepEqual(k.over.map((o) => [o.c.id, o.at, o.n, o.depth]), [[1, 1, 2, 0], [5, 3, 3, 0], [9, 3, 2, 1]])
  assert.equal(k.deep, 2)
  assert.deepEqual(reach(k.cols, 1, list), [{ at: 1, n: 2, taken: false }])
  assert.deepEqual(reach(k.cols, 9, list), [{ at: 3, n: 2, taken: false }])
  assert.deepEqual(reach(k.cols, 4, list), [{ at: 0, n: 1, taken: false }])
})

test('many courts without a place of their own never lie on each other on the map', () => {
  const many = Array.from({ length: 24 }, (_, i) => court(i + 1, [], [], i % 2 ? 'padel' : 'soccer')), at = [...V.layout(many).values()]
  assert.equal(at.length, 24)
  for (const [i, a] of at.entries()) for (const b of at.slice(i + 1)) assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, JSON.stringify([a, b]))
})

test('courts nobody has placed stay wide enough to read their names, also inside a combined one', () => {
  const pairs = [1, 4, 7].flatMap((id) => [court(id, [id + 1, id + 2]), court(id + 1), court(id + 2)])
  for (const b of V.layout([...pairs, court(10, [], [], 'squash'), court(11, [], [], 'squash')]).values()) assert.ok(b.w >= 3, JSON.stringify(b))
})
