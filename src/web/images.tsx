/** Pictures drawn on the server: link previews, the card people post after a game, and app icons. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderAsync } from '@resvg/resvg-js'
import type { Child } from 'hono/jsx'
import { BRAND, BY } from '../brand.ts'
import { free, type Match } from '../core/matches.ts'
import type { Badge } from '../core/play.ts'
import type { Venue } from '../core/venues.ts'
import { Court } from './court.tsx'
import { spotsLeft } from './i18n.ts'
import * as C from './ui.tsx'

const font = (n: string) => fileURLToPath(new URL(`../fonts/${n}.ttf`, import.meta.url))
const render = async (svg: unknown, width: number) =>
  (await renderAsync(String(svg), { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false, fontFiles: ['ReadexPro-Regular', 'ReadexPro-Bold', 'Changa-ExtraBold', 'Geist-Light'].map(font), defaultFontFamily: 'Readex Pro' } })).asPng()

/* Black and white, like every page. */ const INK = '#161616', LIGHT = '#ffffff'
/** The logo, green on dark, as at the top of every dark page. The gap before the second part is not counted when the picture is laid out, so it is taken off here. */
const Logo = ({ x, y, size, anchor = 'start' }: { x: number; y: number; size: number; anchor?: 'start' | 'middle' | 'end' }) =>
  <text x={x - (BY ? { start: 0, middle: .12, end: .24 }[anchor] * size : 0)} y={y} text-anchor={anchor} direction="ltr"><tspan font-family="Changa" font-weight={800} font-size={size} fill="#e4ff1a">{BRAND}</tspan>{BY && <tspan font-family="Geist" font-weight={300} font-size={size * 0.24} letter-spacing={size * .055} fill={LIGHT} dx={size * 0.24}>{BY.toUpperCase()}</tspan>}</text>
const Text = ({ x, y, size, bold, fill = '#fff', anchor = 'start', children }: { x: number; y: number; size: number; bold?: boolean; fill?: string; anchor?: string; children?: Child }) =>
  <text x={x} y={y} font-size={size} font-weight={bold ? 700 : 400} fill={fill} text-anchor={anchor}>{children}</text>
/** Rough width of a line, enough to shrink a long name so it stays on the picture. */
const fit = (s: string, size: number, room: number) => Math.min(size, (room / Math.max(1, [...s].length)) * 1.7)
const Drawing = ({ m, x, y, w }: { m: Match; x: number; y: number; w: number }) => <g transform={`translate(${x} ${y}) scale(${w / 240})`}><svg width="240" height="120"><C.MatchCourt m={m} /></svg></g>

/** What a chat shows under a pasted game link. */
export async function preview(x: C.Ctx, m: Match) {
  const { t, lang } = x, ar = lang === 'ar', n = free(m), off = m.status === 'cancelled'
  const title = C.matchTitle(x, m), when = `${C.fmtDay(m.starts_at, lang, m.tz)} ${C.fmtTime(m.starts_at, lang, m.tz)}`
  const where = C.venueName(x, m.slug ? { name_en: m.venue_en, name_ar: m.venue_ar } : { name_en: m.place_en ?? m.area, name_ar: m.place_ar ?? C.areaName(x, m.area) })
  const tag = off ? t('off') : m.kind === 'teams' ? (n ? t('needs_team') : t('full')) : n ? spotsLeft(t, n) : t('full')
  const at = ar ? 1140 : 60, a = ar ? 'end' : 'start'
  return render(<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" font-family="Readex Pro" direction={ar ? 'rtl' : 'ltr'}>
    <rect width="1200" height="630" fill={INK} /><Drawing m={m} x={ar ? 40 : 600} y={165} w={560} />
    <Logo x={at} y={110} size={54} anchor={a} />
    <Text x={at} y={235} size={fit(title, 76, 500)} bold anchor={a}>{title}</Text>
    <Text x={at} y={305} size={fit(when, 36, 500)} anchor={a}>{when}</Text>
    {where && <Text x={at} y={360} size={fit(where, 32, 500)} fill="#b5b5b5" anchor={a}>{where}</Text>}
    <rect x={ar ? 1140 - 380 : 60} y={420} width={380} height={84} rx={14} fill={n && !off ? LIGHT : '#3a3a3a'} /><Text x={ar ? 950 : 250} y={475} size={fit(tag, 38, 340)} bold fill={n && !off ? INK : '#fff'} anchor="middle">{tag}</Text>
  </svg>, 1200)
}

