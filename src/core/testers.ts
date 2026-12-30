/** The people who try the site for us: who they are, how their tasks went, and one report of what everybody said. */
import type { Db } from '../db.ts'
import { deleteAccount, signOutEverywhere } from './account.ts'
import { AppError, addDays, at, clip, secret, sha256, today } from './base.ts'
import { priceFor } from './bookings.ts'
import { comments, type Comment } from './comments.ts'
import { closeCashier, connectCashier, placeFor } from './desk.ts'
import { userById } from './users.ts'
import type { Court } from './venues.ts'

/** One link leads through every kind of user, one after the other. Each step has its own few things to try. */
export const STEPS = [
  { key: 'land', at: '/', tasks: ['look', 'join'] },
  { key: 'book', at: '/b/sample-racket-club', tasks: ['book', 'find', 'change'] },
  { key: 'desk', at: '/desk', tasks: ['accept', 'add', 'cash', 'count'] },
  { key: 'run', at: '/manage/home', tasks: ['cheaper', 'close', 'month', 'own'] },
] as const
export const TASKS = {
  all: STEPS.flatMap((s) => [...s.tasks]),
  customer: ['book', 'find', 'cancel', 'other_lang'],
  venue: ['accept', 'add', 'move', 'cash', 'missed', 'cheaper', 'close', 'count', 'month', 'quiet', 'own'],
} as const
export type Role = keyof typeof TASKS
export const isRole = (s: unknown): s is Role => s === 'all' || s === 'venue' || s === 'customer'
export interface Tester { id: number; at: Date; name: string; role: Role; /** How a task went. `how_` and its name when they opened the help for it. */ tasks: Record<string, 'done' | 'stuck' | 'seen'>; ease: number | null; stops: string; started_at: Date | null; ended_at: Date | null; /** Their own account at the sample venues. Somebody who only books has none. */ user_id: number | null; /** The step of the way through every kind of user that they are in. */ step: number }
const COLUMNS = `id, at, name, case when tour then 'all' else role end role, step, tasks, ease, stops, started_at, ended_at, user_id`

