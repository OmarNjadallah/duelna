import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { transformSync } from 'esbuild'

// One missing bracket switches off everything in a file, and the pages still load, so nothing else notices.
test('every script the pages load can be read by a browser', () => {
  const dir = join(import.meta.dirname, '../public'), files = readdirSync(dir).filter((f) => f.endsWith('.js'))
  assert.ok(files.includes('app.js'))
  for (const f of files) assert.equal(spawnSync(process.execPath, ['--check', join(dir, f)], { encoding: 'utf8' }).stderr, '', f)
})

// A name written twice in one object silently replaces the first, and then a text is there where a function was.
test('no script gives two things the same name', () => {
  const dir = join(import.meta.dirname, '../public')
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.js'))) assert.deepEqual(transformSync(readFileSync(join(dir, f), 'utf8')).warnings.map((w) => w.text), [], f)
})
