/**
 * Loads researched venues: npm run import -- venues.json [city]
 *
 * Every row comes in as 'listed', which shows contact details and nothing else.
 * Running it again updates those details. It never changes a venue's status, courts
 * or settings, and it leaves alone venues that take bookings or keep their own details.
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { claimDatabase, readSettings } from './settings.ts'
import { openDb, type Db } from './db.ts'
import { importDrafts } from './core/drafts.ts'
import { importPublic } from './core/public.ts'
import { cities } from './core/venues.ts'

const arr = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(';') : []).map((s) => String(s).trim()).filter(Boolean)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const web = (v: unknown) => { const s = str(v); return s && /^https?:\/\//.test(s) ? s : null }
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const sportName = (s: string) => ({ football: 'soccer', futsal: 'soccer', 'five-a-side': 'soccer' } as Record<string, string>)[s.toLowerCase()] ?? s.toLowerCase()

export async function importVenues(db: Db, rows: Record<string, unknown>[], citySlug = 'amman') {
  const city = await db.one(`select id from cities where slug=$1`, [citySlug])
  if (!city) throw new Error(`No city called ${citySlug}. Add it first: npm run city.`)
  let saved = 0
  const skipped: string[] = []
  for (const r of rows) {
    const slug = str(r.id)?.toLowerCase().replace(/[^a-z0-9-]+/g, '-'), name = str(r.name)
    if (!slug || !name) { skipped.push(`${r.id ?? '?'}: no id or name`); continue }
    const done = await db.one(
      `insert into venues (slug,name_en,name_ar,area,address,lat,lng,phones,whatsapp,instagram,website,booking_url,sports,hours_note,courts_note,public_booking,sources,checked_on,email,facebook,city_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       on conflict (slug) do update set name_en=excluded.name_en, name_ar=excluded.name_ar, area=excluded.area, address=excluded.address, lat=excluded.lat, lng=excluded.lng,
         phones=excluded.phones, whatsapp=excluded.whatsapp, instagram=excluded.instagram, website=excluded.website, booking_url=excluded.booking_url, sports=excluded.sports,
         hours_note=excluded.hours_note, courts_note=excluded.courts_note, public_booking=excluded.public_booking, sources=excluded.sources, checked_on=excluded.checked_on, email=excluded.email, facebook=excluded.facebook
       where venues.status <> 'live' and not venues.details_by_venue returning id`,
      [slug, name, str(r.name_ar), str(r.area), str(r.address), num(r.lat), num(r.lng), arr(r.phones), arr(r.whatsapp)[0] ?? null,
        str(r.instagram)?.replace(/^@/, '') ?? null, web(r.website), web(r.booking_url), [...new Set(arr(r.sports).map(sportName))],
        str(r.hours), str(r.courts), ['yes', 'likely', 'unconfirmed', 'members'].includes(String(r.public_booking)) ? r.public_booking : 'unconfirmed', arr(r.sources).filter((s) => web(s)), str(r.checked), str(r.email), str(r.facebook)?.replace(/^.*facebook\.com\//, '') ?? null, city.id])
    if (done) saved++
    else skipped.push(`${slug}: looked after by the venue itself`)
  }
  return { saved, skipped }
}

const FOLDER = new URL('../venues/', import.meta.url)
const read = (name: string) => { const at = new URL(name, FOLDER); return existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')) : undefined }
/** What we know about each city's places, from the files in venues/ (README.md there). What a venue looks after itself stays as it is. `samples` adds the made-up ones to Amman, unless it has a list of its own. */
export async function loadPlaces(db: Db, samples = false) {
  for (const { slug } of await cities(db)) {
    const made = samples && slug === 'amman', venues = read(`${slug}_venues.json`), drafts = venues ? read(`${slug}_courts.json`) : made ? read('sample_courts.json') : undefined, rows = venues ?? (made ? read('sample_venues.json') : undefined)
    if (rows) await importVenues(db, rows, slug)
    if (drafts) await importDrafts(db, drafts.venues)
  }
}
/** Courts that belong to everybody, for open games. */
export async function loadPublic(db: Db, samples = false) {
  for (const { slug } of await cities(db)) { const file = read(`${slug}_public.json`) ?? (samples && slug === 'amman' ? read('sample_public.json') : undefined); if (file) await importPublic(db, file, slug) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2]
  if (!file) { console.error('Usage: npm run import -- <venues.json> [city]'); process.exit(1) }
  const settings = readSettings(process.env), db = await openDb(settings.database)
  await claimDatabase(db, settings.env)
  const r = await importVenues(db, JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), process.argv[3])
  console.log(`${r.saved} venues saved.`)
  for (const s of r.skipped) console.log(`Skipped ${s}`)
  await db.close()
}
