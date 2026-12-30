/** What a venue sells next to its courts, English then Arabic like the rest in i18n.ts. */
export const SHOP_WORDS: Record<string, string[]> = {
  sh_title: ['Shop', 'المتجر'], sh_none: ['Water, balls and rackets to add to a booking', 'ماء وكرات ومضارب تُضاف إلى الحجز'],
  // The things themselves, when the venue gives them no name of its own
  it_water: ['Water', 'ماء'], it_drink: ['Sports drink', 'مشروب رياضي'], it_coffee: ['Coffee', 'قهوة'], it_snack: ['Snack', 'وجبة خفيفة'], it_balls: ['Balls', 'كرات'], it_racket: ['Racket rental', 'تأجير مضرب'], it_towel: ['Towel', 'منشفة'], it_bibs: ['Training bibs', 'قمصان تمييز الفرق'], it_other: ['Something else', 'شيء آخر'],
  // While booking, and on the page of a booking
  sh_add1: ['Add {a}', 'إضافة {a}'], sh_add2: ['Add {a} and {b}', 'إضافة {a} و{b}'], sh_add3: ['Add {a}, {b} and more', 'إضافة {a} و{b} والمزيد'], sh_edit: ['Add or change', 'إضافة أو تعديل'],
  sh_ready: ['Ready when you arrive', 'جاهزة عند وصولك'], sh_less: ['One less: {n}', 'تقليل واحد: {n}'], sh_more: ['One more: {n}', 'زيادة واحد: {n}'], sh_total: ['Total', 'المجموع'], sh_done: ['Done', 'تم'], sh_save: ['Save', 'حفظ'], sh_qty: ['{n} × {i}', '{n} × {i}'],
  sh_added: ['Your booking has them now', 'تم تحديث حجزك'], sh_out: ['Sold out', 'نفدت الكمية'],
  // At the counter
  sh_items: ['Items', 'الأصناف'], sh_put: ['Add items', 'إضافة أصناف'], sh_give: ['Handed over', 'تم التسليم'], sh_given: ['Handed over', 'تم التسليم'], sh_wait: ['To hand over', 'بانتظار التسليم'], sh_done_put: ['Items saved', 'تم حفظ الأصناف'], sh_done_give: ['Handed over', 'تم التسليم'],
  // The list in Settings
  sh_new: ['Add an item', 'إضافة صنف'], sh_what: ['What is it?', 'ما هو الصنف؟'], sh_price: ['Price in {c}', 'السعر بـ{c}'], sh_name: ['Name', 'الاسم'], sh_name_eg: ['Head Padel Pro, 3 balls', 'كرات بادل، 3 حبات'], sh_onsale: ['On sale: {n}', 'معروض للبيع: {n}'], sh_remove: ['Remove', 'إزالة'], sh_back: ['Undo', 'تراجع'], sh_gone: ['Removed', 'تمت الإزالة'],
  sh_ok_added: ['{n} can be added to bookings now', 'يمكن الآن إضافة {n} إلى الحجوزات'], sh_ok_saved: ['Saved', 'تم الحفظ'], sh_ok_out: ['{n}: sold out', '{n}: نفدت الكمية'], sh_ok_in: ['{n}: on sale again', '{n}: عاد للبيع'], sh_ok_close: ['{n} is off the list', 'أُزيل {n} من القائمة'], sh_ok_open: ['{n} is on the list again', 'عاد {n} إلى القائمة'],
  // News and history
  al_shop: ['added items to a booking', 'أضاف أصنافاً إلى حجز'], a_shop_added: ['{w} added items to a booking', 'أضاف {w} أصنافاً إلى حجز'],
  h_shop_order: ['Items of a booking changed', 'تم تعديل أصناف حجز'], h_shop_given: ['Items handed over', 'تم تسليم الأصناف'], h_shop_not_given: ['Items not handed over yet', 'لم تُسلَّم الأصناف بعد'],
  h_shop_item_added: ['New item in the shop', 'صنف جديد في المتجر'], h_shop_item: ['Shop item changed', 'تم تعديل صنف في المتجر'], h_shop_item_out: ['Shop item sold out', 'نفدت كمية صنف'], h_shop_item_in: ['Shop item on sale again', 'عاد صنف للبيع'], h_shop_item_close: ['Shop item removed', 'تمت إزالة صنف من المتجر'], h_shop_item_open: ['Shop item back on the list', 'عاد صنف إلى قائمة المتجر'],
  // What went wrong
  err_shop_gone: ['Something you chose is no longer available. Please choose again.', 'أحد الأصناف التي اخترتها لم يعد متوفراً. يرجى الاختيار مجدداً.'], err_shop_late: ['This can no longer be changed here. Please ask at the front desk.', 'لم يعد بالإمكان التعديل هنا. يرجى سؤال موظف الاستقبال.'], err_shop_paid: ['This is paid already. The front desk can take it back.', 'تم دفع ثمنها. يمكن لموظف الاستقبال إرجاعها.'],
  err_shop_full: ['That is enough for one list. Remove something first.', 'القائمة ممتلئة. أزل صنفاً أولاً.'], err_shop_twice: ['This is on the list already.', 'هذا الصنف موجود في القائمة.'],
}
