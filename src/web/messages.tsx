/** The words of booking news on WhatsApp, where a venue chooses its number, and what the admin sees of it. */
import { AppError } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as M from '../core/messages.ts'
import { texts, type Template } from '../core/whatsapp.ts'
import { isChecked } from '../core/users.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import { LANGS, fmtDay, fmtTime, hasKey, isLang, money, translator, type Lang } from './i18n.ts'
import { ProofBox } from './proof.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

/** WhatsApp approves a text once. Whoever changes one counts this up, and the new texts are handed in at the next start. */
const VERSION = 1
/** Each text, and what its button opens. */
const TEXTS = {
  booked: 'mine', deposit: 'mine', no: 'again', late: 'again', off: 'again', off_call: undefined, own_off: 'again', moved: undefined, moved_own: 'mine', moved_up: 'mine', weekly_moved: undefined, weekly_off: undefined, remind: undefined,
  v_request: 'answer', v_booked: 'open', v_freed: 'open', v_changed: 'open', v_late: 'open',
} as const
type Text = keyof typeof TEXTS
const EXAMPLE: Record<string, Record<Lang, string>> = { n: { en: 'Sami', ar: 'سامي' }, v: { en: 'City Club', ar: 'نادي المدينة' }, w: { en: 'Monday 4 January 8:00 pm', ar: 'الاثنين 4 يناير 8:00 م' }, c: { en: 'Court 1', ar: 'ملعب 1' }, p: { en: 'JOD 25', ar: '25 د.أ' }, o: { en: 'JOD 20', ar: '20 د.أ' }, u: { en: '6:00 pm', ar: '6:00 م' } }
const HOLE = /\{(\w)\}/g
/** A text with its holes still open: each one is filled with its own name. */
const raw = (lang: Lang, text: Text) => translator(lang)(`wm_${text}`, Object.fromEntries(Object.keys(EXAMPLE).map((k) => [k, `{${k}}`])))
/** What changes in a text, in the order it is read in that language. */
const holes = (lang: Lang, text: Text) => [...raw(lang, text).matchAll(HOLE)].map((m) => m[1]!)
const NAME = (text: Text) => `booking_${text}_v${VERSION}`

export const templates = (base: string): Template[] => (Object.keys(TEXTS) as Text[]).flatMap((k) => LANGS.map((language) => {
  const t = translator(language), n = holes(language, k), b = TEXTS[k]
  return { name: NAME(k), language, body: n.reduce((s, h, i) => s.replace(`{${h}}`, `{{${i + 1}}}`), raw(language, k)), footer: t('wm_foot'), examples: n.map((h) => EXAMPLE[h]![language]), button: b && { text: t(`wm_b_${b}`), url: `${base}/{{1}}`, example: `${base}/${b === 'again' ? 'b/city-club' : b === 'mine' ? 'bookings/1' : 'manage/city-club/bookings/1'}` } }
}))

