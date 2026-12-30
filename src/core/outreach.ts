/** The venues we talk to, from the first call until they join. For admins only: it holds names and numbers of people who never signed up here. */
import type { Db } from '../db.ts'
import { AppError, addDays, clip, isDate, isMail, normalPhone, secret, today, type User } from './base.ts'

export const STAGES = ['new', 'no_answer', 'talked', 'visit', 'interested', 'joined', 'no', 'wrong'] as const
export type Stage = (typeof STAGES)[number]
export const isStage = (s: unknown): s is Stage => STAGES.includes(s as Stage)
/** Nothing is left to do with these. */
export const OVER: Stage[] = ['joined', 'no', 'wrong']
export interface Facts {
  name: string; ar: string; area: string; address: string; sports: string[]; phones: string[]; ig: string; fb: string; web: string; email: string; map: string
  who: string; role: string; /** How sure we are of the name. */ conf: string; plink: string; src: string; pnote: string; note: string; /** Visit, Call, Letter or Message. */ how: string
  /** Other places of the same operator, and all their addresses on this site. */ sites: { name: string; map: string }[]; slugs: string[]
}
export interface Contact { id: number; key: string; city: string; tier: 'A' | 'B' | 'C'; facts: Facts; stage: Stage; next_on: string | null; touched_at: Date | null; /** How often we wrote to them first. */ hellos: number; /** One of their venues is run by somebody on this site. */ on_site: boolean }
export interface Step { at: Date; stage: Stage; note: string }

