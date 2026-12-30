// The day as one glowing line under the island. A bright block as long as the game sits on it: drag it, press the line, or use the keys, and the courts above answer.
// Several courts can be booked in one go, any of the next 30 days can be chosen, and a game is 1 to 4 hours long.
import { alike, roofPic } from '/venue-kit.js'
const HOUR = 60, SNAP = 30, LENGTHS = [60, 90, 120, 150, 180, 210, 240], DAY = 1440, MOST = 4
const SHORT = Object.fromEntries(LENGTHS.map((l) => [l, `${Math.floor(l / 60)}${l % 60 ? '½' : ''}`]))
const T = {
  en: { alter: (t) => `Change to ${t}`, same: 'Choose another time or court', keep: 'Keep it', now: 'You have', altered: 'Your booking is changed', less: 'Taken off by the venue', change: 'Change your booking', count: (n) => (n > 1 ? `Your booking has ${n} courts. Press one of them to leave it out first.` : ''), pickN: (n) => `Choose ${n} courts`, roof: 'Indoor or outdoor', to: 'to', day: 'today', night: 'tonight, after midnight', late: (d) => `${d}, after midnight`, today: 'Today', other: 'Another day', details: 'Your details', cart: 'Your booking', total: 'Total', edit: 'Change', choose: 'Choose a court', longer: '30 minutes longer', shorter: '30 minutes shorter', box: { 60: '60 min', 90: '90 min' }, end: (l, t) => `${l} is the longest from ${t}.`, top: (l) => `Longest: ${l}`, off: 'Discounted', moved: (t) => `Moved to ${t}, when they are all free`, fitted: (l) => `Only ${l} is free at that time`, never: (c) => `${c} is not free together with the others that day`, others: 'Choose another day', pick: 'Choose the day', shut: 'Close', back: 'Month before', next: 'Next month', lost: 'No connection. Try again.', book: (t) => `Book ${t}`, bookN: (n) => (t) => `Book ${n} courts, ${t}`, len: Object.fromEntries(LENGTHS.map((l) => [l, `${SHORT[l]} ${l > 60 ? 'hours' : 'hour'}`])), how: 'How long', before: 'Earlier', after: 'Later', when: 'When you play', taken: 'Not free', none: (d) => (d ? `Nothing free on ${d}` : 'Nothing free today'), was: 'instead of', free: (c, t) => `${c} is free at ${t}`, has: (c, l) => `${c} has ${l}`, no: (l) => `${l} is not free here that day`,
    full: (t, c, n) => (n ? `${c} is taken at ${t}, free at ${n}.` : `${c} is taken at ${t}.`), take: (c, t) => `Take ${c} at ${t}`, yours: (t) => `${t} is yours.`, tell: (t) => (t ? `Tell me if ${t} frees up` : 'Tell me if it frees up'), fullday: 'Is your time taken?', listed: 'Waiting list', place: 'See or leave the list',
    only: (c) => `Only ${c}`, wait: 'One moment', tomap: 'Back to the map', see: 'See your booking', all: 'All details', following: (when) => `Other booking: ${when}`, sent: 'Booking request sent', cancelled: 'Your booking is cancelled', more: 'Book another court', gone: 'That time was just taken', priced: 'The price has just changed. This is the new one.', swap: (c, o) => `${c} takes the place of ${o}`, apart: (c, o) => `Only ${c} now: it is not free together with ${o}`, part: (c) => `part of ${c}`, most: `Up to ${MOST} courts at once`, courts: (n) => `${n} courts` },
  ar: { alter: (t) => `غيّر إلى ${t}`, same: 'اختر وقتاً أو ملعباً آخر', keep: 'أبقه كما هو', now: 'حجزك', altered: 'تم تغيير حجزك', less: 'خصم من النادي', change: 'غيّر حجزك', count: (n) => (n > 1 ? `في حجزك ${n} ملاعب. اضغط على أحدها لإزالته أولاً.` : ''), pickN: (n) => `اختر ${n} ملاعب`, roof: 'داخلي أو خارجي', to: 'إلى', day: 'اليوم', night: 'الليلة بعد منتصف الليل', late: (d) => `${d}، بعد منتصف الليل`, today: 'اليوم', other: 'يوم آخر', details: 'بياناتك', cart: 'حجزك', total: 'المجموع', edit: 'غيّر', choose: 'اختر ملعباً', longer: 'أطول بنصف ساعة', shorter: 'أقصر بنصف ساعة', box: { 60: '60 دقيقة', 90: '90 دقيقة' }, end: (l, t) => `أطول مدة من ${t} هي ${l}.`, top: (l) => `أطول مدة: ${l}`, off: 'سعر مخفّض', moved: (t) => `نُقل إلى ${t}، حين تكون كلها متاحة`, fitted: (l) => `المتاح في ذلك الوقت ${l} فقط`, never: (c) => `${c} غير متاح مع الملاعب الأخرى في هذا اليوم`, others: 'اختر يوماً آخر', pick: 'اختر اليوم', shut: 'إغلاق', back: 'الشهر السابق', next: 'الشهر التالي', lost: 'لا يوجد اتصال. حاول مرة أخرى.', book: (t) => `احجز ${t}`, bookN: (n) => (t) => `احجز ${n === 2 ? 'ملعبين' : `${n} ملاعب`}، ${t}`, len: { 60: 'ساعة', 90: 'ساعة ونصف', 120: 'ساعتان', 150: 'ساعتان ونصف', 180: '3 ساعات', 210: '3 ساعات ونصف', 240: '4 ساعات' }, of: { 60: 'ساعة', 90: 'ساعة ونصف', 120: 'ساعتين', 150: 'ساعتين ونصف', 180: '3 ساعات', 210: '3 ساعات ونصف', 240: '4 ساعات' }, how: 'مدة اللعب', before: 'وقت أبكر', after: 'وقت لاحق', when: 'وقت اللعب', taken: 'غير متاح', none: (d) => (d ? `لا أوقات متاحة ${d}` : 'لا أوقات متاحة اليوم'), was: 'بدلاً من', free: (c, t) => `${c} متاح الساعة ${t}`, has: (c, l) => `${c} متاح لمدة ${l}`, no: (l) => `لا يتوفر حجز لمدة ${l} هنا في هذا اليوم`,
    full: (t, c, n) => (n ? `${c} محجوز الساعة ${t} ومتاح الساعة ${n}.` : `${c} محجوز الساعة ${t}.`), take: (c, t) => `اختر ${c} الساعة ${t}`, yours: (t) => `${t} محجوز لك.`, tell: (t) => (t ? `أخبرني إذا توفّرت الساعة ${t}` : 'أخبرني إذا توفّر'), fullday: 'هل وقتك محجوز؟', listed: 'قائمة الانتظار', place: 'شاهد القائمة أو غادرها',
    only: (c) => `${c} فقط`, wait: 'لحظة من فضلك', tomap: 'رجوع إلى الخريطة', see: 'عرض حجزك', all: 'كل التفاصيل', following: (when) => `حجزك الآخر: ${when}`, sent: 'تم إرسال طلب الحجز', cancelled: 'أُلغي حجزك', more: 'احجز ملعباً آخر', gone: 'هذا الوقت حُجز للتو', priced: 'تغيّر السعر للتو. هذا هو السعر الجديد.', swap: (c, o) => `${c} بدلاً من ${o}`, apart: (c, o) => `${c} فقط الآن: غير متاح في الوقت نفسه مع ${o}`, part: (c) => `جزء من ${c}`, most: `حتى ${MOST} ملاعب معاً`, courts: (n) => `${n} ملاعب` },
}
/** Today in the venue's city: its date, how many days ahead can be booked, and the minute it is now, so the line does not begin with hours that are over. */
const today = () => { try { return JSON.parse(document.getElementById('venues-data').textContent).today ?? {} } catch { return {} } }
const plus = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10)
/** The free times of one day: for each court its hours, and for each length what starts when at which price. */
const read = (courts) => new Map(courts.map((c) => [c.id, { ...c, times: Object.fromEntries(Object.entries(c.times).map(([l, list]) => [l, list.map(([min, minor, usual]) => ({ min, minor, usual }))])) }]))
/** What this tab remembers of a venue: the choice. A page somebody comes back to shows it again. */
const memory = (key) => ({
  get() { try { const k = JSON.parse(sessionStorage.getItem(key)); return k && Date.now() < k.until ? k : undefined } catch { return undefined } },
  set(k) { try { k ? sessionStorage.setItem(key, JSON.stringify(k)) : sessionStorage.removeItem(key) } catch { /* A browser that keeps nothing starts anew. */ } },
})
/** The choice for an hour, by the venue. */
export const choice = (id) => memory(`choice:${id}`)
const near = (list, min) => list.reduce((a, b) => (Math.abs(b.min - min) < Math.abs(a.min - min) ? b : a), list[0])
const drawing = (cls, box, ...shapes) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', box); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); for (const d of shapes) { const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', d); s.append(p) } return s }
const sun = () => drawing('dl-sky dl-sun', '0 0 24 24', 'M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10z', 'M12 1.500v2.500M12 20v2.500M1.500 12h2.500M20 12h2.500M4.600 4.600l1.800 1.800M17.600 17.600l1.800 1.800M4.600 19.400l1.800-1.800M17.600 6.400l1.800-1.800')
const moon = () => drawing('dl-sky dl-moon', '0 0 24 24', 'M20.500 14.500A9 9 0 0 1 9.500 3.500a9 9 0 1 0 11 11z')

