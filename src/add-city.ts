/** Adds a city, or changes one, and makes it the home city, where everybody lands who chose no other: npm run city -- <slug> "<name>" <country> <time zone> <currency> <dialling code> ["<Arabic name>"]. With a slug alone it only makes that city the home city. */
import { pathToFileURL } from 'node:url'
import { claimDatabase, readSettings } from './settings.ts'
import { openDb, type Db } from './db.ts'

/** What is wrong comes back as a sentence, because one wrong letter in a time zone would only show up in the first booking. */
export async function addCity(db: Db, [slug = '', name = '', country = '', tz = '', currency = '', dial = '', nameAr = '']: string[]) {
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(slug)) return 'The first word is the city in small letters, such as berlin or new-york.'
  if (!name) {
    if (!(await db.one(`select 1 from cities where slug=$1`, [slug]))) return `There is no city called ${slug} yet. Give its name, country, time zone, currency and dialling code too.`
  } else {
    const ok = (f: () => unknown) => { try { f(); return true } catch { return false } }, money = currency.toUpperCase(), code = dial.replace(/^\+|^00/, '')
    if (!/^[A-Z]{2}$/.test(country.toUpperCase())) return 'The country is two letters, such as DE.'
    if (!tz.includes('/') || !ok(() => new Intl.DateTimeFormat('en', { timeZone: tz }))) return 'The time zone is a name such as Europe/Berlin.'
    if (!Intl.supportedValuesOf('currency').includes(money)) return 'The currency is three letters, such as EUR.'
    if (!/^[1-9]\d{0,3}$/.test(code)) return 'The dialling code is a number such as 49.'
    // Prices and times that are stored already were typed with the old ones.
    const old = await db.one<{ tz: string; currency: string }>(`select tz, currency from cities where slug=$1 and exists (select 1 from venues v where v.city_id=cities.id)`, [slug])
    if (old && (old.tz !== tz || old.currency !== money)) return `${slug} has venues already, so its time zone and currency stay ${old.tz} and ${old.currency}.`
    await db.all(`insert into cities (slug,name_en,name_ar,country,tz,currency,dial) values ($1,$2,$3,$4,$5,$6,$7) on conflict (slug) do update set name_en=$2, name_ar=coalesce($3, cities.name_ar), country=$4, tz=$5, currency=$6, dial=$7`, [slug, name, nameAr || null, country.toUpperCase(), tz, money, code])
  }
  await db.all(`insert into settings values ('home_city',$1) on conflict (key) do update set value=$1`, [slug])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env, port, database } = readSettings(process.env)
  // The database on this computer can only be opened by one program at a time.
  if (database.dir && (await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false))) { console.error('Stop the app first, then run this again.'); process.exit(1) }
  const db = await openDb(database)
  await claimDatabase(db, env)
  const wrong = await addCity(db, process.argv.slice(2))
  if (wrong) { console.error(`${wrong}\nLike this: npm run city -- berlin "Berlin" DE Europe/Berlin EUR 49`); process.exitCode = 1 } else console.log(`${process.argv[2]} is the home city now.`)
  await db.close()
}
