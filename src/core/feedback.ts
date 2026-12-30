/** Problems and ideas from the people who use the site, kept in one place for whoever runs it. */
import type { Db } from '../db.ts'
import { AppError, clip, isPage, type User } from './base.ts'

export const KINDS = ['bug', 'idea', 'praise'] as const
export type Kind = (typeof KINDS)[number]
export interface Note { id: number; at: Date; kind: Kind; note: string; page: string; device: string; lang: string; via: string; done: boolean; name: string | null; phone: string | null; venues: string | null }

/** "iPhone, Safari" is enough to find a problem again, and says less about a person than the full browser line. */
export function device(agent = '') {
  const os = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : ''
  const app = /Edg/.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : ''
  return [os, app].filter(Boolean).join(', ')
}
export async function sendFeedback(db: Db, user: User | undefined, f: { kind?: string; note?: string; page?: string; device?: string; lang?: string }) {
  const note = clip(f.note, 2000)
  if (note.length < 3 || !KINDS.includes(f.kind as Kind)) throw new AppError('err_feedback')
  const n = (await db.one(`select count(*)::int n from feedback where kind<>'comment' and at > now() - interval '1 day' and user_id is not distinct from $1`, [user?.id ?? null]))!.n
  if (n >= (user ? 20 : 200)) throw new AppError('err_feedback_many', 429)
  // Only the page itself. What follows a question mark can hold private links.
  const path = f.page?.split(/[?#]/)[0], page = isPage(path) ? clip(path, 200).replace(/^\/(join|desk|calendar|teams\/join)\/.+/, '/$1') : ''
  await db.all(`insert into feedback (user_id,kind,note,page,device,lang,via) values ($1,$2,$3,$4,$5,$6,$7)`, [user?.id ?? null, f.kind, note, page, clip(f.device, 60), f.lang === 'ar' ? 'ar' : 'en', user?.via ?? 'site'])
}
export function listFeedback(db: Db, admin: User, done = false) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  return db.all<Note>(`select f.*, u.name, u.phone, (select string_agg(v.name_en, ', ') from venue_staff s join venues v on v.id=s.venue_id where s.user_id=f.user_id) venues
    from feedback f left join users u on u.id=f.user_id where f.kind<>'comment' and f.done=$1 order by f.id desc limit 200`, [done])
}
export const waiting = async (db: Db) => (await db.one(`select count(*)::int n from feedback where kind<>'comment' and not done`))!.n as number
export async function settle(db: Db, admin: User, id: number, done: boolean) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  if (!(await db.one(`update feedback set done=$2 where id=$1 returning id`, [id, done]))) throw new AppError('err_not_found', 404)
}
