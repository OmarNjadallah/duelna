/** Takes what people left behind while trying the test site: their accounts, venues, bookings and comments. A checked copy of every table stays in the same database. docs/how-it-works.md "Cleaning the test site". Test site only. */
import type { Db, Q } from './db.ts'

/** Stay as they are. The admin's sign-in, the lists the admin keeps, and what the site needs to run. */
const STAYS = ['migrations', 'cities', 'seasons', 'settings', 'public_courts', 'message_stops', 'admin_log', 'outreach', 'outreach_log', 'subscriptions', 'spending', 'planned_costs']
/** Belong to a person or a venue. They go with the ones that go. */
const PARTLY = ['users', 'user_sports', 'sessions', 'push_devices', 'consents', 'oauth_clients', 'oauth_grants', 'oauth_tokens', 'admin_keys', 'admin_recovery', 'admin_sessions', 'admin_browsers', 'admin_links',
  'venues', 'venue_staff', 'venue_logos', 'weekly_to', 'weekly_sent', 'courts', 'court_rules', 'court_parts', 'day_prices', 'price_periods', 'hour_prices', 'hour_periods']
/** Emptied, also for the people and venues that stay. */
const EMPTIED = ['login_codes', 'proofs', 'whose', 'known_phones', 'invites', 'manager_invites', 'visits', 'events', 'visitor_tries', 'blocks', 'gender_requests', 'alerts', 'testers', 'feedback',
  'bookings', 'plans', 'passes', 'pass_payments', 'pass_uses', 'loyalty', 'loyalty_cards', 'coaches', 'coach_off', 'shop_items', 'booking_items', 'pools', 'pool_shares', 'payments', 'expenses', 'recurring_expenses', 'cash_counts', 'cashiers', 'desk_links', 'desk_devices', 'waiting', 'no_offers', 'open_hours', 'court_stops', 'upkeep', 'upkeep_done', 'history', 'messages', 'einvoices', 'einvoice_accounts', 'court_requests', 'venue_asks', 'venue_claims', 'venue_reports',
  'assistant_calls', 'assistant_asks', 'assistant_reports', 'teams', 'team_members', 'player_posts', 'tickets', 'matches', 'match_players', 'match_changes', 'match_change_votes', 'match_removed', 'match_cards', 'match_feels', 'live_scores', 'peer_votes',
  'results', 'player_results', 'ratings', 'power_ups', 'quests_done', 'shielded_weeks', 'cups', 'cup_teams', 'cup_games']
/** A way back leaves these as they are: who signed in as admin, and who wrote STOP since. */
const NEVER_BACK = ['migrations', 'admin_log', 'message_stops']
const COPY = 'before_cleaning'

const names = async (q: Q) => (await q.all<{ t: string }>(`select tablename t from pg_tables where schemaname='public' order by 1`)).map((r) => r.t)
const count = async (q: Q, t: string) => (await q.one<{ n: number }>(`select count(*)::int n from public.${t}`))!.n
/** The same for the same rows in any order. */
const print = async (q: Q, t: string) => JSON.stringify(await q.one(`select count(*)::int n, coalesce(sum(hashtext(x::text)::bigint), 0)::text h from ${t} x`))
const copied = (q: Q) => q.one(`select 1 from pg_namespace where nspname=$1`, [COPY])
const testOnly = async (q: Q) => { if ((await q.one(`select value from settings where key='environment'`))?.value !== 'test') throw new Error('Only the test site can be cleaned.') }

export interface Cleaned { counts: { table: string; before: number; after: number }[]; people: { stay: string[]; go: number }; venues: { stay: string[]; go: string[] }; testers: string[] }
class Rehearsed extends Error {}