/** What a chat shows under a link to the front page, the map or the page for venues. */
export async function sharePicture(x: C.Ctx) {
  const { t, lang } = x, ar = lang === 'ar', at = ar ? 1140 : 60, a = ar ? 'end' : 'start', title = t('fd_title', { c: C.venueName(x, x.city) })
  return render(<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" font-family="Readex Pro" direction={ar ? 'rtl' : 'ltr'}>
    <rect width="1200" height="630" fill={INK} /><g transform={`translate(${ar ? 40 : 600} 165) scale(${560 / 240})`}><svg width="240" height="120"><Court sport="padel" total={0} filled={0} /></svg></g>
    <Logo x={at} y={250} size={84} anchor={a} /><Text x={at} y={370} size={fit(title, 56, 520)} bold anchor={a}>{title}</Text>
  </svg>, 1200)
}

/** What a chat shows under a venue's link. */
export async function venuePreview(x: C.Ctx, v: Venue) {
  const { t, lang } = x, ar = lang === 'ar', name = C.venueName(x, v), what = v.sports.slice(0, 3).map((s) => C.sportName(t, s)).join(x.comma), where = C.areaName(x, v.area), at = ar ? 1140 : 60, a = ar ? 'end' : 'start', tag = t('book_court')
  return render(<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" font-family="Readex Pro" direction={ar ? 'rtl' : 'ltr'}>
    <rect width="1200" height="630" fill={INK} /><g transform={`translate(${ar ? 40 : 600} 165) scale(${560 / 240})`}><svg width="240" height="120"><Court sport={v.sports[0] ?? 'padel'} total={0} filled={0} /></svg></g>
    <Text x={at} y={235} size={fit(name, 70, 500)} bold anchor={a}>{name}</Text>
    <Text x={at} y={305} size={fit(what, 36, 500)} anchor={a}>{what}</Text>
    {where && <Text x={at} y={360} size={fit(where, 32, 500)} fill="#b5b5b5" anchor={a}>{where}</Text>}
    {v.status === 'live' && <><rect x={ar ? 760 : 60} y={420} width={380} height={84} rx={14} fill={LIGHT} /><Text x={ar ? 950 : 250} y={475} size={fit(tag, 38, 340)} bold fill={INK} anchor="middle">{tag}</Text></>}
  </svg>, 1200)
}

export interface CardData { name: string; outcome: string; score: string; xp: number; move: [number, number] | null; badge?: Badge; streak: number }
/** One player's own result, shaped for a story. It names nobody else, because they did not choose to post it. */
export async function resultCard(x: C.Ctx, m: Match, d: CardData) {
  const { t } = x, head = t(d.outcome), up = d.move ? d.move[1] - d.move[0] : 0
  const facts = [d.move ? [`${up >= 0 ? '+' : '−'}${Math.abs(up)}`, t('card_points')] : [`+${d.xp}`, 'XP'], [String(d.streak), t('card_weeks')]] as [string, string][]
  // The renderer always lays a line out from the left, so in Arabic the numeral goes first to end up last.
  const ar = x.lang === 'ar', rank = d.badge && C.rankName(t, d.badge).split(' ')[ar ? 'reverse' : 'slice']().join(' '), when = `${t(m.sport)}${ar ? '،' : ','} ${C.fmtDay(m.starts_at, x.lang, m.tz)}`
  return render(<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" font-family="Readex Pro" direction={x.lang === 'ar' ? 'rtl' : 'ltr'}>
    <rect width="1080" height="1920" fill={INK} />
    <Logo x={540} y={290} size={84} anchor="middle" />
    <Drawing m={{ ...m, names: null, guests: m.spots, joined: 0 }} x={90} y={380} w={900} />
    <Text x={540} y={ar ? 1000 : 1035} size={fit(head, ar ? 140 : 190, 900)} bold anchor="middle">{head}</Text>
    {d.score && <text x={540} y={1135} font-size={fit(d.score, 76, 900)} fill={LIGHT} font-weight={700} text-anchor="middle" direction="ltr">{d.score}</text>}
    <Text x={540} y={1235} size={fit(d.name, 56, 900)} anchor="middle">{d.name}</Text>
    <Text x={540} y={1300} size={fit(when, 38, 900)} fill="#b5b5b5" anchor="middle">{when}</Text>
    {facts.map(([n, label], i) => { const cx = (i === 0) === (x.lang !== 'ar') ? 310 : 770; return <><rect x={cx - 220} y={1370} width={440} height={210} rx={28} fill="#2b2b2b" /><text x={cx} y={1478} font-size={92} font-weight={700} fill="#fff" text-anchor="middle" direction="ltr">{n}</text><Text x={cx} y={1542} size={fit(label, 36, 380)} fill="#b5b5b5" anchor="middle">{label}</Text></> })}
    {rank && <Text x={540} y={1665} size={52} bold anchor="middle">{rank}</Text>}
  </svg>, 1080)
}

const icon = readFileSync(new URL('../../public/icon.svg', import.meta.url), 'utf8').replace('rx="7"', '')
export const appIcon = (size: number) => render(icon, size)
