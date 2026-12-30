/**
 * Ways in for somebody without an account: "this venue is mine", "add my venue" and "send me my link".
 * Asking gives nothing. The admin calls the number we have for the venue, approves, and gets a link to send.
 * What the asker sees never says whether a number is known here.
 */
import type { Db } from '../db.ts'
import { AppError, clip, isSport, normalPhone, type City, type User } from './base.ts'
import { createInvite } from './account.ts'
import * as M from './managers.ts'
import { userById } from './users.ts'
import { addListed, alike, getVenue, listVenues, type Venue } from './venues.ts'

export const KINDS = ['claim', 'add', 'link'] as const
export type AskKind = (typeof KINDS)[number]
export interface Ask {
  id: number; kind: AskKind; created_at: Date; name: string; phone: string; lang: string; venue_name: string; sport: string; place: string
  /** The venue on our list, and the numbers we have for it. */ slug: string | null; name_en: string | null; name_ar: string | null; venue_phones: string[] | null
  /** Who has an account with this number, whether the number was ever proven, and what they run. */ user_id: number | null; checked: boolean; user_name: string | null; runs: string | null
  /** Who runs the venue by now. Those people let others in themselves. */ taken_by: string | null; /** Who else was sent a link for it in the last week. */ sent_to: string | null
  /** Approved, but the link was not sent yet. */ approved: boolean | null; venue_id: number | null
  /** For a new venue: those on our list that may be the same one. */ like?: Venue[]
}
/** Open ones of one number, apart from the one for its own link, and all of them together: a flood stops here and not in somebody's inbox. */
const EACH = 4, ALL = 400

