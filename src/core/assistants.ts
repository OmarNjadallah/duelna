/**
 * What an assistant may do, what has to wait for the person, and what it could not do.
 * Text that reaches an assistant can come from strangers (a customer's name, a note), so the
 * limits here are kept by us and never depend on the assistant behaving well.
 */
import type { Db } from '../db.ts'
import { AppError, clip, sha256, type User } from './base.ts'

export const LEVELS = ['look', 'ask', 'run'] as const
export type Level = (typeof LEVELS)[number]
export const isLevel = (s: unknown): s is Level => LEVELS.includes(s as Level)
export type Place = 'all' | 'venue'
export interface Grant { id: number; user_id: number; level: Level; phones: boolean; place: Place; name: string; used_at: Date | null }

/** Big changes: they cost money, reach customers, or close something. */
export function isBig(tool: string, a: Record<string, any>): boolean {
  switch (tool) {
    case 'venue_set_prices': case 'venue_lower_booking_price': case 'venue_set_hours': case 'venue_remove_hours': case 'venue_change_regular': case 'venue_move_booking': case 'venue_describe': case 'venue_open_game': case 'venue_take_bookings': case 'venue_end_prices': case 'venue_automatic_reminders': case 'venue_undo_payment': case 'venue_refund': case 'venue_set_link': case 'venue_set_hour_price': case 'venue_end_hour_price':
    case 'venue_save_court': case 'venue_join_courts': case 'venue_separate_courts': case 'venue_court_in_service': case 'venue_connect_calendar': case 'venue_set_rules': case 'venue_period_notice': case 'venue_undo_price_change': case 'venue_whatsapp_news': case 'venue_managers': case 'venue_front_desk_staff': case 'venue_front_desk_off': case 'venue_ask_deposit': case 'venue_invoice': case 'venue_remove_waiting': return true
    case 'venue_count_cash': return a.do === 'undo'
    case 'desk_update_booking': return ['decline', 'cancel', 'undo'].includes(a.action)
    // Another number sends that customer's messages, and the page of the booking, to somebody else.
    case 'venue_edit_booking': case 'venue_edit_customer': return a.phone !== undefined
    case 'desk_change_booking': return ['court_id', 'date', 'start', 'minutes', 'price', 'phone'].some((k) => a[k] !== undefined)
    case 'desk_count_cash': return a.do === 'undo'
    case 'venue_add_expense': return !!a.every_month
    case 'venue_change_expense': return a.do === 'remove' || a.do === 'every_month'
    case 'venue_upkeep_task': return a.do === 'remove'
    case 'venue_update_booking': return ['decline', 'cancel', 'cancel_series'].includes(a.action)
    case 'venue_court_day': return a.set !== 'open'
    // Its own price would be a way around the rule on prices.
    case 'venue_add_booking': return !!a.block || a.price !== undefined
    default: return false
  }
}
/** A court or a period named "Send your deposit to 079..." would be read by every customer. */
const leadsAway = (name: unknown) => typeof name === 'string' && (/https?:|www\.|@|\.[a-z]{2,}\b/i.test(name) || (name.match(/[\d٠-٩۰-۹]/g)?.length ?? 0) >= 6)
/**
 * Whoever changes these gets hold of the venue or its money, speaks for it to the tax office, or publishes words
 * and links that customers trust. A calendar's address could carry names out of the venue. So they wait for a yes on our page
 * even from an assistant that may do everything: a stranger's note could have talked it into them.
 */
export function isGuarded(tool: string, a: Record<string, any>): boolean {
  switch (tool) {
    case 'venue_managers': case 'venue_front_desk_staff': case 'venue_invoice': case 'venue_whatsapp_news': return true
    case 'venue_set_rules': return a.deposit_sent_to !== undefined || a.tax_percent !== undefined
    case 'venue_describe': return true
    case 'venue_set_link': return !!a.link.trim()
    case 'venue_connect_calendar': return !!a.address.trim()
    case 'venue_save_court': case 'venue_join_courts': case 'venue_set_hours': return leadsAway(a.name)
    default: return false
  }
}
/** Sending these twice would count money, weeks or work twice. */
export const isOnce = (tool: string, a: Record<string, any>) => tool === 'venue_add_expense' || tool === 'venue_renew_regular' || tool === 'venue_refund' || tool === 'venue_upkeep_done' || tool === 'venue_add_venue' || (tool === 'venue_save_court' && !a.court_id) || (tool === 'venue_change_expense' && a.do === 'put_back') || (tool === 'venue_upkeep_task' && a.do === 'add') || tool === 'desk_take_payment' || (tool === 'venue_update_booking' && a.action === 'paid')

