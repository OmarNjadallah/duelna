/** What public/app.js does with the answer to a form, in a real browser. Skipped where there is none. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright-core'
import * as B from '../src/core/bookings.ts'
import * as D from '../src/core/desk.ts'
import { startSession } from '../src/core/users.ts'
import { addDays, type User } from '../src/core/base.ts'
import * as V from '../src/core/venues.ts'
import type { Venue } from '../src/core/venues.ts'
import type { Db } from '../src/db.ts'
import { buildApp } from '../src/server.ts'
import { freshDb, liveVenue, person, tomorrow } from './helpers.ts'

const path = [process.env.CHROMIUM, '/opt/pw-browsers/chromium', chromium.executablePath()].find((p) => p && existsSync(p))
let db: Db, server: ReturnType<typeof serve>, base = ''
before(async () => {
  db = await freshDb()
  await new Promise<void>((ok) => { server = serve({ fetch: (r, e) => app.fetch(r, e), port: 0, hostname: 'localhost' }, (at) => { base = `http://localhost:${at.port}`; ok() }) })
  const app = buildApp({ db, env: 'test', signIn: 'invite', samples: false, players: false, baseUrl: base, adminPhones: [] })
})
after(async () => { server?.close(); await db.close() })

test('the question about a job is gone once it is answered', { skip: !path && 'no Chromium here' }, async () => {
  const yes = await liveVenue(db, 'asksyes'), no = await liveVenue(db, 'asksno'), u = await person(db, 'Yazan')
  await db.all(`update users set phone_checked_at=now() where id=$1`, [u.id])
  for (const v of [yes, no]) await D.addCashier(db, v.staff, v.venue, { name: 'Yazan', phone: u.phone })
  const b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  try {
    const ctx = await b.newContext(); await ctx.addCookies([{ name: 'session', value: await startSession(db, u.id), url: base }])
    const p = await ctx.newPage(), asks = p.locator('.joboffer'); p.setDefaultTimeout(10_000)
    await p.goto(`${base}/me`); assert.equal(await asks.count(), 2)
    for (const [left, says] of [[1, 'Yes, I do'], [0, 'No, I']] as const) {
      await asks.first().getByRole('button', { name: says }).click()
      await p.waitForFunction((n) => document.querySelectorAll('.joboffer').length === n, left); assert.ok(await p.locator('.toast, .flash').first().isVisible())
    }
  } finally { await b.close() }
  assert.equal((await D.cashierAt(db, u)).length, 1)
})

test('the plus opens the booking form for a manager and at the front desk, and what was booked is in sight', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'pluses'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), faults: string[] = []
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 760 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); p.on('pageerror', (e) => faults.push(e.message))
    for (const [at, name] of [[`/manage/${venue.slug}`, 'Karim'], ['/desk', 'Salma']] as const) {
      await p.goto(base + at); if (p.url().endsWith('/desk/open')) await p.locator('main form button').first().click()
      await p.locator('a[data-add]:visible').first().click()
      const box = p.locator('#add form'), day = addDays(tomorrow(), 1); await box.locator('[name=name]').fill(name); await box.locator('[name=date]').fill(day); await box.locator('[name=time]').fill(name === 'Karim' ? '18:00' : '20:00')
      await box.locator('button:not([type=button]):visible').last().click()
      await p.locator('#calendar .bk, .pop:popover-open', { hasText: name }).first().waitFor()
    }
  } finally { await b.close() }
  assert.deepEqual(faults, [])
})

const shared = async (staff: User, venue: Venue) => await D.connectDesk(db, await D.makeDeskLink(db, staff, venue), '', 'Tablet')
test('after a wrong PIN the field is empty, and the right one goes off by itself; on a computer the button of the form is in sight', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'pins'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  await D.addCashier(db, staff, venue, { name: 'Dana' })
  try {
    const secret = await shared(staff, venue), pin = (await D.cashiers(db, staff, venue))[0]!.pin!
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'desk', value: secret, url: `${base}/desk` }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); await p.goto(`${base}/desk`)
    const field = p.locator('input[name=pin]'); if (!await field.isVisible()) await p.getByText('Dana').first().click()
    await field.pressSequentially(pin === '1111' ? '2222' : '1111'); await p.locator('.toast.err, .flash.err').first().waitFor(); assert.equal(await field.inputValue(), '')
    await field.pressSequentially(pin); await p.locator('a[data-add]:visible').first().waitFor()
    await ctx.clearCookies(); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    await p.setViewportSize({ width: 1280, height: 620 }); await p.goto(`${base}/manage/${venue.slug}`); await p.locator('a[data-add]:visible').first().click(); await p.locator('#add .tabs2 label').nth(1).click()
    const at = await p.locator('#add form button.full:visible').last().evaluate((n) => { const r = n.getBoundingClientRect(), box = n.closest('.pop')!.getBoundingClientRect(); return r.bottom <= box.bottom && n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })
    assert.ok(at)
  } finally { await b.close() }
})

test('on a phone, Block time asks from when until when, without a keyboard, and a booking in the way is explained', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue, court } = await liveVenue(db, 'blocktime'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  await B.addByVenue(db, staff, venue, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, name: 'Rana' })
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); await p.goto(`${base}/manage/${venue.slug}?date=${tomorrow()}`); await p.locator('a[data-block]').click()
    const box = p.locator('#add'), send = box.locator('form > .btn.full'), until = box.locator('[name=until]'); await until.waitFor()
    assert.equal(await box.locator('.lens').isVisible(), false); assert.equal(await p.evaluate(() => document.activeElement?.matches('input') ?? false), false)
    await box.locator('[name=time]').fill('18:00'); assert.equal(await until.inputValue(), '19:00'); await until.fill('21:30'); assert.match(await box.locator('[data-when]').innerText(), /6:00.*9:30/)
    await send.click(); assert.match(await box.locator('.inform').innerText(), /There is a booking in that time/); assert.equal(await until.inputValue(), '21:30')
    await until.fill('20:00'); await send.click(); await box.waitFor({ state: 'hidden' }); await p.locator('.bk.block').waitFor()
    const [made] = await db.all<{ n: number }>(`select extract(epoch from upper(during)-lower(during))::int / 60 n from bookings where court_id=$1 and kind='block'`, [court.id]); assert.equal(made!.n, 120)
    // Early hours are folded away, but not when something was just added there.
    await p.locator('a[data-block]').click(); await box.locator('[name=time]').fill('09:00'); await send.click(); await box.waitFor({ state: 'hidden' }); await p.locator('.bk.block').nth(1).waitFor(); assert.match(p.url(), /whole=1/)
    // The next form is for booking again.
    await p.locator('nav a[data-add]').click(); await box.locator('.lens').waitFor(); assert.equal(await until.isVisible(), false)
  } finally { await b.close() }
})

test('a price that was typed and not saved is still there after an alert was answered', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue, court } = await liveVenue(db, 'typedprice', false), guest = await person(db, 'Rana'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), faults: string[] = []
  await B.book(db, guest, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); p.on('pageerror', (e) => faults.push(e.message))
    await p.goto(`${base}/manage/prices?venue=${venue.slug}`)
    const own = `form[action="/manage/${venue.slug}/courts"]:has(input[name=id][value="${court.id}"])`, form = p.locator(own), price = p.locator(`#p${court.id}`), name = form.locator('[name=name]')
    await p.locator(`details:has(${own}) > summary`).last().click()
    await name.fill('Centre court'); await price.fill('77')
    await p.locator('a.bell').click(); const news = p.locator('#news'); await news.getByRole('button', { name: 'Accept' }).click()
    await p.locator('.toasts .flash').waitFor(); await news.locator('[data-news-shut]').click()
    await p.waitForLoadState('networkidle'); await p.waitForTimeout(300)
    assert.deepEqual([await price.inputValue(), await name.inputValue()], ['77', 'Centre court'])
  } finally { await b.close() }
  assert.deepEqual(faults, [])
})

test('once the last request is answered, the messages to send open by themselves', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue, court } = await liveVenue(db, 'folds', false), guest = await person(db, 'Rana'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), faults: string[] = []
  await db.all(`update users set phone='+962790004455' where id=$1`, [guest.id])
  await B.book(db, guest, { court_id: court.id, date: tomorrow(), start_min: 1200, minutes: 60, source: 'web' })
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); p.on('pageerror', (e) => faults.push(e.message))
    await p.goto(`${base}/manage/home`); assert.equal(await p.locator('details#confirm[open]').count(), 1)
    await p.locator('a.bell').click(); await p.locator('#news').getByRole('button', { name: 'Accept' }).click()
    await p.locator('.toasts .flash').waitFor(); await p.locator('[data-news-shut]').click()
    await p.locator('details#tell[open]').waitFor({ state: 'attached' })
  } finally { await b.close() }
  assert.deepEqual(faults, [])
})

test('on a phone a double press answers one request, and Back closes a panel without leaving the page', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue, court } = await liveVenue(db, 'twice', false), one = await person(db, 'Lina'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  for (const start_min of [960, 1080, 1200]) await B.book(db, one, { court_id: court.id, date: tomorrow(), start_min, minutes: 60, source: 'web' })
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 664 } }); await ctx.addCookies([{ name: 'desk', value: await shared(staff, venue), url: `${base}/desk` }])
    const p = await ctx.newPage(), accept = p.locator('#confirm').getByRole('button', { name: 'Accept' }), panel = p.locator('.pop:popover-open'); p.setDefaultTimeout(5_000)
    await p.goto(`${base}/privacy`); await p.goto(`${base}/desk`); assert.equal(await accept.count(), 3)
    const at = (await accept.first().boundingBox())!, press = () => p.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
    await press(); await p.waitForFunction(() => document.querySelectorAll('#confirm [value=accept]').length === 2); await press(); await p.waitForTimeout(900)
    assert.equal(await accept.count(), 2)
    await press(); await p.waitForFunction(() => document.querySelectorAll('#confirm [value=accept]').length === 1)
    await p.locator('nav a[data-add]').click(); await panel.waitFor(); await p.goBack(); await panel.waitFor({ state: 'hidden' }); assert.equal(new URL(p.url()).pathname, '/desk')
    // A panel that was closed another way leaves nothing behind: Back goes to the page before.
    await p.locator('nav a[data-add]').click(); await panel.waitFor(); await p.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' }); await p.goBack(); await p.waitForURL('**/privacy')
  } finally { await b.close() }
})

