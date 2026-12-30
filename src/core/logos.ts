/** A venue's own logo. Only small PNG, JPEG and WebP pictures get in, told apart by what is in them and not by their name. */
import type { Db, Q } from '../db.ts'
import { AppError, type User } from './base.ts'
import { record } from './history.ts'
import { requireStaff } from './venues.ts'

export const LOGO_BYTES = 300 * 1024
const SIDE = 2000
export interface Picture { type: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array; w: number; h: number }

/** The kind and size written at the start of the file, or nothing for anything else. An SVG can hold a script, so it is never taken. */
function head(b: Buffer): Omit<Picture, 'bytes'> | undefined {
  if (b.length > 32 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && b.toString('latin1', 12, 16) === 'IHDR') return { type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b.length > 32 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16), type = 'image/webp'
    if (kind === 'VP8X') return { type, w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) }
    if (kind === 'VP8 ' && b.readUIntBE(23, 3) === 0x9d012a) return { type, w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L' && b[20] === 0x2f) { const n = b.readUInt32LE(21); return { type, w: 1 + (n & 0x3fff), h: 1 + ((n >>> 14) & 0x3fff) } }
    return
  }
  if (b.length > 32 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // From one part to the next, until the one that says how big the picture is.
    for (let at = 2; at + 9 < b.length && b[at] === 0xff;) {
      const m = b[at + 1]!
      if (m === 0xff) { at++; continue }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'image/jpeg', h: b.readUInt16BE(at + 5), w: b.readUInt16BE(at + 7) }
      if (m === 0xda || m === 0xd9) return
      at += 2 + b.readUInt16BE(at + 2)
    }
  }
}
export function readLogo(bytes: Uint8Array): Picture {
  if (bytes.length > LOGO_BYTES) throw new AppError('err_logo_big')
  const h = head(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  if (!h) throw new AppError('err_logo')
  if (h.w < 16 || h.h < 16 || h.w > SIDE || h.h > SIDE) throw new AppError('err_logo_big')
  return { ...h, bytes }
}

export const putLogo = (q: Q, venueId: number, p: Picture) => q.all(`insert into venue_logos (venue_id,type,bytes) values ($1,$2,$3) on conflict (venue_id) do update set type=excluded.type, bytes=excluded.bytes, updated=clock_timestamp()`, [venueId, p.type, p.bytes])
/** Puts the logo in, or takes it away when there is none. */
export async function saveLogo(db: Db, user: User, venueId: number, p?: Picture) {
  await requireStaff(db, user, venueId)
  await db.tx(async (q) => {
    if (p) await putLogo(q, venueId, p)
    else if (!(await q.one(`delete from venue_logos where venue_id=$1 returning venue_id`, [venueId]))) return
    await record(q, venueId, user, p ? 'logo' : 'logo_off')
  })
}
export const getLogo = (db: Db, slug: string) => db.one<{ type: string; bytes: Uint8Array }>(`select l.type, l.bytes from venue_logos l join venues v on v.id=l.venue_id where v.slug=$1 and v.status <> 'hidden'`, [slug])