/** How long a link works, from the day it was made. */
export const TESTER_DAYS = 14
/** Gives back the key of this tester. Whoever holds it is that person, so on the test site it is the end of their link. */
export async function addTester(db: Db, f: { name?: string; role?: string }) {
  const name = clip(f.name, 40), key = secret()
  if (!name) throw new AppError('err_name')
  if (!isRole(f.role)) throw new AppError('err_input')
  await db.tx(async (q) => {
    const { id } = (await q.one(`insert into testers (name, role, key_hash, tour) values ($1,$2,$3,$4) returning id`, [name, f.role === 'all' ? 'venue' : f.role, sha256(key), f.role === 'all']))!
    if (f.role === 'customer') return
    // An account of their own, so nobody signs another tester out or deletes the account they all share. The number is in the range of the made-up people.
    const user = (await q.one(`insert into users (phone, name, city_id) select $1, $2, id from cities where slug='amman' returning id`, [`+96279${String(1000 + id).padStart(7, '0')}`, name]))!.id
    await q.all(`insert into venue_staff (venue_id, user_id) select id, $1 from venues where is_sample and demo_until is null`, [user])
    await q.all(`update testers set user_id=$2 where id=$1`, [id, user])
  })
  return key
}
/** Whoever holds the key, until they are done or the link is too old. */
export const testerOf = (db: Db, key: string) => db.one<Tester>(`select ${COLUMNS} from testers where key_hash=$1 and ended_at is null and at > now() - make_interval(days => $2)`, [sha256(key), TESTER_DAYS])
/** A number nobody has, another one for each tester, because a number can only hold a few bookings. */
export const madeUp = (who: Tester) => `079000${String(5000 + (who.id % 5000)).padStart(4, '0')}`
export const reopen = (db: Db, slug: string) => db.all(`update venues set status='live' where slug=$1 and is_sample and status='listed'`, [slug])
/** True the first time. */
export const startTester = async (db: Db, who: Tester) => !!(await db.one(`update testers set started_at=now() where id=$1 and started_at is null returning id`, [who.id]))
export const setStep = (db: Db, who: Tester, step: number) => db.all(`update testers set step=$2 where id=$1`, [who.id, step])
/** Their own place at the front desk of a sample venue, on this browser and no other. No PIN and no link to copy. Answers with what goes in its cookie, and whether it is their first time there. */
export async function deskOf(db: Db, who: Tester, slug: string) {
  const { token, first } = await db.tx(async (q) => {
    const { cashier_id } = (await q.one<{ cashier_id: number | null }>(`select cashier_id from testers where id=$1 and ended_at is null for update`, [who.id])) ?? {}
    const place = await placeFor(q, slug, who.name, cashier_id ?? undefined)
    await q.all(`update testers set cashier_id=$2 where id=$1`, [who.id, place.id])
    return { token: place.token, first: !cashier_id }
  })
  return { secret: await connectCashier(db, token), first }
}
/** A game this evening and one yesterday, both unpaid, because the made-up bookings of the first day grow old: somebody to take money from, and somebody who never came. */
export async function evening(db: Db, slug: string) {
  const courts = await db.all<Court & { tz: string }>(`select c.*, y.tz from courts c join venues v on v.id=c.venue_id join cities y on y.id=v.city_id where v.slug=$1 and v.is_sample and c.active order by c.id`, [slug])
  for (const [back, name] of [[0, 'Sami (sample)'], [1, 'Tareq (sample)']] as const) place: for (const start of [1140, 1200, 1080, 1260]) for (const c of courts) {
    const from = at(addDays(today(c.tz), -back), start, c.tz)
    if (await db.one(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,paid_minor,created_at) select $1::bigint,tstzrange($2,$3),'booking','confirmed','venue',$4,$5,$6,0,$2::timestamptz - interval '1 day'
      where not exists (select 1 from bookings where court_id=$1 and during && tstzrange($2,$3)) returning id`, [c.id, from, new Date(+from + 36e5), name, back ? '+962790000009' : '+962790000003', priceFor(c, start, 60)])) break place
  }
}
/** Links that nobody has opened yet. */
export const waiting = (db: Db) => db.all<Tester>(`select ${COLUMNS} from testers where started_at is null order by id`)
export async function setTask(db: Db, who: Tester, task: string, how: string) {
  if (!(TASKS[who.role] as readonly string[]).includes(task) || !['done', 'stuck', ''].includes(how)) throw new AppError('err_input')
  await db.all(how ? `update testers set tasks = tasks || jsonb_build_object($2::text, $3::text) where id=$1` : `update testers set tasks = tasks - $2::text where id=$1 and $3::text=''`, [who.id, task, how])
}
/** They looked up how a task is done. The report says so, because a task that needs help is not clear yet. */
export async function setSeen(db: Db, who: Tester, task: string) {
  if (!(TASKS[who.role] as readonly string[]).includes(task)) throw new AppError('err_input')
  await db.all(`update testers set tasks = tasks || jsonb_build_object($2::text, 'seen') where id=$1`, [who.id, `how_${task}`])
}
export async function endTester(db: Db, who: Tester, f: { ease?: string; stops?: string }) {
  const ease = Number(f.ease)
  await db.all(`update testers set ended_at=now(), ease=$2, stops=$3 where id=$1`, [who.id, ease >= 1 && ease <= 5 ? Math.round(ease) : null, clip(f.stops, 2000)])
  await closeEnded(db)
}
/** A tester's account and their place at the front desk end with their test, or with their link: every device and assistant that was in with it is out. */
export async function closeEnded(db: Db) {
  const over = await db.all<{ user_id: number }>(`select user_id from testers t where user_id is not null and (ended_at is not null or at <= now() - make_interval(days => $1))
    and (exists (select 1 from sessions where user_id=t.user_id) or exists (select 1 from invites where user_id=t.user_id and used_at is null)
      or exists (select 1 from push_devices where user_id=t.user_id) or exists (select 1 from oauth_grants where user_id=t.user_id and not revoked))`, [TESTER_DAYS])
  for (const { user_id } of over) await db.tx((q) => signOutEverywhere(q, user_id))
  const left = await db.all<{ id: number }>(`select c.id from testers t join cashiers c on c.id=t.cashier_id where c.closed_at is null and (t.ended_at is not null or t.at <= now() - make_interval(days => $1))`, [TESTER_DAYS])
  for (const { id } of left) await db.tx((q) => closeCashier(q, id))
}
/** Takes a person out of the report, with everything they said and the account they had. */
export async function removeTester(db: Db, id: number) {
  const gone = await db.one(`delete from testers where id=$1 returning user_id, cashier_id`, [id])
  if (!gone) throw new AppError('err_not_found', 404)
  if (gone.cashier_id) await db.tx((q) => closeCashier(q, gone.cashier_id))
  const user = gone.user_id && (await userById(db, gone.user_id))
  if (user) await deleteAccount(db, user)
}

export interface Place { page: string; people: string[]; notes: Comment[] }
export interface Report { testers: (Tester & { notes: Comment[] })[]; notes: number; ease: number | null; tasks: { role: Role; task: string; done: number; stuck: string[]; /** Who opened the help. */ seen: string[]; tried: number }[]; /** Pages more than one person spoke about, the most people first. */ shared: Place[]; summary?: { text: string; at: string } }

/** One booking is as good as another, and the address of a customer's booking is private. */
export const kindOf = (page: string) => page.replace(/^\/r\/.+/, '/r').replace(/\/\d+(?=\/|$)/g, '/1')
export async function report(db: Db): Promise<Report> {
  const people = await db.all<Tester>(`select ${COLUMNS} from testers where started_at is not null order by id`), notes = (await comments(db)).filter((c) => c.tester_id !== null)
  const testers = people.map((p) => ({ ...p, notes: notes.filter((c) => c.tester_id === p.id) })), eases = people.flatMap((p) => (p.ease ? [p.ease] : []))
  const tasks = (Object.keys(TASKS) as Role[]).flatMap((role) => TASKS[role].map((task) => {
    const by = people.filter((p) => p.role === role && p.tasks[task])
    return { role, task, tried: by.length, done: by.filter((p) => p.tasks[task] === 'done').length, stuck: by.filter((p) => p.tasks[task] === 'stuck').map((p) => p.name), seen: people.filter((p) => p.role === role && p.tasks[`how_${task}`]).map((p) => p.name) }
  })).filter((k) => k.tried || k.seen.length)
  const shared = [...new Set(notes.map((c) => kindOf(c.page)))].map((page) => { const here = notes.filter((c) => kindOf(c.page) === page), ids = [...new Set(here.map((c) => c.tester_id))]; return { page, notes: here, people: ids.map((id) => people.find((p) => p.id === id)!.name) } })
    .filter((p) => p.people.length > 1).sort((a, b) => b.people.length - a.people.length || b.notes.length - a.notes.length)
  const kept = await db.one<{ value: string }>(`select value from settings where key='testers_summary'`)
  return { testers, notes: notes.length, ease: eases.length ? eases.reduce((n, e) => n + e, 0) / eases.length : null, tasks, shared, summary: kept && JSON.parse(kept.value) }
}
/** The summary in plain words, written after a round of testing. */
export async function setSummary(db: Db, text?: string) {
  const value = JSON.stringify({ text: clip(text, 8000), at: new Date().toISOString() })
  await db.all(text?.trim() ? `insert into settings values ('testers_summary',$1) on conflict (key) do update set value=excluded.value` : `delete from settings where key='testers_summary' and $1<>''`, [value])
}