test('a booking is changed by pressing and dragging: another court and its price, and the pulled end of it in the calendar', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'dragging'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), faults: string[] = []
  await V.saveCourt(db, staff, venue.id, { name: 'Tennis', sport: 'tennis', open: '16:00', close: '01:00', price: '50' })
  const list = await V.courts(db, venue.id), padel = list.find((c) => c.sport === 'padel')!, day = tomorrow(), { ids } = await B.addByVenue(db, staff, venue, { court_id: padel.id, date: day, start_min: 1200, minutes: 60, name: 'Karim' }), id = ids[0]!, get = async () => (await B.getBooking(db, id))!
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(6_000); p.on('pageerror', (e) => faults.push(e.message))
    await p.goto(`${base}/manage/${venue.slug}?date=${day}`); await p.locator(`.bk[data-b="${id}"]`).click(); await p.locator('details.bl-edit > summary').click()
    const block = p.locator('.ed-block'); await block.waitFor(); assert.ok(await p.locator('.ed-save').isDisabled())
    const from = (await block.boundingBox())!, to = (await p.locator('.ed-row[data-name=Tennis] .ed-track').boundingBox())!
    await p.mouse.move(from.x + from.width / 2, from.y + 8); await p.mouse.down(); await p.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 5 }); await p.mouse.up()
    await p.locator('[data-cost]:visible', { hasText: '50' }).waitFor(); await p.locator('.ed-save').click()
    await p.locator(`.bk[data-b="${id}"][data-c="${list.find((c) => c.sport === 'tennis')!.id}"]`).waitFor()
    assert.deepEqual([(await get()).court, (await get()).price_minor], ['Tennis', 50_000])
  } finally { await b.close() }
  assert.deepEqual(faults, [])
})

