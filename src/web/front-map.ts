/** The part of a city's map that the front page shows, as a still picture made by scripts/map-picture.mjs. A city without one has no picture there. */
export const FRAMES: Record<string, { lng: number; lat: number; zoom: number; w: number; h: number }> = { amman: { lng: 35.888, lat: 31.972, zoom: 10.95, w: 680, h: 560 } }

/** Where a place lies on that picture, in percent from its left and its top, or nothing when it lies outside or too near the edge. */
export function onPicture(city: string, at: { lng?: number | null; lat?: number | null }, edge = 0): [number, number] | undefined {
  const f = FRAMES[city]; if (!f || at.lng == null || at.lat == null) return
  // Web Mercator, the way every street map is drawn: the whole world is 512 pixels wide at zoom 0.
  const world = 512 * 2 ** f.zoom, x = (l: number) => (l + 180) / 360 * world, y = (l: number) => (1 - Math.asinh(Math.tan(l * Math.PI / 180)) / Math.PI) / 2 * world
  const left = (.5 + (x(at.lng) - x(f.lng)) / f.w) * 100, top = (.5 + (y(at.lat) - y(f.lat)) / f.h) * 100
  return left < edge || top < edge || left > 100 - edge || top > 100 - edge ? undefined : [Math.round(left * 100) / 100, Math.round(top * 100) / 100]
}
