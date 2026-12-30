/** Counting the cash is one question: how much is in the drawer now. What should be there is worked out from the last count and the cash since then. */
import { major } from '../core/base.ts'
import type { Count } from '../core/customers.ts'
import type { Venue } from '../core/venues.ts'
import { unit } from './prices.tsx'
import * as C from './ui.tsx'

type At = { x: C.Ctx; v: Venue; /** Where the answers go. */ to: string }
const Sum = ({ x, v, name, label, value }: { x: C.Ctx; v: Venue; name: string; label: string; value?: string }) => <label class="cq-q"><span>{label}</span><span class="cq-sum"><input name={name} inputmode="decimal" autocomplete="off" value={value} required /><span class="soft">{unit(x, v.currency).name}</span></span></label>

export const CashCount = ({ x, v, to, till }: At & { till: { taken: number; float: number; /** Counted before, so there is something to compare with. */ known: boolean } }) => <form class="cq" method="post" action={to}><input type="hidden" name="seen" value={String(till.taken)} />
  <Sum x={x} v={v} name="counted" label={x.t('cq_ask')} /><p class="soft num">{till.known || till.taken > 0 ? x.t(till.known ? 'cq_should' : 'cq_least', { p: C.money(x.lang, till.taken + till.float, v.currency) }) : x.t('cq_first')}</p>
  <button class="btn full">{x.t('cc_save')}</button></form>

/** When cash is missing, the usual reason is one press away. What is missing already stands in the field. */
export const TookOut = ({ x, v, to, k }: At & { k: Pick<Count, 'id' | 'difference' | 'out_minor'> }) => k.difference >= 0 ? null : <details class="cq-took"><summary>{x.t('cq_took')}</summary>
  <form class="cq f-more" method="post" action={to}><input type="hidden" name="took" value={String(k.id)} /><Sum x={x} v={v} name="out" label={x.t('cq_took_p')} value={major(k.out_minor - k.difference, v.currency)} />
    <label><span>{x.t('cq_took_for')} <span class="soft">({x.t('optional')})</span></span><input name="note" maxlength={200} dir="auto" autocomplete="off" /></label><button class="btn full">{x.t('save')}</button></form></details>

/** How the count at the front desk came out, in plain words. */
export const Counted = ({ x, v, to, k }: At & { k: Pick<Count, 'id' | 'at' | 'counted_minor' | 'difference' | 'out_minor' | 'first'> }) => {
  const { t } = x, cash = (n: number) => C.money(x.lang, n, v.currency), said = resultOf(k)
  return <div class="cq" role="status"><p class={`cq-is num ${k.difference === 0 ? 'ok' : k.difference < 0 ? 'bad' : 'wait'}`}>{t(said, { p: cash(Math.abs(k.difference)) })}</p>
    <p class="num">{k.difference === 0 ? t('dk_counted', { p: cash(k.counted_minor), w: C.fmtTime(k.at, x.lang, v.tz) }) : t('cq_sum', { p: cash(k.counted_minor), q: cash(k.counted_minor - k.difference) })}{k.out_minor > 0 && <> {t('cq_was', { p: cash(k.out_minor) })}.</>}</p>
    <TookOut x={x} v={v} to={to} k={k} /><C.Post to={to} label={t('cq_again')} fields={{ undo: k.id }} cls="quiet full" /></div>
}
export const resultOf = (k: { difference: number; first: boolean; out_minor?: number }) => k.difference === 0 ? k.first && !k.out_minor ? 'cq_set' : 'cq_ok' : k.difference < 0 ? 'cq_short' : 'cq_over'