test('on a phone a short booking moves when it is held off its middle, a taken time moves nothing, cancelling offers to tell the customer, and the list shows every day', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'fingers'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), faults: string[] = [], day = tomorrow()
  const court = (await V.courts(db, venue.id)).find((c) => c.sport === 'padel')!, book = async (date: string, start_min: number, name: string) => (await B.addByVenue(db, staff, venue, { court_id: court.id, date, start_min, minutes: 60, name, phone: '0791234567' })).ids[0]!
  const id = await book(day, 1140, 'Karim'); await book(day, 1260, 'Taken'); await book(addDays(day, 40), 1140, 'Much later')
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(6_000); p.on('pageerror', (e) => faults.push(e.message))
    await p.goto(`${base}/manage/${venue.slug}?date=${day}`); await p.locator(`.bk[data-b="${id}"]`).click(); await p.locator('details.bl-edit > summary').click()
    const block = p.locator('.ed-block'), time = p.locator('.ed [data-time]'), hour = async () => (await p.locator('.ed-track').boundingBox())!.width / +(await p.locator('.ed-track').evaluate((n) => 100 / parseFloat(getComputedStyle(n).getPropertyValue('--hour'))))
    await block.waitFor(); await block.scrollIntoViewIfNeeded(); await p.waitForTimeout(300)
    const at = (await block.boundingBox())!, one = await hour(), x = at.x + at.width / 2 + 9, y = at.y + at.height / 2
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x - one, y, { steps: 5 }); await p.mouse.up()
    assert.match((await time.textContent())!, /^6:00.PM – 7:00.PM$/)
    const now = await p.locator('.ed-track').boundingBox(); await p.mouse.click(x + 2 * one - 9, now!.y + now!.height / 2)
    assert.match((await p.locator('.ed [data-hint]').textContent())!, /9:[03]0.PM isn't free/); assert.match((await time.textContent())!, /^6:00/)
    await p.goto(`${base}/manage/${venue.slug}?date=${day}`); await p.locator(`.bk[data-b="${id}"]`).click(); await p.locator('.bl-do .sure > summary').click(); await p.getByRole('button', { name: 'Yes, cancel it' }).click()
    const note = p.locator('.toasts .flash'); await note.getByRole('button', { name: 'WhatsApp' }).waitFor(); assert.equal(await note.getByRole('link', { name: 'Call' }).getAttribute('href'), 'tel:+962791234567')
    await p.locator('#calendar .seg').getByRole('link', { name: 'List' }).click(); await p.locator('.rowset').getByText('Much later').waitFor(); assert.equal(await p.locator('.rowset').getByText('Taken').count(), 1)
  } finally { await b.close() }
  assert.deepEqual(faults, [])
})

