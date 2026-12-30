/**
 * Asking somebody to run a venue too. The person asking gets a link to send, and only somebody signed in with that
 * number can say yes. Nothing here says whether a number has an account, so the form cannot be used to find out.
 */
import type { Db, Q } from '../db.ts'
import { AppError, DAY, normalPhone, secret, type User } from './base.ts'
import { openAccount, type NewPerson } from './account.ts'
import { record } from './history.ts'
import { getVenue, requireStaff, type Venue } from './venues.ts'

export const LIMITS = { waiting: 5, perDay: 10 }
export interface Invite { id: number; phone: string; token: string; expires_at: Date }
/** Enough of a number to recognise it, and no more. */
export const hidden = (phone: string) => `\u2066••••\u00a0${phone.slice(-3)}\u2069`

export async function invites(db: Db, user: User, venueId: number) {
  await requireStaff(db, user, venueId)
  return db.all<Invite>(`select id, phone, token, expires_at from manager_invites where venue_id=$1 and closed_at is null and expires_at > now() order by id`, [venueId])
}
const close = (q: Q, id: number) => q.all(`update manager_invites set closed_at=now() where id=$1`, [id])
export async function invite(db: Db, user: User, v: Venue, rawPhone: string) {
  await requireStaff(db, user, v.id)
  const phone = normalPhone(rawPhone, v.dial)
  await db.tx(async (q) => {
    // One at a time for each person and venue, so that the limits hold.
    await q.one(`select id from users where id=$1 for update`, [user.id])
    await q.one(`select id from venues where id=$1 for update`, [v.id])
    await requireStaff(q, user, v.id)
    // Only about people already on this list, whom everybody here can see.
    if (await q.one(`select 1 from venue_staff s join users u on u.id=s.user_id where s.venue_id=$1 and u.phone=$2`, [v.id, phone])) throw new AppError('err_mgr_here')
    const old = await q.one(`select id, expires_at > now() fresh from manager_invites where venue_id=$1 and phone=$2 and closed_at is null`, [v.id, phone])
    if (old?.fresh) return
    if (old) await close(q, old.id)
    const n = (await q.one(`select (select count(*)::int from manager_invites where venue_id=$1 and closed_at is null and expires_at > now()) waiting,
      (select count(distinct phone)::int from manager_invites where phone<>$3 and created_by=$2 and created_at > now() - interval '1 day') today`, [v.id, user.id, phone]))!
    if (n.waiting >= LIMITS.waiting) throw new AppError('err_mgr_waiting', 429)
    // An admin lets in everybody who asks to run a venue, so only the venue's own limit counts for them.
    if (n.today >= LIMITS.perDay && !user.is_admin) throw new AppError('err_mgr_many', 429)
    await q.all(`insert into manager_invites (venue_id, phone, token, created_by, expires_at) values ($1,$2,$3,$4,$5)`, [v.id, phone, secret(24), user.id, new Date(Date.now() + 7 * DAY)])
    await record(q, v.id, user, 'person_invited', { name: hidden(phone) })
  })
}
/** The same person asked for several venues at once. Where they are already in, nothing changes. */
export async function inviteAll(db: Db, user: User, venues: Venue[], rawPhone: string) {
  let here = 0
  for (const v of venues) try { await invite(db, user, v, rawPhone) } catch (e) { if (!(e instanceof AppError) || e.key !== 'err_mgr_here') throw e; here++ }
  if (here === venues.length) throw new AppError('err_mgr_here')
}
export async function takeBack(db: Db, user: User, v: Venue, id: number) {
  await requireStaff(db, user, v.id)
  await db.tx(async (q) => {
    const i = await q.one(`update manager_invites set closed_at=now() where id=$1 and venue_id=$2 and closed_at is null returning phone`, [id, v.id])
    if (!i) throw new AppError('err_not_found', 404)
    await record(q, v.id, user, 'person_uninvited', { name: hidden(i.phone) })
  })
}
/** What the link is about, for whoever holds it. It reads the same whether or not the number has an account. */
export async function findManagerInvite(db: Db, token: string) {
  const i = await db.one<Invite & { slug: string; by: string | null; /** Set when this person asked for the venue themselves. */ asked: string | null }>(`select i.id, i.phone, i.token, i.expires_at, v.slug, u.name "by",
    (select a.name from venue_asks a where a.venue_id=i.venue_id and a.phone=i.phone and a.approved and u.is_admin order by a.id desc limit 1) asked from manager_invites i join venues v on v.id=i.venue_id left join users u on u.id=i.created_by
    where i.token=$1 and i.closed_at is null and i.expires_at > now()`, [token])
  if (!i) throw new AppError('err_mgr_gone', 404)
  // The same person asked this number for other venues too. One yes counts for all of them.
  const also = await db.all<{ token: string; slug: string }>(`select o.token, v.slug from manager_invites i join manager_invites o on o.phone=i.phone and o.created_by=i.created_by and o.id<>i.id join venues v on v.id=o.venue_id
    where i.token=$1 and o.closed_at is null and o.expires_at > now() order by o.id`, [token])
  return { ...i, venue: await getVenue(db, i.slug), also: await Promise.all(also.map(async (o) => ({ token: o.token, venue: await getVenue(db, o.slug) }))) }
}
/** Where people come in by invitation only, somebody asked to help run a venue has no account and no way to a code. The link opens one, for the number it was sent to and no other. */
export async function openFor(db: Db, token: string, f: NewPerson) {
  const i = await findManagerInvite(db, token)
  if (normalPhone(f.phone ?? '', f.dial) !== i.phone) throw new AppError('err_mgr_other', 403)
  return db.tx((q) => openAccount(q, f))
}
/** `checked`: this site sends codes, so the number has to be proven and not only typed. */
export async function accept(db: Db, user: User, token: string, checked: boolean) {
  const { venue, also } = await findManagerInvite(db, token)
  await join(db, user, token, checked, venue)
  // One that was taken back a moment ago doesn't stop the others.
  for (const o of also) await join(db, user, o.token, checked, o.venue).catch((e) => { if (!(e instanceof AppError)) throw e })
  return { venue, also: also.map((o) => o.venue) }
}
async function join(db: Db, user: User, token: string, checked: boolean, venue: Venue) {
  await db.tx(async (q) => {
    // The same lock as removing somebody, so an invitation from a person who is just being removed does not slip through.
    await q.one(`select id from venues where id=$1 for update`, [venue.id])
    const i = await q.one(`select id, phone from manager_invites where token=$1 and closed_at is null and expires_at > now() for update`, [token])
    if (!i) throw new AppError('err_mgr_gone', 404)
    const u = await q.one(`select phone, phone_checked_at is not null checked from users where id=$1`, [user.id])
    if (u?.phone !== i.phone) throw new AppError('err_mgr_other', 403)
    if (checked && !u!.checked) throw new AppError('err_mgr_check', 403)
    await close(q, i.id)
    if (await q.one(`insert into venue_staff values ($1,$2) on conflict do nothing returning user_id`, [venue.id, user.id])) await record(q, venue.id, user, 'person_added', { user_id: user.id })
  })
}
