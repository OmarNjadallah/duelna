/** Made-up people, venues and games for the demo. Every one is marked as a sample. */
import type { Db } from './db.ts'
import { renderAsync } from '@resvg/resvg-js'
import { addDays, at as instant, today, weekday, secret, type City } from './core/base.ts'
import { priceFor } from './core/bookings.ts'
import * as K from './core/cups.ts'
import * as P from './core/play.ts'
import { runOpenHours } from './core/open.ts'
import { userById } from './core/users.ts'
import { putLogo } from './core/logos.ts'
import { putItems } from './core/shop.ts'
import type { Court } from './core/venues.ts'

/** Two made-up logos, drawn here, so nobody's real one is in the demo. */
const LOGOS = {
  'sample-racket-club': '<rect width="256" height="256" fill="#0f4c4a"/><g fill="none" stroke="#f3e9d2" stroke-width="12" stroke-linecap="round"><ellipse cx="112" cy="104" rx="52" ry="62" transform="rotate(-35 112 104)"/><path d="M148 154l46 62"/><path d="M84 82l54 48M100 62l50 44M76 112l38 34M128 60l-46 84M150 82l-40 72" stroke-width="5"/></g><circle cx="188" cy="76" r="20" fill="#f2b33d"/>',
  'sample-football-park': '<rect width="256" height="256" fill="#f4f1e8"/><path d="M128 30 212 58v72c0 48-34 78-84 98-50-20-84-50-84-98V58z" fill="#7a1f2b"/><circle cx="128" cy="118" r="44" fill="#f4f1e8"/><path d="m128 94 23 17-9 27h-28l-9-27z" fill="#7a1f2b"/><path d="M80 186h96" stroke="#f4f1e8" stroke-width="10" stroke-linecap="round"/>',
}

/** Sign in with these on the demo to see each side. */
/** Lina plays, Huda runs the two sample venues, and Omar only wants to book a court. */
export const DEMO_PHONES = { player: '+962790000001', venue: '+962790000002', booker: '+962790000015' }

