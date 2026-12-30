/** Comments pinned to a part of a page, for going through the site page by page. Dev and test only. */
import type { Db } from '../db.ts'
import { AppError, clip, isPage, type User } from './base.ts'

export interface Comment { id: number; at: Date; note: string; page: string; spot: string; label: string; x: number; y: number; width: number; device: string; lang: string; done: boolean; answer: string; name: string | null; /** Somebody trying the site. Without one it comes from whoever runs it. */ tester_id: number | null; tester: string | null }

const SELECT = `select f.id, f.at, f.note, f.page, f.spot, f.label, f.x, f.y, f.width, f.device, f.lang, f.done, f.answer, u.name, f.tester_id, t.name tester from feedback f left join users u on u.id=f.user_id left join testers t on t.id=f.tester_id where f.kind='comment'`
const share = (s?: string) => { const n = Number(s); return s && n >= 0 && n <= 1 ? n : 0.5 }

export async function addComment(db: Db, user: User | undefined, f: Record<string, string | undefined>, device: string, lang: string, tester?: number): Promise<Comment> {
  const note = clip(f.note, 2000)
  if (!note) throw new AppError('err_feedback')
  const page = f.page?.split(/[?#]/)[0]
  if (!isPage(page)) throw new AppError('err_input')
  const r = await db.one(`insert into feedback (user_id,kind,note,page,spot,label,x,y,width,device,lang,tester_id) values ($1,'comment',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [user?.id ?? null, note, clip(page, 200), clip(f.spot, 500), clip(f.label, 90), share(f.x), share(f.y), Math.min(20_000, Math.max(0, Math.round(Number(f.width) || 0))), clip(device, 60), lang === 'ar' ? 'ar' : 'en', tester ?? null])
  return (await getComment(db, r!.id))!
}
const getComment = (db: Db, id: number) => db.one<Comment>(`${SELECT} and f.id=$1`, [id])
/** Every comment, or those of one page or one tester, in the order they were made. */
export const comments = (db: Db, page?: string, tester?: number) => db.all<Comment>(`${SELECT} and ($1::text is null or f.page=$1) and ($2::bigint is null or f.tester_id=$2) order by f.id`, [page ?? null, tester ?? null])

/** The test site has no other door for whoever works on the comments, so they go to its log: each new one, and the open ones at every start. */
export const logLine = (c: Comment) => `COMMENT ${JSON.stringify({ ...c, answer: undefined })}`

/** A tester can only change or delete what they said themselves. */
export async function changeComment(db: Db, id: number, f: { do?: string; answer?: string; note?: string }, tester?: number) {
  if (tester && (!['edit', 'delete'].includes(f.do ?? '') || (await getComment(db, id))?.tester_id !== tester)) throw new AppError('err_not_found', 404)
  const note = clip(f.note, 2000)
  if (f.do === 'edit' && !note) throw new AppError('err_feedback')
  const row = f.do === 'delete' ? await db.one(`delete from feedback where id=$1 and kind='comment' returning id`, [id])
    : f.do === 'edit' ? await db.one(`update feedback set note=$2 where id=$1 and kind='comment' returning id`, [id, note])
    : f.do === 'reopen' ? await db.one(`update feedback set done=false where id=$1 and kind='comment' returning id`, [id])
    : f.do === 'answer' ? await db.one(`update feedback set done=true, answer=$2 where id=$1 and kind='comment' returning id`, [id, clip(f.answer, 2000)]) : undefined
  if (!row) throw new AppError('err_not_found', 404)
}
