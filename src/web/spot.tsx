import { edges } from '../tiles.ts'
import * as C from './ui.tsx'

export interface Area { area: string; lat: number; lng: number }
/** The pin on the map. The two numbers are never shown to anybody. Without the map, a pasted Google Maps link does the same. */
export const SpotPicker = ({ x, lat, lng, areas }: { x: C.Ctx; lat: number | null; lng: number | null; areas: Area[] }) => {
  const { t } = x, words = Object.fromEntries(['none', 'set', 'kept', 'near', 'lost', 'out', 'slow', 'nogl', 'drag', 'two', 'wheel'].map((k) => [k, t(`spot_${k}`, { a: '{a}' })]))
  const find = <><label>{t('spot_find')}<input name="where" list="areas" maxlength={2000} dir="auto" autocomplete="off" placeholder={t('spot_find_eg')} /></label>
    <datalist id="areas">{areas.map((a) => <option value={C.areaName(x, a.area)} data-also={a.area} data-at={`${a.lat.toFixed(4)},${a.lng.toFixed(4)}`}></option>)}</datalist></>
  const here = <button type="button" class="btn quiet sm js" data-here hidden>{t('spot_here')}</button>
  // Once the pin stands, finding the place again is rare, so it lies folded under the map.
  return <fieldset class="stack spot"><legend>{t('spot_l')}</legend>
    {/* Not type=hidden: what a script writes there would count as unchanged, and a mistake elsewhere in the form would throw the pin away. */}
    <input type="text" hidden name="lat" value={lat ?? ''} autocomplete="off" /><input type="text" hidden name="lng" value={lng ?? ''} autocomplete="off" />
    {lat === null && find}
    <div class="pinmap js" hidden data-still data-pin={x.city.slug} data-map={edges(x.city.slug)?.join(',') ?? ''} data-words={JSON.stringify({ ...words, away: t('v_away'), short: t('err_short') })}><p class="pinwait">{t('spot_wait')}</p><div role="application" aria-label={t('spot_keys')}></div>{edges(x.city.slug) && <p class="mapby" dir="ltr"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> <a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps</a></p>}</div>
    <div class="row"><p class={`pinsay ${lat === null ? '' : 'set'}`} role="status">{t(lat === null ? 'spot_none' : 'spot_kept')}</p>{lat === null ? here : <details><summary>{t('spot_move')}</summary><div class="f-more">{find}{here}</div></details>}</div>
    <link rel="stylesheet" href="/map/maplibre-gl.css" />
  </fieldset> }
