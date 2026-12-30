/** One mark for the scripts and styles this copy of the app came with. A page left open during an update sees another mark in what it fetches, and loads itself again instead of mixing old and new. */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const dir = new URL('../public/', import.meta.url), sum = createHash('sha256')
for (const f of readdirSync(dir).filter((n) => /\.(js|css)$/.test(n)).sort()) sum.update(f).update(readFileSync(new URL(f, dir)))
export const BUILD = sum.digest('hex').slice(0, 12)
