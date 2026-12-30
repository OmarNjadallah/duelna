/** The live map for whoever runs the site: every page, how people really move between them, what a change to one touches, and a place to write that change. */
import { AppError } from '../core/base.ts'
import * as M from '../core/comments.ts'
import { device } from '../core/feedback.ts'
import { readPages, type Made } from '../core/parts.ts'
import * as S from '../core/usage.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { hasKey, translator, type T } from './i18n.ts'
import * as C from './ui.tsx'

const LANES = ['customer', 'venue', 'counter', 'admin', 'players'] as const
type Lane = (typeof LANES)[number]
interface Node { id: string; lane: Lane; /** Where it opens, if that is always the same place. */ open?: string; /** The address its comments are kept under. */ at: string; counted: boolean; parts: Set<string>; words: Set<string>; links: Set<string> }

const SAMPLE = 'sample-racket-club'
/** The order people meet them in. The rest follows. */
const FIRST = ['play', 'venues', 'booking_page', 'lesson', 'book', 'guest_booking', 'own_booking', 'own_bookings', 'waiting', 'venue', 'court_request', 'me', 'profile', 'login', 'alerts', 'for_venues', 'venue_ask', 'manage_home', 'desk', 'owner_home', 'venue_booking', 'customers', 'customer', 'offers', 'packages', 'coach_page', 'prices', 'money', 'cash_count', 'venue_setup', 'all_settings', 'new_venue', 'history', 'front_desk', 'admin']
const laneOf = (path: string): Lane => /^\/(admin|test|comments|phone)(\/|$)/.test(path) ? 'admin' : /^\/(manage|run)(\/|$)/.test(path) ? 'venue' : /^\/desk(\/|$)/.test(path) ? 'counter' : /^\/(games|ranks|teams|cups|players|u)(\/|$)/.test(path) ? 'players' : 'customer'
/** Pages nobody meets any more, or that only send people on. */
const SKIP = /\.\w+$|\$\{|\\\.|^\/(manage\/(pick|assistants|bookings)|desk\/:token.*|logo\/.*|venues\/:slug\/.*|mine\/.*|for-venues\/sent|login\/sent)$/

/** The pages as the code has them now. Read once, because the code only changes with a restart. */
let made: Promise<Node[]> | undefined
const pages = () => (made ??= build().catch((e) => { made = undefined; throw e }))
async function build(): Promise<Node[]> {
  const read = [...await readPages(hasKey)].filter(([path]) => !SKIP.test(path)), nodes = new Map<string, Node>(), idOf = (path: string) => S.PAGES[path] ?? path.replace(/\/:\w+(\{.*?\}(?=\/|$))?/g, '').slice(1).replace(/\W+/g, '_')
  const route = S.matcher(read.map(([p]) => p), true), empty = (): Omit<Made, never> => ({ parts: new Set(), words: new Set(), links: new Set() })
  for (const [path, m] of read) {
    const id = idOf(path), at = path.replace(/:slug\b/g, SAMPLE), old = nodes.get(id), n: Node = old ?? { id, lane: laneOf(path), at, counted: path in S.PAGES, ...empty() }
    // Of two addresses for one page, the one that opens by itself is shown.
    if (!at.includes(':') && (!old || !old.open || path.includes(':slug'))) { n.open = at; n.at = at }
    for (const p of m.parts) n.parts.add(p)
    for (const w of m.words) n.words.add(w)
    for (const l of m.links) { const to = route(l) ?? route(l.replace(/x$/, '')); if (to && idOf(to) !== id) n.links.add(idOf(to)) }
    nodes.set(id, n)
  }
  const place = (n: Node) => { const i = FIRST.indexOf(n.id); return i < 0 ? FIRST.length : i }
  return [...nodes.values()].sort((a, b) => place(a) - place(b))
}

const title = (t: T, id: string) => hasKey(`mn_${id}`) ? t(`mn_${id}`) : hasKey(`pg_${id}`) ? t(`pg_${id}`).replace(/^.*?: /, '') : id.replaceAll('_', ' ')
const partKey = (p: string) => `pt_${p.replace(/\W/g, '_')}`

export function registerMap(app: App, { db, cfg, me, form, go }: Kit) {
  const boss = (c: Ctx) => { const user = me(c); if (!user.is_admin) throw new AppError('err_not_found', 404); return user }
  const shown = async () => (await pages()).filter((n) => cfg.players !== false || n.lane !== 'players')

  app.get('/admin/map', async (c) => {
    boss(c)
    const x = c.get('x'), { t } = x, q = c.req.query(), days = [7, 30, 90].find((n) => String(n) === q.days) ?? 30, nodes = await shown(), all = cfg.env === 'dev', { moves, seen } = await S.moves(db, days, all)
    const known = new Map(nodes.map((n) => [n.id, n])), ways = moves.filter((m) => known.has(m.from) && known.has(m.to)), on = known.get(q.page ?? ''), en = translator('en')
    const part = q.part && hasKey(partKey(q.part)) ? q.part : undefined, word = q.word && hasKey(q.word) ? q.word : undefined, find = (q.q ?? '').trim().slice(0, 60)
    const url = (o: Record<string, string | undefined>) => `/admin/map?${new URLSearchParams(Object.entries({ days: String(days), ...o }).filter((e): e is [string, string] => !!e[1]))}`
    const has = (k: { part?: string; word?: string }) => nodes.filter((n) => (k.part ? n.parts.has(k.part) : n.words.has(k.word!))), marked = new Set((part || word ? has({ part, word }) : []).map((n) => n.id))
    const came = on ? ways.filter((m) => m.to === on.id) : [], went = on ? ways.filter((m) => m.from === on.id) : [], near = new Set([...came.map((m) => m.from), ...went.map((m) => m.to)]), drawn = on ? [...came, ...went] : ways.slice(0, 12)
    const state = (n: Node) => (n.id === on?.id ? 'fmon' : part || word ? (marked.has(n.id) ? 'fmark' : 'fmdim') : on && !near.has(n.id) ? 'fmdim' : undefined)
    const Name = ({ id, extra }: { id: string; extra?: Record<string, string | undefined> }) => <a href={url({ page: id, ...extra })}>{title(t, id)}</a>
    const Ways = ({ list, side }: { list: S.Move[]; side: 'from' | 'to' }) => list.length ? <ul class="fmlist">{list.slice(0, 8).map((m) => <li><Name id={m[side]} /><b class="num">{m.n}</b></li>)}</ul> : <p class="soft">{t('fm_0')}</p>
    const parts = on ? [...on.parts].filter((p) => hasKey(partKey(p))).map((p) => ({ p, n: has({ part: p }).length })).filter((k) => k.n > 1).sort((a, b) => b.n - a.n) : []
    const words = on ? [...on.words].map((w) => ({ w, text: t(w) })).sort((a, b) => a.text.localeCompare(b.text, x.lang)) : []
    const unused = on ? [...on.links].filter((l) => known.has(l) && !went.some((m) => m.to === l)) : []
    const label = part ? t(partKey(part)) : word ? t(word) : undefined
    /** The same words under another key, which a change to this one would leave as they are. */
    const twins = word ? nodes.filter((n) => [...n.words].some((w) => w !== word && en(w) === en(word))).map((n) => title(t, n.id)) : []
    const hits = find.length > 1 ? [...new Set(nodes.flatMap((n) => [...n.words]))].filter((w) => t(w).toLowerCase().includes(find.toLowerCase()) || en(w).toLowerCase().includes(find.toLowerCase())).map((w) => ({ w, at: has({ word: w }) })) : []
    const notes = on && x.comments ? (await M.comments(db, on.at)).filter((m) => m.tester_id === null && !m.done) : []
    return c.html(<C.Page x={x} title={t('fm_title')} admin="map">
      <div class="stack"><div class="row between"><h1>{t('fm_title')}</h1><nav class="chips">{[7, 30, 90].map((n) => <a href={url({ days: String(n), page: on?.id })} aria-current={n === days ? 'true' : undefined}>{t(n === 7 ? 'st_week' : 'st_days', { n })}</a>)}</nav></div><p class="soft">{t('fm_s')} {t(all ? 'fm_all' : 'fm_real')}</p></div>
      <div class="fm" data-flow={JSON.stringify(drawn.map((m) => [m.from, m.to, m.n]))}>
        <div class="fmboard"><svg aria-hidden="true"></svg>{LANES.filter((l) => nodes.some((n) => n.lane === l)).map((l) => <section><h2>{t(`fm_${l}`)}</h2><ul>{nodes.filter((n) => n.lane === l).map((n) => <li><a href={url({ page: n.id })} data-node={n.id} class={state(n)} aria-current={n.id === on?.id ? 'true' : undefined}><span>{title(t, n.id)}</span>{n.counted && <b class="num">{seen.get(n.id) ?? 0}</b>}</a></li>)}</ul></section>)}</div>
        <div class={on ? 'fmside panel fmfirst' : 'fmside panel'} id="page">{on ? <>
          <div class="stack tight"><h2>{title(t, on.id)}</h2><p class="soft">{on.counted ? t('fm_seen', { n: seen.get(on.id) ?? 0 }) : t('fm_uncounted')}</p>{on.open ? <p><a href={on.open} target="_blank">{t('fm_go')}</a></p> : <p class="soft">{t('fm_link')}</p>}<p><a href={url({})}>{t('fm_back')}</a></p></div>
          {on.counted && <><section><h3>{t('fm_from')}</h3><Ways list={came} side="from" /></section><section><h3>{t('fm_to')}</h3><Ways list={went} side="to" />
            {unused.length > 0 && <details><summary>{t('fm_unused')} <span class="num">{unused.length}</span></summary><ul class="fmlist">{unused.map((l) => <li><Name id={l} /></li>)}</ul></details>}</section></>}
          <section><h3>{t('fm_touch')}</h3>
            {label && <p role="status">{t(marked.size > 1 ? 'fm_on' : 'fm_on1', { w: label, n: marked.size })}{twins.length > 0 && <> {t('fm_twin', { p: [...new Set(twins)].join('; ') })}</>}</p>}
            {parts.length ? <><p class="soft">{t('fm_touch_s')}</p><ul class="fmlist">{parts.map(({ p, n }) => <li><a href={`${url({ page: on.id, part: p })}#page`} aria-current={p === part ? 'true' : undefined}>{t(partKey(p))}</a><span class="num soft">{t('fm_pages', { n })}</span></li>)}</ul></> : <p class="soft">{t('fm_alone')}</p>}
            <details open={!!word}><summary>{t('fm_words')} <span class="num">{words.length}</span></summary><label class="js" hidden>{t('fm_word_find')}<input type="search" data-sift maxlength={60} /></label><ul class="fmlist fmwords">{words.map(({ w, text }) => { const n = has({ word: w }).length; return <li><a href={`${url({ page: on.id, word: w })}#page`} aria-current={w === word ? 'true' : undefined} dir="auto">{text}</a><span class="num soft">{n > 1 ? t('fm_pages', { n }) : t('fm_only')}</span></li> })}</ul></details></section>
          {x.comments && <section><h3>{t('fm_write')}</h3><form class="f" method="post" action="/admin/map">
            <input type="hidden" name="page" value={on.id} />{part && <input type="hidden" name="part" value={part} />}{word && <input type="hidden" name="word" value={word} />}<input type="hidden" name="days" value={days} />
            <p>{t('fm_about')}: <b dir="auto">{label ?? t('fm_whole')}</b></p>
            {marked.size > 1 && <C.Radios legend={t('fm_where')} name="where" value="every" options={[['every', t('fm_every')], ['here', t('fm_here')]]} />}
            <label>{t('fm_what')}<textarea name="note" rows={4} maxlength={1600} dir="auto" required></textarea></label><button class="btn full">{t('fm_save')}</button></form>
            {notes.length > 0 && <><h3>{t('fm_open')}</h3><ul class="fmlist fmnotes">{notes.map((n) => <li><p dir="auto">{n.note}</p></li>)}</ul><p><a href="/comments">{t('fm_notes')}</a></p></>}</section>}
        </> : <>
          <section><h2>{t('fm_ways')}</h2>{ways.length ? <ul class="fmlist">{drawn.map((m) => <li><span><Name id={m.from} /> <span aria-hidden="true" class="fmto">→</span> <Name id={m.to} /></span><b class="num">{m.n}</b></li>)}</ul> : <p class="soft">{t('fm_none')}</p>}</section>
          <section><form class="f" method="get"><input type="hidden" name="days" value={days} /><label>{t('fm_find')}<input name="q" type="search" maxlength={60} value={find} /></label><button class="btn quiet">{t('fm_find_go')}</button></form>
            {find.length > 1 && (hits.length ? <ul class="fmlist fmhits">{hits.slice(0, 40).map((h) => <li><b dir="auto">{t(h.w)}</b><span>{h.at.map((n, i) => <>{i > 0 && x.comma}<Name id={n.id} extra={{ word: h.w }} /></>)}</span></li>)}</ul> : <p class="soft">{t('fm_find_0')}</p>)}</section></>}</div>
      </div><script src="/flow.js" type="module"></script></C.Page>)
  })

  // The change goes where the comments on the pages go, with what it is about and how far it reaches.
  app.post('/admin/map', async (c) => {
    const user = boss(c), x = c.get('x'), f = await form(c), nodes = await shown(), n = nodes.find((k) => k.id === f.page), en = translator('en')
    if (!x.comments) throw new AppError('err_not_found', 404)
    if (!n) throw new AppError('err_input')
    const part = f.part && n.parts.has(f.part) && hasKey(partKey(f.part)) ? f.part : undefined, word = !part && f.word && n.words.has(f.word) ? f.word : undefined, about = part ? en(partKey(part)) : word ? en(word) : undefined
    const other = nodes.filter((k) => k !== n && (part ? k.parts.has(part) : word ? k.words.has(word) : false)).map((k) => title(en, k.id)), note = (f.note ?? '').trim()
    if (!note) throw new AppError('err_feedback')
    const reach = !other.length ? '' : f.where === 'here' ? ' Only on this page.' : ` Everywhere, also on: ${other.join('; ')}.`
    const saved = await M.addComment(db, user, { note: `${note}${about ? `\n\n[Map: ${part ? `${about}, ${part}` : `the words "${about}", ${word}`}.${reach}]` : '\n\n[Map: the whole page.]'}`, page: n.at, label: about ?? title(en, n.id) }, device(c.req.header('user-agent')), x.lang)
    if (cfg.env === 'test') console.log(M.logLine(saved))
    return go(c, `/admin/map?${new URLSearchParams({ days: f.days === '7' || f.days === '90' ? f.days : '30', page: n.id })}#page`, 'fm_saved')
  })
}