test('the list goes on by whole days, and says where it stopped', async () => {
  const { staff, venue } = await liveVenue(db, 'longlist'), day = tomorrow(), court = (await V.courts(db, venue.id))[0]!
  for (const [d, m] of [[0, 1080], [1, 1080], [1, 1200], [2, 1080]] as const) await B.addByVenue(db, staff, venue, { court_id: court.id, date: addDays(day, d), start_min: m, minutes: 60, name: 'A' })
  const part = await B.listFrom(db, staff, venue, day, undefined, 2); assert.deepEqual([part.rows.map((r) => r.day), part.next], [[day], addDays(day, 1)])
  assert.equal((await B.listFrom(db, staff, venue, day)).rows.length, 4); assert.equal((await B.listFrom(db, staff, venue, day, addDays(day, 1))).rows.length, 3)
  await assert.rejects(B.listFrom(db, await person(db, 'Stranger'), venue, day))
})

test('a refused booking keeps its day and time, says so before the press, and repeating is asked for each time', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'refused'), day = addDays(tomorrow(), 2), [court] = await V.courts(db, venue.id), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  await B.addByVenue(db, staff, venue, { court_id: court!.id, date: day, start_min: 1200, minutes: 60, name: 'First' })
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(), box = p.locator('#add form'), top = box.locator('[data-when]'), held = box.locator('.wb-end em'); p.setDefaultTimeout(5_000)
    await p.goto(`${base}/manage/${venue.slug}?view=list`); await p.locator('a[data-add]:visible').first().click()
    await box.locator('[name=name]').fill('Second'); await box.locator('[name=court]').evaluate((s, id) => { (s as unknown as { value: string }).value = String(id) }, court!.id); await box.locator('[name=date]').fill(day); await box.locator('[name=time]').fill('19:00'); assert.equal(await held.isVisible(), false)
    // A typed length counts while it is typed.
    await box.locator('.lens .pick button').last().click(); await box.locator('.lenval input').fill('120'); assert.match(await top.innerText(), /7:00.*9:00/); await held.waitFor()
    // Bookings go by half hours, so another length says that it became the nearest one.
    const halves = box.locator('.lenhalf'); assert.equal(await halves.isVisible(), false); await box.locator('.lenval input').fill('47'); await box.locator('.lenval input').press('Enter'); await halves.waitFor(); assert.equal(await box.locator('.lenval input').inputValue(), '60')
    await box.locator('.lenval input').fill('120'); await box.locator('.lenval input').press('Enter'); await halves.waitFor({ state: 'hidden' })
    await box.locator('button:not([type=button]):visible').last().click(); await p.locator('.toast, .flash.err').first().waitFor()
    assert.deepEqual([await box.locator('[name=date]').inputValue(), await box.locator('[name=time]').inputValue(), await box.locator('[name=name]').inputValue(), await box.locator('[name=minutes]').inputValue()], [day, '19:00', 'Second', '120'])
    assert.equal(await box.locator('[name=minutes]').isVisible(), false, 'a second menu of lengths')
    // Why it was refused goes with the time it was about.
    const why = box.locator('.inform'); await why.waitFor(); await box.locator('[name=time]').fill('12:00'); await why.waitFor({ state: 'detached' })
    // What repeats opens in sight, and the next booking begins without it.
    await box.locator('.morebox > summary').click(); await p.waitForTimeout(700)
    const [note, press] = [(await box.locator('[name=note]').boundingBox())!, (await box.locator('button:not([type=button]):visible').last().boundingBox())!]; assert.ok(note.y + note.height <= press.y, 'the note lies under the button')
    await p.goto(`${base}/manage/${venue.slug}?view=weekly`); await p.locator('a[data-add]:visible').first().click(); assert.equal(await box.locator('[name=weeks]').inputValue(), '8'); assert.match(await top.innerText(), /8 weeks/)
    await p.keyboard.press('Escape'); await p.locator('nav.seg a', { hasText: 'Day' }).click(); await p.locator('#calendar .grid, #calendar .board').first().waitFor(); await p.locator('a[data-add]:visible').first().click(); assert.equal(await box.locator('[name=weeks]').inputValue(), '1'); assert.doesNotMatch(await top.innerText(), /weeks/)
  } finally { await b.close() }
})

