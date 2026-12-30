/** A form that asks one thing after the other and says at the end what will happen, at which venue. public/guide.js turns the steps; without it they stand one under the other. */
import type { Child } from 'hono/jsx'
import type { Venue } from '../core/venues.ts'
import * as C from './ui.tsx'

export interface Step { /** What public/guide.js calls it to say its answer back. */ k: string; title: string; text?: string; body?: Child }
/** How a setting stands at one venue: each field as it is sent, and in words. */
export interface Now { v: Venue; now?: Record<string, string | number | boolean>; says: string }
/** What a field is called and how its answer is written. */
export type Fields = Record<string, { l: string; unit?: 'minute' | 'hour' | 'percent'; none?: string }>
const WORDS = ['gd_instead', 'gd_same', 'gd_none', 'gd_all', 'closed', 'hr_24', 'gd_price', 'gd_price2', 'gd_two', 'gd_change', 'gd_tax_eg', 'gd_from', 'p_free']

export const Guide = ({ x, to, steps, save, cur, children, id, at, free }: { /** Asks before a price of 0 is saved. */ free?: boolean; /** The step it opens on, when the ones before have an answer already. */ at?: number; x: C.Ctx; to: string; steps: Step[]; /** What the last button says. */ save: string; /** The currency of its prices. */ cur?: string; /** Fields that are sent along. */ children?: Child; id: string }) => {
  const { t } = x
  return <form class="f guide" method="post" action={to} data-guide={id} data-at={at} data-free={free ? C.freeAsk(x) : undefined} data-cur={cur} data-words={JSON.stringify(Object.fromEntries(WORDS.map((k) => [k, t(k, { a: '{a}', b: '{b}', c: '{c}', n: '{n}' })])))}>{children}
    <ol class="gway" aria-label={t('gd_steps')}>{steps.map((s, i) => <li><button type="button" data-goto={i + 1}><i>{i + 1}</i><span>{s.title}</span></button></li>)}</ol>
    {steps.map((s, i) => <section class="gstep" data-n={i + 1} data-k={s.k}><h4 tabindex={-1}><i>{i + 1}</i>{s.title}</h4>{s.text && <p class="soft">{s.text}</p>}{s.body}</section>)}
    {free && <C.FreeOk x={x} />}<div class="gnav"><button type="button" class="btn quiet" data-goto="back">{t('back')}</button><button type="button" class="btn" data-goto="next">{t('gd_next')}</button><button class="btn" data-save>{save}</button></div></form>
}
/** The last step: which venues it is for, and what changes at each of them. A single venue has nothing to tick. */
export const Effects = ({ x, list, fields = {} }: { x: C.Ctx; list: Now[]; fields?: Fields }) => <>{list.length > 1 && <input type="hidden" name="pick" value="1" />}<ul class="geff" data-fields={JSON.stringify(fields)}>{list.map(({ v, now, says }) => { const text = <><b>{C.venueName(x, v)}</b><small data-effect={JSON.stringify(now ?? {})} data-was={says}>{x.t('gd_now', { s: says })}</small></>
  return <li>{list.length > 1 ? <label><input type="checkbox" name="venue" value={v.slug} checked /><span>{text}</span></label> : <div>{text}</div>}</li> })}</ul></>
/** What was answered so far, each with a way back to its step. */
export const Sum = () => <dl class="gsum" data-gsum hidden></dl>