export const only = (u: User) => { if (!u.is_admin) throw new AppError('err_forbidden', 403) }
const DIAL: Record<string, string> = { amman: '962', riyadh: '966', jeddah: '966', dammam: '966', dubai: '971', 'abu-dhabi': '971' }
const link = (v: unknown) => { const s = clip(v, 600).replace(/^http:/, 'https:'); return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : '' }
const words = (v: unknown, each: number, most: number) => (Array.isArray(v) ? v : []).map((s) => clip(s, each)).filter(Boolean).slice(0, most)
/** Nothing in a file is trusted to have the right shape, and a link can only be a web page. */
export const clean = (r: Record<string, unknown>): Facts => ({
  name: clip(r.name, 160), ar: clip(r.ar, 160), area: clip(r.area, 100), address: clip(r.address, 240), sports: words(r.sports, 40, 12), phones: words(r.phones, 24, 12).filter((p) => /^\+?\d{6,16}$/.test(p)),
  ig: link(r.ig), fb: link(r.fb), web: link(r.web), email: isMail(clip(r.email, 120)) ? clip(r.email, 120) : '', map: link(r.map),
  who: clip(r.who, 120), role: clip(r.role, 200), conf: ['High', 'Medium', 'Low'].includes(String(r.conf)) ? String(r.conf) : '', plink: link(r.plink), src: link(r.src), pnote: clip(r.pnote, 1000), note: clip(r.note, 1000), how: ['Visit', 'Call', 'Letter', 'Message'].includes(String(r.how)) ? String(r.how) : 'Call',
  sites: (Array.isArray(r.sites) ? r.sites : []).slice(0, 60).map((s) => ({ name: clip(s?.name, 160), map: link(s?.map) })).filter((s) => s.name), slugs: words(r.slugs, 120, 60),
})
export interface Asked { city: string; stage?: Stage; tier?: string; named?: boolean; due?: boolean; q?: string }
const ON_SITE = `exists (select 1 from venues v join venue_staff s on s.venue_id=v.id where not v.is_sample and v.slug in (select jsonb_array_elements_text(o.facts->'slugs')))`
const COLUMNS = `o.id, o.key, o.city, o.tier, o.facts, o.stage, o.next_on::text next_on, o.touched_at, o.hellos, ${ON_SITE} on_site`
/** Due first, then whoever is furthest along, then the best places. What is over comes last. */
export async function contacts(db: Db, admin: User, f: Asked, most: number, now = today('Asia/Amman')) {
  only(admin)
  const digits = clip(f.q, 60).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '').replace(/^0+/, '')
  const rows = await db.all<Contact & { of_all: number }>(`select ${COLUMNS}, count(*) over ()::int of_all from outreach o
    where o.city=$1 and ($2::text is null or o.stage=$2) and ($3::text is null or o.tier=$3) and (not $4::boolean or o.facts->>'who' <> '') and (not $5::boolean or (o.next_on <= $6::date and o.stage <> all($9)))
      and ($7='' or strpos(lower(concat_ws(' ', o.facts->>'name', o.facts->>'ar', o.facts->>'who', o.facts->>'area', o.facts->>'sites', o.facts->>'sports')), lower($7)) > 0 or (length($8) > 3 and strpos(o.facts->>'phones', $8) > 0))
    order by coalesce(o.next_on <= $6::date and o.stage <> all($9), false) desc, o.stage = any($9), array_position(array['interested','visit','talked','no_answer','new'], o.stage), o.next_on nulls last, o.tier, o.place, o.id limit $10`,
    [f.city, f.stage ?? null, f.tier || null, !!f.named, !!f.due, now, clip(f.q, 60), digits, OVER, most])
  return { list: rows, all: rows[0]?.of_all ?? 0 }
}
/** What was said and done with these, newest first. */
export async function steps(db: Db, admin: User, ids: number[]) {
  only(admin)
  return Map.groupBy(await db.all<Step & { outreach_id: number }>(`select outreach_id, at, stage, note from outreach_log where outreach_id = any($1::bigint[]) order by id desc`, [ids]), (r) => r.outreach_id)
}
export interface Totals { city: string; all: number; by: Record<Stage, number>; due: number }
export async function totals(db: Db, admin: User, now = today('Asia/Amman')): Promise<Totals[]> {
  only(admin)
  const rows = await db.all<{ city: string; stage: Stage; n: number; due: number }>(`select city, stage, count(*)::int n, count(*) filter (where next_on <= $1::date)::int due from outreach group by 1, 2`, [now])
  return [...Map.groupBy(rows, (r) => r.city)].map(([city, l]) => ({ city, all: l.reduce((n, r) => n + r.n, 0), by: Object.fromEntries(STAGES.map((s) => [s, l.find((r) => r.stage === s)?.n ?? 0])) as Totals['by'], due: l.filter((r) => !OVER.includes(r.stage)).reduce((n, r) => n + r.due, 0) }))
    // Amman is where it starts. The others follow by how many there are.
    .sort((a, b) => Number(b.city === 'amman') - Number(a.city === 'amman') || b.all - a.all)
}
/** Where a venue stands now, what happened, and when to go on. */
export async function step(db: Db, admin: User, id: number, f: { stage?: string; note?: string; next_on?: string }) {
  only(admin)
  const next = f.next_on || null, note = clip(f.note, 2000)
  if (!isStage(f.stage)) throw new AppError('err_input')
  if (next && !isDate(next)) throw new AppError('err_date')
  await db.tx(async (q) => {
    const was = await q.one<{ stage: Stage }>(`select stage from outreach where id=$1 for update`, [id])
    if (!was) throw new AppError('err_not_found', 404)
    const news = was.stage !== f.stage || !!note
    // Nothing is left to come back for once it is over.
    await q.all(`update outreach set stage=$2, next_on=$3, touched_at=case when $4 then now() else touched_at end where id=$1`, [id, f.stage, OVER.includes(f.stage as Stage) ? null : next, news])
    if (news) await q.all(`insert into outreach_log (outreach_id, stage, note) values ($1,$2,$3)`, [id, f.stage, note])
  })
}
/** Cities where a first message to a venue is allowed as far as we know. Saudi Arabia wants consent first and the UAE a licence, so a lawyer comes before those. */
export const HELLO_CITIES = ['amman']
export const HELLO_MOST = 2
/** Days until a venue that stayed silent comes back. */
export const HELLO_WAIT = 5
/** There is something to send: we never spoke, they didn't say no, and we wrote less than twice. */
export const greets = (r: Pick<Contact, 'city' | 'stage' | 'hellos' | 'on_site'>) => HELLO_CITIES.includes(r.city) && !r.on_site && ['new', 'no_answer'].includes(r.stage) && r.hellos < HELLO_MOST
/** An admin sent the first message by hand, or the second. Silence brings the venue back once. */
export async function greeted(db: Db, admin: User, id: number, f: { note: string; body?: string; email?: string }, now = today('Asia/Amman')) {
  only(admin)
  const email = clip(f.email, 120), next = addDays(now, HELLO_WAIT)
  if (email && !isMail(email)) throw new AppError('err_email')
  await db.tx(async (q) => {
    const was = await q.one<Contact>(`select ${COLUMNS} from outreach o where id=$1 for update of o`, [id])
    if (!was) throw new AppError('err_not_found', 404)
    if (!greets(was)) throw new AppError('err_input')
    await q.all(`update outreach set stage='no_answer', hellos=hellos+1, next_on=$2, touched_at=now(), facts=case when $3 <> '' then jsonb_set(facts, '{email}', to_jsonb($3::text)) else facts end where id=$1`, [id, next, email])
    await q.all(`insert into outreach_log (outreach_id, stage, note) values ($1,'no_answer',$2)`, [id, clip(`${f.note}\n${f.body ?? ''}`, 2000).trim()])
  })
  return next
}
export async function add(db: Db, admin: User, f: { city?: string; name?: string; phone?: string; who?: string }) {
  only(admin)
  const name = clip(f.name, 160), city = clip(f.city, 40).toLowerCase().replace(/[^a-z-]/g, '')
  if (name.length < 2 || !city) throw new AppError('err_input')
  const phones = clip(f.phone, 40) ? [normalPhone(f.phone!, DIAL[city])] : []
  return (await db.one<{ id: number }>(`insert into outreach (key, city, tier, place, facts) values ($1,$2,'A',0,$3) returning id`, [`${city}/own-${secret(6)}`, city, JSON.stringify(clean({ name, phones, who: f.who, how: 'Call' }))]))!.id
}
export async function remove(db: Db, admin: User, id: number) {
  only(admin)
  if (!(await db.one(`delete from outreach where id=$1 returning id`, [id]))) throw new AppError('err_not_found', 404)
}

