/** The demo link: whoever presses Start gets a practice venue of their own, filled with made-up bookings. Nobody else sees it, and it is deleted after a week. */
import type { Db } from '../db.ts'
import { AppError, addDays, at, secret, today } from './base.ts'
import { priceFor } from './bookings.ts'
import type { Court } from './venues.ts'

export const TRY_DAYS = 7
/** So many at once, whoever asks. Each is some hundred rows, and a flood of them must not slow the site down. */
export const TRY_MOST = 200
/** Nobody in Jordan has a number that begins with 070, so a press on Call or WhatsApp in a practice venue rings nowhere. */
const GUESTS = [['Sami', 'سامي'], ['Rania', 'رانيا'], ['Yousef', 'يوسف'], ['Dana', 'دانا'], ['Khaled', 'خالد'], ['Maya', 'مايا'], ['Tareq', 'طارق'], ['Noor', 'نور']] as const

/** Gives back the account that runs the new venue. */
export async function startTry(db: Db, lang: string) {
  const word = (en: string, ar: string) => (lang === 'ar' ? ar : en)
  return db.tx(async (q) => {
    await q.all(`select pg_advisory_xact_lock(hashtext('tryout'))`)
    if ((await q.one<{ n: number }>(`select count(*)::int n from venues where demo_until is not null`))!.n >= TRY_MOST) throw new AppError('err_try_full', 429)
    const city = (await q.one<{ id: number; tz: string }>(`select id, tz from cities where slug='amman'`))!, slug = `try-${secret(9).replace(/[^A-Za-z0-9]/g, '').toLowerCase()}${Date.now().toString(36)}`
    const v = (await q.one<{ id: number }>(`insert into venues (slug,name_en,name_ar,area,sports,status,auto_confirm,is_sample,city_id,about,demo_until) values ($1,'Practice Club','النادي التجريبي','Abdoun','{padel,soccer}','live',false,true,$2,$3,now() + make_interval(days => $4)) returning id`,
      [slug, city.id, word('A made-up club for trying things out.', 'نادٍ غير حقيقي لتجربة النظام.'), TRY_DAYS]))!.id
    // Not a phone number, so no message can ever be sent to it and nobody can sign in with it.
    const user = (await q.one<{ id: number }>(`insert into users (phone, name, lang, city_id) values ($1,$2,$3,$4) returning id`, [`try:${v}`, word('Venue manager', 'مدير النادي'), lang === 'ar' ? 'ar' : 'en', city.id]))!.id
    await q.all(`insert into venue_staff (venue_id, user_id) values ($1,$2)`, [v, user])
    const courts: Court[] = []
    for (const [name, sport, open, close, price, peak] of [[word('Padel 1', 'بادل 1'), 'padel', 540, 1440, 20, 30], [word('Padel 2', 'بادل 2'), 'padel', 540, 1440, 20, 30], [word('Pitch', 'ملعب كرة القدم'), 'soccer', 900, 1440, 35, 45]] as const)
      courts.push((await q.one<Court>(`insert into courts (venue_id,name,sport,open_min,close_min,price_minor,peak_price_minor,peak_from_min) values ($1,$2,$3,$4,$5,$6,$7,1020) returning *`, [v, name, sport, open, close, price * 1000, peak * 1000]))!)
    const T = today(city.tz), now = Date.now()
    for (let d = -28; d <= 3; d++) for (const [i, c] of courts.entries()) for (const [k, h] of [17, 19, 21].entries()) {
      // Fuller before today than after it, and the last evening hour of tomorrow stays free for a booking of their own.
      const n = (d + 28) * 7 + i * 3 + k * 5; if (n % 4 === 0 || (d > 0 && (n % 3 === 0 || k === 2))) continue
      const from = at(addDays(T, d), h * 60, city.tz), to = new Date(+from + 90 * 60_000), over = +to < now, asks = d === 1 && i === 2, missed = over && n % 13 === 0, price = priceFor(c, h * 60, 90), paid = over && !missed && n % 6 !== 0 ? price : 0
      const b = await q.one<{ id: number }>(`insert into bookings (court_id,during,kind,status,source,customer_name,customer_phone,price_minor,paid_minor,created_at,expires_at) values ($1,tstzrange($2,$3),'booking',$4,$5,$6,$7,$8,$9,least(now(), $2::timestamptz - interval '1 day'),$10) returning id`,
        [c.id, from, to, asks ? 'pending' : missed ? 'no_show' : over ? 'completed' : 'confirmed', asks || n % 3 === 0 ? 'web' : 'venue', GUESTS[n % 8]![lang === 'ar' ? 1 : 0], `+9627000000${String(60 + (n % 8))}`, price, paid, asks ? from : null])
      if (paid) await q.all(`insert into payments (booking_id,amount_minor,method,taken_by,created_at) values ($1,$2,$3,$4,$5)`, [b!.id, paid, ['cash', 'cliq', 'card'][n % 3], user, from])
    }
    for (const [ago, category, amount] of [[20, 'electricity', 185], [9, 'maintenance', 60]] as const) await q.all(`insert into expenses (venue_id,spent_on,category,amount_minor,note,added_by) values ($1,$2,$3,$4,'',$5)`, [v, addDays(T, -ago), category, amount * 1000, user])
    return user
  })
}

