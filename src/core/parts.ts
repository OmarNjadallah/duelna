/**
 * What the pages are made of, read from the code itself: which parts a page draws, which words it says and where its links lead.
 * The map for whoever runs the site (src/web/map.tsx) uses it to say what else a change would touch. Nothing here has to be
 * kept up to date by hand. It reads what esbuild prints, where every statement starts on a line of its own with a fixed indent.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { transform } from 'esbuild'

export interface Made { /** Shared parts, as file:Name. */ parts: Set<string>; words: Set<string>; /** Addresses of other pages, with "x" where something is filled in. */ links: Set<string> }
interface Piece { text: string; words: string[]; links: string[]; uses: string[] }

const DIR = new URL('../web/', import.meta.url), FRAME = 'ui:Page'
/** Statements at one depth: a line with exactly this indent that doesn't close something starts a new one. */
const split = (code: string, indent: string) => {
  const out: string[] = []
  for (const line of code.split('\n')) if (!out.length || (line.startsWith(indent) && !/[\s)}\]`]/.test(line[indent.length] ?? ' '))) out.push(line); else out[out.length - 1] += `\n${line}`
  return out
}
/** What a statement declares: one function, or every name of a const that is not inside something else. */
const names = (s: string): string[] => {
  const f = /^\s*(?:export )?(?:async )?function (\w+)/.exec(s), m = /^\s*(?:export )?(?:const|let) (?=\w)/.exec(s)
  if (f) return [f[1]!]
  if (!m) return []
  const rest = s.slice(m[0].length).replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/=>/g, '  '), out: string[] = []
  let deep = 0, from = 0
  for (let i = 0; i <= rest.length; i++) {
    const c = rest[i]
    if (c === undefined || (c === ',' && !deep)) { const n = /^\s*(\w+) = /.exec(rest.slice(from, i)); if (n) out.push(n[1]!); from = i + 1 } else if ('([{'.includes(c)) deep++; else if (')]}'.includes(c)) deep--
  }
  return out
}
/** Fills the holes of an address: `/manage/${v.slug}/cash` is /manage/x/cash. */
const address = (s: string) => { let out = '', deep = 0; for (let i = 0; i < s.length; i++) { if (s[i] === '$' && s[i + 1] === '{' && !deep) { out += 'x'; deep = 1; i++ } else if (deep) deep += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0; else out += s[i] } return out.split(/[?#]/)[0]! }

/** Every page by its route, made of everything it reaches. `isWord` says which strings are words of the site. */
export async function readPages(isWord: (key: string) => boolean): Promise<Map<string, Made>> {
  const pieces = new Map<string, Piece>(), routes: { path: string; id: string }[] = []
  await Promise.all(readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && !/^i18n/.test(f)).map(async (f) => {
    const file = f.replace(/\.tsx?$/, ''), { code } = await transform(readFileSync(new URL(f, DIR), 'utf8'), { loader: 'tsx', jsx: 'automatic', jsxImportSource: 'hono/jsx', charset: 'utf8' })
    const from = new Map<string, string>(), spaces = new Map<string, string>(), whole = split(code, '')
    for (const s of whole) {
      const m = /^import ([\s\S]*?) from "\.\/([\w-]+)\.tsx?"/.exec(s)
      if (!m) continue
      const all = /\* as (\w+)/.exec(m[1]!)
      if (all) spaces.set(all[1]!, m[2]!)
      else for (const [, a, b] of m[1]!.matchAll(/(\w+)(?: as (\w+))?/g)) from.set(b ?? a!, `${m[2]}:${a}`)
    }
    const add = (id: string, text: string, inside: Map<string, string>) => {
      const bare = text.replace(/"(?:[^"\\]|\\.)*"/g, '""')
      // Only what is drawn or called counts. A name that is merely mentioned may be a variable of the same name.
      const uses = [...bare.matchAll(/jsxs?\(\s*(\w+)(?:\.(\w+))?|(?<![\w.$]|function )(\w+)(?:\.(\w+))?\(/g)].flatMap(([, d, e, g, h]) => { const a = d ?? g, b = d ? e : h, u = spaces.has(a!) && b ? `${spaces.get(a!)}:${b}` : b ? undefined : inside.get(a!) ?? from.get(a!); return u && u !== id ? [u] : [] })
      pieces.set(id, { text, uses: [...new Set(uses)], words: [...text.matchAll(/(t\()?"(\w+)"/g)].filter((m) => (m[1] || m[2]!.includes('_')) && isWord(m[2]!)).map((m) => m[2]!), links: [...text.matchAll(/"(\/[^"\s]*)"|`(\/(?:[^`\\\n]|\\.)*)`/g)].map((m) => address(m[1] ?? m[2]!)) })
    }
    const top = new Map(whole.flatMap((s) => names(s).map((n) => [n, `${file}:${n}`] as const)))
    for (const s of whole) {
      if (s.startsWith('import ')) continue
      if (!/\bapp\.get\(/.test(s)) { for (const n of names(s)) add(`${file}:${n}`, s, top); continue }
      // The function that lists the routes. Its own helpers sit next to them.
      const rows = split(s.slice(s.indexOf('\n') + 1), '  '), near = new Map([...top, ...rows.flatMap((r) => names(r).map((n) => [n, `${file}:${n}`] as const))])
      for (const [i, r] of rows.entries()) {
        for (const n of names(r)) add(`${file}:${n}`, r, near)
        const at = r.indexOf('app.get('); if (at < 0) continue
        const id = `${file}#${i}`, one = /^app\.get\((?:"([^"]+)"|`([^`]+)`)/.exec(r.slice(at)), many = [...r.slice(0, at).matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]!)
        add(id, r.slice(at), near)
        for (const path of one ? [one[1] ?? one[2]!] : many) routes.push({ path: path.replaceAll('\\\\', '\\'), id })
      }
    }
  }))
  // The files are read at the same time, so without this the order would change from start to start.
  routes.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  return new Map(routes.flatMap(({ path, id }) => {
    const seen = new Set<string>(), walk = (k: string) => { if (seen.has(k) || !pieces.has(k)) return; seen.add(k); if (k !== FRAME) for (const u of pieces.get(k)!.uses) walk(u) }
    walk(id)
    if (!seen.has(FRAME)) return []
    seen.delete(FRAME)
    const list = [...seen].map((k) => pieces.get(k)!)
    return [[path, { parts: new Set([...seen].filter((k) => k !== id)), words: new Set(list.flatMap((p) => p.words)), links: new Set(list.flatMap((p) => p.links)) }] as const]
  }))
}
