/** All courts of a venue on one screen: how many of each sport, their hours and their prices. One press adds them and opens the venue for bookings. */
import type { Child } from 'hono/jsx'
import { AppError, SPORTS, hhmm, isSport, western } from '../core/base.ts'
import * as V from '../core/venues.ts'
import { CourtTag } from './court.tsx'
import { unit } from './prices.tsx'
import * as C from './ui.tsx'

/** The hours a venue starts with, and when its evening price begins. Each court can have its own later. */
const OPEN = 540, CLOSE = 1440, EVENING = 1020
/** Sports a new venue sees without asking for more. */
const USUAL = ['padel', 'soccer', 'tennis', 'basketball']
type Has = Pick<V.Venue, 'sports' | 'draft'>

/** What public sources count is only a start. A venue with one sport has at least one court of it. */
const counted = (sport: string, v?: Has) => v?.draft?.courts.find((c) => c.sport === sport)?.count ?? (v?.sports.filter(isSport).length === 1 && v.sports.includes(sport) ? 1 : 0)
export const QuickFields = ({ x, v, currency }: { x: C.Ctx; v?: Has; currency: string }) => {
  const { t } = x, own = SPORTS.filter((s) => v?.sports.includes(s)), first = own.length ? own : SPORTS.filter((s) => USUAL.includes(s)), rest = SPORTS.filter((s) => !first.includes(s)), cur = unit(x, currency).name, eve = C.fmtTime(new Date(EVENING * 60_000), x.lang, 'UTC')
  const Sport = ({ s }: { s: string }) => { const n = counted(s, v), name = C.sportName(t, s)
    return <div class="qk-s" data-quick-sport role="group" aria-label={name}><div class="row between"><CourtTag c={{ name, sport: s }} /><span class="step" data-num data-step="1" data-min="0" data-max={V.FIRST_COURTS} dir="ltr"><button type="button" class="js" hidden data-by="-1" aria-label={`${name}: ${t('nm_less')}`}>−</button><span class="cash"><input name={`n_${s}`} inputmode="numeric" autocomplete="off" value={n} aria-label={t('qk_count', { s: name })} /></span><button type="button" class="js" hidden data-by="1" aria-label={`${name}: ${t('nm_more')}`}>+</button></span></div>
      <div class="qk-two" data-quick-price><label>{t('qk_price', { c: cur })}<input name={`p_${s}`} inputmode="decimal" autocomplete="off" pattern="[0-9٠-٩]+([.٫][0-9٠-٩]+)?" /></label><label>{t('qk_evening', { t: eve })}<input name={`e_${s}`} inputmode="decimal" autocomplete="off" pattern="[0-9٠-٩]+([.٫][0-9٠-٩]+)?" placeholder={t('qk_same')} /></label></div></div> }
  return <><div class="qk" data-quick data-none={t('qk_none')}>{first.map((s) => <Sport s={s} />)}{rest.length > 0 && <details><summary>{t('sports_add')}</summary><div class="f-more">{rest.map((s) => <Sport s={s} />)}</div></details>}</div>
    <div class="qk-two"><label>{t('opens')}<input type="time" name="open" value={hhmm(OPEN)} required /></label><label>{t('closes')}<input type="time" name="close" value={hhmm(CLOSE)} required /></label></div></>
}
/** Taking bookings at once is what most came for, so it is the first button. */
export const QuickSave = ({ x }: { x: C.Ctx }) => <div class="stack"><C.FreeOk x={x} /><button class="btn go full" name="live" value="1">{x.t('qk_go')}</button><button class="btn quiet full" name="live" value="0">{x.t('qk_later')}</button></div>
export const Quick = ({ x, v, children }: { x: C.Ctx; v: V.Venue; children?: Child }) => <form class="f quick" method="post" action={`/manage/${v.slug}/first-courts`} data-free={C.freeAsk(x)}>{children}<QuickFields x={x} v={v} currency={v.currency} /><QuickSave x={x} /></form>

/** The answers of the form, or what is wrong with them, before anything is written. */
export function quickOf(x: Pick<C.Ctx, 't'>, f: Partial<Record<string, string>>, currency: string): V.First {
  const sorts = SPORTS.flatMap((sport) => { const n = Number(western(f[`n_${sport}`] ?? '').trim() || 0)
    if (!Number.isInteger(n) || n < 0 || n > V.FIRST_COURTS) throw new AppError('err_input')
    const evening = f[`e_${sport}`]?.trim()
    return n ? [{ sport, n, name: C.sportName(x.t, sport), price: f[`p_${sport}`] ?? '', peak_price: evening || undefined }] : [] })
  if (!sorts.length) throw new AppError('qk_none')
  C.noFree(f, currency, sorts.flatMap((s) => [s.price, s.peak_price]))
  return { sorts, open: f.open ?? '', close: f.close ?? '', peak_from: hhmm(EVENING) }
}