/** What somebody with a practice venue may press, one by one: whatever is added to the app later is closed here until somebody writes it down. Nothing that reaches other people, makes an account, connects something outside or puts a picture online: a cashier's number, for one, asks the person who has it. */
const VENUE = 'add|bookings/\\d+(/(message|tell))?|cash|first-courts|courts(/(join|\\d+(/(apart|use|open|stop))?))?|customers/[\\w-]+/(message|phone|quiet)|expenses/(back|\\d+/(remove|repeat))|recurring/\\d+/(stop|back)|hour-price(/end)?|hours(/(normal|remove|tell))?|live|owed(/undo)?|regulars|remind|settings|undo-prices|upkeep(/\\d+/(done|off))?|waiting/\\d+/(off|offer)'
const MAY = new RegExp(`^/(try|still|logout|alerts/read|mine/forget|book|b/[\\w-]+/wait|w/[\\w-]+/leave|bookings/\\d+/(cancel|change)|r/\\d+/[0-9a-f]{64}/(cancel|change|mine)|desk/(open|add|count|leave|lock|person|bookings/\\d+(/(message|tell))?)|manage/(add|prices|end-prices|expenses|settings/(rules|deposit|period|remind))|manage/(?!(new|add|prices|end-prices|expenses|settings|assistants)/)[\\w-]+/(${VENUE}))$`)
/** A practice account, which nobody can sign in to. */
export const isTry = (u: { phone: string }) => u.phone.startsWith('try:')
/** The path as the app reads it: %61dmin is admin. Undefined when it can't be read. */
export const plainPath = (path: string) => { try { return decodeURIComponent(path) } catch { return undefined } }
/** What the booking page asks for while somebody picks a day, the free times and what this person booked there, and the picture a chat shows beside its link. Gives back the venue. */
export const asksOf = (path: string) => /^\/venues\/([^/]+)\/(times|mine|preview-(en|ar)\.png)$/.exec(path)?.[1]
/** The map and the pages of other venues, real ones among them, are not part of it. */
export const maySee = (path: string, own: string) => asksOf(path) === own || (!/^\/b\//.test(path) || path.split('/')[2] === own) && !/^\/($|(venues|for-venues|duels|public|teams|ranks|cups|m|u|feedback|join|me\/profile|manage\/(new|assistants|settings\/people))(\/|$))/.test(path)
export const mayTry = (path: string) => MAY.test(path)

/** Practice venues whose week is over go, with their bookings and the account. The site calls this before it opens, so one that can't go is written in the log and stops neither the others nor the start. */
export async function closeTries(db: Db) {
  for (const { id } of await db.all<{ id: number }>(`select id from venues where demo_until <= now()`)) await db.tx(async (q) => {
    const who = `try:${id}`, booked = `select b.id from bookings b join courts c on c.id=b.court_id where c.venue_id=$1`
    // Games keep their booking and their venue from being deleted, so they go first, whoever made them.
    await q.all(`delete from match_changes where venue_id=$1 or booking_id in (${booked})`, [id])
    await q.all(`delete from matches where venue_id=$1 or booking_id in (${booked}) or open_hour_id in (select o.id from open_hours o join courts c on c.id=o.court_id where c.venue_id=$1) or host_id in (select id from users where phone=$2)`, [id, who])
    await q.all(`delete from history where venue_id=$1`, [id])
    await q.all(`delete from venues where id=$1 and is_sample and demo_until <= now()`, [id])
    await q.all(`delete from users where phone=$1`, [who])
  }).catch((e) => console.error(`Practice venue ${id} could not be deleted.`, e))
}
