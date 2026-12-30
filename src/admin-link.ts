/** Prints a link where an admin sets a new password and app, for the person who owns the server: npm run admin-link -- [phone number]. With the word invite it prints a link for a new, ordinary account instead, and with the word checks, outside production, one link of each kind for trying the site. The words that begin with clean- are in docs/how-it-works.md "Cleaning the test site". */
import { claimDatabase, readSettings } from './settings.ts'
import { openDb } from './db.ts'
import { createInvite } from './core/account.ts'
import { LINK_MIN, newLink } from './core/admin-login.ts'
import { useAppKey } from './core/app-secret.ts'
import { addTester } from './core/testers.ts'
import { clean, dropCopy, putBack, report } from './clean.ts'
import { loadPlaces } from './import.ts'
import { seedDemo } from './seed.ts'

const { env, port, baseUrl, database, adminKey } = readSettings(process.env), wanted = process.argv[2]?.replace(/\D/g, '').replace(/^0+/, '')
// The database on this computer can only be opened by one program at a time.
if (database.dir && (await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false))) {
  console.error('Stop the app first, then run this again.')
  process.exit(1)
}
const db = await openDb(database)
await claimDatabase(db, env)
useAppKey(adminKey)
const [job, what = ''] = (process.argv[2] ?? '').split(':')
if (job!.startsWith('clean-')) {
  // docs/how-it-works.md "Cleaning the test site". The site may be open meanwhile, and these can be started twice: a second cleaning is refused.
  if (env !== 'test') throw new Error('Only the test site can be cleaned.')
  const keep = what.split(',').map((s) => s.trim()).filter(Boolean)
  if (job === 'clean-list') console.log(`Only a rehearsal, nothing was changed.\n${report(await clean(db, keep, true))}`)
  else if (job === 'clean-go') { const r = await clean(db, keep, false); await loadPlaces(db, true); await seedDemo(db); console.log(`Cleaned at ${new Date().toISOString()}.\n${report(r)}`) }
  else if (job === 'clean-back') { await putBack(db); console.log('Everything is back as it was before the cleaning.') }
  else if (job === 'clean-drop') { await dropCopy(db); console.log('The copy is gone.') }
  else console.log(`There is no ${job}.`)
  await db.close()
  process.exit()
}
if (process.argv[2] === 'invite') {
  console.log(`Opens one new account, for 14 days: ${baseUrl}/join/${await createInvite(db, 'new', {})}`)
  await db.close()
  process.exit()
}
if (process.argv[2] === 'checks') {
  if (env === 'production') throw new Error('Testers are for the test site only.')
  for (const role of ['venue', 'customer']) console.log(`Check ${role}: ${baseUrl}/test/join/${await addTester(db, { name: `Check ${role}`, role })}`)
  console.log(`Check invite: ${baseUrl}/join/${await createInvite(db, 'new', { label: 'Check invite' })}`)
  await db.close()
  process.exit()
}
const setUp = async (id: number) => `Opens the page for a new password and app, once, for ${LINK_MIN} minutes: ${baseUrl}/admin/set/${await db.tx((q) => newLink(q, id))}`
const admins = await db.all(`select id, name, phone from users where is_admin order by id`), who = wanted ? admins.filter((a) => a.phone.endsWith(wanted)) : admins
const found = !admins.length && wanted ? await db.all(`select id, name from users where phone like '%' || $1`, [wanted]) : []
if (found.length === 1) {
  await db.all(`update users set is_admin=true where id=$1`, [found[0]!.id])
  console.log(`Nobody was an admin, so ${found[0]!.name} is one now. ${await setUp(found[0]!.id)}`)
} else if (!admins.length) console.log(`Nobody is an admin yet. Open this once to become the first: ${baseUrl}/join/${await createInvite(db, 'admin', {})}`)
else if (who.length === 1) console.log(`For ${who[0]!.name}. ${await setUp(who[0]!.id)}`)
else console.log(`Say which admin, like this: npm run admin-link -- <number>\n${admins.map((a) => `${a.name} ${a.phone}`).join('\n')}`)
await db.close()
