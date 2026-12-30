/**
 * The front page in the languages most people on earth speak. The pages behind it are in English and Arabic (LANGS in i18n.ts), and the front page says so.
 * To add a language, add one block here. No sentence has the name of a city in it, because many languages bend it there.
 * Nobody who grew up with them has read these yet, apart from English and Arabic.
 */
import { RTL, isLang, translator, type Lang, type T } from './i18n.ts'

const WORDS = {
  es: { fr_1: 'Elige una cancha.', fr_2: 'Elige la hora.', fr_3: 'Juega.', fr_free: 'No necesitas una cuenta.', fd_book: 'Reservar una cancha', du_find: 'Buscar un partido', fd_venue: 'Tengo canchas', fr_next: 'Las páginas siguientes están en inglés y árabe.', sign_in: 'Entrar', hm_mine: 'Mis reservas', lang_l: 'Idioma', skip: 'Ir al contenido', nv_map: 'Mapa', fb_link: 'Informar de un problema o una idea', privacy: 'Privacidad', look_dark: 'Modo oscuro', look_light: 'Modo claro', amman: 'Amán' },
  fr: { fr_1: 'Choisis un terrain.', fr_2: 'Choisis l’heure.', fr_3: 'Joue.', fr_free: 'Aucun compte nécessaire.', fd_book: 'Réserver un terrain', du_find: 'Trouver un match', fd_venue: 'Je gère des terrains', fr_next: 'Les pages suivantes sont en anglais et en arabe.', sign_in: 'Connexion', hm_mine: 'Mes réservations', lang_l: 'Langue', skip: 'Aller au contenu', nv_map: 'Carte', fb_link: 'Signaler un problème ou une idée', privacy: 'Confidentialité', look_dark: 'Mode sombre', look_light: 'Mode clair', amman: 'Amman' },
  pt: { fr_1: 'Escolha a quadra.', fr_2: 'Escolha a hora.', fr_3: 'Jogue.', fr_free: 'Não precisa de conta.', fd_book: 'Reservar uma quadra', du_find: 'Encontrar um jogo', fd_venue: 'Tenho quadras', fr_next: 'As próximas páginas estão em inglês e árabe.', sign_in: 'Entrar', hm_mine: 'Minhas reservas', lang_l: 'Idioma', skip: 'Ir para o conteúdo', nv_map: 'Mapa', fb_link: 'Relatar um problema ou uma ideia', privacy: 'Privacidade', look_dark: 'Modo escuro', look_light: 'Modo claro', amman: 'Amã' },
  ru: { fr_1: 'Выберите корт.', fr_2: 'Выберите время.', fr_3: 'Играйте.', fr_free: 'Регистрация не нужна.', fd_book: 'Забронировать корт', du_find: 'Найти игру', fd_venue: 'У меня есть корты', fr_next: 'Следующие страницы на английском и арабском.', sign_in: 'Войти', hm_mine: 'Мои брони', lang_l: 'Язык', skip: 'Перейти к содержанию', nv_map: 'Карта', fb_link: 'Сообщить о проблеме или идее', privacy: 'Конфиденциальность', look_dark: 'Тёмная тема', look_light: 'Светлая тема', amman: 'Амман' },
  hi: { fr_1: 'कोर्ट चुनें।', fr_2: 'समय चुनें।', fr_3: 'खेलें।', fr_free: 'खाते की ज़रूरत नहीं।', fd_book: 'कोर्ट बुक करें', du_find: 'मैच खोजें', fd_venue: 'मेरे पास कोर्ट हैं', fr_next: 'आगे के पेज अंग्रेज़ी और अरबी में हैं।', sign_in: 'साइन इन', hm_mine: 'मेरी बुकिंग', lang_l: 'भाषा', skip: 'सीधे सामग्री पर जाएँ', nv_map: 'नक्शा', fb_link: 'समस्या या सुझाव बताएँ', privacy: 'गोपनीयता', look_dark: 'गहरा रूप', look_light: 'हल्का रूप', amman: 'अम्मान' },
  ur: { fr_1: 'کورٹ چنیں۔', fr_2: 'وقت چنیں۔', fr_3: 'کھیلیں۔', fr_free: 'اکاؤنٹ کی ضرورت نہیں۔', fd_book: 'کورٹ بُک کریں', du_find: 'میچ تلاش کریں', fd_venue: 'میرے پاس کورٹ ہیں', fr_next: 'اگلے صفحات انگریزی اور عربی میں ہیں۔', sign_in: 'سائن اِن', hm_mine: 'میری بکنگ', lang_l: 'زبان', skip: 'مواد پر جائیں', nv_map: 'نقشہ', fb_link: 'مسئلہ یا تجویز بتائیں', privacy: 'رازداری', look_dark: 'گہرا انداز', look_light: 'ہلکا انداز', amman: 'عمّان' },
  bn: { fr_1: 'কোর্ট বেছে নিন।', fr_2: 'সময় বেছে নিন।', fr_3: 'খেলুন।', fr_free: 'অ্যাকাউন্ট লাগবে না।', fd_book: 'কোর্ট বুক করুন', du_find: 'ম্যাচ খুঁজুন', fd_venue: 'আমার কোর্ট আছে', fr_next: 'পরের পাতাগুলো ইংরেজি ও আরবিতে।', sign_in: 'সাইন ইন', hm_mine: 'আমার বুকিং', lang_l: 'ভাষা', skip: 'মূল অংশে যান', nv_map: 'মানচিত্র', fb_link: 'সমস্যা বা পরামর্শ জানান', privacy: 'গোপনীয়তা', look_dark: 'গাঢ় রূপ', look_light: 'হালকা রূপ', amman: 'আম্মান' },
  id: { fr_1: 'Pilih lapangan.', fr_2: 'Pilih jam.', fr_3: 'Main.', fr_free: 'Tidak perlu akun.', fd_book: 'Pesan lapangan', du_find: 'Cari pertandingan', fd_venue: 'Saya punya lapangan', fr_next: 'Halaman berikutnya dalam bahasa Inggris dan Arab.', sign_in: 'Masuk', hm_mine: 'Pesanan saya', lang_l: 'Bahasa', skip: 'Langsung ke isi', nv_map: 'Peta', fb_link: 'Laporkan masalah atau ide', privacy: 'Privasi', look_dark: 'Tampilan gelap', look_light: 'Tampilan terang', amman: 'Amman' },
  zh: { fr_1: '选场地。', fr_2: '选时间。', fr_3: '开始打球。', fr_free: '无需注册账号。', fd_book: '预订场地', du_find: '找比赛', fd_venue: '我有场地', fr_next: '后面的页面为英文和阿拉伯文。', sign_in: '登录', hm_mine: '我的预订', lang_l: '语言', skip: '跳到正文', nv_map: '地图', fb_link: '反馈问题或想法', privacy: '隐私', look_dark: '深色外观', look_light: '浅色外观', amman: '安曼' },
} satisfies Record<string, Record<string, string>>
type Extra = keyof typeof WORDS
export type Tongue = Lang | Extra