export async function seedDemo(db: Db) {
  const spots = () => db.all(`update venues v set lat=x.lat, lng=x.lng from (values ('sample-racket-club', 31.9487, 35.8810), ('sample-football-park', 32.0010, 35.8480)) x(slug, lat, lng) where v.slug=x.slug and v.is_sample and v.lat is null`)
  // Some with a roof and some without, so both can be found. What the venue chose itself stays.
  // One court of each kind of roof, and one of each in the open.
  const roofs = () => db.all(`update courts c set cover=x.cover from venues v, (values ('Padel 1','indoor'),('Padel 2','outdoor'),('Pickleball','indoor'),('Tennis','indoor'),('Pitch A','indoor'),('Pitch B','outdoor')) x(name, cover)
    where v.id=c.venue_id and v.is_sample and v.demo_until is null and c.name=x.name and c.cover is distinct from x.cover and not exists (select 1 from history h where h.venue_id=v.id and h.data::text like '%court_cover%')`)
  // Put in once. A logo the venue took away or changed stays as it left it.
  const logos = async () => { for (const [slug, art] of Object.entries(LOGOS)) {
    const v = await db.one(`select id from venues v where slug=$1 and is_sample and not exists (select 1 from venue_logos where venue_id=v.id) and not exists (select 1 from history where venue_id=v.id and action in ('logo','logo_off'))`, [slug])
    if (v) await putLogo(db, v.id, { type: 'image/png', bytes: (await renderAsync(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">${art}</svg>`)).asPng(), w: 256, h: 256 })
  } }
  const words = () => db.all(`update venues v set about=x.about from (values ('sample-racket-club', 'Four courts under lights, with showers, a small café and free parking.'), ('sample-football-park', 'Two seven-a-side pitches with new grass. Changing rooms and tea after the game.')) x(slug, about) where v.slug=x.slug and v.is_sample and v.about=''`)
  // Some of the made-up bookings came from players, so the owner's page has something to show.
  const online = () => db.all(`update bookings b set source='web' from courts c join venues v on v.id=c.venue_id where c.id=b.court_id and v.is_sample and v.demo_until is null and b.source='venue' and b.kind='booking' and b.series_id is null and b.status='completed' and b.customer_name like '%(sample)' and b.id % 3 = 0`)
  await db.all(`update users set name='Huda (sample)' where phone=$1 and name in ('Venue manager (sample)', 'Zaina (sample)')`, [DEMO_PHONES.venue])
  await db.all(`update users set gender='woman' where phone=$1 and name='Huda (sample)' and gender='man'`, [DEMO_PHONES.venue])
  await db.all(`insert into users (phone, name, city_id) select $1, 'Omar (sample)', id from cities where slug='amman' on conflict (phone) do nothing`, [DEMO_PHONES.booker])
  const known = () => db.all(`update users set phone_checked_at=now() where phone_checked_at is null and phone like '+9627900000%' and name like '%(sample)'`)
  // Customers with habits of their own, on the courts that are otherwise empty: some steady, some who stopped coming, some new. Added once.
  const habits = async () => {
    // Each made-up guest gets their own number. The first version gave everybody who missed a game the same one.
    await db.all(`update bookings b set customer_phone=u.phone from users u, courts c, venues v where c.id=b.court_id and v.id=c.venue_id and v.is_sample and b.kind='booking' and u.name=b.customer_name and u.name like '%(sample)' and u.phone like '+9627900000%'
      and (b.customer_phone is null or (b.customer_phone='+962790000009' and u.phone <> b.customer_phone))`)
    if (await db.one(`select 1 from bookings where customer_name='Adam (sample)'`)) return
    const taker = (await db.one(`select id from users where phone=$1`, [DEMO_PHONES.venue]))?.id
    for (const [name, phone, court, start, days] of [
      ['Adam (sample)', '31', 'Tennis', 1140, [8, 15, 22, 29, 36, 43, 50, 57]], ['Laila (sample)', '32', 'Pickleball', 1080, [6, 13, 20, 27, 34, 41]],
      ['Hani (sample)', '33', 'Tennis', 1230, [40, 47, 54, 61, 68, 75, 82]], ['Nadia (sample)', '34', 'Pickleball', 1200, [25, 32, 39, 46]], ['Ziad (sample)', '35', 'Tennis', 1020, [31, 41, 51]],
      ['Farah (sample)', '36', 'Pickleball', 1170, [3]], ['Karim (sample)', '37', 'Tennis', 1080, [5]],
      ['Bilal (sample)', '38', 'Pitch B', 1200, [4, 11, 18, 25, 32]], ['Jad (sample)', '39', 'Pitch B', 1320, [33, 40, 47, 54]], ['Issa (sample)', '40', 'Pitch B', 1080, [2]],
    ] as [string, string, string, number, number[]][]) {
      const c = await db.one<Court & { tz: string }>(`select c.*, t.tz from courts c join venues v on v.id=c.venue_id join cities t on t.id=v.city_id where v.is_sample and c.name=$1 and v.slug in ('sample-racket-club','sample-football-park')`, [court])
      if (!c) continue
      for (const n of days) {
        const from = instant(addDays(today(c.tz), -n), start, c.tz), price = priceFor(c, start, 60)
        const b = await db.one(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,paid_minor) select $1,tstzrange($2,$3),'booking','completed','venue',$4,$5,$6,$6
          where not exists (select 1 from bookings where court_id=$1 and during && tstzrange($2,$3)) returning id`, [c.id, from, new Date(+from + 36e5), name, `+9627900000${phone}`, price])
        if (b) await db.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,$2,'cash',$3,$4)`, [b.id, price, taker, from])
      }
    }
  }
  // The two months before, so this month has something to be compared with. Put in once: afterwards there are games that old.
  const earlier = async () => {
    const taker = (await db.one(`select id from users where phone=$1`, [DEMO_PHONES.venue]))?.id, names = ['Lina', 'Sami', 'Rania', 'Yousef', 'Dana', 'Khaled', 'Maya', 'Tareq', 'Noor', 'Omar K.'].map((n) => `${n} (sample)`)
    const list = await db.all<Court & { tz: string }>(`select c.*, t.tz from courts c join venues v on v.id=c.venue_id join cities t on t.id=v.city_id where v.is_sample and v.slug in ('sample-racket-club','sample-football-park') and c.name in ('Padel 1','Padel 2','Pitch A') order by c.id`)
    const oldest = (await db.one<{ at: Date | null }>(`select min(lower(during)) at from bookings where court_id = any($1::bigint[]) and customer_name = any($2)`, [list.map((c) => c.id), names]))!.at
    if (!list.length || !oldest || +oldest < Date.now() - 62 * 864e5) return
    const T = today(list[0]!.tz), until = addDays(today(list[0]!.tz, oldest), -1)
    for (let n = 92; addDays(T, -n) <= until; n--) for (const [i, c] of list.entries()) for (const h of [18, 20, 22]) if ((n * 7 + h + i * 3) % 4 < 2) {
      const from = instant(addDays(T, -n), h * 60, c.tz), price = priceFor(c, h * 60, 90)
      const b = await db.one(`insert into bookings (court_id,during,kind,status,source,customer_name,price_minor,paid_minor,created_at) select $1,tstzrange($2,$3),'booking','completed','venue',$4,$5,$5,$2 where not exists (select 1 from bookings where court_id=$1 and during && tstzrange($2,$3)) returning id`, [c.id, from, new Date(+from + 54e5), names[(h + i + n) % 10], price])
      if (b) await db.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,$2,$3,$4,$5)`, [b.id, price, ['cash', 'cliq', 'card'][b.id % 3], taker, from])
    }
    for (const [slug, n, category, amount, note] of [['sample-football-park', 8, 'electricity', 140, 'Floodlights'], ['sample-football-park', 15, 'maintenance', 75, 'Grass care'], ['sample-football-park', 38, 'electricity', 132, 'Floodlights'], ['sample-racket-club', 41, 'electricity', 171, 'Floodlights'], ['sample-racket-club', 33, 'salaries', 350, 'Front desk'], ['sample-football-park', 69, 'electricity', 128, 'Floodlights'], ['sample-racket-club', 63, 'salaries', 350, 'Front desk']] as const)
      await db.all(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by) select id,$2,$3,$4,$5,$6 from venues where slug=$1 and is_sample`, [slug, addDays(T, -n), category, amount * 1000, note, taker])
  }
  // What the racket club has next to its courts, and two orders to get ready today and tomorrow. Put in once.
  const shop = async () => {
    const v = await db.one<{ id: number }>(`select id from venues where slug='sample-racket-club' and is_sample`)
    if (!v || await db.one(`select 1 from shop_items where venue_id=$1`, [v.id])) return
    const id = new Map<string, number>()
    for (const [kind, price] of [['water', 500], ['balls', 4000], ['racket', 3000], ['drink', 1250], ['towel', 1000], ['snack', 1500]] as const) id.set(kind, (await db.one<{ id: number }>(`insert into shop_items (venue_id,kind,price_minor) values ($1,$2,$3) returning id`, [v.id, kind, price]))!.id)
    const next = await db.all<{ id: number; venue_id: number }>(`select b.id, c.venue_id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.kind='booking' and b.status='confirmed' and b.paid_minor=0 and b.pool_id is null and b.price_minor > 0 and lower(b.during) > now() order by lower(b.during), b.id limit 3`, [v.id])
    for (const [i, wants] of [[['water', 4], ['balls', 1]], [['racket', 2]], [['drink', 2], ['towel', 2]]].entries()) if (next[i]) await db.tx((q) => putItems(q, next[i]!, (wants as [string, number][]).map(([k, qty]) => ({ id: id.get(k)!, qty }))))
  }
  // What the racket club sells ahead, who holds one, and two coaches with their lessons. Put in once.
  const clubs = async () => {
    const v = await db.one<{ id: number; tz: string }>(`select v.id, t.tz from venues v join cities t on t.id=v.city_id where v.slug='sample-racket-club' and v.is_sample`)
    if (!v || await db.one(`select 1 from coaches where venue_id=$1`, [v.id]) || await db.one(`select 1 from plans where venue_id=$1`, [v.id])) return
    const taker = (await db.one(`select id from users where phone=$1`, [DEMO_PHONES.venue]))?.id, T = today(v.tz), day = (n: number) => addDays(T, n), courts = await db.all<Court & { tz: string }>(`select c.*, $2::text tz from courts c where venue_id=$1 and name in ('Padel 1','Padel 2','Tennis')`, [v.id, v.tz]), court = (name: string) => courts.find((c) => c.name === name)
    const plan = async (kind: string, name: string, price: number, games: number | null, minutes: number, off: number | null, months: number, sport: string | null, lessons = false) => ({ kind, name, price: price * 1000, games, minutes, off, sport, lessons, id: (await db.one(`insert into plans (venue_id,kind,name,price_minor,games,minutes,off_percent,months,sport,lessons) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [v.id, kind, name, price * 1000, games, minutes, off, months, sport, lessons]))!.id as number })
    const ten = await plan('package', '10 padel games', 320, 10, 90, null, 3, 'padel'), five = await plan('package', '5 lessons', 150, 5, 60, null, 2, null, true), club = await plan('membership', 'Club member', 25, null, 60, 20, 1, null)
    const coach = async (name: string, phone: string, price: number, percent: number | null, hour: number | null) => ({ price: price * 1000, percent, hour, id: (await db.one(`insert into coaches (venue_id,name,phone,price_minor,pay_percent,pay_minor,token,sports) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [v.id, name, phone, price * 1000, percent, hour, secret(24), percent ? ['padel'] : ['padel', 'tennis']]))!.id as number })
    const rami = await coach('Rami (sample)', '+962790000051', 35, 50, null), dina = await coach('Dina (sample)', '+962790000052', 30, null, 15_000)
    await db.all(`insert into coach_off (coach_id,day) values ($1,$2),($3,$4)`, [rami.id, day(4), dina.id, day(2)])
    /** A booking on a court that is free then. Without one there is nothing to put in. */
    const put = async (where: string, n: number, min: number, minutes: number, name: string, phone: string, price: number, by?: typeof rami) => {
      const c = court(where); if (!c) return
      const from = instant(day(n), min, v.tz), to = new Date(+from + minutes * 60_000), over = to < new Date()
      return (await db.one<{ id: number }>(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,coach_id,coach_percent,coach_minor) select $1,tstzrange($2,$3),'booking',$4,'venue',$5,$6,$7,$8,$9,$10 where not exists (select 1 from bookings where court_id=$1 and during && tstzrange($2,$3)) returning id`, [c.id, from, to, over ? 'completed' : 'confirmed', name, phone, price, by?.id ?? null, by?.percent ?? null, by?.hour ?? null]))?.id
    }
    const pay = async (id: number | undefined, method: string, n: number, pass?: number) => {
      if (!id) return
      const p = await db.one(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) select id,price_minor,$2,$3,least($4, now()) from bookings where id=$1 returning id`, [id, method, taker, instant(day(n), 720, v.tz)])
      if (pass) await db.all(`insert into pass_uses (pass_id,booking_id,payment_id,games) values ($1,$2,$3,1)`, [pass, id, p!.id])
      await db.all(`update bookings set paid_minor=price_minor where id=$1`, [id])
    }
    const sold = async (p: typeof ten, name: string, phone: string, n: number, until: number, method: string) => { const id = (await db.one(`insert into passes (venue_id,plan_id,kind,name,customer_name,phone,price_minor,games,minutes,off_percent,sport,lessons,starts_on,ends_on,sold_by,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`, [v.id, p.id, p.kind, p.name, name, phone, p.price, p.games, p.minutes, p.off, p.sport, p.lessons, day(n), day(until), taker, instant(day(n), 660, v.tz)]))!.id as number; await db.all(`insert into pass_payments (pass_id,amount_minor,method,taken_by,created_at) values ($1,$2,$3,$4,$5)`, [id, p.price, method, taker, instant(day(n), 660, v.tz)]); return id }
    for (const [name, phone, ago, until, used] of [['Rania (sample)', '04', 40, 50, 8], ['Omar (sample)', '15', 24, 66, 4], ['Noor (sample)', '10', 6, 84, 1]] as [string, string, number, number, number][]) {
      const pass = await sold(ten, name, `+9627900000${phone}`, -ago, until, name[0] === 'O' ? 'card' : 'cliq')
      for (let i = 0; i < used; i++) { const n = -ago + 1 + Math.floor((i * (ago - 1)) / used); await pay(await put(i % 2 ? 'Padel 2' : 'Padel 1', n, 690, 90, name, `+9627900000${phone}`, 30_000), 'pass', n, pass) }
    }
    const dana = await sold(five, 'Dana (sample)', '+962790000006', -26, 5, 'cash')
    await sold(club, 'Maya (sample)', '+962790000008', -20, 9, 'cash'); await sold(club, 'Khaled (sample)', '+962790000007', -2, 28, 'card')
    // Lessons given, and lessons that are booked.
    for (const i of [-23, -16, -9, -2]) await pay(await put('Padel 2', i, 600, 60, 'Dana (sample)', '+962790000006', rami.price, rami), 'pass', i, dana)
    for (const [who, n, min, minutes, name, phone, where] of [
      [rami, -5, 660, 60, 'Faris (sample)', '13', 'Padel 2'], [rami, -3, 720, 90, 'Salma (sample)', '12', 'Padel 2'], [dina, -6, 600, 60, 'Lina (sample)', '01', 'Tennis'], [dina, -4, 960, 60, 'Maya (sample)', '08', 'Tennis'], [dina, -1, 660, 60, 'Lina (sample)', '01', 'Tennis'],
      [rami, 0, 1290, 60, 'Faris (sample)', '13', 'Padel 2'], [rami, 1, 600, 60, 'Dana (sample)', '06', 'Padel 2'], [rami, 1, 990, 60, 'Salma (sample)', '12', 'Padel 2'], [rami, 2, 660, 90, 'Yousef (sample)', '05', 'Padel 2'], [rami, 3, 1020, 60, 'Faris (sample)', '13', 'Padel 2'], [rami, 5, 600, 60, 'Dana (sample)', '06', 'Padel 2'],
      [dina, 0, 1230, 60, 'Lina (sample)', '01', 'Tennis'], [dina, 1, 720, 60, 'Maya (sample)', '08', 'Tennis'], [dina, 3, 600, 60, 'Huda B. (sample)', '53', 'Tennis'], [dina, 4, 1080, 60, 'Lina (sample)', '01', 'Tennis'], [dina, 6, 660, 60, 'Maya (sample)', '08', 'Tennis'],
    ] as [typeof rami, number, number, number, string, string, string][]) { const b = await put(where, n, min, minutes, name, `+9627900000${phone}`, Math.round(who.price * minutes / 60), who); if (n < 0) await pay(b, 'cash', n) }
  }
  // Its loyalty card, with people on their way to a free game and one who has it. Put in once.
  const loyal = async () => {
    const v = await db.one<{ id: number }>(`select id from venues where slug='sample-racket-club' and is_sample`)
    if (!v || await db.one(`select 1 from loyalty where venue_id=$1`, [v.id])) return
    await db.all(`insert into loyalty (venue_id, goal, minutes, look) values ($1, 10, 90, 'green')`, [v.id])
    // The card starts so many games back as the sample needs, counted from what is already in their bookings.
    for (const [name, phone, games] of [['Omar (sample)', '15', 6], ['Rania (sample)', '04', 0], ['Noor (sample)', '10', 1], ['Lina (sample)', '01', 4], ['Khaled (sample)', '07', 8]] as [string, string, number][]) await db.all(`insert into loyalty_cards (venue_id, phone, customer_name, goal, token, code, created_at, after_at, after_id)
      select $1, $2, $3, 10, $4, $5, now() - interval '40 days', coalesce(b.ends, now() - interval '40 days'), coalesce(b.id, 0) from (select 1) one left join lateral (select upper(b.during) ends, b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1 and b.customer_phone=$2 and b.kind='booking' and b.coach_id is null and b.price_minor > 0 and b.status in ('confirmed','completed') and upper(b.during) <= now() order by 1 desc, 2 desc offset $6 limit 1) b on true`, [v.id, `+9627900000${phone}`, name, secret(24), secret(12), games])
    // Rania filled hers, and plays tonight.
    await db.all(`insert into passes (venue_id, kind, name, customer_name, phone, price_minor, games, minutes, starts_on, ends_on, gift) select $1, 'package', 'Free game', 'Rania (sample)', '+962790000004', 0, 1, 90, current_date - 2, current_date + 88, true`, [v.id])
  }
  await db.all(`update users set name='Zaina (sample)' where phone='+962790000014' and name='Huda (sample)'`)
  if (await db.one(`select 1 from venues where is_sample`)) { await spots(); await words(); await logos(); await roofs(); await online(); await known(); await earlier(); await habits(); await clubs(); await shop(); await loyal(); return }
  const city = (await db.one(`select id, tz from cities where slug='amman'`))!
  const at = (date: string, min: number) => instant(date, min, city.tz)
  const T = today(city.tz)
  const people = ['Lina (sample)', 'Huda (sample)', 'Sami (sample)', 'Rania (sample)', 'Yousef (sample)', 'Dana (sample)', 'Khaled (sample)', 'Maya (sample)', 'Tareq (sample)', 'Noor (sample)', 'Omar K. (sample)', 'Salma (sample)', 'Faris (sample)', 'Zaina (sample)']
  const guests = people.filter((n) => !n.startsWith('Huda')), ids: number[] = []
  for (const [i, name] of people.entries()) {
    const g = [0, 1, 3, 5, 7, 9, 11, 13].includes(i) ? 'woman' : 'man'
    ids.push((await db.one(`insert into users (phone,name,gender,city_id) values ($1,$2,$3,$4) on conflict (phone) do update set name=excluded.name returning id`, [`+96279${String(i + 1).padStart(7, '0')}`, name, g, city.id]))!.id)
  }
  await known()
  for (const [i, u] of ids.entries()) for (const s of ['padel', 'soccer', 'pickleball', 'tennis']) await db.all(`insert into user_sports values ($1,$2,$3) on conflict do nothing`, [u, s, 1 + ((i + s.length) % 4)])

  const venue = async (slug: string, en: string, ar: string, area: string, sports: string[], auto: boolean) => {
    const v = (await db.one(`insert into venues (slug,name_en,name_ar,area,sports,status,auto_confirm,is_sample,city_id,instagram,facebook,website) values ($1,$2,$3,$4,$5,'live',$6,true,$7,'instagram','facebook','https://example.com') returning id`, [slug, en, ar, area, sports, auto, city.id]))!.id
    await db.all(`insert into venue_staff values ($1,$2)`, [v, ids[1]])
    return v as number
  }
  const court = async (v: number, name: string, sport: string, open: number, close: number, price: number, peak: number) =>
    (await db.one<Court>(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor,peak_price_minor,peak_from_min) values ($1,$2,$3,$4,$5,$6,$7,1020) returning *`, [v, name, sport, open, close, price * 1000, peak * 1000]))!
  const p = await venue('sample-racket-club', 'Sample Racket Club', 'نادي المضرب (مثال)', 'Sample area', ['padel', 'pickleball', 'tennis'], true)
  const s = await venue('sample-football-park', 'Sample Football Park', 'ملاعب الكرة (مثال)', 'Sample area', ['soccer'], false)
  await spots(); await words(); await logos()
  const [p1, p2, , f1] = [await court(p, 'Padel 1', 'padel', 540, 1500, 20, 30), await court(p, 'Padel 2', 'padel', 540, 1500, 20, 30), await court(p, 'Pickleball', 'pickleball', 540, 1380, 12, 16), await court(s, 'Pitch A', 'soccer', 900, 1560, 35, 45)]
  await court(p, 'Tennis', 'tennis', 540, 1380, 15, 20)
  await court(s, 'Pitch B', 'soccer', 900, 1560, 35, 45)
  await roofs()

  const book = async (c: Court, date: string, start: number, minutes: number, name: string, o: { status?: string; user?: number; paid?: boolean; series?: string; kind?: string; expires?: Date; phone?: string } = {}) => {
    const price = o.kind === 'block' ? 0 : priceFor(c, start, minutes)
    const id = (await db.one(`insert into bookings (court_id,during,kind,status,source,user_id,customer_name,customer_phone,price_minor,paid_minor,series_id,expires_at) values ($1,tstzrange($2,$3),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [c.id, at(date, start), at(date, start + minutes), o.kind ?? 'booking', o.status ?? 'confirmed', o.user ? 'web' : 'venue', o.user ?? null, name, o.phone ?? null, price, o.paid ? price : 0, o.series ?? null, o.expires ?? null]))!.id as number
    if (o.paid) await db.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,$2,$3,$4,least($5, now()))`, [id, price, ['cash', 'cliq', 'card'][id % 3], ids[1], at(date, start)])
    return id
  }
  for (let d = -28; d <= 0; d++) {
    const day = addDays(T, d)
    for (const [i, c] of [p1!, p2!, f1!].entries()) for (const h of [18, 20, 22]) if ((d * 7 + h + i * 3) % 4) {
      if (at(day, h * 60 + 90) > new Date()) { await book(c, day, h * 60, 90, guests[(h + i - d) % 10]!, { paid: h === 18 }); continue }
      const missed = (d + h + i) % 11 === 0
      await book(c, day, h * 60, 90, guests[(h + i - d) % 10]!, { status: missed ? 'no_show' : 'completed', paid: !missed && (d + i) % 5 !== 0, phone: missed ? '+962790000009' : undefined })
    }
  }
  await earlier(); await online(); await habits()
  for (const [n, category, amount, note] of [[20, 'electricity', 185, 'Floodlights'], [12, 'maintenance', 60, 'New net'], [6, 'equipment', 42, 'Balls'], [2, 'salaries', 350, 'Front desk']] as const)
    await db.all(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by) values ($1,$2,$3,$4,$5,$6)`, [p, addDays(T, -n), category, amount * 1000, note, ids[1]])
  await db.all(`update venues set desk_token=$2 where id=$1`, [s, secret(24)])
  // Four days from now, because the days before that hold bookings of their own on this court.
  await db.all(`insert into open_hours (court_id,added_by,weekday,start_min,minutes,spots,min_players,share_minor) values ($1,$2,$3,1080,90,4,3,7500)`, [p2!.id, ids[1], weekday(addDays(T, 4))])
  await runOpenHours(db)
  const series = secret(9)
  for (let w = 0; w < 6; w++) await book(f1!, addDays(T, 1 + w * 7), 1200, 90, 'Weekly group (sample)', { series })
  await book(p2!, addDays(T, 1), 600, 180, 'Net repair', { kind: 'block' })
  // A group that comes every other week only, two people who wait for an hour that is free again, and work on the courts.
  const often = secret(9)
  for (let w = -4; w < 5; w++) await book(p1!, addDays(T, 2 + w * 7), 900, 60, 'Office team (sample)', { series: often, phone: '+962790000031', status: w > -1 ? 'confirmed' : w % 2 ? 'no_show' : 'completed', paid: w < 0 && w % 2 === 0 })
  for (const [i, name] of ['Lina (sample)', 'Omar K (sample)'].entries()) await db.all(`insert into waiting (token,venue_id,court_id,day,start_min,minutes,starts,name,phone,created_at) values ($1,$2,$3,$4,1110,60,$5,$6,$7,$8)`, [secret(24), p, p1!.id, addDays(T, 2), at(addDays(T, 2), 1110), name, `+96279000004${i}`, new Date(Date.now() - (5 - i) * 3_600_000)])
  for (const [c, name, hours, days, ago] of [[f1!, 'Brush the turf', 40, null, 21], [p1!, 'Brush and spread the sand', 60, null, 12], [p1!, 'Check the lights', null, 30, 12]] as const) await db.all(`insert into upkeep (court_id,name,every_hours,every_days,since) values ($1,$2,$3,$4,$5)`, [c.id, name, hours, days, new Date(Date.now() - ago * 86_400_000)])
  await book(p2!, addDays(T, 1), 1140, 90, 'Tareq (sample)', { phone: '+962790000009' })
  await book(p1!, addDays(T, 1), 1050, 60, 'Dana (sample)', { user: ids[5], paid: true })
  await book(f1!, addDays(T, 1), 1320, 90, 'Khaled (sample)', { status: 'pending', user: ids[6], expires: at(addDays(T, 1), 1300), phone: '+962790000007' })
  const court1 = await book(p1!, addDays(T, 1), 1200, 90, 'Sami (sample)', { user: ids[2] })
  const court2 = await book(p2!, addDays(T, 2), 1140, 90, 'Rania (sample)', { user: ids[3] })

  const game = async (sport: string, host: number, day: number, start: number, spots: number, guests: number, others: number[], o: Record<string, any> = {}) => {
    const m = (await db.one(`insert into matches (kind,sport,host_id,home_team_id,booking_id,starts_at,minutes,area,spots,guests,level_min,level_max,who,share_minor,is_sample,city_id,mode) values ($1,$2,$3,$4,$5,$6,90,$7,$8,$9,$10,$11,$12,$13,true,$14,$15) returning id`,
      [o.team ? 'teams' : 'players', sport, ids[host], o.team ?? null, o.booking ?? null, at(addDays(T, day), start), o.area ?? null, spots, guests, o.lo ?? 1, o.hi ?? 5, o.who ?? 'anyone', o.share ?? 0, city.id, o.mode ?? 'casual']))!.id as number
    if (!o.team) for (const u of [host, ...others]) await db.all(`insert into match_players (match_id,user_id,state) values ($1,$2,'in')`, [m, ids[u]])
    if (o.mode === 'arcade') await P.deal(db, m, sport)
    if (!o.team && 1 + others.length + guests >= spots) await P.balance(db, m)
    return m
  }
  await game('padel', 2, 1, 1200, 4, 1, [4], { booking: court1, share: 11250, lo: 2, hi: 4 })
  await game('soccer', 4, 1, 1260, 12, 5, [6, 8], { area: 'Khalda', share: 4000 })
  await game('padel', 10, 1, 1170, 4, 0, [12, 6], { mode: 'ranked', area: 'Dabouq' })
  await game('soccer', 12, 2, 1230, 10, 0, [4, 6, 8, 10], { mode: 'ranked', area: 'Khalda' })
  await game('padel', 11, 2, 1200, 4, 0, [13], { mode: 'arcade', area: 'Abdoun' })
  await game('padel', 3, 2, 1140, 4, 0, [5], { booking: court2, share: 11250, who: 'women' })
  await game('pickleball', 7, 2, 1080, 4, 0, [], { area: 'Abdoun', lo: 1, hi: 2 })
  await game('tennis', 8, 3, 1020, 2, 0, [], { area: 'Sweifieh', lo: 3, hi: 4 })
  await game('basketball', 6, 3, 1230, 10, 3, [2, 4], { area: 'Jabal Amman' })
  await game('rugby', 4, 4, 960, 14, 6, [6, 8, 2], {})
  const team = (await db.one(`insert into teams (name,sport,level,area,captain_id,invite_code,city_id) values ('Sample Lions','soccer',3,'Khalda',$1,$2,$3) returning id`, [ids[6], secret(6), city.id]))!.id
  for (const u of [6, 4, 8]) await db.all(`insert into team_members values ($1,$2)`, [team, ids[u]])
  await game('soccer', 6, 4, 1200, 12, 0, [], { team, area: 'Khalda', lo: 2, hi: 4 })
  for (const [i, days] of [[5, [0, 1, 2, 3, 4, 5, 6]], [9, [4, 5, 6]], [7, [0, 1, 2, 3, 4, 5, 6]], [8, [0, 1, 2, 3, 4, 5, 6]]] as [number, number[]][])
    await db.all(`insert into player_posts (user_id,sport,days,from_min,to_min,area,city_id,expires_at) values ($1,'padel',$2,1020,1410,'Abdoun',$3, now()+interval '30 days')`, [ids[i], days, city.id])

  // One tournament taking teams, and one down to its final.
  const teamOf = async (name: string, captain: number, sport: string) => { const x = (await db.one(`insert into teams (name,sport,level,area,captain_id,invite_code,city_id) values ($1,$2,3,'Khalda',$3,$4,$5) returning id`, [name, sport, ids[captain], secret(6), city.id]))!.id as number; await db.all(`insert into team_members values ($1,$2)`, [x, ids[captain]]); return x }
  const lead = async (i: number) => (await userById(db, ids[i]!))!
  const soon = await K.createCup(db, await lead(4), city as City, { name: 'Sample Friday Cup', sport: 'soccer', size: 8, date: addDays(today(city.tz), 9), start_min: 1200, minutes: 60, gap: 7, courts: 2, place: 'Khalda' })
  await K.enterCup(db, await lead(6), soon, team)
  for (const [n, i] of [['Sample Falcons', 8], ['Sample Eleven', 10], ['Sample United', 12]] as [string, number][]) await K.enterCup(db, await lead(i), soon, await teamOf(n, i, 'soccer'))
  const cup = await K.createCup(db, await lead(4), city as City, { name: 'Sample Padel Cup', sport: 'padel', size: 8, date: addDays(today(city.tz), 1), start_min: 1140, minutes: 60, gap: 2, courts: 2, place: 'Abdoun' })
  for (const [n, i] of [['Sample Smash', 0], ['Sample Glass Kings', 2], ['Sample Lobbers', 3], ['Sample Volley Two', 5], ['Sample Night Owls', 7], ['Sample Vibora', 9]] as [string, number][]) await K.enterCup(db, await lead(i), cup, await teamOf(n, i, 'padel'))
  await K.drawCup(db, await lead(4), cup)
  for (let round = 1; round < 3; round++) for (const g of (await K.getCup(db, cup)).games.filter((g) => g.round === round && g.match_id)) {
    await db.all(`update matches set starts_at=now() - ($2 || ' hours')::interval where id=$1`, [g.match_id, 60 - round * 20])
    const by = async (id: number) => (await userById(db, (await db.one(`select captain_id from teams where id=$1`, [id]))!.captain_id))!
    await P.report(db, await by(g.team_a!), g.match_id!, { winner: 'a', score: round === 1 ? '6-3, 6-4' : '7-5, 6-2' })
    await P.answer(db, await by(g.team_b!), g.match_id!, true)
  }

  // Weeks of finished games, settled the way real ones are, so ranks, streaks and levels come out right.
  const skill = [6, 3, 7, 5, 4, 8, 6, 2, 5, 3, 9, 4, 7, 5]
  const group = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
  const played = async (sport: string, mode: string, day: number, four: number[], n: number) => {
    const m = await game(sport, four[0]!, day, 1140, 4, 0, four.slice(1), { mode })
    for (const [k, u] of four.entries()) await db.all(`update match_players set side=$3 where match_id=$1 and user_id=$2`, [m, ids[u], k % 3 ? 'b' : 'a'])
    const gap = skill[four[0]!]! + skill[four[3]!]! - skill[four[1]!]! - skill[four[2]!]! + ((n * 5) % 7) - 3
    await db.all(`insert into results (match_id,winner,score,reported_by,reporter_side,status) values ($1,$2,$3,$4,'a','pending')`, [m, gap >= 0 ? 'a' : 'b', gap >= 0 ? '6-4, 6-3' : '4-6, 5-7', ids[four[0]!]])
    return m
  }
  for (let n = 0; n < 28; n++) {
    const day = -29 + n, others = group.filter((g) => g !== 0)
    // A different mix each time, with Lina in every third game.
    const mix = [...others].sort((a, b) => ((a * (n + 2)) % 13) - ((b * (n + 2)) % 13)).slice(0, 4)
    const four = n % 3 ? mix : [0, ...mix.slice(0, 3)]
    const m = await played(n % 6 === 5 ? 'pickleball' : 'padel', n % 5 === 4 ? 'casual' : 'ranked', day, four, n)
    await P.answer(db, (await userById(db, ids[four[1]!]!))!, m, true)
  }
  // Old news helps nobody on a first visit.
  await db.all(`delete from alerts where kind='result_yes'`)
  const asks = await game('padel', 2, -1, 1260, 4, 0, [0, 5, 6], { mode: 'ranked', area: 'Abdoun' })
  await db.all(`update match_players set side=case when user_id in ($2,$3) then 'a' else 'b' end where match_id=$1`, [asks, ids[2], ids[5]])
  await db.all(`insert into results (match_id,winner,score,reported_by,reporter_side,status) values ($1,'b','4-6, 6-3, 8-10',$2,'a','pending')`, [asks, ids[2]])
  const live = await game('padel', 0, 0, 720, 4, 0, [3, 7, 9], { mode: 'arcade', area: 'Abdoun' })
  await db.all(`update matches set starts_at=now() - interval '20 minutes' where id=$1`, [live])
  // One court is cheaper for a while, so a sale can be seen on the map.
  await db.all(`insert into price_periods (court_id,from_day,to_day,evening,price_minor) select c.id, $2::date, $2::date + 30, e.evening, e.price from courts c, (values (false, 8000), (true, 11000)) e(evening, price) where c.venue_id=$1 and c.name='Pickleball'`, [p, T])
  // Booked a while ago, so tomorrow's customers show up as people to remind.
  await db.all(`update bookings b set created_at=now() - interval '1 day' from courts c join venues v on v.id=c.venue_id where c.id=b.court_id and v.is_sample and b.status <> 'pending'`)
  await clubs()
  await shop()
  await loyal()
}