export async function ask(db: Db, city: City, f: { kind?: string; venue?: Venue; name?: string; phone?: string; venue_name?: string; sport?: string; place?: string; lang: string }) {
  const kind = KINDS.find((k) => k === f.kind), phone = normalPhone(f.phone ?? '', f.venue?.dial ?? city.dial), name = clip(f.name, 60), title = clip(f.venue_name, 80)
  if (!kind || (kind === 'claim' && (!f.venue || f.venue.is_sample))) throw new AppError('err_input')
  if (kind !== 'link' && name.length < 2) throw new AppError('err_name')
  if (kind === 'add' && title.length < 2) throw new AppError('err_venue_name')
  if (kind === 'add' && !isSport(f.sport)) throw new AppError('err_sport')
  await db.tx(async (q) => {
    await q.all(`select pg_advisory_xact_lock(hashtext('venue_asks'))`)
    const n = (await q.one(`select count(*) filter (where phone=$1 and kind<>'link')::int mine, count(*)::int n from venue_asks where done_at is null`, [phone]))!
    // Asking twice is one request.
    if (await q.one(`select 1 from venue_asks where done_at is null and phone=$1 and kind=$2 and venue_id is not distinct from $3 and lower(venue_name)=lower($4)`, [phone, kind, kind === 'claim' ? f.venue!.id : null, kind === 'add' ? title : ''])) return
    if (kind !== 'link' && n.mine >= EACH) return
    if (n.n >= ALL) throw new AppError('err_visitor', 429)
    await q.all(`insert into venue_asks (kind, venue_id, venue_name, sport, place, name, phone, lang) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [kind, kind === 'claim' ? f.venue!.id : null, kind === 'add' ? title : '', kind === 'add' ? f.sport : '', kind === 'add' ? clip(f.place, 160) : '', kind === 'link' ? '' : name, phone, f.lang === 'ar' ? 'ar' : 'en'])
  })
}
/** Not answered, or approved this week with a link that nobody sent and nobody came in with. */
const OPEN = `(a.done_at is null or (a.approved and a.sent_at is null and a.done_at > now() - interval '7 days' and not exists (select 1 from users w where w.phone=a.phone and (exists (select 1 from invites i where i.user_id=w.id and i.used_at > a.done_at)
  or (w.phone_checked_at is null and exists (select 1 from venue_staff where user_id=w.id and venue_id=a.venue_id))))))`
const SELECT = `select a.id, a.kind, a.created_at, a.name, a.phone, a.lang, a.venue_name, a.sport, a.place, a.approved, a.venue_id, v.slug, v.name_en, v.name_ar, v.phones venue_phones, u.id user_id, u.name user_name, u.phone_checked_at is not null checked,
    (select string_agg(p.name, ', ' order by p.name) from venue_staff s join users p on p.id=s.user_id where s.venue_id=a.venue_id) taken_by,
    (select string_agg(distinct o.name, ', ') from venue_asks o where o.venue_id=a.venue_id and o.kind='claim' and o.approved and o.phone<>a.phone and o.done_at > now() - interval '7 days') sent_to,
    (select string_agg(o.name_en, ', ' order by o.name_en) from venue_staff s join venues o on o.id=s.venue_id where s.user_id=u.id) runs
  from venue_asks a left join venues v on v.id=a.venue_id left join users u on u.phone=a.phone where ${OPEN}`
const only = (admin: User) => { if (!admin.is_admin) throw new AppError('err_forbidden', 403) }
export async function openAsks(db: Db, admin: User, city: City) {
  only(admin)
  const list = await db.all<Ask>(`${SELECT} order by a.id limit 100`)
  if (!list.some((a) => a.kind === 'add')) return list
  const all = (await listVenues(db, { city: city.id })).filter((v) => !v.is_sample)
  return list.map((a) => a.kind === 'add' ? { ...a, like: alike(all, a.venue_name, city, 3) } : a)
}
export const countAsks = async (db: Db) => (await db.one(`select count(*)::int n from venue_asks a where ${OPEN}`))!.n as number
/** The link is on its way, so the request is over. */
export async function askSent(db: Db, admin: User, id: number) {
  only(admin)
  const a = await db.one<{ phone: string }>(`update venue_asks set sent_at=now() where id=$1 and approved returning phone`, [id])
  if (!a) throw new AppError('err_not_found', 404)
  return a.phone
}

/** Closes a request. When it is approved, gives back the way in to send: for a venue an invitation only the asker's own number can use, for a link one to their own account. */
export async function answerAsk(db: Db, admin: User, city: City, id: number, approve: boolean, /** The link of an approved request once more. */ again = false): Promise<{ ask: Ask; path: string; venue?: Venue } | undefined> {
  only(admin)
  const a = await db.one<Ask>(`${SELECT} and a.id=$1`, [id])
  if (!a) throw new AppError('err_not_found', 404)
  if (a.approved && !approve) { await askSent(db, admin, id); return }
  if (!!a.approved !== again) throw new AppError('err_not_found', 404)
  // Their own by now, so all they need is the way in.
  const theirs = again && a.venue_id !== null && a.user_id !== null && !!(await db.one(`select 1 from venue_staff where venue_id=$1 and user_id=$2`, [a.venue_id, a.user_id]))
  if (approve && a.venue_id !== null && a.taken_by !== null && !theirs) throw new AppError('ak_taken', 409)
  // Whoever closes it first makes the link, so two presses never add a venue twice.
  if (!again && !(await db.one(`update venue_asks set done_at=now(), approved=$2 where id=$1 and done_at is null returning id`, [id, approve]))) throw new AppError('err_not_found', 404)
  if (!approve) return
  const signIn = async (userId: number) => `/join/${await createInvite(db, 'device', { by: admin, userId })}`
  try {
    // Somebody new gets a link that opens an account, which has no venue. It carries their number, so they only add their name.
    if (a.kind === 'link') return { ask: a, path: a.user_id ? await signIn(a.user_id) : `/join/${await createInvite(db, 'new', { by: admin, label: a.phone })}` }
    if (theirs) return { ask: a, path: await signIn(a.user_id!), venue: await getVenue(db, a.slug!) }
    const venue = await getVenue(db, a.slug ? a.slug : await addListed(db, admin, city, { name_en: a.venue_name, sports: [a.sport], address: a.place }))
    if (!a.slug) await db.all(`update venue_asks set venue_id=$2 where id=$1`, [id, venue.id])
    // Nobody proved that the account with this number belongs to who asks: the number may have been typed by a stranger. So the venue waits until the link is opened, which signs out everybody else.
    if (a.user_id && !a.checked) return { ask: a, path: `/join/${await createInvite(db, 'device', { by: admin, userId: a.user_id, takesOver: venue.id })}`, venue }
    await M.invite(db, admin, venue, a.phone)
    const i = (await M.invites(db, admin, venue.id)).find((k) => k.phone === a.phone)
    if (!i) throw new AppError('err_not_found', 404)
    // They asked for it themselves and proved their number, so the venue is in their account at once, and the link signs them in to it.
    if (a.user_id) { await M.accept(db, (await userById(db, a.user_id))!, i.token, true); return { ask: a, path: await signIn(a.user_id), venue } }
    return { ask: a, path: `/run/${i.token}`, venue }
  } catch (e) { if (!again) await db.all(`update venue_asks set done_at=null, approved=null where id=$1`, [id]); throw e }
}
/** Names and numbers of people who only asked are not kept. */
export const forgetAsks = (db: Db) => db.all(`delete from venue_asks where created_at < now() - interval '90 days' or done_at < now() - interval '30 days'`)
