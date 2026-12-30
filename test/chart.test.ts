import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as B from '../src/core/bookings.ts'
import * as K from '../src/core/customers.ts'
import * as O from '../src/core/owner.ts'
import { addDays, at, today } from '../src/core/base.ts'
import { startSession } from '../src/core/users.ts'
import { buildApp } from '../src/server.ts'
import { percent, share } from '../src/web/chart.tsx'
import { TZ, code, freshDb, liveVenue, person } from './helpers.ts'

const T = today(TZ), past = (n: number) => addDays(T, -n), opts = { env: 'production', signIn: 'invite', samples: false, baseUrl: 'https://p.example', adminPhones: [] } satisfies Omit<Parameters<typeof buildApp>[0], 'db'>

test('a share is never more than all of it, and something small is never called nothing', () => {
  assert.deepEqual([share(1, 0), share(5, 4), share(-1, 4), share(1, 4)], [0, 100, 0, 25])
  assert.deepEqual([percent(0, 9), percent(1, 900), percent(899, 900), percent(900, 900), percent(1, 3)], [0, 1, 99, 100, 33])
})

test('the week is cut into days, next to the same days a week earlier', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), now = at(T, 1200, TZ) // Eight in the evening; the court is open 16:00 to 01:00.
  const game = async (day: string, from: number, minutes: number, status = 'confirmed', paid?: [number, Date]) => {
    const id = (await db.one(`insert into bookings (court_id,during,status,source,customer_name,price_minor,paid_minor) values ($1,tstzrange($2,$3),$4,'venue','x',20000,$5) returning id`, [court.id, at(day, from, TZ), at(day, from + minutes, TZ), status, paid?.[0] ?? 0]))!.id
    if (paid) await db.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,$2,'cash',$3,$4)`, [id, ...[paid[0]], staff.id, paid[1]])
  }
  await game(T, 1140, 120, 'confirmed', [15_000, at(T, 1150, TZ)]) // Still on: only its first hour is over.
  await game(past(1), 1440, 60, 'completed', [20_000, at(T, 30, TZ)]) // Half past midnight belongs to yesterday's evening.
  await game(past(6), 1080, 60, 'completed', [10_000, at(past(6), 1080, TZ)])
  await game(past(7), 1080, 60, 'completed', [7_000, at(past(7), 1080, TZ)]) // The same day last week, before this hour.
  await game(past(7), 1260, 60, 'completed', [9_000, at(past(7), 1260, TZ)]) // And after it, so it is not held against today.
  await game(past(13), 1080, 60, 'completed', [4_000, at(past(13), 1080, TZ)])
  await game(past(14), 1080, 60, 'completed', [99_000, at(past(14), 1080, TZ)])
  await game(past(2), 1080, 60, 'no_show')
  const { week: w } = await O.glance(db, staff, venue, now)
  assert.deepEqual(w.days.map((d) => d.day), [6, 5, 4, 3, 2, 1, 0].map(past))
  assert.deepEqual(w.days.map((d) => d.income), [10_000, 0, 0, 0, 0, 20_000, 15_000])
  assert.deepEqual(w.days.map((d) => d.before_income), [4_000, 0, 0, 0, 0, 0, 7_000])
  assert.deepEqual(w.days.map((d) => d.minutes), [60, 0, 0, 0, 0, 60, 60])
  assert.deepEqual(w.days.map((d) => d.open_minutes), [540, 540, 540, 540, 540, 540, 240])
  assert.deepEqual([w.income, w.before_income, w.minutes, w.before_minutes, w.bookings, w.no_shows, w.lost], [45_000, 11_000, 180, 120, 3, 1, 20_000])
  await db.close()
})

test('visits are counted week by week, and a new venue starts at its first one', async () => {
  const db = await freshDb(), club = await liveVenue(db), { staff, venue, court } = club
  assert.deepEqual(await K.weeks(db, staff, venue), [])
  const visit = async (n: number) => { await B.addByVenue(db, staff, venue, { court_id: court.id, date: past(n), start_min: 1080, minutes: 60, name: 'Rana', phone: '0791110011' }); await db.all(`update bookings set paid_minor=1000 where paid_minor=0`) }
  for (const n of [2, 3, 16]) await visit(n)
  assert.deepEqual(await K.weeks(db, staff, venue), [{ ago: 2, visits: 1, paid: 1000 }, { ago: 1, visits: 0, paid: 0 }, { ago: 0, visits: 2, paid: 2000 }])
  await visit(120)
  const long = await K.weeks(db, staff, venue)
  assert.deepEqual([long.length, long[0], long.at(-1)!.visits], [8, { ago: 7, visits: 0, paid: 0 }, 2])
  assert.equal(await code(K.weeks(db, await person(db), venue)), 'err_not_staff')
  await db.close()
})

test('Home and Customers say the point in words, also when there is nothing to draw yet', async () => {
  const db = await freshDb(), { staff, venue, court } = await liveVenue(db), app = buildApp({ db, ...opts }), session = await startSession(db, staff.id)
  const get = async (path: string, lang = 'en') => { const r = await app.request(`https://p.example${path}`, { headers: { cookie: `session=${session}; lang=${lang}` } }); assert.equal(r.status, 200); return r.text() }
  for (const lang of ['en', 'ar']) { const home = await get('/manage/home', lang); assert.doesNotMatch(home, /class="columns"/); assert.match(home, lang === 'en' ? /Your week will show here/ : /سيظهر أسبوعك هنا/) }
  for (const n of [1, 2, 9]) {
    await B.addByVenue(db, staff, venue, { court_id: court.id, date: past(n), start_min: 1080, minutes: 60, name: `Guest ${n}`, phone: `079111002${n}` })
    const b = (await db.one(`select max(id) id from bookings`))!.id
    await db.all(`update bookings set status='completed', paid_minor=price_minor where id=$1`, [b]); await db.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,30000,'cash',$2,$3)`, [b, staff.id, at(past(n), 1140, TZ)])
  }
  const home = (await get('/manage/home')).replace(/\u00a0/g, ' '), people = (await get(`/manage/${venue.slug}/customers`)).replace(/\u00a0/g, ' ')
  assert.match(home, /Collected JOD 60[^]*JOD 30 more than the 7 days before/)
  // Each day opens its own bookings.
  assert.equal(home.match(/<a class="col"[^>]*href="\/manage\/[\w-]+\?date=\d{4}-\d\d-\d\d&amp;view=list"/g)!.length, 7)
  // Between midnight and closing time yesterday still runs, so the hour played is a part of a day that is a little shorter.
  assert.match(home, /aria-label="[^"]+, JOD 30, JOD 0 (?:by this time )?the week before, Occupancy 1[12]%"/)
  assert.match(people, /Nobody is a regular yet/); assert.match(people, /Visits in the last 7 days: 2, 1 more than the week before/)
  assert.match(await get('/manage/home', 'ar'), /أكثر من الأيام السبعة السابقة/)
  await db.close()
})
