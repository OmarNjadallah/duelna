import { openDb, type Db } from '../src/db.ts'
import { addDays, today, type City, type User } from '../src/core/base.ts'
import { cities, saveCourt, saveSettings, getVenue, courts } from '../src/core/venues.ts'
import { sha256, secret } from '../src/core/base.ts'
import { userById } from '../src/core/users.ts'

/** Tests run in-process by default. Set TEST_DATABASE_URL to an empty Postgres database to run them there. */
export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL
  if (url) {
    const { default: pg } = await import('pg')
    const c = new pg.Client(url)
    await c.connect()
    await c.query('drop schema public cascade; create schema public')
    await c.end()
  }
  return openDb({ url })
}
export const TZ = 'Asia/Amman'
export const amman = async (db: Db): Promise<City> => (await cities(db)).find((c) => c.slug === 'amman')!
let n = 0
export async function person(db: Db, name = 'Player', over: Partial<User> = {}): Promise<User> {
  const phone = `+96278${String(++n).padStart(7, '0')}`
  const r = await db.one(`insert into users (phone,name,gender,is_admin,city_id) values ($1,$2,$3,$4,$5) returning id`, [phone, name, over.gender ?? null, over.is_admin ?? false, over.city_id ?? (await amman(db)).id])
  return (await userById(db, r!.id))!
}
export const tomorrow = () => addDays(today(TZ), 1)
/** A live venue with one padel court, 16:00 to 01:00, 20 JOD an hour and 30 from 18:00. */
export async function liveVenue(db: Db, slug = 'club', auto = true) {
  const staff = await person(db, 'Staff')
  const v = await db.one(`insert into venues (slug,name_en,area,city_id) values ($1,$2,'Abdoun',$3) returning id`, [slug, 'Club ' + slug, (await amman(db)).id])
  await db.all(`insert into venue_staff values ($1,$2)`, [v!.id, staff.id])
  await saveCourt(db, staff, v!.id, { name: 'Court 1', sport: 'padel', open: '16:00', close: '01:00', price: '20', peak_price: '30', peak_from: '18:00' })
  await saveSettings(db, staff, v!.id, { live: true, auto_confirm: auto, hold_minutes: 60, cancel_hours: 6 })
  const venue = await getVenue(db, slug)
  return { staff, venue, court: (await courts(db, venue.id))[0]! }
}
export const code = async (p: Promise<unknown>) => { try { await p; return 'ok' } catch (e: any) { return e.key ?? String(e) } }
/** What the browser of an admin sends once they are signed in as one. Pass the site's address, because the name of the cookie depends on it. */
export async function adminCookie(db: Db, u: { id: number }, base = 'https://play.example') {
  const token = secret()
  await db.all(`insert into admin_keys (user_id, password_hash, app_secret) values ($1,'AA==.AA==','AAAAAAAA') on conflict do nothing`, [u.id])
  await db.all(`insert into admin_sessions (token_hash, user_id) values ($1,$2)`, [sha256(token), u.id])
  return `${base.startsWith('https:') ? '__Host-' : ''}admin=${token}`
}
