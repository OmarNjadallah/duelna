/** The street map, one file for each city in maps/. Nothing is fetched from a map company, so nobody else learns where people look. */
import { existsSync, readFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { Hono } from 'hono'
import { PMTiles, type RangeResponse, type Source } from 'pmtiles'

const file = (city: string) => fileURLToPath(new URL(`../maps/${city}.pmtiles`, import.meta.url))
/** The part of each city its map file covers: west, south, east, north. */
const BOUNDS: Record<string, [number, number, number, number]> = JSON.parse(readFileSync(new URL('../maps/bounds.json', import.meta.url), 'utf8'))
export const edges = (city: string) => (/^[a-z-]+$/.test(city) && Object.hasOwn(BOUNDS, city) && existsSync(file(city)) ? BOUNDS[city] : undefined)
export const hasMap = (city: string) => !!edges(city)
class Disk implements Source {
  private handle
  constructor(private path: string) { this.handle = open(path) }
  getKey() { return this.path }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const b = Buffer.alloc(length), { bytesRead } = await (await this.handle).read(b, 0, length, offset)
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + bytesRead) as ArrayBuffer }
  }
}
const zip = promisify(gzip), opened = new Map<string, PMTiles>()
export const tiles = new Hono().get('/map/:city/:z{[0-9]+}/:x{[0-9]+}/:y{[0-9]+}', async (c) => {
  const { city, z, x, y } = c.req.param(), side = 2 ** Number(z)
  if (!hasMap(city) || Number(z) > 14 || Number(x) >= side || Number(y) >= side) return c.body(null, 404)
  if (!opened.has(city)) opened.set(city, new PMTiles(new Disk(file(city))))
  const t = await opened.get(city)!.getZxy(Number(z), Number(x), Number(y)), headers = { 'cache-control': 'public, max-age=604800' }
  if (!t) return c.body(null, 204, headers)
  return c.body(new Uint8Array(await zip(Buffer.from(t.data))), 200, { ...headers, 'content-type': 'application/x-protobuf', 'content-encoding': 'gzip' })
})