const sorted = (v: any): any => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v
export const fingerprint = (tool: string, args: unknown) => sha256(`${tool} ${JSON.stringify(sorted(args))}`)

const PER_MINUTE = 60, AGAIN = '10 minutes'
/** Writes the call down first, so two that arrive together can see each other. */
export async function startCall(db: Db, g: Grant, tool: string, same = '') {
  await db.all(`update oauth_grants set used_at=now() where id=$1`, [g.id])
  const id = (await db.one(`insert into assistant_calls (grant_id, tool, same) values ($1,$2,$3) returning id`, [g.id, tool, same]))!.id as number
  if ((await db.one(`select count(*)::int n from assistant_calls where grant_id=$1 and at > now() - interval '1 minute'`, [g.id]))!.n > PER_MINUTE) { await endCall(db, id, 'err_as_fast'); throw new AppError('err_as_fast', 429) }
  return id
}
export const endCall = (db: Db, id: number, outcome: string) => db.all(`update assistant_calls set outcome=$2 where id=$1`, [id, outcome])
/** The same payment or expense, sent a moment ago by the same assistant. One that was undone since may be sent again. */
export const already = async (db: Db, g: Grant, id: number, same: string) =>
  !!(await db.one(`select 1 from assistant_calls where grant_id=$1 and same=$2 and id<$3 and outcome in ('ok','started') and at > now() - interval '${AGAIN}'
    and id > coalesce((select max(id) from assistant_calls where grant_id=$1 and tool='venue_undo_payment' and outcome='ok'), 0)`, [g.id, same, id]))

/** Remembers that a payment was undone after a yes, so the right one can be written down again. */
export const undone = (db: Db, grantId: number) => db.all(`insert into assistant_calls (grant_id, tool, outcome) values ($1,'venue_undo_payment','ok')`, [grantId])

// ---- Waiting for a yes ----
export interface Ask { id: number; at: Date; grant_id: number; venue_id: number; tool: string; args: Record<string, any>; status: 'waiting' | 'done' | 'no' | 'failed' | 'expired'; reason: string; answered_at: Date | null; app: string }
const FOR = '24 hours'
const ASK = `select a.id, a.at, a.grant_id, a.venue_id, a.tool, a.args, a.reason, a.answered_at, c.name app, case when a.status='waiting' and (a.at < now() - interval '${FOR}' or g.revoked) then 'expired' else a.status end status
  from assistant_asks a join oauth_grants g on g.id=a.grant_id join oauth_clients c on c.id=g.client_id`

export async function ask(db: Db, g: Grant, venueId: number, tool: string, args: object) {
  const same = fingerprint(tool, args)
  await db.all(`delete from assistant_asks where grant_id=$1 and status='waiting' and at < now() - interval '${FOR}'`, [g.id])
  // An assistant that lost its way must not bury the person in questions.
  if ((await db.one(`select count(*)::int n from assistant_asks where grant_id=$1 and status='waiting' and same<>$2`, [g.id, same]))!.n >= 20) throw new AppError('err_as_many', 429)
  await db.all(`insert into assistant_asks (grant_id, user_id, venue_id, tool, args, same) values ($1,$2,$3,$4,$5,$6) on conflict (grant_id, same) where status='waiting' do nothing`, [g.id, g.user_id, venueId, tool, JSON.stringify(args), same])
  return (await db.one(`select id from assistant_asks where grant_id=$1 and same=$2 and status='waiting'`, [g.id, same]))!.id as number
}
/** Only for the person the assistant works for. Nobody else at the venue answers for them. */
export const asks = (db: Db, user: User, limit = 30) => db.all<Ask>(`${ASK} where a.user_id=$1 and a.at > now() - interval '7 days' order by a.id desc limit $2`, [user.id, limit])
export const asksOf = (db: Db, g: Grant) => db.all<Ask>(`${ASK} where a.grant_id=$1 and a.at > now() - interval '2 days' order by a.id desc limit 20`, [g.id])
export const waitingFor = async (db: Db, user: User) => (await asks(db, user, 100)).filter((a) => a.status === 'waiting').length
/** The assistant drops its own question. Only one that nobody answered yet. */
export async function takeBack(db: Db, g: Grant, id: number) {
  if (!(await db.one(`delete from assistant_asks where id=$1 and grant_id=$2 and status='waiting' returning id`, [id, g.id]))) throw new AppError('err_as_old', 409)
}
/** Takes the question off the pile before anything runs, so pressing yes twice does it once. */
export async function answer(db: Db, user: User, id: number, yes: boolean, run: (a: Ask) => Promise<unknown>) {
  const a = await db.one<Ask>(`${ASK} where a.id=$1 and a.user_id=$2`, [id, user.id])
  if (!a) throw new AppError('err_not_found', 404)
  if (a.status !== 'waiting' || !(await db.one(`update assistant_asks set status=$2, answered_at=now() where id=$1 and status='waiting' returning id`, [id, yes ? 'done' : 'no']))) throw new AppError('err_as_old', 409)
  if (!yes) return
  try { await run(a) } catch (e) {
    await db.all(`update assistant_asks set status='failed', reason=$2 where id=$1`, [id, e instanceof AppError ? e.key : 'err_unknown'])
    throw e
  }
}