/** Every language calls itself by its own name, so whoever is lost in the wrong one finds theirs. */
export const TONGUES: [Tongue, string][] = [['en', 'English'], ['ar', 'العربية'], ['es', 'Español'], ['fr', 'Français'], ['pt', 'Português'], ['id', 'Indonesia'], ['ru', 'Русский'], ['hi', 'हिन्दी'], ['bn', 'বাংলা'], ['ur', 'اردو'], ['zh', '中文']]
export const isTongue = (s: unknown): s is Tongue => TONGUES.some(([l]) => l === s)
export const FROM_RIGHT: string[] = [...RTL, 'ur']

/** The first language a browser asks for that we have, in the order its owner wants them. */
export function wanted<L extends string>(header: string | undefined, has: (s: string) => s is L): L | undefined {
  return (header ?? '').split(',').map((p, i) => { const [tag = '', ...rest] = p.trim().toLowerCase().split(';'), q = rest.map((r) => /^\s*q=([\d.]+)/.exec(r)?.[1]).find(Boolean); return { l: tag.split('-')[0]!, q: q === undefined ? 1 : Number(q), i } })
    .filter((p) => p.q > 0).sort((a, b) => b.q - a.q || a.i - b.i).map((p) => p.l).find(has)
}
/** The words of the front page in one language. What has no text in it comes in the language of the pages behind it. */
export const frontWords = (tongue: Tongue, rest: T): T => isLang(tongue) ? translator(tongue) : (key, vars) => (WORDS[tongue] as Record<string, string>)[key] ?? rest(key, vars)
/** A city and its country, as people say them in that language. */
export function placeName(tongue: Tongue, city: { slug: string; country: string }, name: string) {
  const own = isLang(tongue) ? name : (WORDS[tongue] as Record<string, string>)[city.slug] ?? name
  return `${own}${FROM_RIGHT.includes(tongue) ? '، ' : tongue === 'zh' ? '，' : ', '}${new Intl.DisplayNames([tongue], { type: 'region' }).of(city.country) ?? city.country}`
}
/** For a test: which words each of the added languages has. */
export const EXTRA = WORDS
