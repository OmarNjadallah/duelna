/** Where else a venue is on the internet. Names are kept as names, and the address is made from them, so a link can only lead to the place it says. */
import type { Db } from '../db.ts'
import { AppError, type User } from './base.ts'
import { record } from './history.ts'
import { requireStaff, type Venue } from './venues.ts'

export const LINKS = ['instagram', 'facebook', 'tiktok', 'website', 'google'] as const
export type LinkKind = (typeof LINKS)[number]
export const isLink = (s: unknown): s is LinkKind => LINKS.includes(s as LinkKind)
const COLUMN = { instagram: 'instagram', facebook: 'facebook', tiktok: 'tiktok', website: 'website', google: 'maps_url' } as const satisfies Record<LinkKind, keyof Venue>
const HOST = { instagram: /^(www\.|m\.)?instagram\.com$/, facebook: /^(www\.|m\.|web\.|ar-ar\.)?(facebook|fb)\.com$/, tiktok: /^(www\.|m\.)?tiktok\.com$/, google: /^((www\.|maps\.)?google\.(com|jo|ae|com\.sa)|maps\.app\.goo\.gl|goo\.gl|g\.page)$/ }

/** The address behind what somebody typed. Only a plain https address with a real name passes. */
function address(s: string) {
  let u: URL
  try { u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`) } catch { throw new AppError('err_link') }
  if (u.protocol === 'http:') u.protocol = 'https:'
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^([a-z\d-]+\.)+[a-z][a-z\d-]*$/.test(u.hostname) || u.href.length > 500) throw new AppError('err_link')
  return u
}
/** What is kept: a name for Instagram, Facebook and TikTok, a whole address for the others. Empty takes it away. */
export function readLink(kind: LinkKind, typed: string): string | null {
  const s = typed.trim()
  if (!s) return null
  if (kind === 'website') return address(s).href.replace(/^(https:\/\/[^/]+)\/$/, '$1')
  if (kind === 'google') {
    const u = address(s)
    if (!HOST.google.test(u.hostname) || (/google/.test(u.hostname) && !u.hostname.startsWith('maps.') && !/^\/maps(\/|$)/.test(u.pathname)) || (u.hostname === 'goo.gl' && !/^\/maps\/./.test(u.pathname)) || (u.pathname === '/' && !u.search)) throw new AppError('err_link_google')
    return u.href
  }
  let name = s.replace(/^@/, '')
  if (/[/:]/.test(name)) {
    const u = address(name)
    if (!HOST[kind].test(u.hostname)) throw new AppError(`err_link_${kind}`)
    const parts = u.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p) } catch { return '' } })
    // Facebook writes a page without a name of its own with a number at the end.
    name = kind === 'facebook' && parts[0] === 'profile.php' ? u.searchParams.get('id') ?? '' : kind === 'facebook' && ['pages', 'people', 'p'].includes(parts[0] ?? '') ? /\d{6,}$/.exec(parts.at(-1)!)?.[0] ?? '' : (parts[0] ?? '').replace(/^@/, '')
    // The address of one post or story is not the venue's page.
    if (['p', 'reel', 'reels', 'stories', 'explore', 'share', 'groups', 'events', 'watch', 'sharer', 'sharer.php', 'video', 'tag'].includes(name)) name = ''
  }
  if (!/^[\p{L}\p{N}._-]{1,100}$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) throw new AppError(`err_link_${kind}`)
  return name
}
const urlOf = (kind: LinkKind, kept: string) => kind === 'instagram' ? `https://www.instagram.com/${encodeURIComponent(kept)}/` : kind === 'facebook' ? `https://www.facebook.com/${encodeURIComponent(kept)}` : kind === 'tiktok' ? `https://www.tiktok.com/@${encodeURIComponent(kept)}` : kept
export interface Link { kind: LinkKind; kept: string; url: string }
/** The venue's links that hold up. Some came from research and were never checked, so each is read again. */
export const linksOf = (v: Venue): Link[] => LINKS.flatMap((kind) => { try { const kept = readLink(kind, v[COLUMN[kind]] ?? ''); return kept ? [{ kind, kept, url: urlOf(kind, kept) }] : [] } catch { return [] } })

export async function saveLink(db: Db, user: User, v: Venue, kind: unknown, typed: string) {
  await requireStaff(db, user, v.id)
  if (!isLink(kind)) throw new AppError('err_input')
  const now = readLink(kind, typed), col = COLUMN[kind]
  await db.tx(async (q) => {
    const old = (await q.one(`select ${col} was from venues where id=$1 for update`, [v.id]))!.was as string | null
    if (old === now) return
    // From here on the venue keeps its details itself, and an import leaves them alone.
    await q.all(`update venues set ${col}=$2, details_by_venue=true where id=$1`, [v.id, now])
    await record(q, v.id, user, 'links', { changed: [[`link_${kind}`, old ?? '', now ?? '']] })
  })
}

/** The two looks of the booking page: calm and light, or the night of the map. */
export const STYLES = ['pro', 'night'] as const
export type Style = (typeof STYLES)[number]
export const isStyle = (s: unknown): s is Style => STYLES.includes(s as Style)
export async function saveStyle(db: Db, user: User, v: Venue, style: unknown) {
  await requireStaff(db, user, v.id)
  if (!isStyle(style)) throw new AppError('err_input')
  await db.tx(async (q) => {
    const { was } = (await q.one(`select link_style was from venues where id=$1 for update`, [v.id]))!
    if (was === style) return
    await q.all(`update venues set link_style=$2 where id=$1`, [v.id, style])
    await record(q, v.id, user, 'links', { changed: [['link_style', `style_${was}`, `style_${style}`]] })
  })
}
