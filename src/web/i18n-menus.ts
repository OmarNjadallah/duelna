/** The words of the choice menu and of weekly open games, English then Arabic like the rest in i18n.ts. */
export const MENU_WORDS: Record<string, string[]> = {
  pk_find: ['Search', 'ابحث'], pk_none: ['Nothing found', 'لا نتائج'],
  // The sentence that makes a weekly open game
  og_every: ['Every', 'كل'], og_at: ['at', 'الساعة'], og_for: ['for', 'لمدة'], og_on: ['on', 'على'],
  og_more: ['Players, price and kind of game', 'اللاعبون والسعر ونوع المباراة'], og_room: ['Room for this many players', 'عدد الأماكن للاعبين'], og_least: ['It goes ahead with at least', 'تُقام إذا انضم على الأقل'], og_kind: ['Kind of game', 'نوع المباراة'],
  og_share_s: ['Empty means the players share the court price equally.', 'إذا تركته فارغاً يتقاسم اللاعبون سعر الملعب بالتساوي.'],
  og_sum: ['Every {d}, {a} – {b}, {c}', 'كل {d}، {a} – {b}، {c}'], og_sum0: ['Choose a day to begin.', 'اختر يوماً للبدء.'],
  og_sum2: ['Room for {n} players, each pays {p}. If fewer than {m} join, you get the court back a day before.', 'الأماكن: {n}، ويدفع كل لاعب {p}. إذا انضم أقل من {m} يعود الملعب لك قبلها بيوم.'], og_sum2f: ['Room for {n} players, for free. If fewer than {m} join, you get the court back a day before.', 'الأماكن: {n}، واللعب مجاني. إذا انضم أقل من {m} يعود الملعب لك قبلها بيوم.'],
  og_equal: ['an equal part of the court price', 'حصة متساوية من سعر الملعب'],
}