/** One line and not too long: WhatsApp refuses new lines in the middle of a text. */
const line = (s: string, max = 60) => { const k = s.replace(/\s+/g, ' ').trim(); return k.length > max ? `${k.slice(0, max - 1).trim()}…` : k }
/** Without the signs nobody sees, which would hide an address from the rules below. They go first. */
const visible = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').replace(/[\p{C}\p{DI}]/gu, '')
/** A dot between letters makes an address to press, so it only stays at the end of a word. */
const noDots = (s: string) => s.replace(/[。｡]/g, '.').replace(/\.+(?=\S)/g, ' ')
/** Anybody can type a name and somebody else's number, so a name carries no address, number or sentence into a message from us. */
export const safeName = (s: string) => {
  const words = visible(s).split(' ').filter((w) => !/[/:@\\]|\p{L}\.\p{L}{2,}|^\./u.test(w)), many = (words.join('').match(/\p{N}/gu)?.length ?? 0) > 3
  return line(noDots(words.filter((w) => !many || !/\p{N}/u.test(w)).join(' ').replace(/[^\p{L}\p{M}\p{N}\s'’.\-]/gu, '')), 30)
}
/** The name of a venue or a court, which its managers can change at any time: no address to press and no phone number. */
export const placeName = (s: string, max = 60) => line(noDots(visible(s).split(' ').filter((w) => !/:\/|\/\/|@|^www\./i.test(w)).join(' ').replace(/[+(]*\p{N}(?:[\s()./\-–]*\p{N}){6,}/gu, '')), max)

export const letters = (base: string): M.Write => (event, b, all, l, was) => {
  const lang: Lang = isLang(l) ? l : 'en', t = translator(lang), comma = lang === 'ar' ? '، ' : ', ', when = (d: Date) => `${fmtDay(d, lang, b.tz)} ${fmtTime(d, lang, b.tz)}`, left = all.reduce((n, k) => n + B.depositLeft(k), 0)
  const own = !!b.guest_token || !!b.user_id, k: Text = event === 'booked' && left > 0 ? 'deposit' : event === 'off' && !own ? 'off_call' : event === 'moved' && own && b.moved ? (was ? 'moved_up' : 'moved_own') : event, price = all.reduce((n, o) => n + o.price_minor, 0)
  const is: Record<string, string> = { n: (b.customer_name !== B.NO_NAME && safeName(b.customer_name)) || t('wm_guest'), v: placeName(lang === 'ar' && b.name_ar ? b.name_ar : b.name_en) || t('wm_place'), w: when(b.starts), c: line([...new Set(all.map((o) => placeName(o.court, 40) || t('wm_court')))].join(comma), 120) + (k !== 'moved_up' && (event === 'moved' || b.moved) ? `${comma}${money(lang, price, b.currency)}` : ''), p: money(lang, k === 'moved_up' ? price : left, b.currency), o: money(lang, was ?? 0, b.currency), u: b.expires_at ? when(b.expires_at) : '' }
  const link = TEXTS[k], path = !link ? undefined : link === 'again' ? `b/${b.slug}` : link === 'mine' ? (b.guest_token ? B.pageOf(b).slice(1) : `bookings/${b.id}`) : `manage/${b.slug}/bookings/${b.id}`
  return { template: NAME(k), lang, params: holes(lang, k).map((h) => is[h]!), path, body: [t(`wm_${k}`, is), link && `[${t(`wm_b_${link}`)}] ${base}/${path}`].filter(Boolean).join('\n') }
}

/** In the venue's settings: whether it hears its booking news on WhatsApp, and which manager gets it. */
export const News = ({ x, v, people, live }: { x: C.Ctx; v: V.Venue; /** Its managers. The first one gets them until another is chosen. */ people: { id: number; name: string }[]; live: boolean }) => { const { t } = x; return <form class="f" method="post" action={`/manage/${v.slug}/news`}>
  <label class="opt"><input class="sw" type="checkbox" role="switch" name="on" value="1" checked={v.wa_on} /><span><b>{t('wn_on')}</b></span></label>
  {people.length > 0 && <label>{t('wn_to')}<select name="to">{people.map((p, i) => <option value={p.id} selected={people.some((o) => o.id === v.wa_user) ? p.id === v.wa_user : !i}>{p.name}</option>)}</select><small class="soft">{t('wn_to_s')}</small></label>}
  {!live && <p class="soft">{t('wn_try')}</p>}<div class="row"><button class="btn">{t('save')}</button></div></form> }
export const newsNow = (x: C.Ctx, v: V.Venue) => x.t(v.wa_on ? 'wn_on' : 'wn_off')

export const nearLimit = async (db: Kit['db'], cfg: Kit['cfg']) => { const m = cfg.messages; if (!m?.live) return; const n = await M.used(db); return n >= m.month * 0.8 ? { n, m: m.month } : undefined }

export function registerMessages(app: App, { db, cfg, me, form, go, proofs }: Kit) {
  if (cfg.messages) app.post('/manage/:slug/news', async (c) => { const user = me(c), v = await V.getVenue(db, c.req.param('slug')), f = await form(c); await M.setNews(db, user, v, { on: f.on === '1', to: /^\d{1,15}$/.test(f.to ?? '') ? Number(f.to) : undefined }); return go(c, settingUrl(v.slug, 'news'), 'saved') })
  app.get('/admin/messages', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x
    if (!user.is_admin) throw new AppError('err_not_found', 404)
    const o = await M.overview(db, user), m = cfg.messages, near = await nearLimit(db, cfg), waiting = m?.live ? Object.entries(await texts(db)).filter(([, s]) => s !== 'APPROVED') : []
    const tone = (s: string) => (s === 'failed' ? 'no' : ['delivered', 'read'].includes(s) ? 'ok' : 'soft')
    return c.html(<C.Page x={x} title={t('mg_h')} admin="costs"><div class="stack"><h1>{t('mg_h')}</h1>{!m ? <p class="note">{t('mg_is_off')}</p> : !m.live && <p class="note">{t('mg_practice')}</p>}{near && <p class="note">{t('mg_near', near)}. {t('mg_near_s')}</p>}</div>
      <dl class="figures num three-up">{m?.live ? <><div><dt>{t('mg_month')}</dt><dd>{o.used}<small class="soft">{t('mg_of', { n: m.month })}</small></dd></div><div><dt>{t('mg_arrived')}</dt><dd>{o.arrived}</dd></div><div><dt>{t('mg_failed')}</dt><dd>{o.failed}</dd></div></> : <div><dt>{t('mg_tried')}</dt><dd>{o.practice}</dd></div>}</dl>
      {(cfg.whatsapp || proofs.practice) && <ProofBox x={x} state={await proofs.state()} live={!!cfg.whatsapp} only={!!cfg.whatsapp?.only} unproven={await V.unprovenManagers(db)} me={!await isChecked(db, user.id)} />}
      {waiting.length > 0 && <section class="panel stack"><h2>{t('mg_texts')}</h2><ul class="list">{waiting.map(([k, s]) => <li><span dir="ltr">{k}</span><span class="soft" dir="ltr">{s}</span></li>)}</ul></section>}
      {o.list.length ? <section class="panel"><ul class="list wms">{o.list.map((k) => <li><div><p class="soft">{t(`mg_${k.dest}`)}{x.comma}{C.venueName(x, k)}{k.phone && <>{x.comma}<bdi dir="ltr" class="num">{k.phone}</bdi></>}{x.comma}<span class="num">{C.fmtDay(k.at, x.lang, x.city.tz, t)} {C.fmtTime(k.at, x.lang, x.city.tz)}</span></p>{k.body && <p class="wmb" dir="auto">{k.body}</p>}</div><span class={tone(k.state)}>{t(`mg_s_${k.state}`)}{k.reason && ['dropped', 'failed'].includes(k.state) && <small dir="auto">{hasKey(`mg_r_${k.reason}`) ? t(`mg_r_${k.reason}`) : k.reason}</small>}</span></li>)}</ul></section> : <p class="soft">{t('mg_none')}</p>}</C.Page>)
  })
}