test('a page left open during an update loads itself again, unless something typed would be lost', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'updated'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 780 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); await p.goto(`${base}/manage/${venue.slug}?date=${tomorrow()}`)
    // As if the page came from the version before.
    const old = () => p.evaluate(() => { document.body.dataset.build = 'before'; (window as any).kept = true }), kept = () => p.evaluate(() => (window as any).kept === true)
    await p.locator('.seg a').nth(1).click(); await p.waitForURL(/view=week/); await old()
    await p.locator('.seg a').first().click(); await p.waitForFunction(() => !(window as any).kept); assert.doesNotMatch(p.url(), /view=week/); assert.equal(await p.evaluate(() => document.body.dataset.build !== 'before'), true)
    // The check in the background waits for whoever is typing.
    await old(); await p.locator('nav a[data-add]').click(); const name = p.locator('#add [name=name]'); await name.fill('Rana')
    const ask = () => Promise.all([p.waitForResponse((r) => r.request().headers()['x-live'] === '1'), p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))])
    await ask(); await p.waitForTimeout(300); assert.equal(await kept(), true); assert.equal(await name.inputValue(), 'Rana')
    await name.fill(''); await p.evaluate(() => { document.getElementById('add')!.hidePopover(); (document.activeElement as HTMLElement | null)?.blur() })
    await ask(); await p.waitForFunction(() => !(window as any).kept)
  } finally { await b.close() }
})

