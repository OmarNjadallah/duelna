import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { hasKey, translator } from '../src/web/i18n.ts'
import { sayLink } from '../src/web/link.tsx'

const t = translator('ar'), plain = (s: string) => s.replaceAll('\u00a0', ' ')
const texts = readdirSync('src/web').filter((f) => /^i18n.*\.ts$/.test(f)).map((f) => readFileSync(`src/web/${f}`, 'utf8')).join('\n')

test('an Arabic number changes the word beside it', () => {
  assert.deepEqual([1, 2, 6, 24].map((n) => plain(t('cancel_rule', { n })).match(/حتى (.*) قبل/)![1]), ['ساعة واحدة', 'ساعتين', '6 ساعات', '24 ساعة'])
  assert.equal(plain(t('cancel_only', { n: 24 })), 'يمكنك الإلغاء من هنا حتى 24 ساعة قبل الموعد.')
  assert.equal(plain(t('s_hold_n', { n: 45 })), 'الرد حتى 45 دقيقة قبل الموعد'); assert.equal(plain(t('s_hold_n', { n: 10 })), 'الرد حتى 10 دقائق قبل الموعد')
  assert.equal(plain(t('streak_n', { n: 11 })), 'سلسلة 11 أسبوعاً'); assert.equal(plain(t('change_wait', { n: 12 })), 'بانتظار موافقة 12 لاعباً.')
})

test('full hundreds take the plain word, not the plural of 3 to 10', () => {
  const hours = (n: number) => plain(t('s_cancel_n', { n })).match(/حتى (.*) قبل/)![1], days = (n: number) => plain(t('st_days', { n }))
  assert.deepEqual([100, 102, 103, 111, 200].map(hours), ['100 ساعة', '102 ساعة', '103 ساعات', '111 ساعة', '200 ساعة'])
  assert.deepEqual([99, 100, 101, 105, 200].map(days), ['99 يوماً', '100 يوم', '101 يوم', '105 أيام', '200 يوم'])
})

test('every counted word in a text is known', () => {
  for (const [, of] of texts.matchAll(/\{\w+\|(\w+)\}/g)) assert.match(texts, new RegExp(`\\b${of}: \\['[^']+', '[^']+', '[^']+', '[^']+', '[^']+'\\]`), of)
})

test('a venue is told to give a refund back, not to collect it', () => {
  for (const k of ['cx_paid', 'cx_series', 'rg_stop_paid']) assert.match(t(k, { p: 'JOD 5', n: 1 }), /أعِد المبلغ إلى العميل أولاً/, k)
  assert.ok(t('cx_series').includes(`«${t('refund')}»`), 'it names the button as the button is named')
})

test('words that are correct Arabic but not the trade word stay out', () => {
  for (const w of ['المقبوضات', 'المحصّل', 'المدفوعات', 'نظام الفوترة', 'التعزيزات', 'دويلنا', 'المدراء', 'معرّف العميل', 'جهاز البطاقات', 'المركّب', 'أوقات العمل']) assert.ok(!texts.includes(w), w)
})

test('Finance speaks the words of accounting books', () => {
  const say = (k: string) => t(k, { p: 'JOD 5', m: 'ديسمبر' })
  for (const [k, w] of [['collected', 'الإيرادات'], ['mo_in_now', 'إيرادات'], ['money_out', 'المصروفات'], ['left_over', 'صافي التدفق النقدي'], ['outstanding', 'الذمم المدينة'], ['mo_owed', 'الذمم المدينة'], ['mo_refunded', 'المبالغ المستردة']] as const) assert.ok(say(k).includes(w), k)
  assert.ok(!texts.includes('صافي الربح'), 'the sum is cash received minus expenses paid, with sales tax in it, so it is no profit')
})

test('a customer is told what is left only after a part was paid', () => {
  const said = (paid_minor: number, what: 'pay' | 'details') => { const u = sayLink({ lang: 'ar', t } as never, 'http://x', { customer_name: 'Sami', customer_phone: '+962791234567', name_en: 'Club', name_ar: 'نادٍ', starts: new Date(), tz: 'Asia/Amman', court: 'Padel 1', currency: 'JOD', price_minor: 20_000, paid_minor, slug: 'club' } as never, what); return decodeURIComponent(String(u)) }
  for (const what of ['pay', 'details'] as const) { assert.match(said(0, what), /المبلغ المستحق: /); assert.doesNotMatch(said(0, what), /المتبقي/); assert.match(said(5_000, what), /المتبقي: /) }
})

test('front desk and calendar have both words', () => {
  assert.deepEqual([t('dk_due'), t('dk_rest'), t('unpaid', { p: 5 }), t('unpaid_left', { p: 5 })], ['للتحصيل', 'المتبقي', 'للتحصيل: 5', 'المتبقي: 5'])
})

test('every text a page asks for exists, so nobody reads the name of a text instead', () => {
  const missing = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/i18n/.test(f)).flatMap((f) =>
    [...readFileSync(`src/${f}`, 'utf8').matchAll(/(?<![\w$])t\((?:'(\w+)'[,)]|[^()'`]*\? '(\w+)' : '(\w+)'[,)])/g)].flatMap((m) => m.slice(1).filter((k) => k && !hasKey(k)).map((k) => `${f}: ${k}`)))
  assert.deepEqual(missing, [])
})
