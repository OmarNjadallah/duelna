// Finds the two numbers of a place in what somebody pasted. Nothing is asked from the internet. The page and the server both read with this.
const N = '(-?\\d{1,3}(?:\\.\\d+)?)', FINE = '(-?\\d{1,3}\\.\\d+)'
/** { lat, lng }, or { short: true } for a short Google link that hides the place, or null. */
export function readPlace(text) {
  let s = String(text ?? '').slice(0, 2000).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/،/g, ',')
  try { s = decodeURIComponent(s.replace(/\+/g, ' ')) } catch { /* It stays as it was. */ }
  const link = /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}\//i.test(s)
  const fits = (m) => { const lat = Number(m?.[1]), lng = Number(m?.[2]); return m && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null }
  if (link) {
    // The pin itself first, then what was asked for, then the middle of the picture.
    const pin = [...s.matchAll(new RegExp(`!3d${N}!4d${N}`, 'g'))].at(-1)
    const at = fits(pin) ?? fits(new RegExp(`[?&](?:q|query|ll|sll|center|destination|daddr)=(?:loc:)?\\s*${N}\\s*,\\s*${N}`).exec(s)) ?? fits(new RegExp(`/(?:search|place|dir/)/?\\s*${FINE}\\s*,\\s*${FINE}`).exec(s)) ?? fits(new RegExp(`@${N},${N}`).exec(s))
    return at ?? (/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl|g\.page|share\.google)\//i.test(s) ? { short: true } : null)
  }
  const d = /^(\d{1,3})°\s*(\d{1,2})['′]\s*([\d.]{1,8})["″]\s*([NS])[\s,]+(\d{1,3})°\s*(\d{1,2})['′]\s*([\d.]{1,8})["″]\s*([EW])$/i.exec(s)
  if (d) { const deg = (i, minus) => Math.round((Number(d[i]) + d[i + 1] / 60 + d[i + 2] / 3600) * (d[i + 3].toUpperCase() === minus ? -1 : 1) * 1e6) / 1e6; return fits([0, deg(1, 'S'), deg(5, 'W')]) }
  return fits(new RegExp(`^\\(?\\s*${FINE}\\s*[,\\s]\\s*${FINE}\\s*\\)?$`).exec(s))
}
