/** The demo link, and the first message to a venue that never heard of us. English, then Arabic. */
import { BRAND } from '../brand.ts'

export const TRY_WORDS: Record<string, string[]> = {
  tr_title: [`Try ${BRAND}`, `جرّب ${BRAND}`], tr_h: ['Run a practice venue', 'أدر نادياً تجريبياً'],
  tr_s: ['You get a made-up club with three courts and bookings in it. Only you see it. Change anything you like: nothing is real, and there is nothing to install or sign up for.', 'تحصل على نادٍ غير حقيقي فيه ثلاثة ملاعب وحجوزات، ولا يراه أحد غيرك. غيّر ما تشاء: لا شيء حقيقي، ولا حاجة إلى تثبيت أو تسجيل.'],
  tr_go: ['Start', 'ابدأ'], tr_keep: ['It is deleted after {n} days. Please use made-up names and numbers.', 'يُحذف بعد {n|day}. استخدم أسماء وأرقاماً غير حقيقية.'],
  tr_admin: ['You are signed in as admin here. Open this link in another browser to see what a venue sees.', 'أنت مسجّل الدخول بصفة مدير هنا. افتح هذا الرابط في متصفح آخر لترى ما يراه النادي.'],
  tr_hub: ['Your practice club', 'ناديك التجريبي'], tr_until: ['It is yours until {d}.', 'هو لك حتى {d}.'],
  tr_1: ['Book as a customer', 'احجز بصفة عميل'], tr_1s: ['This is the link you would share on WhatsApp and Instagram.', 'هذا هو الرابط الذي تشاركه على واتساب وإنستغرام.'],
  tr_2: ['Work at the front desk', 'اعمل في الاستقبال'], tr_2s: ['Accept a request, add a booking, take a payment.', 'اقبل طلباً، أضف حجزاً، حصّل دفعة.'],
  tr_3: ['Run the club', 'أدر النادي'], tr_3s: ['See the whole week, change a price, look at your numbers.', 'شاهد الأسبوع كاملاً، غيّر سعراً، واطّلع على أرقامك.'],
  tr_want: ['Want it for your own venue? Reply to our message, or write to', 'تريده لناديك؟ رد على رسالتنا أو اكتب إلى'],
  tr_bar: ['Practice club. Nothing here is real.', 'نادٍ تجريبي. لا شيء هنا حقيقي.'], tr_bar_a: ['What to try', 'ماذا تجرّب'],
  tr_over: ['This practice club is gone', 'انتهى هذا النادي التجريبي'], tr_over_s: ['Each one is deleted after {n} days, with its bookings.', 'يُحذف كل نادٍ تجريبي بعد {n|day}، مع حجوزاته.'], tr_new: ['Try a new one', 'جرّب نادياً جديداً'],
  tr_out: ['You cannot come back to this practice club after signing out. You can start a new one at any time.', 'لا يمكنك العودة إلى هذا النادي التجريبي بعد تسجيل الخروج. يمكنك بدء نادٍ جديد في أي وقت.'],
  err_try: ['That is switched off in the practice club.', 'هذا متوقف في النادي التجريبي.'], err_try_full: ['Too many people are trying it right now. Please come back later.', 'عدد كبير يجرّبه الآن. عد لاحقاً من فضلك.'],
  mn_try: ['Demo link', 'رابط التجربة'], pg_try: ['Demo link', 'رابط التجربة'], ev_start_try: ['Started a practice club', 'بدأ نادياً تجريبياً'],

  he_first: ['First step: say hello', 'الخطوة الأولى: أرسل التحية'], he_open: ['Say hello', 'أرسل التحية'], he_again: ['Write once more', 'اكتب مرة ثانية'],
  he_wait: ['The rules for a first message there are not clear yet, so there is no message for this city.', 'قواعد الرسالة الأولى هناك غير واضحة بعد، لذلك لا رسالة لهذه المدينة.'],
  he_nolink: ['The demo link is not set up on this copy of the site yet.', 'رابط التجربة غير مُعدّ على هذه النسخة من الموقع بعد.'],
  he_mail: ['Email', 'البريد الإلكتروني'], he_short: ['Short message', 'رسالة قصيرة'], he_short_s: ['Send it from your own phone, a few a day. WhatsApp can block a number that writes to many strangers.', 'أرسلها من هاتفك، بضع رسائل في اليوم. قد يحظر واتساب رقماً يكتب لكثير من الغرباء.'],
  he_en: ['Write it in English', 'اكتبها بالإنجليزية'], he_ar: ['Write it in Arabic', 'اكتبها بالعربية'], he_ig: ['Open Instagram', 'افتح إنستغرام'], he_wa: ['Open WhatsApp', 'افتح واتساب'],
  he_sent: ['I sent it', 'أرسلتها'], he_done: ['Noted. It comes back on {d} if they stay silent.', 'سُجّل. سيعود في {d} إن لم يردّوا.'],
  he_log_email: ['Hello sent by email', 'أُرسلت التحية بالبريد'], he_log_chat: ['Hello sent as a message', 'أُرسلت التحية كرسالة'],
}