/** No side panel: the island has the whole width, and only the bottom belongs to the day. At night on a computer the tip of the rock may hang into it; the professional panel is solid, so there it stays above. */
const aside = matchMedia('(min-width: 560px) and (max-width: 1000px) and (max-height: 500px)')
export const room = (wide, host) => (wide ? { side: 0, low: host.offsetHeight - (host.closest('.pro') ? -10 : host.classList.contains('dl-sure') ? 30 : 46), top: 62 } 
  // On a phone that lies on its side the panel stands beside the courts, until the last step takes the whole width.
  : aside.matches && !host.classList.contains('dl-sure') ? { side: host.offsetWidth, low: 8, top: 50 }
  : { side: 0, low: host.offsetHeight + (document.querySelector('.cbar p') ? 56 : 12), top: 58 })

export default (host, kit, v) => {
  const { make, icon, ar } = kit, W = T[ar ? 'ar' : 'en'], all = v.courts2, button = (cls, text) => { const b = make('button', cls, text); b.type = 'button'; return b }
  const lang = ar ? 'ar-u-nu-latn' : 'en-US', fmt = (o, l = lang) => { const f = new Intl.DateTimeFormat(l, { ...o, timeZone: 'UTC' }); return (d) => f.format(typeof d === 'number' ? new Date(d * 6e4) : new Date(d)) }
  const clock = fmt({ hour: 'numeric', minute: '2-digit', hour12: true }), hour = fmt({ hour: 'numeric', hour12: true }), dayName = fmt({ weekday: 'short', day: 'numeric', month: 'short' }, ar ? lang : 'en-GB')
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: v.currency }).resolvedOptions().maximumFractionDigits ?? 2
  const cash = (minor) => new Intl.NumberFormat(lang, { style: 'currency', currency: v.currency, minimumFractionDigits: minor % 10 ** digits ? Math.min(2, digits) : 0, maximumFractionDigits: digits }).format(minor / 10 ** digits)
  /** A booking that is being changed here: what it is, how many courts it has, and what the venue has taken off its price. */
  const chg = kit.change, room4 = chg?.n ?? MOST, less1 = chg?.less ?? 0, owed = (minor) => Math.max(0, minor - less1), whole = (s) => (less1 ? { ...s, minor: owed(s.minor), usual: s.usual ?? s.minor } : s)
  const priced = (s) => ({ price: cash(s.minor), was: s.usual ? cash(s.usual) : undefined })

  // ---- The day ----
  const now = today(), days = new Map([[now.date, read(all)]])
  let date = now.date, plan = days.get(date), from, to, span
  const part = (min) => `${((min - from) / span) * 100}%`
  const stretch = () => { const list = [...plan.values()], first = Math.min(...list.map((c) => c.open)), late = date === now.date ? Math.floor((now.min ?? 0) / HOUR) * HOUR : first; to = Math.max(...list.flatMap((c) => [c.close, ...Object.entries(c.times).map(([l, t]) => (t.length ? t.at(-1).min + Number(l) : 0))])); from = Math.max(Math.min(first, to - 4 * HOUR), Math.min(late > first && late < to ? late : first, to - 4 * HOUR)); span = to - from }
  stretch()

  // ---- The courts, all for the same time. The page chooses the first one itself (`own` is false until somebody presses), and all can be unselected (`none`). ----
  let mine = [], known = new Map(), own = false, none = false
  const tied = (c, list = mine) => list.some((k) => k !== c && (c.ties.includes(k.id) || k.ties.includes(c.id)))
  /** Free times of one court, and of all chosen ones together at the price of all. */
  const free = (c, l) => plan.get(c.id)?.times[l] ?? [], slot = (c, min, l) => alike(free(c, l), min), any = (c) => LENGTHS.some((l) => free(c, l).length)
  const both = (l) => {
    if (mine.length === 1) return free(mine[0], l)
    if (!known.has(l)) known.set(l, free(mine[0], l).flatMap((s) => { const each = mine.map((c) => slot(c, s.min, l)); return each.every(Boolean) ? [{ min: s.min, minor: each.reduce((n, e) => n + e.minor, 0), usual: each.some((e) => e.usual) ? each.reduce((n, e) => n + (e.usual ?? e.minor), 0) : undefined }] : [] }))
    return known.get(l)
  }
  /** "7:00 to 8:30 PM": the first half of the day is left out when both are the same. */
  const words = (s) => { const [a, b] = [s.min, s.min + used].map((m) => clock(m).split(/\s+/)); return `${a.at(-1) === b.at(-1) ? a.slice(0, -1).join(' ') : a.join(' ')} ${W.to} ${b.join(' ')}` }
  const address = (s) => `/b/${v.id}?${new URLSearchParams({ sport: mine[0].sport, court: mine[0].id, ...(mine.length > 1 ? { also: mine.slice(1).map((c) => c.id).join(',') } : {}), date, ...(s ? { start: s.min, minutes: used } : {}), ...(kit.from ? { from: kit.from } : {}), ...(chg ? { change: chg.id } : {}) })}`

  // ---- What is on the screen ----
  const top = make('div', 'dl-top2'), who = make('p', 'dl-who'), name = make('b'), when = make('span', 'dl-when'), other = button('btn quiet dl-day2'), empty = make('p', 'dl-none'), cost = make('p', 'dl-cost'), note = make('p', 'dl-note'), hint = make('span'), offer = button('dl-offer'), list0 = button('dl-offer dl-list', W.tell()), yours = make('a', 'dl-mine')
  // Where a venue has courts with a roof and courts in the open, one press changes from one to the other.
  const COVERS = ['indoor', 'outdoor'], roofed = (k, sport) => all.filter((c) => c.cover === k && (!sport || c.sport === sport)), kinds = COVERS.every((k) => roofed(k).length) ? make('span', 'covers') : undefined
  if (kinds) { kinds.setAttribute('role', 'group'); kinds.setAttribute('aria-label', W.roof); for (const k of COVERS) { const b = button('', roofed(k)[0].roof); b.dataset.k = k; b.prepend(roofPic(k)); b.addEventListener('click', () => under(k)); kinds.append(b) } }
  const back = button('dl-step dl-prev'), on = button('dl-step dl-next'), track = make('div', 'dl-track'), line = make('div', 'dl-line'), hours = make('div', 'dl-hours num'), block = make('div', 'dl-block'), grip = make('i', 'dl-grip'), pill = make('div', 'dl-pill'), less = button('', '−'), plus30 = button('', '+'), size = make('b', 'num'), time = make('b', 'num dl-time'), home = button('btn quiet dl-today', W.today), which = make('span', 'dl-which'), go = kit.link('btn go', '', '#', 'book'), say = make('span'), told = make('p', 'dl-told')
  if (kit.pro && v.logo) { const i = new Image(); i.src = v.logo; i.alt = ''; top.append(i) }
  const about = document.getElementById('about'), title2 = make('h2', '', about?.popover ? undefined : v.name); if (about?.popover) { const b = button('dl-about', v.name); b.setAttribute('popovertarget', 'about'); b.append(icon('down')); title2.append(b) }
  const called = make('div', 'dl-name'); called.append(title2, kit.pages(v)); top.append(called, kit.way(v, 'dl-way2')); other.append(icon('book'), make('span', 'dl-other', W.other), which, icon('down')); other.setAttribute('aria-haspopup', 'dialog'); home.setAttribute('aria-label', `${W.today}: ${dayName(now.date)}`); who.append(name, ' ', when, ' ', time, home, other); if (kinds) who.append(kinds); note.append(hint, offer, list0); note.setAttribute('role', 'status'); told.setAttribute('role', 'status')
  for (const [b, t, i] of [[back, W.before, 'back'], [on, W.after, 'next']]) { b.append(icon(i)); b.setAttribute('aria-label', t) }
  block.tabIndex = 0; for (const [k, t] of [['role', 'slider'], ['aria-label', W.when], ['aria-orientation', 'horizontal']]) block.setAttribute(k, t)
  // How long the game takes is written on the block itself. A game of an hour is narrow, so the words stand on a wider head that belongs to it.
  less.setAttribute('aria-label', W.shorter); plus30.setAttribute('aria-label', W.longer); pill.setAttribute('role', 'group'); pill.setAttribute('aria-label', W.how); pill.append(less, size, plus30)
  block.append(grip); hours.setAttribute('aria-hidden', 'true'); track.append(make('i', 'dl-glow'), line, hours, block, pill)
  go.append(say); host.append(top, who, empty, cost, back, track, on, go, note, told, yours)

  yours.hidden = true

  // ---- What this tab remembers ----
  const choices = chg ? { get() {}, set() {} } : choice(v.id)
  const keep = () => { if (own || picked) choices.set(none ? undefined : { court: mine[0].id, also: mine.slice(1).map((c) => String(c.id)), date, start: at?.min ?? wish, minutes: want, /** Whether somebody pressed the court, and the time. */ hand: { own, timed }, until: Date.now() + 36e5 }) }
  /** Everything this person has booked, the soonest first, and which of them the line is about. */
  let own1 = [], first1 = 0
  /** Whoever came from the map to change a booking goes back to the map, and never to a page on the way. */
  const byMap = chg && (() => { try { const u = new URL(document.referrer); return u.origin !== location.origin ? '' : u.pathname === '/venues' ? 'back' : u.pathname === location.pathname && u.searchParams.has('change') ? 'again' : '' } catch { return '' } })()
  /** The server knows what this person booked here, so the line is gone when the booking is. */
  const showBooked = async () => { if (chg) { yours.hidden = false; yours.href = chg.to; yours.replaceChildren(icon('book'), make('span', '', `${W.now}: ${chg.says}`), make('b', '', W.keep)); return } try { const r = await fetch(`/venues/${v.id}/mine`), b = r.ok ? await r.json() : {}; if (!host.contains(yours)) return; const was = yours.hidden; yours.hidden = !b.to; own1 = b.list ?? []; first1 = b.i ?? 0; if (b.to) { yours.href = b.to; yours.replaceChildren(icon('book'), make('span', '', b.says), make('b', '', W.see)) } if (own1.length && track.isConnected && last.hidden) { seen = undefined; show() } if (was !== yours.hidden) kit.resize() } catch { /* The line stays as it is. */ } }
  /** The venue stopped taking bookings while this page was open. Its own page says so, and how to reach it. */
  const off = () => location.assign(`/b/${v.id}`)
  /** The times of one day. A court that was taken away in the meantime is not there any more, and then the venue's page says so. */
  const times = (list) => { const m = read(list), lost = all.find((c) => !m.has(c.id)); if (!lost) return m; choices.set(); location.assign(`/b/${v.id}?${new URLSearchParams(mine.includes(lost) || mine.some((c) => !m.has(c.id)) ? { court: (mine.find((c) => !m.has(c.id)) ?? lost).id } : {})}`) }

  // ---- What is chosen ----
  /** `wish` is the start somebody asked for, `want` the length. The block stands at the nearest time that is really free. */
  let wish, want = 60, used = 60, at, seen, word = '', picked = false, /** Somebody chose the time, not only the day. */ timed = false
  const put = () => { used = [...LENGTHS].sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).find((l) => both(l).length) ?? want; at = near(both(used), wish) }
  const start = (c, min) => clock(slot(c, min, used)?.min ?? min)
  /** What helps when the chosen court cannot do it: another court of the same sport, or one court instead of several. */
  const instead = () => {
    if (mine.length > 1) return at ? undefined : { c: mine[0], min: wish, text: W.only(mine[0].name) }
    const court = mine[0], rest = all.filter((c) => c !== court && c.sport === court.sport).sort((a, b) => (b.cover === court.cover) - (a.cover === court.cover))
    if (!at) { const c = [...rest, ...all].find((k) => k !== court && any(k)), s = c && LENGTHS.map((l) => near(free(c, l), wish)).find(Boolean); return s && { c, min: s.min, text: W.free(c.name, clock(s.min)) } }
    if (used !== want) { const c = rest.find((k) => free(k, want).length); return c && { c, min: wish, text: W.has(c.name, (W.of ?? W.len)[want]) } }
    if (at.min !== wish) for (const c of rest) if (slot(c, wish, want)) return { c, min: wish, text: W.take(c.name, start(c, wish)) }
  }
  /** Whether the time that is taken is their own booking. */
  const theirs = (min) => { const from = Date.parse(date) / 6e4 + min; return own1.some((k) => k.id === v.id && k.courts.some((id) => String(id) === String(mine[0].id)) && k.from < from + want && from < k.from + k.long) }
  /** The start that was wanted, when it lies in the opening hours and is taken. Only for one court, because a place on the list is for one court. */
  const lost = () => { if (none || mine.length !== 1) return; const c = plan.get(mine[0].id), min = Math.round(wish / SNAP) * SNAP; return min >= c.open && min + want <= c.close && !(date === now.date && min <= (now.min ?? 0)) && !slot(mine[0], min, want) ? min : undefined }
  /** The same when somebody chose that time: then the page also offers what helps. */
  const missed = () => (timed ? lost() : undefined)
  /** Another court has another time. It is said why: the time that stood there is taken on this court. */
  const why = (c) => { const min = lost(); return min === undefined ? W.free(c.name, clock(at.min)) : timed ? '' : W.full(clock(min), c.name, clock(at.min)) }
  /** Where a press on the line leads. A game that covers the pressed time counts, so the end of a free hour is no taken time. Where only a shorter game fits, the game gets shorter and the page says so. */
  function aimAt(min) {
    const over = (l) => alike(both(l), min) ?? both(l).findLast((s) => s.min <= min && min < s.min + l), s = over(want)
    if (s) { wish = s.min; return }
    const l = LENGTHS.filter((l) => l < want).toReversed().find(over); wish = min
    if (l) { want = l; wish = over(l).min; word = W.fitted(W.len[l]) }
  }
  /** The lengths a game can have from this start. */
  const fits = () => (at ? LENGTHS.filter((l) => alike(both(l), at.min)) : [])
  /** The longest game is reached: it says so once, like a hit in a game, and is gone again. A page that opens with that length stays quiet. */
  let reached
  function boom() { track.querySelector('.dl-boom')?.remove(); const el = make('b', 'dl-boom', W.top(W.box[used] ?? W.len[used])); el.addEventListener('animationend', () => el.remove()); track.append(el); told.textContent = el.textContent }
  /** Half an hour more or less lands on the block like a hit in a game: the number jumps up, and the block gives way a little. */
  let side = 1
  function hit(text, more) {
    side = -side; for (const old of [...track.querySelectorAll('.dl-hit')].slice(0, -2)) old.remove()
    const el = make('b', `dl-hit num${more ? '' : ' dl-lose'}`, text); el.dir = 'ltr'; el.style.setProperty('--to', `${side * 26}px`); el.setAttribute('aria-hidden', 'true'); el.addEventListener('animationend', () => el.remove()); track.append(el)
    for (const k of [pill, size, cost]) { k.classList.remove('dl-bump'); void k.offsetWidth; k.classList.add('dl-bump') }
  }
  const sky = () => { if (picked) kit.sky(Math.round((Date.parse(date) - Date.parse(now.date)) / 864e5), at?.min ?? wish) }
  function show(aloud) {
    put(); if (drawn !== used && line.childElementCount) day(); if (!hold?.moved) sky()
    const key = [mine.map((c) => c.id), date, at?.min, used, want, wish, none, word].join(); if (key === seen) return; seen = key; keep()
    const s = none ? undefined : at, t = s && words(s), swap = none ? undefined : instead(), here = date === now.date, called = here ? '' : dayName(date), several = mine.length > 1
    const still = chg && s && mine.length === chg.n && mine.every((c) => c.id === chg.court || chg.also.includes(c.id)) && date === chg.date && s.min === chg.start && used === chg.minutes, few = chg && s && mine.length < chg.n
    host.classList.toggle('dl-empty', !s); time.textContent = s ? t : ''; size.textContent = W.box[used] ?? W.len[used]; home.hidden = here; empty.textContent = s || none ? '' : W.none(called); const both2 = !!kinds && !none && mine.length === 1 && COVERS.every((k) => roofed(k, mine[0].sport).length); if (kinds) { kinds.style.setProperty('--court', mine[0].color); kinds.style.visibility = both2 ? '' : 'hidden'; for (const b of kinds.children) b.setAttribute('aria-pressed', mine.every((c) => c.cover === b.dataset.k)) }
    name.textContent = none ? W.choose : mine.length === 1 ? [mine[0].name, mine[0].side, !both2 && mine[0].roof].filter(Boolean).join(ar ? '، ' : ', ') : mine.map((c) => c.mark).join(' + '); when.textContent = s && s.min >= DAY ? (here ? W.night : W.late(called)) : here ? W.day : called
    which.textContent = none || !s ? called || W.today : when.textContent; other.setAttribute('aria-label', `${W.other}: ${which.textContent}`)
    cost.replaceChildren(); if (s) { cost.append(kit.price(priced(whole(s)))); if (s.usual) cost.append(make('span', 'dl-less', W.off)) } cost.classList.toggle('dl-hot', !!s?.usual)
    const can = s ? fits() : [], i2 = can.indexOf(used), long = (W.of ?? W.len)[want]
    less.disabled = i2 < 1; plus30.disabled = i2 < 0 || (i2 === can.length - 1 && used !== LENGTHS.at(-1)); plus30.setAttribute('aria-disabled', used === LENGTHS.at(-1))
    if (s && used === LENGTHS.at(-1)) { if (reached === false) boom(); reached = true } else reached = false
    const gone = missed(), own2 = !chg && gone !== undefined && theirs(gone), shutDay = none || !mine.length || plan.get(mine[0].id).close <= plan.get(mine[0].id).open; list0.hidden = (!!s && !!swap) || !!chg || own2 || none || several || shutDay || (s && gone === undefined); list0.textContent = W.tell(gone !== undefined && clock(gone))
    hint.textContent = word || (gone !== undefined && gone !== s?.min ? (own2 ? W.yours(clock(gone)) : W.full(clock(gone), mine[0].name, s && clock(s.min))) : !s ? (list0.hidden ? '' : W.fullday) : used !== want ? W.no(long) : used === LENGTHS.at(-1) ? '' : plus30.disabled && s ? W.end(W.len[used], clock(at.min)) : ''); note.hidden = !hint.textContent && !swap && list0.hidden; hint.classList.toggle('dl-word', !!word || (gone !== undefined && !own2) || (!!s && used !== want)); offer.hidden = !swap; offer.textContent = swap?.text ?? ''; offer.classList.toggle('dl-way', !!s && gone !== undefined && !own2); offer.onclick = swap && (() => { picked = timed = true; wish = swap.min; block.focus({ preventScroll: true, focusVisible: false }); choose([swap.c]) })
    go.classList.toggle('dl-wait2', none || !!still || !!few); go.setAttribute('aria-disabled', none || !!still || !!few); say.textContent = still ? W.same : few ? W.pickN(chg.n) : s ? (chg ? W.alter : mine.length > 1 ? W.bookN(mine.length) : W.book)(t) : none ? W.choose : W.others; go.href = address(s)
    const list = both(used), i = list.indexOf(s); back.disabled = i < 1; on.disabled = i < 0 || i === list.length - 1; block.hidden = pill.hidden = !s
    if (s) {
      track.style.setProperty('--at', part(s.min)); track.style.setProperty('--long', `${(used / span) * 100}%`); host.dataset.sky = s.min >= 1140 || s.min < 330 ? 'night' : s.min >= 960 ? 'dusk' : 'sun'
      const p = priced(s), spoken = [mine.map((c) => c.name).join(' + '), when.textContent, t, W.len[used], p.price + (p.was ? ` ${W.was} ${p.was}` : '')].join(ar ? '، ' : ', ')
      for (const [k, n] of [['valuemin', list[0].min], ['valuemax', list.at(-1).min], ['valuenow', s.min], ['valuetext', spoken]]) block.setAttribute(`aria-${k}`, n)
      if (aloud) told.textContent = spoken
    }
    // Drawing the island is the heavy part, so under a moving finger it happens a few times a second at most.
    if (hold?.moved) later ??= setTimeout(island, pace); else island()
  }
  let later, /** On a slow phone the island takes longer to draw, so it is drawn less often. */ pace = 130
  /** The island: a court is lit when it is free for this very game. When the chosen one has nothing, the others say when they are free. */
  function island() {
    clearTimeout(later); later = undefined; if (!host.contains(track)) return; const t0 = performance.now(); sky()
    const same = (c) => (at ? slot(c, at.min, used) : LENGTHS.map((l) => near(free(c, l), wish)).find(Boolean))
    const big = (c) => mine.find((k) => { for (let o = c.on; o; o = all.find((a) => a.id === o)?.on) if (o === k.id) return true })
    kit.says((c) => { const k = same(c), on = big(c); return on ? { text: W.part(on.name) } : k ? { text: at ? cash(k.minor) : clock(k.min) } : { text: W.taken, dark: true } })
    // In the last step, and once it is booked, only the chosen courts are lit.
    if (!last.hidden) kit.light((c) => mine.includes(c) || !!big(c))
    else kit.light((c) => { const k = same(c); return k ? (k.usual ? Math.max(1, Math.round(100 * (1 - k.minor / k.usual))) : true) : false })
    pace = Math.max(130, 8 * (performance.now() - t0))
  }
  /** Other courts than before: the line and the island follow. */
  function choose(list) { mine = all.filter((c) => list.includes(c)); none = false; known = new Map(); seen = undefined; day(); show(true); kit.raise(list) }
  /** An indoor or an outdoor court of the same sport, in place of the one that is chosen. With several courts chosen by hand there is no such switch, or it would take some of them away. It is the one that is free at the chosen time, or else the one with the nearest free time. */
  function under(k) {
    if (mine.length > 1 || mine[0].cover === k) return
    const list = roofed(k, mine[0].sport), was = at?.min, off = (c) => { const s = near(free(c, want), wish); return s ? Math.abs(s.min - wish) : Infinity }, c = list.reduce((a, b) => (off(b) < off(a) ? b : a))
    own = true; mine = [c]; known = new Map(); put(); word = at && at.min !== was ? W.free(c.name, clock(at.min)) : ''; choose([c])
  }
  /** A press on a court selects it, and another one takes it away again. Only the court the page had chosen by itself makes room for the first other one. */
  function press(c) {
    // While the form is open a press on the courts leads back to them. What was chosen stays.
    if (!last.hidden) { if (host.classList.contains('dl-done')) { close(() => { own = true; again(''); choose([c]) }) } else undo.click(); return }
    word = ''; const first = !own, was = at?.min; own = true
    const only = (text) => { mine = [c]; none = false; known = new Map(); put(); word = !at ? '' : text ?? (at.min !== was ? why(c) : ''); choose([c]) }
    if (none || (first && !mine.includes(c))) return only()
    // A booking of one court always has one.
    if (chg && room4 === 1 && mine.includes(c)) return
    if (mine.includes(c)) { if (mine.length > 1) return choose(mine.filter((k) => k !== c)); none = true; seen = undefined; day(); show(); return kit.raise([]) }
    const before = mine, alone = before.length === 1, start = at?.min
    // Courts on the same ground cannot be booked together, so this one takes their place: the whole pitch for its two halves.
    const out = before.filter((k) => tied(c, [k])), rest = before.filter((k) => !out.includes(k))
    if (alone && room4 === 1) return only()
    if (rest.length >= room4) { word = chg ? W.count(chg.n) : W.most; return show() }
    if (!alone || !out.length) {
      mine = [...rest, c]; known = new Map(); put()
      if (at) { if (out.length) word = W.swap(c.name, out.map((k) => k.name).join(' + ')); if (at.min !== start) { word = W.moved(clock(at.min)); wish = at.min } return choose(mine) }
      mine = before; known = new Map()
    }
    // They cannot be played together. With one court the new one takes its place and the page says so, with several nothing changes.
    if (alone) return only(out.length ? W.swap(c.name, before[0].name) : W.apart(c.name, before[0].name))
    word = W.never(c.name); show()
  }

  // ---- Another day: a calendar, one month at a time. The week begins as it does in the venue's country. ----
  const sheet = make('div', 'dl-days'), shut = button('dl-shut'), prev = button('dl-turn dl-older'), next = button('dl-turn dl-newer'), cells = make('div', 'dl-cells'), end31 = plus(now.date, now.days ?? 30); sheet.hidden = true
  for (const [b, i, t] of [[shut, 'close', W.shut], [prev, 'back', W.back], [next, 'next', W.next]]) { b.append(icon(i)); b.setAttribute('aria-label', t) }
  sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', W.pick); sheet.append(prev, cells, next, shut); host.append(sheet)
  const day3 = fmt({ weekday: 'short' }), week = (d) => day3(d).replace(/^ال/, ''), title = fmt({ month: 'long', year: 'numeric' }), full = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, ar ? lang : 'en-GB')
  const ahead = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7), low = now.date?.slice(0, 7), high = end31.slice(0, 7)
  let page = low
  function month(m) {
    const box = make('div', 'dl-month'), head = make('b', '', title(`${m}-01`)), grid = make('div', 'dl-grid'), first = `${m}-01`, skip = (new Date(first).getUTCDay() - (now.week ?? 0) + 7) % 7
    for (let i = 0; i < 7; i++) { const s = make('small', '', week(plus(first, i - skip))); s.setAttribute('aria-hidden', 'true'); grid.append(s) }
    for (let d = first; d.startsWith(m); d = plus(d, 1)) {
      const b = button('num', String(Number(d.slice(8)))), day = d; b.dataset.d = d; b.disabled = d < now.date || d > end31; b.setAttribute('aria-label', full(d)); b.setAttribute('aria-pressed', d === date); if (d === now.date) b.setAttribute('aria-current', 'date')
      if (d === first) b.style.gridColumnStart = skip + 1; b.addEventListener('click', () => turn(day, b)); grid.append(b)
    }
    box.append(head, grid); return box
  }
  function months() { cells.replaceChildren(month(page)); prev.disabled = page <= low; next.disabled = page >= high; document.body.style.setProperty('--sheet', `${sheet.offsetHeight}px`) }
  const cell = (d) => cells.querySelector(`[data-d="${d}"]:enabled`), leaf = (n) => { page = ahead(page, n); months() }
  const open = (yes) => { sheet.hidden = !yes; if (yes) { page = date.slice(0, 7) < low ? low : date.slice(0, 7); months() } (yes ? cell(date) : at ? other : go)?.focus({ preventScroll: true, focusVisible: false }) }
  prev.addEventListener('click', () => { leaf(-1); if (prev.disabled) next.focus({ focusVisible: false }) }); next.addEventListener('click', () => { leaf(1); if (next.disabled) prev.focus({ focusVisible: false }) })
  async function turn(d, b) {
    if (!days.has(d)) {
      b.classList.add('dl-wait')
      try { const r = await fetch(`/venues/${v.id}/times?date=${d}${chg ? `&change=${chg.id}` : ''}`); if (r.status === 404) return off(); if (!r.ok) throw r; const list = times((await r.json()).courts); if (!list) return; days.set(d, list) } catch { word = W.lost } finally { b.classList.remove('dl-wait') }
    }
    // Somebody may have closed the days, or left the island, while they were on their way.
    if (sheet.hidden || !host.contains(sheet)) return
    if (days.has(d)) onDay(d)
    seen = undefined; open(false); show(true)
  }
  /** Late in the evening the page opens on one of the last hours. Another day begins at the hour most people play, unless somebody chose the time themselves. */
  const EVENING = 19 * HOUR; let first
  function onDay(d) { first ??= wish; if (!timed) wish = d === now.date ? first : EVENING; date = d; plan = days.get(d); known = new Map(); word = ''; picked = true; stretch(); day() }
  home.addEventListener('click', () => { onDay(now.date); seen = undefined; show(true); other.focus({ preventScroll: true, focusVisible: false }) })
  other.addEventListener('click', () => open(true)); shut.addEventListener('click', () => open(false))
  go.addEventListener('click', (e) => { if (go.getAttribute('aria-disabled') === 'true') e.preventDefault(); else if (!at) { e.preventDefault(); open(true) } else if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); sure() } })
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); return open(false) }
    const n = { ArrowRight: ar ? -1 : 1, ArrowLeft: ar ? 1 : -1, ArrowDown: 7, ArrowUp: -7 }[e.key], from = document.activeElement?.dataset.d, d = n && from && plus(from, n)
    if (!d) return; e.preventDefault(); if (d < now.date || d > end31) return
    if (!cell(d)) leaf(n > 0 ? 1 : -1)
    cell(d)?.focus()
  })

  /** One step along the times that are free, over everything that is taken. */
  const step = (n, aloud) => { word = ''; picked = timed = true; const list = both(used), s = list[Math.max(0, Math.min(list.length - 1, list.indexOf(at) + n))]; if (s) { wish = s.min; show(aloud) } }

  // ---- The last step: who books. The form is the one of the booking page, so its rules, codes and prices are the same everywhere. ----
  const last = make('div', 'dl-form'), undo = button('dl-undo', W.edit); last.hidden = true; host.append(last)
  /** What is being booked, as a shop shows a basket: each court with its price, the day and time, and the total. */
  let asked = new Map()
  /** The price the form asks for. The times on the line can be older than it. */
  const costs = (c, s) => asked.get(c.id) ?? s.minor
  function basket(done, shop) {
    /** Everything together: the courts, and what is added to them. */
    const all1 = (more) => owed(mine.reduce((n, c) => n + costs(c, slot(c, at.min, used)), 0)) + (chg?.items ?? 0) + more
    const box = make('section', 'dl-cart'), head = make('h3', '', W.cart), each = mine.map((c) => { const row = make('p'), mark = make('i'), s = slot(c, at.min, used); mark.style.background = c.color; row.append(mark, make('span', '', c.name), kit.price(costs(c, s) === s.minor ? priced(s) : { price: cash(costs(c, s)) })); return row }), sum = make('p', 'dl-sum')
    if (!done) head.append(undo); sum.append(make('span', '', W.total), kit.price({ price: cash(all1(Number(shop?.dataset.sum ?? 0))) }))
    if (less1) { const row = make('p'); row.append(make('i'), make('span', '', W.less), kit.price({ price: `−${cash(less1)}` })); each.push(row) }
    if (chg?.items) { const row = make('p'); row.append(make('i', 'dl-no'), make('span', '', chg.items_l), kit.price({ price: cash(chg.items) })); each.push(row) }
    shop?.addEventListener('shop', (e) => sum.lastChild.replaceWith(kit.price({ price: cash(all1(e.detail)) })))
    box.append(head, make('p', 'dl-day', `${when.textContent.replace(/^./, (l) => l.toUpperCase())}${ar ? '، ' : ', '}${words(at)}`), ...each, ...(shop ? [shop] : []), sum); return box
  }
  /** What somebody waits for, where the basket stands for a booking. */
  function queue(line, start, done) { const box = make('section', 'dl-cart dl-queue'), head = make('h3', '', W.listed); if (!done) head.append(undo); box.append(head, line, ...(start ? [start] : [])); return box }
  /** The form is a step of its own in the browser's history, so Back leads to the courts with everything still chosen. */
  let after; const typed = new Map()
  const close = (then) => { if (history.state?.form) { after = then; history.back() } else then() }
  const spell = () => [name.textContent, when.textContent, words(at)].join(ar ? '، ' : ', ')
  const lines = () => { stage(false); seen = undefined; show() }
  function pop() {
    const inForm = !!history.state?.form
    if (after && !inForm) { const f = after; after = undefined; f(); return true }
    if (!last.hidden && !inForm) { host.classList.contains('dl-done') ? again('') : lines(); return true }
    if (last.hidden && inForm) { if (at && !none) sure(); return true }
    return false
  }
  const parse = (html) => new DOMParser().parseFromString(html, 'text/html'), leaveNow = () => !host.contains(last) || last.hidden
  function stage(on, done) { host.classList.toggle('dl-sure', on); host.classList.toggle('dl-done', !!done); host.classList.remove('dl-tall'); last.hidden = !on; if (!on) { for (const i of last.querySelectorAll(':is(.bk-who, .bk-note) input')) typed.set(i.name, i.value); last.replaceChildren() } else island(); kit.resize() }
  /** On a phone the last step can leave too little room for the courts. Then they wait behind it. */
  function fit(el) { last.replaceChildren(el); last.scrollTop = 0; host.classList.remove('dl-tall'); const done = host.classList.contains('dl-done'), whole = host.parentElement.clientHeight, rest = whole - host.offsetHeight; host.classList.toggle('dl-tall', done ? rest < 180 : host.offsetHeight > whole * .6 || rest < 200); kit.resize() }
  /** Shows the form of a page that came back. Without one the time is gone, so the line comes back with the newest times. */
  function fillForm(doc) {
    if (doc.querySelector('[data-off]')) return off()
    const form = document.importNode(doc.querySelector('form[action="/book"], form[data-wait], form[data-change]') ?? make('i'), true), refused = doc.querySelector('.flash.err')?.textContent
    document.body.dataset.account = doc.body.dataset.account ?? ''
    if (form.localName !== 'form') return again(refused ?? W.gone)
    asked = new Map(mine.flatMap((c) => { const f = form.elements[`seen${c.id}`]; return f ? [[c.id, Number(f.value)]] : [] }))
    const moved = at && mine.some((c) => costs(c, slot(c, at.min, used)) !== slot(c, at.min, used).minor), wrong = refused ?? (moved ? W.priced : undefined); if (moved) renew()
    const line = form.querySelector('.wl-what'), start = form.querySelector('.wl-time')
    form.querySelector('.bk-sum')?.remove(); form.className = 'f'
    const you = make('section', 'dl-you'), pay = make('div', 'dl-pay'), fine = make('div', 'dl-fine'); you.append(make('h3', '', chg ? W.change : W.details))
    if (wrong) { const p = make('p', 'dl-wrong', wrong); p.setAttribute('role', 'alert'); you.append(p) }
    you.append(...form.querySelectorAll(':scope > :is(.bk-code, .bk-me, .bk-who, .bk-pack, .bk-off, .bk-split, .bk-note, .bk-was, .note)')); pay.append(form.querySelector(':scope > .btn.go')); fine.append(...form.querySelectorAll(':scope > :is(.bk-rules, p.soft)')); const shop = form.querySelector(':scope > .bk-shop'); shop?.querySelector('.shoptot')?.remove(); form.append(line ? queue(line, start) : basket(false, shop), you, pay, fine)
    for (const i of form.querySelectorAll(':is(.bk-who, .bk-note) input')) if (!i.value && typed.get(i.name)) i.value = typed.get(i.name)
    fit(form); (form.querySelector('[autofocus]') ?? [...form.querySelectorAll('.bk-who input')].find((i) => !i.value) ?? form.querySelector('.btn.go'))?.focus({ preventScroll: true, focusVisible: false })
  }
  /** Gets the day once more, because somebody booked. The old times stay when that fails, and booking checks them again. */
  async function renew() { const d = date; try { const r = await fetch(`/venues/${v.id}/times?date=${d}${chg ? `&change=${chg.id}` : ''}`, { headers: { 'x-live': '1' } }); if (r.status === 404) return off(); if (r.ok) { const list = times((await r.json()).courts); if (!list) return; days.set(d, list); if (date === d) plan = days.get(d); known = new Map() } } catch { /* The old times stay. */ } }
  async function again(text) {
    if (history.state?.form) history.replaceState({ ...history.state, form: undefined }, '')
    const back = () => { word = text; seen = undefined; day(); show() }
    stage(false); showBooked(); back(); await renew(); if (last.hidden) back()
  }
  /** The same last step, for a place on the waiting list. */
  const waitlist = () => sure(`/b/${v.id}/wait?${new URLSearchParams({ court: mine[0].id, date, minutes: want, start: missed() ?? wish })}`)
  list0.addEventListener('click', waitlist)
  async function sure(from = `${address(at)}&form=1`) {
    if (!history.state?.form) history.pushState({ ...history.state, form: from.includes('/wait?') ? 'wait' : 'book' }, '')
    stage(true); last.replaceChildren(make('p', 'dl-wait', W.wait))
    try { const r = await fetch(from); if (!leaveNow()) fillForm(parse(await r.text())) } catch { if (!leaveNow()) close(() => { word = W.lost; lines() }) }
  }
  // ---- A booking that stands: one block that says so, with everything that can be done with it. It opens here, so nobody has to leave the map for it. ----
  const another = () => { const b = button('btn quiet', byMap ? W.tomap : W.more); b.addEventListener('click', () => (byMap ? location.assign('/venues') : chg ? location.assign(`/b/${v.id}`) : again(''))); return b }
  function block1(title, lines1, acts, end = [], all1) {
    const box = make('section', 'dl-yes'), row = make('div', 'dl-acts'); title.prepend(icon(title.classList.contains('dl-asked') ? 'clock' : 'check')); row.append(...acts); if (all1) { const top1 = make('div', 'dl-first1'); top1.append(title, all1); box.append(top1) } else box.append(title); box.append(...lines1, row, ...end); box.setAttribute('role', 'status'); title.tabIndex = -1
    fit(box); title.focus({ preventScroll: true, focusVisible: false })
  }
  /** The way to their other booking, for whoever has more than one. It says its day and time: "Next booking 1/2" told nobody what it was. */
  function following(to) {
    const n = own1.length, i = (own1.findIndex((k) => new URL(k.to, location).pathname === new URL(to, location).pathname) + 1) % n; if (n < 2 || chg) return
    const b = button('btn quiet other', W.following(own1[i].when)); b.addEventListener('click', () => visit(own1[i])); return b
  }
  /** Drawn from the page of the booking, so what it says and what it allows is the same in both places. */
  function ticket(doc, to, says) {
    const head = doc.querySelector('main h1'), take = (what, cls) => [...doc.querySelectorAll(what)].map((n) => { const el = document.importNode(n, true); if (cls) el.className = cls; for (const k of el.querySelectorAll('.js')) k.hidden = false; return el })
    const time1 = make('p', 'dl-day'), what = make('p', 'dl-what'), pays = !!doc.querySelector('.pl-all'), on1 = !coming && !pays && following(to)
    time1.append(...take('.tk-when > *')); what.append(...take('.tk > p:not(.tk-when) > span:not(.soft)'), ...take('.tk-price > b')); 
    block1(make('h3', head.matches('.tk-wait') ? 'dl-asked' : head.matches('.tk-gone') ? 'dl-gone' : '', says || head.textContent), [...take('[data-until]', 'dl-until'), time1, what, ...take('main .shopbox'), ...take('main .wide > .note'), ...take('.flash.err', 'dl-wrong'), ...take('main .pl-all')], [...(pays ? [] : take('[data-friends]', 'btn go')), ...take('[data-change]', 'btn quiet'), ...take('main details.sure'), ...(pays ? [] : [...(on1 ? [on1] : []), another()])], take('.bk-rules'), kit.link('dl-all', W.all, to))
    const shown1 = last.firstChild; if (!on1 && !pays) coming?.then(() => {
      // Never while a question is open in the block: its answers would move away from under the finger. It comes when the question is closed.
      const add = () => { if (last.firstChild !== shown1 || shown1.querySelector('details[open]')) return; shown1.removeEventListener('toggle', add, true); const late = following(to); if (late) { shown1.querySelector('.dl-acts').lastChild.before(late); kit.resize() } }
      shown1.addEventListener('toggle', add, true); add()
    })
    // While the venue has not answered, the block asks again now and then.
    if (head.matches('.tk-wait')) setTimeout(async () => { const box = last.firstChild; if (!box?.matches('.dl-yes') || box.querySelector('details[open], :popover-open') || box.contains(document.activeElement?.closest('form')) || document.hidden) return; try { const r = await fetch(to), next = parse(await r.text()), pool = (d) => d.querySelector('.pl-all')?.dataset.pool; if (last.firstChild !== box) return; next.querySelector('main h1.tk-ok') || next.querySelector('main h1.tk-gone') || pool(next) !== pool(doc) ? ticket(next, r.url) : pays && ticket(doc, to) } catch { /* It asks no more. */ } }, 30_000)
  }
  /** Shows one of this person's bookings: here when it is at this venue, or else wherever the map flies to. */
  async function visit(k) {
    const list = k.id === v.id ? k.courts.map((id) => all.find((c) => c.id === id)) : []
    if (!list.length || !list.every(Boolean)) { if (host.dispatchEvent(new CustomEvent('booking', { bubbles: true, cancelable: true, detail: k }))) location.assign(k.to); return }
    if (last.hidden) sheet.hidden = true; mine = list; none = false; known = new Map(); stage(true, true); last.replaceChildren(make('p', 'dl-wait', W.wait)); kit.raise(mine)
    try { const r = await fetch(k.to), doc = parse(await r.text()); if (leaveNow()) return; !doc.querySelector('.tk') ? location.assign(k.to) : doc.querySelector('main h1.tk-gone') ? again('') : ticket(doc, k.to) } catch { if (!leaveNow()) again(W.lost) }
  }
  yours.addEventListener('click', (e) => { if (byMap && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); try { sessionStorage.setItem('kept', chg.to) } catch { /* Then the map opens as it is. */ } return byMap === 'back' ? history.back() : location.assign('/venues') } const k = own1[first1]; if (!k || chg || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); visit(k) })
  /** All their bookings, before one is shown: the block says how many there are. */
  let coming
  function whole1() {
    const list = coming = fetch('/mine/next', { signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((k) => { if (coming === list) { own1 = k.list ?? []; coming = undefined } })
    // A booking that stands is said at once, also when the list is slow or never comes. "Next booking" then follows by itself.
    return Promise.race([list, new Promise((done) => setTimeout(done, 1500))])
  }
  async function giveUp(form, body) {
    try {
      const r = await fetch(form.getAttribute('action'), { method: 'POST', body }), doc = parse(await r.text()); if (leaveNow()) return
      const wrong = doc.querySelector('.flash.err')?.textContent, head = doc.querySelector('main h1'); if (!r.redirected || wrong) throw new Error(wrong ?? '')
      choices.set()
      // The booking that was being changed is gone, so there is nothing left to change: back to where it began.
      if (chg && !head.matches('.tk-ok, .tk-wait')) { sessionStorage.setItem('toast', JSON.stringify([W.cancelled, false, true])); return location.assign(byMap ? '/venues' : `/b/${v.id}`) }
      renew(); await whole1(); if (leaveNow()) return; head.matches('.tk-ok, .tk-wait') ? ticket(doc, r.url) : again(W.cancelled)
    } catch (e) { delete form.dataset.busy; form.classList.remove('dl-busy'); last.querySelector('.dl-wrong')?.remove(); const p = make('p', 'dl-wrong', e instanceof TypeError || !e.message ? W.lost : e.message); p.setAttribute('role', 'alert'); form.closest('.dl-yes').querySelector('.dl-acts').before(p) }
  }
  undo.addEventListener('click', () => close(() => { lines(); go.focus({ preventScroll: true, focusVisible: false }) }))
  last.addEventListener('submit', async (e) => {
    e.preventDefault(); e.stopPropagation(); const form = e.target, by = e.submitter, body = new URLSearchParams(new FormData(form)); if (by?.name) body.set(by.name, by.value)
    if (form.dataset.busy) return; form.dataset.busy = 1; form.classList.add('dl-busy')
    if (form.getAttribute('action').endsWith('/cancel')) return giveUp(form, body)
    try {
      const list = 'wait' in form.dataset, r = await fetch(form.getAttribute('action'), { method: 'POST', body }), doc = parse(await r.text()); if (leaveNow()) return
      // Only the page of a booking, or of a place on the list, means that it worked. Any other page is a venue that closed in the meantime.
      if (!r.redirected || !/^\/(r|w|pay|bookings)\//.test(new URL(r.url).pathname)) return fillForm(doc)
      // Booked. The courts on the island are taken from now on, and the page of the booking is one press away.
      if (!list) choices.set()
      if (chg) Object.assign(chg, { court: mine[0].id, also: mine.slice(1).map((c) => c.id), date, start: at.min, minutes: used, says: spell() })
      history.replaceState({ ...history.state, form: undefined }, '')
      if (list) { const when = form.querySelector('.wl-time'); stage(true, true); return block1(make('h3', '', doc.querySelector('main h1')?.textContent ?? W.sent), [form.querySelector('.wl-what'), make('p', 'num', when.querySelector('select')?.selectedOptions[0].textContent ?? when.textContent)], [kit.link('btn go', W.place, r.url, 'clock'), another()]) }
      renew(); await whole1(); if (leaveNow()) return; stage(true, true); ticket(doc, r.url, chg && W.altered)
    } catch { delete form.dataset.busy; form.classList.remove('dl-busy'); if (!form.querySelector('.dl-wrong')) form.prepend(make('p', 'dl-wrong', W.lost)) }
  })
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !last.hidden) { e.stopPropagation(); host.classList.contains('dl-done') ? again('') : undo.click() } })

  // ---- The line ----
  let drawn
  function day() {
    drawn = used; const spots = new Map(), room = new Set(both(used).flatMap((s) => Array.from({ length: used / SNAP }, (_, i) => s.min + i * SNAP))); for (const l of LENGTHS) for (const s of both(l)) for (let m = s.min; m < s.min + l; m += SNAP) spots.set(m, spots.get(m) || (l === 60 && !!s.usual))
    const runs = []; for (const [m, hot] of [...spots].sort((a, b) => a[0] - b[0])) { const r = runs.at(-1), ok = room.has(m); if (r && r.to === m && r.hot === hot && r.ok === ok) r.to += SNAP; else runs.push({ from: m, to: m + SNAP, hot, ok }) }
    const w = track.clientWidth || 800
    line.replaceChildren(...runs.map((r) => {
      const el = make('i', `dl-run${r.hot ? ' dl-hot' : ''}${r.ok ? '' : ' dl-short'}`); el.style.insetInlineStart = part(r.from); el.style.inlineSize = `${((r.to - r.from) / span) * 100}%`
      return el
    }))
    const gap = [1, 2, 3, 4, 6].find((h) => (h * HOUR * w) / span >= 104) ?? 6, marks = []; for (let m = Math.ceil(from / (gap * HOUR)) * gap * HOUR; m <= to; m += gap * HOUR) marks.push(m)
    const closest = (min, lo, hi) => marks.filter((m) => m >= lo && m <= hi).sort((a, b) => Math.abs(a - min) - Math.abs(b - min))[0], noon = closest(780, 600, 960), dark = closest(1320, 1200, 1500)
    hours.replaceChildren(...marks.map((m) => { const x = ((m - from) / span) * w, el = make('span', x < 26 ? 'dl-first' : x > w - 26 ? 'dl-last' : '', hour(m)); el.style.insetInlineStart = part(m); if (m === noon) el.prepend(sun()); if (m === dark) el.prepend(moon()); return el }))
  }
  const watch = new ResizeObserver(() => { if (!host.contains(track)) watch.disconnect(); else if (mine.length) day() }); watch.observe(track)
  // More or fewer words under the line leave the courts another room.
  let height, grown; const grows = new ResizeObserver(() => { if (!host.contains(track)) return grows.disconnect(); if (height !== undefined && height !== host.offsetHeight) hold?.moved ? (grown = true) : kit.resize(); height = host.offsetHeight }); grows.observe(host)
  // Whoever comes back from their booking may have cancelled it.
  addEventListener('pageshow', async (e) => { if (e.persisted && host.contains(track)) { showBooked(); await renew(); if (last.hidden) { seen = undefined; day(); show() } } })

  // ---- Fingers, mouse and keys ----
  const timeAt = (e, r = track.getBoundingClientRect()) => { const k = (e.clientX - r.left) / r.width; return from + (ar ? 1 - k : k) * span }, half = (min, how = Math.round) => Math.max(from, Math.min(to - used, how(min / SNAP) * SNAP))
  let hold, frame = 0
  track.addEventListener('pointerdown', (e) => { if (!at || none || e.button || e.target.closest('button')) return; const t = timeAt(e), kind = block.contains(e.target) || pill.contains(e.target) ? 'move' : 'line'; hold = { kind, x: e.clientX, off: kind === 'line' ? used / 2 : t - at.min, moved: false, box: track.getBoundingClientRect(), pill: parseFloat(getComputedStyle(track).getPropertyValue('--pill')) }; track.setPointerCapture(e.pointerId) })
  track.addEventListener('pointermove', (e) => {
    if (!hold) return; if (!hold.moved && Math.abs(e.clientX - hold.x) < 4) return; if (!hold.moved) { hold.moved = true; word = ''; picked = timed = true; track.classList.add('dl-drag') }
    hold.t = timeAt(e, hold.box); frame ||= requestAnimationFrame(glide)
  })
  /** The block stays right under the finger, on any minute. The time it stands for is worked out once a frame, and written only when it is another one. */
  function glide() {
    cancelAnimationFrame(frame); frame = 0; if (!hold?.moved) return
    const min = Math.max(from, Math.min(to - used, hold.t - hold.off)); const near = half(min); if (near !== wish) { wish = near; show() } if (!at) return
    const w = hold.box.width, px = w / span, wide = Math.max(hold.pill, used * px), head = (m) => Math.max(0, Math.min(w - wide, (m - from + used / 2) * px - wide / 2)), way = ar ? -1 : 1
    block.style.translate = `${(min - at.min) * px * way}px`; pill.style.translate = `${(head(min) - head(at.min)) * way}px`
  }
  /** The finger has left: the block settles on its time, and the island catches up. */
  function drop() { const h = hold; if (h?.moved) glide(); hold = undefined; track.classList.remove('dl-drag'); block.style.translate = pill.style.translate = ''; if (h?.moved) island(); if (grown) { grown = false; kit.resize() } return h }
  // A press counts when the finger leaves without moving, so a swipe over the line still scrolls the page.
  track.addEventListener('pointerup', (e) => { const h = drop(); if (!h) return; if (h.kind === 'line' && !h.moved) { word = ''; picked = timed = true; aimAt(Math.max(from, Math.min(to - SNAP, Math.floor(timeAt(e) / SNAP) * SNAP))); show(true) } block.focus({ preventScroll: true, focusVisible: false }) })
  track.addEventListener('pointercancel', drop)
  block.addEventListener('keydown', (e) => { const n = { ArrowRight: ar ? -1 : 1, ArrowLeft: ar ? 1 : -1, ArrowUp: 1, ArrowDown: -1, PageUp: 4, PageDown: -4, Home: -99, End: 99 }[e.key]; if (!n || e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.shiftKey ? longer(Math.sign(n)) : step(n) })
  /** Half an hour more or less, from the same start. */
  const longer = (n) => { if (n > 0 && at && used === LENGTHS.at(-1)) return boom(); const l = fits()[fits().indexOf(used) + n]; if (l) { word = ''; wish = at.min; want = l; picked = timed = true; show(true); if (l !== LENGTHS.at(-1)) hit(`${n > 0 ? '+' : '−'}30`, n > 0) } }
  less.addEventListener('click', () => longer(-1)); plus30.addEventListener('click', () => longer(1))
  back.addEventListener('click', () => step(-1, true)); on.addEventListener('click', () => step(1, true))

  // ---- Somebody who does nothing for a while: the chosen court lights up three times, then the block shows that it moves. Twice at most, and never once they know. ----
  let idle, shown2 = 0
  async function coach() {
    if (!host.contains(track)) return document.removeEventListener('pointerdown', wake), document.removeEventListener('keydown', wake)
    if (document.hidden || !last.hidden || !sheet.hidden || hold || !at || none || document.querySelector(':popover-open:not(.cbar), .commenting')) return wake()
    if (await kit.glow() && !hold && at) { for (const k of [block, pill]) { k.classList.remove('dl-jig'); void k.offsetWidth; k.classList.add('dl-jig') } shown2++ }
    wake()
  }
  const wake = () => { clearTimeout(idle); if (shown2 < 2 && !picked && !matchMedia('(prefers-reduced-motion: reduce)').matches) idle = setTimeout(coach, shown2 ? 16000 : 8000) }
  document.addEventListener('pointerdown', wake); document.addEventListener('keydown', wake); wake()

  return {
    /** The island opens with this court, at its best time today. */
    start(c, ask = {}) {
      mine = [c]; for (const id of ask.also ?? []) { const k = all.find((k) => String(k.id) === id); if (k && !mine.includes(k) && !tied(k) && mine.length < MOST) mine.push(k) }
      if (ask.minutes && LENGTHS.includes(ask.minutes)) want = ask.minutes
      const s = c.slots.find((k) => k.was) ?? c.slots[0] ?? LENGTHS.flatMap((l) => free(c, l))[0]; wish = ask.start ?? s?.min ?? from; own = picked = timed = ask.start !== undefined && !ask.fresh; if (picked && ask.hand) ({ own, timed } = ask.hand); showBooked(); day(); show()
      // One of their bookings was pressed on the map.
      if (ask.booked) { const { booked } = ask; whole1().then(() => host.contains(track) && visit(booked)); return }
      // A link can name another day, such as the one in an offer.
      // The link we answer with on WhatsApp leads back to the form, once.
      const link = new URL(location.href), home = link.searchParams.has('last') && !ask.again; if (home) { link.searchParams.delete('last'); history.replaceState(history.state, '', link) }
      // When nothing is left of today on any court, the venue opens on tomorrow. "Today" is still one press away.
      const on = ask.date ?? (ask.start === undefined && !chg && !all.some(any) ? plus(now.date, 1) : undefined)
      if (on > now.date && on <= plus(now.date, now.days ?? 30)) { sheet.hidden = false; sheet.style.visibility = 'hidden'; turn(on, make('i')).then(() => { sheet.style.visibility = ''; reopen() }) } else reopen()
      // Somebody who comes back to the form finds the form again.
      function reopen() { if (home) { if (at?.min === ask.start && !none) sure(); return } if (!history.state?.form) return; if (ask.again && at && history.state.form === 'book') sure(); else history.replaceState({ ...history.state, form: undefined }, '') }
    },
    press, chosen: () => (none ? [] : mine),
    /** Back or forward in the browser. True when it was about the form. */
    pop,
  }
}