export async function setAccess(db: Db, user: User, grantId: number, level: Level, phones: boolean) {
  if (!(await db.one(`update oauth_grants set level=$3, phones=$4 where id=$1 and user_id=$2 and not revoked returning id`, [grantId, user.id, level, phones]))) throw new AppError('err_not_found', 404)
}

// ---- What they could not do ----
/** Takes out what could identify somebody or lead somewhere. What is left is still a stranger's text. */
export const scrub = (s: unknown, max: number) => clip(String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+/gi, '[link]').replace(/\S+@\S+/g, '[email]').replace(/\+?[\d٠-٩][\d٠-٩ ().-]{6,}[\d٠-٩]/g, '[number]').replace(/[\w-]{25,}/g, '[code]').replace(/\s+/g, ' '), max)
export interface Report { id: number; at: Date; app: string; wanted: string; missing: string; got_around: boolean; done: boolean; name: string | null }
export async function report(db: Db, g: Grant, r: { wanted: string; missing?: string; got_around?: boolean }) {
  const wanted = scrub(r.wanted, 200)
  if (wanted.length < 3) throw new AppError('err_input')
  if ((await db.one(`select count(*)::int n from assistant_reports where user_id=$1 and at > now() - interval '1 day'`, [g.user_id]))!.n >= 10) throw new AppError('err_feedback_many', 429)
  await db.all(`insert into assistant_reports (user_id, app, wanted, missing, got_around) values ($1,$2,$3,$4,$5)`, [g.user_id, scrub(g.name, 60), wanted, scrub(r.missing, 200), !!r.got_around])
}
export function reports(db: Db, admin: User, done = false) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  return db.all<Report>(`select r.*, u.name from assistant_reports r left join users u on u.id=r.user_id where r.done=$1 order by r.id desc limit 200`, [done])
}
export async function settleReport(db: Db, admin: User, id: number, done: boolean) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  if (!(await db.one(`update assistant_reports set done=$2 where id=$1 returning id`, [id, done]))) throw new AppError('err_not_found', 404)
}
/** Assistants don't always report, so this counts what was refused as well. */
export function refused(db: Db, admin: User) {
  if (!admin.is_admin) throw new AppError('err_forbidden', 403)
  return db.all<{ tool: string; outcome: string; n: number; people: number }>(`select k.tool, k.outcome, count(*)::int n, count(distinct g.user_id)::int people from assistant_calls k join oauth_grants g on g.id=k.grant_id
    where k.at > now() - interval '30 days' and k.outcome not in ('ok','started','asked','repeat') group by 1,2 order by n desc, 1 limit 30`)
}
export const forgetCalls = async (db: Db) => {
  await db.all(`delete from assistant_calls where at < now() - interval '90 days'`)
  await db.all(`delete from assistant_asks where at < now() - interval '90 days'`)
  await db.all(`delete from assistant_reports where at < now() - interval '400 days'`)
}