test('"Count again" asks again in the same drawer', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'recount'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 780 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(); p.setDefaultTimeout(5_000); await p.goto(`${base}/desk`); if (p.url().endsWith('/desk/open')) await p.locator('main form button').first().click()
    await p.locator('.dk-tabs [popovertarget=drawer]').click(); const box = p.locator('#drawer'); assert.ok(venue)
    await box.locator('[name=counted]').fill('30'); await box.locator('form .btn').last().click()
    await box.getByRole('button', { name: 'Count again' }).click(); await box.locator('[name=counted]').waitFor(); assert.equal(await box.locator('[name=counted]').inputValue(), '')
  } finally { await b.close() }
})

test('a price of 0 is asked about before it is saved, also after another period was chosen', { skip: !path && 'no Chromium here' }, async () => {
  const { staff } = await liveVenue(db, 'zeroask'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] })
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(), box = p.locator('dialog.leaving'); p.setDefaultTimeout(5_000); await p.goto(`${base}/manage/prices`)
    const zero = async () => { await p.locator('[data-price]').first().fill('0'); await p.locator('.savebar [data-save]').click(); await box.waitFor() }
    await zero(); await box.locator('.btn').first().click(); await box.waitFor({ state: 'detached' })
    await p.goto(`${base}/manage/prices`); await p.locator('#pfor').click(); await p.locator('[popovertarget=when-span]').click(); await p.locator('#when-span .btn').click()
    await p.waitForURL(/[?&]/); await p.locator('#when-span:popover-open').waitFor({ state: 'detached' })
    await zero(); await box.locator('.btn').last().click(); await p.locator('.toast:not(.err), .flash:not(.err)').first().waitFor()
  } finally { await b.close() }
})

test('joining courts keeps a name that was typed, and a new court asks before it is free', { skip: !path && 'no Chromium here' }, async () => {
  const { staff, venue } = await liveVenue(db, 'joinname'), b = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }), own = { open: '16:00', close: '23:00', price: '20' }
  for (const name of ['Pitch A', 'Pitch B']) await V.saveCourt(db, staff, venue.id, { ...own, name, sport: 'soccer' })
  const names = async () => (await V.courts(db, venue.id)).map((c) => c.name)
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); await ctx.addCookies([{ name: 'session', value: await startSession(db, staff.id), url: base }])
    const p = await ctx.newPage(), join = p.locator('#join form'), name = join.locator('[name=name]'), tick = (n: string) => join.locator(`[data-name="${n}"]`).check(); p.setDefaultTimeout(5_000)
    await p.goto(`${base}/manage/prices?venue=joinname&open=join`); await name.click(); await p.keyboard.type('Stadium'); await tick('Pitch A'); await tick('Pitch B')
    assert.deepEqual([await name.inputValue(), await join.locator('[name=price]').inputValue()], ['Stadium', '40'])
    await name.fill(''); await p.keyboard.type('Arena'); assert.equal(await name.inputValue(), 'Arena')
    await join.locator('button.btn:not([type=button])').click(); await p.waitForFunction(() => document.body.textContent!.includes('Arena')); assert.ok((await names()).includes('Arena'))
    await p.goto(`${base}/manage/prices?venue=joinname&open=new-court`); const f = p.locator('#new-court form'), save = f.locator('[data-save]'), box = p.locator('dialog.leaving')
    await f.locator('.gway [data-goto="1"]').click(); await f.locator('[name=name]').fill('Gift'); const price = f.locator('[name=price]')
    while (!await price.isVisible()) await f.locator('[data-goto=next]').click()
    await price.fill('0'); while (!await save.isVisible()) await f.locator('[data-goto=next]').click()
    await save.click(); await box.locator('.btn').first().click(); await price.waitFor(); assert.ok(!(await names()).includes('Gift'))
    while (!await save.isVisible()) await f.locator('[data-goto=next]').click()
    await save.click(); await box.locator('.btn').last().click(); await p.locator('.toast:not(.err), .flash:not(.err)').first().waitFor(); assert.ok((await names()).includes('Gift'))
  } finally { await b.close() }
})
