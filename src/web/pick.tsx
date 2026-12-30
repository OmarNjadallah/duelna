/** Choosing one thing. A few short choices lie open as buttons, more of them go in a menu, which public/pick.js draws over the real <select>. */
import type { Child } from 'hono/jsx'
import { inside, nested, type Court, type Nest, type Venue } from '../core/venues.ts'
import { venueName, type Ctx } from './ui.tsx'
import { CourtTag, Mark } from './court.tsx'

type Option = [value: string | number, label: Child, data?: Record<string, string | number>]
export const Pills = ({ name, legend, value, options, bare }: { name: string; legend: string; value?: string | number; options: Option[]; /** The words around it already say what it is. */ bare?: boolean }) => <fieldset class="pills"><legend class={bare ? 'sr' : undefined}>{legend}</legend>
  <div class="pick">{options.map(([v, l, data]) => <label><input type="radio" name={name} value={String(v)} checked={String(v) === String(value)} required {...data} /><span>{l}</span></label>)}</div></fieldset>

/** Pictures for the options of the select before it. A browser that draws its own menu never shows them. */
export const Pics = ({ of }: { of: [value: string | number, picture: Child][] }) => <template data-pics>{of.map(([v, p]) => <i data-v={String(v)}>{p}</i>)}</template>

interface One { id: number; name: string; sport: string }
type Shade = (id: number) => string
export const CourtSelect = ({ label, courts, color, children }: { label: string; courts: One[]; color?: Shade; /** The options. */ children?: Child }) => <label>{label}<select name="court">{children}</select><Pics of={courts.map((c) => [c.id, <Mark sport={c.sport} color={color?.(c.id)} />])} /></label>
/** Any number of courts, one under the other. A court that lies on a bigger one stands a step in, under it. */
export const CourtTicks = <K extends Court>({ name, list, on, color, data, note }: { name: string; list: Nest<K>[]; on: (c: K) => boolean; color: Shade; data?: (c: K) => Record<string, string | undefined>; /** Said behind the name. */ note?: (c: K) => Child }) => <ul class="cticks">{list.map(({ c, depth }) => <li style={depth ? `--d:${depth}` : undefined}><label><input type="checkbox" name={name} value={c.id} checked={on(c)} {...data?.(c)} /><CourtTag c={c} color={color(c.id)} />{note?.(c)}</label></li>)}</ul>
/** More courts for the same time, in the form that adds a booking. public/calendar.js leaves out the court chosen above, the other venues and whatever lies on the same ground. */
export const AlsoCourts = ({ x, venues, courts, color }: { x: Ctx; venues: Venue[]; courts: Court[]; color: Shade }) => courts.length < 2 ? null : <details class="alsobox" data-none={x.t('ad_nocourt')} data-all={x.t('ad_all')}><summary>{x.t('ad_also')}</summary><div class="f-more">
  {venues.map((v) => <div data-v={v.id}>{venues.length > 1 && <b>{venueName(x, v)}</b>}<CourtTicks name="also" list={nested(courts.filter((c) => c.venue_id === v.id))} on={() => false} color={color} data={(c) => ({ 'data-ties': c.ties.join(' '), 'data-name': c.name })} /></div>)}
  <p class="soft hint">{x.t('ad_also_s')}</p></div></details>
/** The other courts that were ticked. */
export const alsoIn = async (c: { req: { parseBody: (o: { all: true }) => Promise<Record<string, unknown>> } }) => [(await c.req.parseBody({ all: true })).also ?? []].flat().map(Number)
const overlaps = (l: One[]) => (l as Court[]).some((c) => c.parts && l.some((o) => inside(o as Court, c))), steps = <K extends One>(l: K[]) => (overlaps(l) ? nested(l as unknown as Court[]) : l.map((c) => ({ c, depth: 0 }))) as { c: K; depth: number }[]
/** Four courts or fewer lie open, each with its picture. When some lie on others the menu shows which. */
export const CourtPick = <K extends One>({ label, courts, value, color, bare, data }: { label: string; courts: K[]; value?: number; color?: Shade; bare?: boolean; data?: (c: K) => Record<string, string | number> }) => courts.length <= 4 && !overlaps(courts)
  ? <Pills name="court" legend={label} bare={bare} value={value} options={courts.map((c) => [c.id, <CourtTag c={c} color={color?.(c.id)} />, data?.(c)])} />
  : <CourtSelect label={label} courts={courts} color={color}>{steps(courts).map(({ c, depth }) => <option value={c.id} data-depth={depth || undefined} selected={c.id === value} {...data?.(c)}>{c.name}</option>)}</CourtSelect>
