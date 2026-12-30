/** The small bar on every page, for whoever may comment: comment on this page, and walk through the pages one by one. */
import { STEPS, type Tester } from '../core/testers.ts'
import type { T } from './i18n.ts'

const VENUE = 'sample-racket-club', V = `/manage/${VENUE}`
/** Huda's pages, in the order they would meet them. The words are cm_p_<key>. */
export const WALK = [
  ['home', '/manage/home'], ['bookings', V], ['regulars', `${V}?view=weekly`], ['cash', `${V}/cash`], ['customers', `${V}/customers`],
  ['prices', '/manage/prices'], ['money', '/manage/money'], ['setup', `${V}/setup`],
  ['public', `/b/${VENUE}`], ['history', '/manage/history'],
] as const

/** step is the page of the walk they are on, from 1, or 0 outside the walk. */
/** path is the page they are on: after a booking somebody may well be done, so there the way to the end shows on a phone too. */
export function CommentBar({ t, step, tester, path }: { t: T; step: number; tester?: Tester; path: string }) {
  const words = Object.fromEntries(['hint', 'about', 'ph', 'save', 'cancel', 'close', 'fail', 'fixed', 'reopen', 'delete', 'stop', 'start', 'whole', 'page', 'edit', 'saved', 'speak', 'speak_end', 'hear', 'wait', 'far', 'keys', 'no_mic', 'no_sound', 'no_dict', 'no_talk'].map((k) => [k, t(`cm_${k}`)]))
  const here = tester ? undefined : WALK[step - 1]
  const at = tester?.role === 'all' ? Math.max(1, tester.step) : 0, on = at > 0 && at < STEPS.length
  return <aside class="cbar" id="cbar" data-words={JSON.stringify(words)} aria-label={t('cm_title')}>
    {here && <p><b class="num">{t('cm_step', { n: step, all: WALK.length })}</b> <a href={`/walk/${step}`}>{t(`cm_p_${here[0]}`)}</a></p>}
    {tester && <p><b>{tester.name}</b> <a href="/test/tasks">{at ? t('tg_step', { n: at, all: STEPS.length }) : t('ts_list')}</a></p>}
    <div class="row">
      <button type="button" class="btn sm js" data-comment aria-pressed="false" hidden>{t('cm_start')}</button>
      <button type="button" class="btn quiet sm" data-page hidden>{t('cm_page')}</button>
      {here ? <>{step > 1 && <a class="btn quiet sm" href={`/walk/${step - 1}`}>{t('cm_back')}</a>}<a class="btn quiet sm" href={step < WALK.length ? `/walk/${step + 1}` : '/comments?end=1'}>{t(step < WALK.length ? 'cm_next' : 'cm_finish')}</a></>
        : tester ? <a class={/^\/(r|mine)(\/|$)/.test(path) ? 'btn quiet sm' : 'btn quiet sm ts-end'} href={on ? `/test/tasks?step=${at + 1}` : '/test/end'}>{t(on ? 'tg_next' : 'ts_done')}</a> : <a class="btn quiet sm wide-only" href="/comments">{t('cm_list')}</a>}
    </div>
  </aside>
}
