/**
 * Reads a calendar file somebody else wrote. A small file can hold repeating events that take
 * minutes to write out, so it is read on its own thread, which is stopped when it takes too long.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import ICAL from 'ical.js'
import { at } from './base.ts'

export interface Busy { start: Date; end: Date }
const MAX_STEPS = 100_000, MAX_TIMES = 2000

/** Every busy time in the file that overlaps the window, with repeating events written out and overlaps joined. */
export function busyTimes(text: string, from: Date, to: Date, tz: string): Busy[] {
  const out: Busy[] = []
  let steps = 0
  const root = new ICAL.Component(ICAL.parse(text))
  // Times with no zone of their own mean the venue's wall clock.
  const instant = (t: ICAL.Time) => (t.zone === ICAL.Timezone.localTimezone || t.isDate ? wallTime(t, tz) : t.toJSDate())
  const events = root.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c)), moved = new Map<string, ICAL.Event[]>()
  for (const e of events) if (e.isRecurrenceException()) moved.set(e.uid, [...(moved.get(e.uid) ?? []), e])
  for (const e of events) {
    if (e.isRecurrenceException() || !e.startDate) continue
    for (const x of moved.get(e.uid) ?? []) e.relateException(x)
    const free = (c: ICAL.Event) => c.component.getFirstPropertyValue('status') === 'CANCELLED' || c.component.getFirstPropertyValue('transp') === 'TRANSPARENT'
    const add = (s: ICAL.Time, f: ICAL.Time, item: ICAL.Event) => {
      const start = instant(s), end = instant(f)
      if (!free(item) && end > start && end > from && start < to) out.push({ start, end })
    }
    if (!e.isRecurring()) { add(e.startDate, e.endDate, e); continue }
    const it = e.iterator()
    for (let next = it.next(); next; next = it.next()) {
      // Skipping the rest would show a taken court as free, so a file like this is refused instead.
      if (++steps > MAX_STEPS) throw new Error('Too many repeats')
      const d = e.getOccurrenceDetails(next)
      if (instant(d.startDate) >= to) break
      add(d.startDate, d.endDate, d.item)
    }
  }
  // Overlapping events become one closure, because the database refuses overlaps.
  out.sort((a, b) => +a.start - +b.start)
  const merged: Busy[] = []
  for (const b of out) { const last = merged.at(-1); if (last && b.start < last.end) { if (b.end > last.end) last.end = b.end } else merged.push({ ...b }) }
  if (merged.length > MAX_TIMES) throw new Error('Too many times')
  return merged
}
function wallTime(t: ICAL.Time, tz: string) {
  const date = `${String(t.year).padStart(4, '0')}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`
  return at(date, t.hour * 60 + t.minute, tz)
}

/** The same, without holding up anybody else. */
export const readBusy = (text: string, from: Date, to: Date, tz: string, ms = 5000) => new Promise<Busy[]>((ok, fail) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { busy: [text, from, to, tz] }, resourceLimits: { maxOldGenerationSizeMb: 192 } })
  const late = setTimeout(() => { fail(new Error('Took too long')); void w.terminate() }, ms)
  w.on('message', (r: Busy[] | null) => (r ? ok(r) : fail(new Error('Unreadable'))))
  w.on('error', fail)
  w.on('exit', () => { clearTimeout(late); fail(new Error('Stopped')) })
})
if (!isMainThread && workerData?.busy) {
  const [text, from, to, tz] = workerData.busy as Parameters<typeof busyTimes>
  let r: Busy[] | null = null
  try { r = busyTimes(text, from, to, tz) } catch { /* The owner is told the file could not be read. */ }
  parentPort!.postMessage(r)
}