/** The words that go out. An admin reads them, can change them, and sends them by hand. */
export function hello(lang: 'en' | 'ar', f: { venue: string; who: string; from: string; link: string; again: boolean }) {
  const ar = lang === 'ar', hi = ar ? (f.who ? `مرحباً ${f.who}،` : 'مرحباً،') : f.who ? `Hello ${f.who},` : 'Hello,'
  const bye = ar ? 'وجدت هذا العنوان على صفحتكم العامة. إن لم يكن الأمر مناسباً لكم، ردّوا بكلمة "لا" ولن أكتب مرة أخرى.' : 'I found this address on your public page. If this isn\'t for you, reply "no" and I won\'t write again.'
  const stop = ar ? 'إن لم يكن مناسباً لكم، أخبروني ولن أكتب مرة أخرى.' : 'If it isn\'t for you, just tell me and I won\'t write again.'
  // It sells what gets better for the venue, and says only what the practice club shows. No numbers and no promises until a real venue has some.
  if (f.again) return ar
    ? { subject: 'هل جرّبتم النادي التجريبي؟', body: `${hi}\n\nكتبت لكم قبل أيام عن إدارة ${f.venue} بمكالمات أقل وحسابات أوضح. إن لم يتسنَّ لكم الوقت، فهذا النادي التجريبي مرة أخرى، بلا تسجيل:\n${f.link}\n\nأو أخبروني بسطر واحد: ما أكثر ما يأخذ وقتكم في الملعب؟ هذه آخر رسالة مني إن لم يصلني رد.\n\n${f.from}\n${BRAND}`, short: `${hi} أنا ${f.from} من ${BRAND}. هل جرّبتم النادي التجريبي؟ هذا الرابط مرة أخرى، بلا تسجيل: ${f.link}\nلن أكتب مرة أخرى إن لم يصلني رد.` }
    : { subject: 'Did you get to try the practice club?', body: `${hi}\n\nI wrote a few days ago about running ${f.venue} with fewer calls and clearer money. In case you had no time, here is the practice club again, with no sign-up:\n${f.link}\n\nOr tell me in one line: what takes the most time at your venue? This is my last message if I don't hear from you.\n\n${f.from}\n${BRAND}`, short: `${hi} this is ${f.from} from ${BRAND}. Did you get to try the practice club? Here is the link again, with no sign-up: ${f.link}\nI won't write again if I don't hear from you.` }
  return ar
    ? { subject: `إدارة ${f.venue} بمكالمات أقل`, body: `${hi}\n\nأنا ${f.from} من ${BRAND}. أريد أن أساعد ${f.venue} على إدارة يومه بجهد أقل، وأن يكون من أوائل من يعملون معنا.\n\nما نعمل على تحسينه عندكم:\n- مكالمات أقل: يختار العميل الوقت من رابطكم ويحجز، بدل أن يتصل.\n- ساعات فارغة أقل: ترون مبكراً أي الأوقات تبقى فارغة، فيمكنكم التصرف.\n- غياب أقل: رسالة التذكير جاهزة، وما عليكم إلا إرسالها.\n- حسابات واضحة: من دفع، ومن لم يدفع بعد، وكم يجب أن يكون في الصندوق.\n\nجرّبوا ذلك على نادٍ تجريبي خاص بكم، بلا تثبيت ولا تسجيل:\n${f.link}\n\nما أكثر ما يأخذ وقتكم في الملعب اليوم؟ ردّوا بسطر واحد، وسأخبركم بصراحة إن كنا نستطيع المساعدة.\n\n${f.from}\n${BRAND}\n\n${bye}`, short: `${hi} أنا ${f.from} من ${BRAND}. أريد أن أساعد ${f.venue} على إدارة يومه بمكالمات أقل، وساعات فارغة أقل، وحسابات واضحة. جرّبوه مجاناً على نادٍ تجريبي، بلا تسجيل: ${f.link}\n${stop}` }
    : { subject: `Running ${f.venue} with fewer calls`, body: `${hi}\n\nI'm ${f.from}, from ${BRAND}. I'd like to help ${f.venue} run its day with less work, as one of the first venues we work with.\n\nWhat we want to make better for you:\n- Fewer calls. Customers pick a time from your link and book, instead of phoning.\n- Fewer empty hours. You see early which times stay empty, so you can do something about them.\n- Fewer no-shows. The reminder is already written, and you only press send.\n- Money that adds up. You see who paid, who still owes, and what should be in the drawer.\n\nTry it on a practice club of your own, with nothing to install and no sign-up:\n${f.link}\n\nWhat takes the most time at your venue today? Reply with one line, and I'll tell you honestly whether we can help.\n\n${f.from}\n${BRAND}\n\n${bye}`, short: `${hi} I'm ${f.from} from ${BRAND}. I'd like to help ${f.venue} run its day with fewer calls, fewer empty hours and money that adds up. Try it for free on a practice club, with no sign-up: ${f.link}\n${stop}` }
}
