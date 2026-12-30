/** The name people see, on every page and to their assistants. Change it here or with BRAND_NAME. It is written in Changa ExtraBold (.brand in public/app.css), and its first letter is also drawn in public/icon.svg. */
export const BRAND = process.env.BRAND_NAME || 'Duelna'
/** Whose app it is, small under the name, such as "by North Clubs". Empty unless BRAND_BY says so. It is part of the name only and never goes on invoices or in legal text. */
export const BY = process.env.BRAND_BY ? `by ${process.env.BRAND_BY}` : ''
export const FULL_NAME = [BRAND, BY].filter(Boolean).join(' ')