/** A few open games on public courts in the demo, so there is something to join. New ones come once the old ones are over. */
export async function seedDuels(db: Db) {
  if (await db.one(`select 1 from matches where is_sample and public_id is not null and status='open' and starts_at > now()`)) return
  for (const [slug, sport, day, start, spots, who] of [['lantern-park', 'padel', 1, 1140, 4, [2, 5]], ['almond-park', 'soccer', 1, 1020, 10, [3, 4, 6, 7, 8, 9, 10]], ['willow-park', 'basketball', 2, 1080, 6, [11, 12, 13]]] as [string, string, number, number, number, number[]][]) {
    const place = await db.one(`select p.id, p.city_id, c.tz from public_courts p join cities c on c.id=p.city_id where p.slug=$1 and not p.hidden`, [slug])
    const people = (await db.all<{ id: number }>(`select id from users where phone = any($1::text[]) order by phone`, [who.map((n) => `+96279${String(n + 1).padStart(7, '0')}`)])).map((u) => u.id)
    if (!place || people.length < who.length) continue
    const m = (await db.one(`insert into matches (host_id,kind,city_id,sport,starts_at,minutes,spots,who,mode,public_id,is_sample) values ($1,'players',$2,$3,$4,60,$5,'anyone','ranked',$6,true) returning id`, [people[0], place.city_id, sport, instant(addDays(today(place.tz), day), start, place.tz), spots, place.id]))!.id
    await db.all(`insert into match_players (match_id,user_id,state) select $1, unnest($2::bigint[]), 'in'`, [m, people])
  }
}