/** Copies every table and compares the copies, then cleans, in one step: either all of it happens or nothing. keep names venues that stay, with the people who run them. A rehearsal does the same and takes it back. */
export async function clean(db: Db, keep: string[], rehearse: boolean): Promise<Cleaned> {
  let out: Cleaned | undefined
  try {
    await db.tx(async (q) => {
      await testOnly(q)
      const all = await names(q), known = new Set([...STAYS, ...PARTLY, ...EMPTIED]), fresh = all.filter((t) => !known.has(t))
      // A table somebody adds later has to be put in one of the lists first.
      if (fresh.length) throw new Error(`src/clean.ts doesn't say what happens to: ${fresh.join(', ')}.`)
      if (await copied(q)) throw new Error('It was cleaned before, and the copy from then is still there. Nothing was changed.')
      const missing = keep.filter((s) => !/^[a-z0-9-]+$/.test(s))
      for (const s of keep) if (!missing.includes(s) && !(await q.one(`select 1 from venues where slug=$1`, [s]))) missing.push(s)
      if (missing.length) throw new Error(`No venue called ${missing.join(', ')}. Nothing was changed.`)
      if (!(await q.one(`select 1 from users where is_admin`))) throw new Error('Nobody is an admin. Nothing was changed.')

      // Nobody reads or writes between the copy and the cleaning.
      await q.all(`lock table ${all.map((t) => `public.${t}`).join(', ')} in access exclusive mode`)
      await q.all(`create schema ${COPY}`)
      const before = new Map<string, number>()
      for (const t of all) {
        await q.all(`create table ${COPY}.${t} as table public.${t}`)
        if ((await print(q, `public.${t}`)) !== (await print(q, `${COPY}.${t}`))) throw new Error(`The copy of ${t} is not the same. Nothing was changed.`)
        before.set(t, await count(q, t))
      }

      const testers = (await q.all(`select name, role from testers order by id`)).map((r) => `${r.name} (${r.role})`)
      // Researched venues stay on the map. One that somebody changed goes, and is loaded again from the file.
      const goes = await q.all<{ id: number; slug: string }>(`select v.id, v.slug from venues v where v.slug <> all($1::text[]) and (v.is_sample or v.status <> 'listed' or v.details_by_venue or v.added_by is not null or exists (select 1 from venue_staff where venue_id=v.id) or exists (select 1 from courts where venue_id=v.id)) order by v.slug`, [keep])
      await q.all(`truncate ${EMPTIED.map((t) => `public.${t}`).join(', ')}`)
      await q.all(`delete from settings where key='testers_summary'`)
      await q.all(`delete from venues where id = any($1::bigint[])`, [goes.map((v) => v.id)])
      const stay = await q.all<{ id: number; name: string; is_admin: boolean }>(`select id, name, is_admin from users u where is_admin or exists (select 1 from venue_staff where user_id=u.id) or exists (select 1 from venues where wa_user=u.id) order by id`)
      const gone = await q.all(`delete from users where id <> all($1::bigint[]) returning id`, [stay.map((u) => u.id)])
      await q.all(`delete from oauth_clients c where not exists (select 1 from oauth_grants where client_id=c.id)`)
      const counts = []
      for (const t of all) counts.push({ table: t, before: before.get(t)!, after: await count(q, t) })
      const lost = counts.filter((c) => STAYS.includes(c.table) && c.after !== c.before && c.table !== 'settings')
      if (lost.length) throw new Error(`${lost.map((c) => c.table).join(', ')} should have stayed. Nothing was changed.`)
      out = { counts, testers, people: { stay: stay.map((u) => u.name + (u.is_admin ? ' (admin)' : '')), go: gone.length }, venues: { stay: (await q.all(`select slug from venues where slug = any($1::text[]) order by slug`, [keep])).map((v) => v.slug), go: goes.map((v) => v.slug) } }
      if (rehearse) throw new Rehearsed()
    })
  } catch (e) { if (!(e instanceof Rehearsed)) throw e }
  return out!
}

/** Everything as it was in the copy. What happened since then is lost, except the list of admin sign-ins and STOP answers. */
export async function putBack(db: Db) {
  await db.tx(async (q) => {
    await testOnly(q)
    if (!(await copied(q))) throw new Error('There is no copy to put back.')
    const old = (await q.all<{ t: string }>(`select tablename t from pg_tables where schemaname=$1 order by 1`, [COPY])).map((r) => r.t).filter((t) => !NEVER_BACK.includes(t))
    const needs = await q.all<{ a: string; b: string }>(`select distinct a.relname a, b.relname b from pg_constraint c join pg_class a on a.oid=c.conrelid join pg_class b on b.oid=c.confrelid where c.contype='f' and a.relnamespace='public'::regnamespace and a.oid <> b.oid`)
    await q.all(`truncate ${(await names(q)).filter((t) => !NEVER_BACK.includes(t)).map((t) => `public.${t}`).join(', ')}`)
    const done = new Set<string>()
    while (done.size < old.length) {
      const next = old.filter((t) => !done.has(t) && needs.every((n) => n.a !== t || done.has(n.b) || !old.includes(n.b)))
      if (!next.length) throw new Error('The tables hang together in a circle. Nothing was changed.')
      for (const t of next) {
        const cols = (await q.all<{ c: string }>(`select quote_ident(attname) c from pg_attribute where attrelid=$1::regclass and attnum > 0 and not attisdropped order by attnum`, [`${COPY}.${t}`])).map((r) => r.c).join(', ')
        await q.all(`insert into public.${t} (${cols}) overriding system value select ${cols} from ${COPY}.${t}`)
        if ((await print(q, `(select ${cols} from public.${t})`)) !== (await print(q, `${COPY}.${t}`))) throw new Error(`${t} did not come back the same. Nothing was changed.`)
        done.add(t)
      }
    }
    // Put back once. The next start would otherwise undo what people did since.
    await q.all(`drop schema if exists ${COPY}_used cascade`)
    await q.all(`alter schema ${COPY} rename to ${COPY}_used`)
  })
}

/** The copy holds names and numbers, so it goes once nobody needs it. */
export const dropCopy = (db: Db) => db.tx(async (q) => { await testOnly(q); await q.all(`drop schema if exists ${COPY} cascade`); await q.all(`drop schema if exists ${COPY}_used cascade`) })

export const report = (r: Cleaned) => [
  `People: ${r.people.go} go. ${r.people.stay.join(', ')} stay.`, `Testers that go: ${r.testers.join(', ') || 'none'}.`,
  `Venues that go: ${r.venues.go.join(', ') || 'none'}.`, `Kept by name: ${r.venues.stay.join(', ') || 'none'}.`,
  ...r.counts.filter((c) => c.before).map((c) => `${c.table}: ${c.before} now, ${c.after} afterwards`),
].join('\n')