/** Loads a list. The facts of a venue that is here already are renewed; its stage, notes and next step stay as they are. */
export async function load(db: Db, admin: User, rows: unknown) {
  only(admin)
  if (!Array.isArray(rows) || rows.length > 5000) throw new AppError('err_file')
  let n = 0
  await db.tx(async (q) => {
    for (const r of rows as Record<string, any>[]) {
      const key = clip(r?.key ?? (r?.city && r?.id ? `${r.city}/${r.id}` : ''), 160), city = clip(r?.city, 40), facts = clean(r?.facts ?? r ?? {})
      if (!key || !facts.name || !/^[a-z-]+$/.test(city)) throw new AppError('err_file')
      const { id, fresh } = (await q.one<{ id: number; fresh: boolean }>(`insert into outreach (key, city, tier, place, facts, stage, next_on, touched_at, hellos) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        on conflict (key) do update set tier=excluded.tier, place=excluded.place, facts=excluded.facts returning id, xmax::text='0' fresh`,
        [key, city, ['A', 'B', 'C'].includes(r.tier) ? r.tier : 'B', Number.isInteger(r.place ?? r.n) ? r.place ?? r.n : 0, JSON.stringify(facts), isStage(r.stage) ? r.stage : 'new', isDate(r.next_on) ? r.next_on : null, when(r.touched_at), r.hellos === 1 || r.hellos === 2 ? r.hellos : 0]))!
      if (fresh) for (const s of (Array.isArray(r.log) ? r.log : []).slice(0, 500)) if (isStage(s?.stage)) await q.all(`insert into outreach_log (outreach_id, at, stage, note) values ($1,coalesce($2, now()),$3,$4)`, [id, when(s.at), s.stage, clip(s.note, 2000)])
      n++
    }
  })
  return n
}
const when = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : null)
/** Everything, in the shape `load` takes, so it can move to another copy of the site. */
export async function dump(db: Db, admin: User) {
  only(admin)
  const rows = await db.all(`select id, key, city, tier, place, facts, stage, next_on::text next_on, touched_at, hellos from outreach order by id`), log = Map.groupBy(await db.all(`select outreach_id, at, stage, note from outreach_log order by id`), (r) => r.outreach_id)
  return rows.map(({ id, ...r }) => ({ ...r, log: (log.get(id) ?? []).map(({ outreach_id: _, ...s }) => s) }))
}
