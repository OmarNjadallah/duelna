import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { renderAsync } from '@resvg/resvg-js'
import { readPlace } from '../public/place.js'
import type { Db } from '../src/db.ts'
import type { City } from '../src/core/base.ts'
import * as H from '../src/core/history.ts'
import { linksOf, readLink, saveLink } from '../src/core/links.ts'
import { LOGO_BYTES, readLogo, saveLogo } from '../src/core/logos.ts'
import * as V from '../src/core/venues.ts'
import { startSession } from '../src/core/users.ts'
import type { User } from '../src/core/base.ts'
import { buildApp } from '../src/server.ts'
import { amman, code, freshDb, liveVenue, person } from './helpers.ts'

const BASE = 'http://localhost:3000'
let db: Db, city: City, app: ReturnType<typeof buildApp>
before(async () => { db = await freshDb(); city = await amman(db); app = buildApp({ db, baseUrl: BASE, signIn: 'invite', samples: false, adminPhones: [] }) })
after(() => db.close())
const issueSession = async (d: Db, u: User) => `session=${await startSession(d, u.id)}`
const png = async (side = 64) => new Uint8Array((await renderAsync(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><circle cx="20" cy="20" r="15" fill="red"/></svg>`)).asPng())
const send = (path: string, cookie: string, body?: FormData | URLSearchParams, origin = BASE) => app.request(BASE + path, { method: body ? 'POST' : 'GET', headers: { cookie, origin }, body })

test('a pasted place is read from any Google Maps address, from two numbers and from degrees', () => {
  const at = { lat: 31.9539, lng: 35.9106 }
  for (const s of ['31.9539, 35.9106', '(31.9539, 35.9106)', '٣١٫٩٥٣٩، ٣٥٫٩١٠٦', 'https://www.google.com/maps/search/?api=1&query=31.9539%2C35.9106', 'https://maps.google.com/?q=31.9539,35.9106', 'google.com/maps/@31.9539,35.9106,17z',
    'https://www.google.com/maps/place/Some+Club/@31.9,35.8,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d31.9539!4d35.9106!16s', 'https://www.google.com/maps/search/31.9539,+35.9106?entry=tts']) assert.deepEqual(readPlace(s), at, s)
  assert.deepEqual(readPlace(`31°57'14.0"N 35°54'38.2"E`), { lat: 31.953889, lng: 35.910611 })
  assert.deepEqual(readPlace('https://maps.app.goo.gl/AbC123'), { short: true })
  for (const s of ['', 'Khalda', '8th Circle', '95.5, 35.9', '31, 35', 'https://example.com/a', '1'.repeat(5000)]) assert.equal(readPlace(s), null, s.slice(0, 30))
})

test('links: a name or an address becomes the right page, and nothing else gets through', () => {
  assert.equal(readLink('instagram', ' @my.venue '), 'my.venue')
  assert.equal(readLink('instagram', 'http://instagram.com/my.venue/?igsh=abc'), 'my.venue')
  assert.equal(readLink('tiktok', 'https://www.tiktok.com/@my_venue?lang=en'), 'my_venue')
  assert.equal(readLink('facebook', 'https://m.facebook.com/profile.php?id=61562369126616'), '61562369126616')
  assert.equal(readLink('facebook', 'https://www.facebook.com/p/Some-Place-61555616766227/'), '61555616766227')
  assert.equal(readLink('website', 'venue.com'), 'https://venue.com')
  assert.equal(readLink('google', 'https://maps.app.goo.gl/AbC'), 'https://maps.app.goo.gl/AbC')
  assert.equal(readLink('website', '  '), null)
  const bad: [Parameters<typeof readLink>[0], string][] = [['instagram', 'https://evil.com/my.venue'], ['instagram', 'https://instagram.com.evil.com/x'], ['instagram', 'https://instagram.com/p/Cxyz/'], ['instagram', 'a b'], ['instagram', '<b>'], ['tiktok', 'https://instagram.com/x'], ['facebook', 'https://facebook.com/'],
    ['website', 'javascript:alert(1)'], ['website', 'data:text/html,x'], ['website', 'ftp://x.com'], ['website', 'https://user:pw@x.com'], ['website', 'https://localhost'], ['website', 'https://127.0.0.1/'], ['website', 'https://x.com:8080'], ['google', 'https://google.com/search?q=x'], ['google', 'https://google.com.evil.com/maps/x'], ['google', 'https://goo.gl/abc']]
  for (const [k, s] of bad) assert.throws(() => readLink(k, s), /err_link/, `${k} ${s}`)
})

test('links are saved by the venue only, written down, and shown to customers', async () => {
  const { venue, staff } = await liveVenue(db, 'linker'), cookie = await issueSession(db, staff)
  assert.equal(await code(saveLink(db, await person(db), venue, 'instagram', 'x')), 'err_not_staff')
  assert.equal(await code(saveLink(db, staff, venue, 'slug', 'x')), 'err_input')
  assert.equal((await send('/manage/linker/links', cookie, new URLSearchParams({ kind: 'instagram', link: '@linker.jo' }))).headers.get('location'), '/manage/linker/setup?open=found#page-instagram')
  await saveLink(db, staff, venue, 'google', 'https://maps.app.goo.gl/AbC')
  const page = await (await send('/b/linker', '')).text()
  assert.match(page, /href="https:\/\/www\.instagram\.com\/linker\.jo\/" target="_blank" rel="noopener nofollow ugc"/)
  assert.equal((await H.history(db, staff, [venue.id])).list[1]!.action, 'links')
  await saveLink(db, staff, venue, 'instagram', '')
  // What came from research was never checked, so what does not hold up is left out.
  await db.all(`update venues set website='http://localhost/x', facebook='A page (its name)' where id=$1`, [venue.id])
  assert.deepEqual(linksOf(await V.getVenue(db, 'linker')).map((l) => l.kind), ['google'])
})

test('logo: only small real pictures, told by what is in them', async () => {
  const ok = await png(), junk = (s: string) => new Uint8Array(Buffer.from(s.padEnd(80, ' ')))
  assert.deepEqual([readLogo(ok).type, readLogo(ok).w], ['image/png', 64])
  const jpg = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108004000500301220002110103110100', 'hex'), Buffer.alloc(20)])
  assert.deepEqual([readLogo(jpg).type, readLogo(jpg).w, readLogo(jpg).h], ['image/jpeg', 80, 64])
  const webp = Buffer.alloc(40); webp.write('RIFF', 0); webp.write('WEBPVP8X', 8); webp.writeUIntLE(99, 24, 3); webp.writeUIntLE(49, 27, 3)
  assert.deepEqual([readLogo(webp).type, readLogo(webp).w, readLogo(webp).h], ['image/webp', 100, 50])
  for (const s of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', '<html><script>alert(1)</script>', 'GIF89a', '%PDF-1.4', '', 'RIFF....WAVE']) assert.throws(() => readLogo(junk(s)), /err_logo/, s)
  assert.throws(() => readLogo(new Uint8Array(LOGO_BYTES + 1)), /err_logo_big/)
  const huge = Buffer.from(ok); huge.writeUInt32BE(60_000, 16)
  assert.throws(() => readLogo(huge), /err_logo_big/)
  // Broken files end in a refusal, not in an error of ours.
  for (let n = 0; n < 45; n++) for (const b of [ok, jpg, webp]) assert.match(await code((async () => readLogo(b.subarray(0, n)))()), /ok|err_logo/)
})

test('logo: its own venue puts it in, replaces it and takes it away', async () => {
  const { venue, staff } = await liveVenue(db, 'logoed'), other = await liveVenue(db, 'other-logo'), cookie = await issueSession(db, staff), theirs = await issueSession(db, other.staff)
  assert.equal((await send('/logo/logoed', '')).status, 404)
  const form = (over: Record<string, string | Blob>) => { const f = new FormData(); for (const [k, v] of Object.entries({ name_en: 'Logoed', ...over })) f.append(k, v as string); return f }
  const file = new Blob([await png()], { type: 'image/svg+xml' })
  await send('/manage/logoed/details', theirs, form({ logo: file }))
  assert.equal((await V.getVenue(db, 'logoed')).logo, null)
  assert.equal(await code(saveLogo(db, other.staff, venue.id, readLogo(await png()))), 'err_not_staff')
  assert.equal((await send('/manage/logoed/details', cookie, form({ logo: file }), 'https://evil.example')).status, 403)
  await send('/manage/logoed/details', cookie, form({ logo: file }))
  const { logo } = await V.getVenue(db, 'logoed'), r = await send(`/logo/logoed?v=${logo}`, '')
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('cache-control')], [200, 'image/png', 'nosniff', 'public, max-age=31536000, immutable'])
  assert.match(await (await send('/b/logoed', '')).text(), new RegExp(`<img src="/logo/logoed\\?v=${logo}"`))
  // The page sends a small picture as text.
  await send('/manage/logoed/details', cookie, new URLSearchParams({ name_en: 'Logoed', logo_data: `data:image/webp;base64,${Buffer.from(await png(80)).toString('base64')}` }))
  assert.notEqual((await V.getVenue(db, 'logoed')).logo, logo)
  const now = (await V.getVenue(db, 'logoed')).logo
  await send('/manage/logoed/details', cookie, form({ logo: new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'.padEnd(90)], { type: 'image/png' }) }))
  assert.equal((await V.getVenue(db, 'logoed')).logo, now)
  await send('/manage/logoed/details', cookie, form({ logo_off: '1' }))
  assert.equal((await V.getVenue(db, 'logoed')).logo, null)
  assert.deepEqual((await H.history(db, staff, [venue.id])).list.map((e) => e.action).filter((a) => a.startsWith('logo')), ['logo_off', 'logo', 'logo'])
})

test('a venue has several sports, and one with a court stays', async () => {
  const { staff, venue } = await liveVenue(db, 'many'), cookie = await issueSession(db, staff), more = (s: string[]) => { const f = new URLSearchParams({ name_en: 'Many', sports: '1' }); for (const k of s) f.append('sport', k); return f }
  const { slug } = await V.addVenue(db, staff, city, { name_en: 'Two sports', sports: ['tennis', 'padel', 'nonsense'] })
  assert.deepEqual((await V.getVenue(db, slug)).sports, ['padel', 'tennis'])
  assert.equal(await code(V.addVenue(db, staff, city, { name_en: 'None', sports: [] })), 'err_sport')
  await db.all(`update venues set sports='{padel,swimming}' where id=$1`, [venue.id])
  await send('/manage/many/details', cookie, more(['tennis', 'soccer']))
  assert.deepEqual((await V.getVenue(db, 'many')).sports, ['padel', 'swimming', 'soccer', 'tennis'])
  await send('/manage/many/details', cookie, more(['soccer']))
  assert.deepEqual((await V.getVenue(db, 'many')).sports, ['padel', 'swimming', 'soccer'])
  // The assistant and older forms say nothing about sports, so they stay.
  await V.saveDetails(db, staff, await V.getVenue(db, 'many'), { name_en: 'Still many' })
  assert.equal((await V.getVenue(db, 'many')).sports.length, 3)
  const page = await (await send(`/manage/${slug}/setup`, cookie)).text()
  assert.match(page, /name="sport" value="tennis" checked=""/)
})

test('the pin comes from the map or from a pasted link, and the box for the map is left alone when the page changes', async () => {
  const { staff } = await liveVenue(db, 'pinned'), cookie = await issueSession(db, staff), save = (f: Record<string, string>) => send('/manage/pinned/details', cookie, new URLSearchParams({ name_en: 'Pinned', ...f }))
  await save({ lat: '31.95', lng: '35.9' })
  assert.equal((await V.getVenue(db, 'pinned')).lat, 31.95)
  await save({ lat: '31.95', lng: '35.9', where: 'https://www.google.com/maps/@31.97,35.85,17z' })
  assert.deepEqual([(await V.getVenue(db, 'pinned')).lat, (await V.getVenue(db, 'pinned')).lng], [31.97, 35.85])
  await save({ where: 'https://maps.app.goo.gl/x' })
  assert.equal((await V.getVenue(db, 'pinned')).lat, 31.97)
  const page = await (await send('/manage/pinned/setup', cookie)).text()
  assert.match(page, /<div class="pinmap js" hidden="" data-still/)
  assert.match(page, /type="text" hidden="" name="lat" value="31.97"/)
})
