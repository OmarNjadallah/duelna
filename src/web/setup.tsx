/** The parts of a venue's settings: one row for each, and the forms that open under them. */
import type { Child } from 'hono/jsx'
import { DEFAULT_SPOTS, SPLITS, SPORTS, at, hhmm, major, priceStep, today } from '../core/base.ts'
import { BRAND } from '../brand.ts'
import type { Cashier } from '../core/desk.ts'
import { hidden, type Invite } from '../core/managers.ts'
import { COVERS, CUTS, PIECES, SIDES, inside as inBig, isJoined, kidsOf, nested, nonstop, shareOf, type Court, type Venue } from '../core/venues.ts'
import type { Row as Data } from '../db.ts'
import { CourtTag, SURFACE } from './court.tsx'
import { Effects, Guide, Sum, type Now } from './guide.tsx'
import { Around } from './hours.tsx'
import { dayNames } from './i18n.ts'
import { waLink } from './link.tsx'
import { Facts } from './manage.tsx'
import { unit } from './owner.tsx'
import { CourtPick, CourtTicks, Pills } from './pick.tsx'
import * as C from './ui.tsx'

type Color = (id: number) => string
const Tile = ({ icon }: { icon: string }) => <i class="gi" aria-hidden="true"><C.Icon name={icon} /></i>
/** Where a setting is: its venue's settings with that drawer open. The part after # brings it into view, and the rest works without a script. */
export const settingUrl = (slug: string, key: string, at = key) => ofCourts(key) ? `/manage/prices?venue=${slug}&open=${key}#${at}` : `/manage/${slug}/setup?open=${key}#${at}`
/** What is set for the courts has a page of its own, together with their prices. */
export const ofCourts = (key?: string) => /^(courts|court-\d+|new-court|join|map|hours)$/.test(key ?? '')
export const courtsUrl = (slug: string) => `/manage/prices?venue=${slug}#courts`
/** One thing to set: its picture, its name, how it is now, and an arrow. A press opens it right here. `of` is the venue, so that another venue's drawer never keeps what was typed for this one. */
export const Row = ({ id, of, depth, icon, face, name, value, facts, same, open, add, children }: { id: string; of?: string; /** How many bigger ones it lies on. */ depth?: number; icon?: string; /** Instead of an icon and a name. */ face?: Child; name?: string; value?: Child; facts?: [string, Child][]; /** The row above has facts with the same names. */ same?: boolean; open?: boolean; /** Adds something new, so it looks like a button and not like one of the things already there. */ add?: boolean; children?: Child }) => <details class={`srow ${add ? 'addrow' : ''} ${depth ? 'kid' : ''} ${same ? 'same' : ''}`} style={depth ? `--d:${depth}` : undefined} id={id} open={open}>
  <summary>{icon && <Tile icon={icon} />}{face ?? <span class="sname"><b>{name}</b>{value && <small>{value}</small>}</span>}{facts && <Facts items={facts} />}<i class="sgo" aria-hidden="true"><C.Icon name="down" /></i></summary><div class="sin" id={`in-${id}-${of ?? 'all'}`}>{children}</div></details>
/** Something this site doesn't have yet. It has its place among the others and nothing to press. */
export const Later = ({ x, icon, name }: { x: C.Ctx; icon: string; name: string }) => <div class="srow later"><Tile icon={icon} /><span class="sname"><b>{name}</b><small>{x.t('coming')}</small></span></div>
/** Settings that belong together, under one name. */
export const Box = ({ id, title, text, children }: { id: string; title: string; text?: string; children?: Child }) => <section class="panel srows" id={id}><div class="shead"><h2>{title}</h2>{text && <p class="soft">{text}</p>}</div>{children}</section>
export const Group = ({ icon, title, children }: { icon: string; title: string; children?: Child }) => <div class="grp" role="group" aria-label={title}><Tile icon={icon} /><div class="stack"><h4>{title}</h4>{children}</div></div>
/** A number with minus and plus, which also works by typing. What it counts stands next to it. */
const Num = ({ x, id, name, value, by, start, min = 0, max, before, after, required = true, like }: { x: C.Ctx; like?: string; id: string; name: string; value: string | number; by: string | number; /** Where an empty field begins. */ start?: string; min?: number; max?: number; before?: string; after?: string; required?: boolean }) => <span class="step" data-num data-step={by} data-start={start} data-min={min} data-max={max} dir="ltr">
  <button type="button" class="js" hidden data-by="-1" aria-label={x.t('nm_less')}>−</button><span class="cash">{before && <i dir="auto">{before}</i>}<input id={id} name={name} inputmode="decimal" autocomplete="off" value={value} required={required} data-like={like} />{after && <i dir="auto">{after}</i>}</span><button type="button" class="js" hidden data-by="1" aria-label={x.t('nm_more')}>+</button></span>
const Cash = ({ x, v, id, name, minor, near, required, like }: { /** Follows this field until somebody types another. */ like?: string; x: C.Ctx; v: Venue; id: string; name: string; minor?: number | null; /** What a step is measured by while the field is empty. */ near: number; required?: boolean }) => { const u = unit(x, v.currency); return <Num x={x} id={id} name={name} value={minor == null ? '' : major(minor, v.currency)} by={major(priceStep(minor || near, v.currency), v.currency)} start={major(near, v.currency)} required={!!required} like={like} {...(u.first ? { before: u.name } : { after: u.name })} /> }

/** The day of a new court as one picture: when it opens, when the evening price starts and when it closes stand over the hours they belong to, and each price in its part. public/app.js moves the parts while a time changes. */
const Day = ({ x, v, like: c, k, near }: { x: C.Ctx; v: Venue; /** A new court begins with the hours and prices of this one. */ like?: Court; k: string | number; near: number }) => { const { t } = x, open = c?.open_min ?? 540, close = c?.close_min ?? 1440, cut = Math.min(close, Math.max(open, c?.peak_from_min ?? 1020)), time = (cls: string, name: string, label: string, at: number) => <label class={cls}>{t(label)}<input type="time" name={name} value={hhmm(at)} required /></label>
  return <div class="ctday" data-day style={`--c:var(--soft);--x:${cut - open}fr;--y:${close - cut}fr`}>
    <div class="row between"><div class="row"><Around x={x} name="around" on={!!c && nonstop(c)} /><label class="around"><input type="checkbox" name="flat" value="1" checked={!!c && c.peak_price_minor === null} /><span>{t('ct_flat')}</span></label></div></div>
    <div class="cttimes">{time('at-o', 'open', 'opens', open)}{time('at-v', 'peak_from', 'p_evening', c?.peak_from_min ?? 1020)}{time('at-c', 'close', 'closes', close)}</div>
    <label class="dpart inbar" for={`price-${k}`}><span class="sr">{t('p_day')}</span><Cash x={x} v={v} id={`price-${k}`} name="price" minor={c?.price_minor} near={near} required /></label>
    <label class="dpart inbar dark" for={`peak-${k}`}><span class="sr">{t('p_evening')}</span><Cash x={x} v={v} id={`peak-${k}`} name="peak_price" minor={c?.peak_price_minor} near={near} /></label></div> }
/** Not in use for a while. It lies folded, because it is rare. */
export const Rest = ({ x, v, c }: { x: C.Ctx; v: Venue; c: Court }) => <details name={`rare-${c.id}`}><summary><C.Icon name="shut" /><span><b>{x.t('ct_stop')}</b><small>{x.t('ct_stop_l')}</small></span></summary><div class="f-more"><p>{x.t('ct_stop_s')}</p><C.Post to={`/manage/${v.slug}/courts/${c.id}/use`} label={x.t('ct_stop')} cls="quiet" fields={{ on: 0 }} /></div></details>
/** "Padel 3" after "Padel 2", and "Pitch C" after "Pitch B". */
export const nextName = (name: string, all: Pick<Court, 'name'>[]) => { const taken = new Set(all.map((c) => c.name.toLowerCase())), [, head, end] = /^(.*?)(\d+|(?<=\s)[A-Y])?$/su.exec(name)!; if (!end) return `${name.slice(0, 37)} 2`
  for (let n = 1; ; n++) { const to = /\d/.test(end) ? String(Number(end) + n) : String.fromCharCode(end.charCodeAt(0) + n), said = `${head}${to > 'Z' ? `Z${n}` : to}`; if (!taken.has(said.toLowerCase())) return said } }
/** The last whole court of each sport, that of the sport with the most courts first. Another court is usually one more like it. */
export const lastOf = (all: Court[]) => { const part = new Set(all.flatMap((c) => c.parts)), whole = all.filter((c) => c.active && !c.parts.length && !part.has(c.id))
  return [...Map.groupBy(whole, (c) => c.sport).values()].toSorted((a, b) => b.length - a.length).map((l) => l.at(-1)!) }
/** One press makes the new court one more of this sport. public/guide.js writes the answers in the form. */
const Likes = ({ x, v, list, all }: { x: C.Ctx; v: Venue; list: Court[]; all: Court[] }) => list.length < 2 ? <></> : <div class="chips js" hidden data-likes role="group" aria-label={x.t('sport')}>{list.map((c, i) => <button type="button" aria-pressed={i ? 'false' : 'true'} data-like-court={JSON.stringify({ sport: c.sport, name: nextName(c.name, all), [`side_${c.sport}`]: c.side ?? '', cover: c.cover ?? '', open: hhmm(c.open_min), close: hhmm(c.close_min), peak_from: hhmm(c.peak_from_min ?? 1020), price: c.price_minor === null ? '' : major(c.price_minor, v.currency), peak_price: c.peak_price_minor === null ? '' : major(c.peak_price_minor, v.currency), flat: c.peak_price_minor === null, around: nonstop(c) })}>{C.sportName(x.t, c.sport)}</button>)}</div>
/** A new court begins as one more like the last one, so its form opens on what will be added, and each answer there can be changed. */
export const CourtForm = ({ x, v, c, all, back, color }: { color: Color; x: C.Ctx; v: Venue; c?: Court; all: Court[]; /** Opened from this other drawer. */ back?: string }) => {
  const { t } = x, k = c?.id ?? `new${back ?? ''}`, likes = c ? [] : lastOf(all), like = likes[0], sport = c?.sport ?? like?.sport ?? v.sports.find((s) => !all.some((k) => k.sport === s)) ?? all[0]?.sport ?? 'padel', near = c?.price_minor ?? all[0]?.price_minor ?? 20_000
  // What it can be made of: every other court, a combined one too, but never one that already covers this one.
  const own = c?.parts ?? [], within = (a: number[], b: number[]) => a.length > 0 && a.length < b.length && a.every((p) => b.includes(p))
  // Nor one beside it: two halves of one pitch are never part of each other.
  const beside = (o: Court) => !!c && !inBig(o, c) && all.some((b) => inBig(c, b) && inBig(o, b))
  const others = all.filter((o) => c && o.id !== c.id && !o.parts.includes(c.id) && !(own.length && own.every((p) => o.parts.includes(p))) && !beside(o) || !c), inside = others.filter((o) => within(o.parts, own))
  const chosen = (o: Court) => inside.includes(o) ? !inside.some((b) => within(o.parts, b.parts)) : own.includes(o.id) && !inside.some((b) => b.parts.includes(o.id))
  const what = <div class="cols ctname"><label>{t('court_name')}<input name="name" maxlength={40} value={c?.name ?? (like ? nextName(like.name, all) : t('ct_nth', { n: all.length + 1 }))} required /></label><C.SportSelect x={x} value={sport} />{Object.entries(SIDES).map(([s, list]) => <label class={`vsize s-${s}`}>{t('ct_side')}<select name={`side_${s}`}><option value="">{t('ct_side0')}</option>{list.map((n) => <option value={n} selected={(c ?? like)?.sport === s && (c ?? like)!.side === n}>{C.sideOf(x, { side: n })}</option>)}</select></label>)}<label>{t('ct_cover')}<select name="cover"><option value="">{t('ct_side0')}</option>{COVERS.map((k) => <option value={k} selected={(c ?? like)?.cover === k}>{t(k)}</option>)}</select></label></div>
  const day = <Day x={x} v={v} like={like} k={k} near={near} />
  const cur = unit(x, v.currency).name, eg = (k: 'price' | 'peak') => t(k === 'price' ? 'p_day' : 'p_evening')
  // A court is made of courts of its own sport. Others lie under a fold, for a floor with the lines of several sports. public/guide.js sorts them again when the sport changes.
  const lists = Map.groupBy(others, (o) => o.sport), elses = [...lists.keys()].filter((s) => s !== sport)
  const ticks = (s: string) => <div data-sp={s}><CourtTicks name="parts" list={nested(lists.get(s)!)} on={chosen} color={color} data={(o) => ({ 'data-of': o.parts.join(' ') || undefined })} /></div>
  /** The courts it is made of. A court that has parts can get new ones here too. */
  const pick = (add: boolean) => <div class="stack" data-parts-of data-two={t('gd_two')}>{others.length > 0 && <div class="stack made">{add && <h5 data-sp-t hidden={!lists.has(sport)}>{t('sp_have')}</h5>}<div data-sp-main>{lists.has(sport) && ticks(sport)}</div>
      <details data-sp-else hidden={elses.length === 0} open={elses.some((s) => lists.get(s)!.some(chosen))}><summary>{t('sp_else')}</summary><div class="f-more"><p class="soft hint">{t('sp_else_s')}</p><div class="stack" data-sp-rest>{elses.map(ticks)}</div></div></details></div>}
    {add && <div class="stack made"><h5>{t(others.length ? 'sp_new' : 'sp_new1')}</h5><div class="pieces"><div class="pc-head soft" aria-hidden="true"><span>{t('court_name')}</span><span><C.Icon name="sun" />{t('p_day')} {cur}</span><span><C.Icon name="moon" />{t('p_evening')} {cur}</span></div>
      {Array.from({ length: PIECES }, (_, n) => <div class="piece" data-piece><input name={`piece${n}`} maxlength={40} placeholder={t('sp_eg', { n: String.fromCharCode(65 + n) })} aria-label={`${t('court_name')} ${n + 1}`} />{(['price', 'peak'] as const).map((k) => <input name={`piece${n}_${k}`} inputmode="decimal" autocomplete="off" pattern="[0-9٠-٩]+([.٫][0-9٠-٩]+)?" data-like={k === 'price' ? 'price' : 'peak_price'} aria-label={`${eg(k)} ${cur} ${n + 1}`} />)}<button type="button" class="js pc-off" hidden data-piece-off aria-label={`${t('sp_off')} ${n + 1}`}><span aria-hidden="true">×</span></button></div>)}</div>
      <button type="button" class="btn sm quiet js" hidden data-piece-add><C.Icon name="plus" />{t('sp_add')}</button><p class="soft hint">{t('sp_like')}</p></div>}</div>
  /** One picture for each way to rent it. The price of a part is asked once, for all of them. */
  const cuts = (list: number[], on: number) => <><div class="cutpick" role="radiogroup" aria-label={t('cu_t')}>{list.map((n) => <label><input type="radio" name="cut" value={n} checked={n === on} /><span><CutPic sport={sport} n={n} color={c?.active ? color(c.id) : undefined} /><b>{cutName(t, n)}</b></span></label>)}</div>
    {!on && <div class="cutmore"><div class="cutprice"><b>{t('cu_each')}</b>{(['price', 'peak'] as const).map((k) => <label class={`cut-${k}`}><span><C.Icon name={k === 'price' ? 'sun' : 'moon'} />{eg(k)}</span><Cash x={x} v={v} id={`part-${k}-${c?.id ?? `new${back ?? ''}`}`} name={`part_${k}`} minor={c ? shareOf(k === 'price' ? c.price_minor : c.peak_price_minor ?? c.price_minor, 2, v.currency) : undefined} near={near} like={k === 'price' ? 'price' : 'peak_price'} /></label>)}</div><p class="soft hint">{t('cu_rule')}</p></div>}</>
  // A new court is asked for one thing at a time. One that is there shows everything, because usually a single thing changes.
  if (!c) return <Guide x={x} id="court" free at={like && 4} to={`/manage/${v.slug}/courts`} save={t('new_court')} cur={v.currency} steps={[
    { k: 'what', title: t('gd_ct_what'), body: what }, { k: 'day', title: t('ct_hours'), body: day },
    { k: 'parts', title: t('cu_t'), body: <div class="stack cut" data-splits={SPLITS.join(' ')}>{cuts([0, ...CUTS], 0)}</div> },
    { k: 'check', title: t('gd_check'), body: <><Sum /><p class="soft hint">{t('gd_ct_after')}</p></> }]}><Likes x={x} v={v} list={likes} all={all} />{back && <input type="hidden" name="back" value={back} />}</Guide>
  const cut = SPLITS.includes(c.sport), kids = kidsOf(c, all), names = kids.map((o) => C.solid(o.name)).join(x.comma), both = isJoined(c, all), to = `/manage/${v.slug}/courts/${c.id}`
  return <>{!c.active && <div class="onoff"><p><b>{t('ct_back_t')}</b> <span class="soft">{t('ct_back_s')}</span></p><C.Post to={`${to}/use`} label={t('ct_back')} fields={{ on: 1 }} cls="quiet" /></div>}
    <form class="f" method="post" action={`/manage/${v.slug}/courts`} data-free={C.freeAsk(x)}><input type="hidden" name="id" value={String(c.id)} /><C.FreeOk x={x} />{back && <input type="hidden" name="back" value={back} />}
      {what}
      {/* Its hours and prices are pulled and pressed on the bars above. The two that stand here, never sent, are only what a part starts from. */}
      <input type="hidden" name="price" value={major(c.price_minor, v.currency)} disabled /><input type="hidden" name="peak_price" value={c.peak_price_minor === null ? '' : major(c.peak_price_minor, v.currency)} disabled />
      <Pills name="flat" legend={t('cs_price')} value={c.peak_price_minor === null ? '1' : '0'} options={[['0', t('cs_two')], ['1', t('cs_one')]]} />
      {(kids.length > 0 || (cut && c.active)) && <section class="cut stack"><h4>{t('cu_t')}</h4><input type="hidden" name="split" value="1" />
        {both ? <div class="onoff"><p>{t('ap_now', { l: names })}<span class="soft">{t('ap_s', { c: C.solid(c.name) })}</span></p><button class="btn quiet" form={`apart-${c.id}`}>{t('ap_btn')}</button></div>
          : kids.length ? <>{cuts([0, kids.length], kids.length)}<p class="soft hint cut-on">{names}. {t('cu_rule')}</p><p class="cut-off">{t('cu_gone', { l: names })}</p></> : cuts([0, ...CUTS], 0)}
        {/* A court needs two others to be made of. */}{(kids.length > 0 || others.filter((o) => o.active && o.sport === sport && !o.parts.length).length > 1) && <details><summary>{t(both ? 'ap_change' : kids.length ? 'sp_change' : 'sp_own')}</summary><div class="f-more">{pick(kids.length > 0 && !both)}</div></details>}</section>}
      <button class="btn">{t('save')}</button></form>
    {both && <form id={`apart-${c.id}`} method="post" action={`${to}/apart`}></form>}</> }
/** What a court is rented as: the whole, or also 2, 3 or 4 parts of it. */
const cutName = (t: C.Ctx['t'], n: number) => t(n && (CUTS as readonly number[]).includes(n) || !n ? `cu_${n}` : 'cu_parts', { n })
/** The ground of a court, whole or with a gap between its parts. */
const CutPic = ({ sport, n, color }: { sport: string; n: number; color?: string }) => { const k = Math.max(1, n), cols = k === 4 ? 2 : k, rows = Math.ceil(k / cols), gap = 4, w = (72 - gap * (cols - 1)) / cols, h = (44 - gap * (rows - 1)) / rows
  return <svg class="cutpic" viewBox="0 0 72 44" aria-hidden="true">{Array.from({ length: k }, (_, i) => { const l = (i % cols) * (w + gap), r = Math.floor(i / cols) * (h + gap); return <><rect x={l} y={r} width={w} height={h} rx="3" fill={color ?? SURFACE[sport]?.[1] ?? SURFACE.soccer![1]} /><rect x={l + 3} y={r + 3} width={w - 6} height={h - 6} fill="none" stroke="#fff" stroke-width="1.3" />{n ? null : <><path d={`M${w / 2} 3v${h - 6}`} stroke="#fff" stroke-width="1.3" /><circle cx={w / 2} cy={h / 2} r="6" fill="none" stroke="#fff" stroke-width="1.3" /></>}</> })}</svg> }
/** The courts that can become one bigger court, by sport: those that lie on no other, and the ones a joined court is made of. */
export const joinable = (all: Court[]) => { const used = all.filter((c) => c.active); return Map.groupBy(used.filter((c) => { const over = used.filter((b) => inBig(c, b)); return over.every((b) => isJoined(b, used)) }), (c) => c.sport) }
/** Worth asking: a sport that is played on a bigger ground too, with a second court beside it. */
export const canJoin = (all: Court[]) => { const used = all.filter((c) => c.active), l = Map.groupBy(used.filter((c) => !used.some((b) => inBig(c, b))), (c) => c.sport); return [...l].some(([s, k]) => SPLITS.includes(s) && (k.length > 1 || l.size > 1)) }
/** Two or more courts that are also rented as one. Name and price are written by public/guide.js until somebody types others. */
export const JoinForm = ({ x, v, all, color }: { x: C.Ctx; v: Venue; all: Court[]; color: Color }) => { const { t } = x, by = [...joinable(all)].toSorted((a, b) => b[1].length - a[1].length), near = all[0]?.price_minor ?? 20_000, one = by.length < 2
  return <form class="f" method="post" action={`/manage/${v.slug}/courts/join`} data-join data-free={C.freeAsk(x)} data-two={t('jo_two')}>
    <fieldset class="stack jo-which"><legend>{t('jo_which')}</legend>{by.map(([s, l]) => <div data-jo-sport={s}>{!one && <b>{C.sportName(t, s)}</b>}<CourtTicks name="parts" list={l.map((c) => ({ c, depth: 0, kids: [] }))} on={() => false} color={color} data={(c) => ({ 'data-on': (c.parts.length ? c.parts : [c.id]).join(' '), 'data-name': c.name, 'data-price': major(c.price_minor, v.currency), 'data-peak': major(c.peak_price_minor ?? c.price_minor, v.currency) })} /></div>)}
      {!one && <label class="jo-mix"><input type="checkbox" name="mixed" value="1" /><span>{t('jo_mix')}</span></label>}</fieldset>
    <div class="jo-of"><label>{t('jo_name')}<input name="name" maxlength={40} autocomplete="off" data-like="name" /></label>{(['price', 'peak'] as const).map((k) => <label class={`cut-${k}`}><span><C.Icon name={k === 'price' ? 'sun' : 'moon'} />{t(k === 'price' ? 'p_day' : 'p_evening')}</span><Cash x={x} v={v} id={`join-${k}`} name={k === 'price' ? 'price' : 'peak_price'} near={near} like={k} required={k === 'price'} /></label>)}</div>
    <p class="soft hint">{t('jo_rule')}</p><C.FreeOk x={x} /><button class="btn">{t('jo_btn')}</button></form> }

const amount = (x: C.Ctx, n: number, of: 'minute' | 'hour' | 'percent') => new Intl.NumberFormat(x.lang === 'ar' ? 'ar-u-nu-latn' : 'en', { style: 'unit', unit: of, unitDisplay: of === 'percent' ? 'short' : 'long' }).format(n)
/** A rule with a number, and what it means in one sentence. app.js writes the sentence again while the number changes. */
export const Rule = ({ x, icon, k, name, of, n, keep, start, need, by, min, max }: { x: C.Ctx; icon: string; k: string; name: string; of: 'minute' | 'hour' | 'percent'; /** Without a number nothing is chosen yet. */ n?: number; /** What is said then. */ keep?: string; start?: number; need?: boolean; by: number; min?: number; max: number }) => { const { t } = x, none = min ? undefined : t(`${k}_0`)
  return <div class="rule"><Tile icon={icon} /><label for={k}><b>{t(k)}</b><small data-says={of} data-any={t(`${k}_s`, { n: '#' })} data-none={none} data-keep={keep}>{n === undefined ? keep : n || !none ? t(`${k}_s`, { n: amount(x, n, of) }) : none}</small></label><Num x={x} id={k} name={name} value={n ?? ''} start={start === undefined ? undefined : String(start)} required={need ?? n !== undefined} by={by} min={min} max={max} after={of === 'percent' ? '%' : t(`ru_${of}s`)} /></div> }
/** Who says yes to a new booking. */
export const confirms = (v: Pick<Venue, 'auto_confirm' | 'guest_auto'>) => !v.auto_confirm ? 'me' : v.guest_auto ? 'all' : 'known'
type Many = { /** The venues it is for, each as it is now. One venue shows all in one place, several are asked step by step. */ list: Venue[]; to?: string }
const one = <T,>(l: T[]) => (new Set(l).size === 1 ? l[0] : undefined)
/** How a venue takes bookings, in one line. */
export const rulesNow = (x: C.Ctx, v: Venue) => [x.t(`ru_c_${confirms(v)}`), v.cancel_hours ? x.t('s_cancel_n', { n: v.cancel_hours }) : x.t('s_cancel0'), x.t('s_hold_n', { n: v.hold_minutes })].join(x.comma)
export const depositNow = (x: C.Ctx, v: Venue) => v.deposit_percent ? [`${v.deposit_percent}%`, v.pay_to].filter(Boolean).join(x.comma) : x.t('dp_0')
export const taxNow = (x: C.Ctx, v: Venue) => v.tax_percent ? x.t('tx_in', { n: `${v.tax_percent}%` }) : x.t('tx_in0')
export const Rules = ({ x, list, to = `/manage/${list[0]!.slug}/settings` }: { x: C.Ctx } & Many) => { const { t } = x, who = one(list.map(confirms)), hold = one(list.map((v) => v.hold_minutes)), cancel = one(list.map((v) => v.cancel_hours)), many = list.length > 1, each = (say: (v: Venue) => string) => t('gd_keep', { s: list.map((v) => `${C.venueName(x, v)}: ${say(v)}`).join(x.comma) })
  const Who = () => <fieldset class="opts"><legend class={many ? 'sr' : undefined}>{t('ru_confirm')}</legend>{!who && <label class="opt"><input type="radio" name="confirm" value="" checked /><span><b>{t('gd_leave')}</b><small>{list.map((v) => `${C.venueName(x, v)}: ${t(`ru_c_${confirms(v)}`)}`).join(x.comma)}</small></span></label>}{['me', 'known', 'all'].map((k) => <label class="opt"><input type="radio" name="confirm" value={k} checked={who === k} /><span><b>{t(`ru_c_${k}`)}</b><small>{t(`ru_c_${k}_s`)}</small></span></label>)}</fieldset>
  const Hold = () => <Rule x={x} icon="clock" k="ru_hold" name="hold" of="minute" n={hold} start={list[0]!.hold_minutes} keep={each((v) => amount(x, v.hold_minutes, 'minute'))} by={15} min={15} max={1440} />
  const Cancel = () => <Rule x={x} icon="undo" k="ru_cancel" name="cancel_hours" of="hour" n={cancel} start={list[0]!.cancel_hours} keep={each((v) => v.cancel_hours ? amount(x, v.cancel_hours, 'hour') : t('ru_cancel_0'))} by={1} max={72} />
  if (!many) return <form class="f" method="post" action={to}><Who /><div class="rules"><Hold /><Cancel /></div><button class="btn">{t('save')}</button></form>
  return <Guide x={x} id="rules" to={to} save={t('save')} steps={[{ k: 'confirm', title: t('gd_confirm'), body: <Who /> }, { k: 'hold', title: t('gd_hold'), body: <div class="rules bare"><Hold /></div> }, { k: 'cancel', title: t('gd_cancel'), body: <div class="rules bare"><Cancel /></div> },
    { k: 'where', title: t('gd_where'), text: t('gd_where_s'), body: <Effects x={x} list={list.map((v): Now => ({ v, now: { confirm: confirms(v), hold: v.hold_minutes, cancel_hours: v.cancel_hours }, says: rulesNow(x, v) }))} fields={{ confirm: { l: t('ru_confirm') }, hold: { l: t('ru_hold'), unit: 'minute' }, cancel_hours: { l: t('gd_cancel_l'), unit: 'hour', none: t('gd_cancel_0') } }} /> }]} /> }
export const Deposit = ({ x, list, to = `/manage/${list[0]!.slug}/settings` }: { x: C.Ctx } & Many) => { const { t } = x, n = one(list.map((v) => v.deposit_percent)), pay = one(list.map((v) => v.pay_to)), many = list.length > 1
  const Much = () => <Rule x={x} icon="coins" k="ru_deposit" name="deposit" of="percent" n={n} start={list[0]!.deposit_percent} need keep={t('gd_pick_n')} by={5} max={100} />
  const Pay = () => <div class="rule"><Tile icon="send" /><label for="pay_to"><b>{t('ru_pay_to')}</b><small>{t(pay === undefined ? 'gd_pay_own' : 'ru_pay_to_s')}</small></label><input id="pay_to" name="pay_to" maxlength={80} dir="auto" value={pay} placeholder={t('pay_to_eg')} data-needs={many && list.some((v) => !v.pay_to) ? 'deposit' : undefined} /></div>
  if (!many) return <form class="f" method="post" action={to}><div class="rules"><Much /><Pay /></div><button class="btn">{t('save')}</button></form>
  return <Guide x={x} id="deposit" to={to} save={t('save')} steps={[{ k: 'much', title: t('gd_dp_much'), body: <div class="rules bare"><Much /></div> }, { k: 'pay', title: t('gd_pay'), body: <div class="rules bare"><Pay /></div> },
    { k: 'where', title: t('gd_where'), text: t('gd_where_s'), body: <Effects x={x} list={list.map((v): Now => ({ v, now: { deposit: v.deposit_percent, pay_to: v.pay_to }, says: depositNow(x, v) }))} fields={{ deposit: { l: t('ru_deposit'), unit: 'percent', none: t('dp_0') }, pay_to: { l: t('gd_pay_l'), none: t('gd_nowhere') } }} /> }]} /> }
/** The tax inside the prices of several venues. The official invoices are set at each venue, because each has its own keys. */
export const TaxAll = ({ x, list, to, state }: { x: C.Ctx; list: Venue[]; to: string; /** How each venue's tax invoices stand. Left out where this site doesn't have them yet. */ state?: (v: Venue) => string }) => { const { t } = x, n = one(list.map((v) => v.tax_percent))
  return <><Guide x={x} id="tax" to={to} save={t('save')} cur={one(list.map((v) => v.currency)) ?? list[0]!.currency} steps={[{ k: 'much', title: t('gd_tx_much'), body: <><div class="rules bare"><Rule x={x} icon="percent" k="ru_tax" name="tax" of="percent" n={n} start={list[0]!.tax_percent} need keep={t('gd_pick_n')} by={1} max={50} /></div><p class="soft hint" data-eg hidden></p></> },
    { k: 'where', title: t('gd_where'), text: t('gd_where_s'), body: <Effects x={x} list={list.map((v): Now => ({ v, now: { tax: v.tax_percent }, says: taxNow(x, v) }))} fields={{ tax: { l: t('gd_tx_l'), unit: 'percent', none: t('tx_in0') } }} /> }]} />
    <section class="stack sub"><div class="stack tight"><h4>{t('tx_title')}</h4><p class="soft hint">{t(state ? 'gd_tx_own' : 'coming')}</p></div>{state && <ul class="list lands">{list.map((v) => <li><span><b>{C.venueName(x, v)}</b><small>{state(v)}</small></span><a class="btn quiet sm" href={settingUrl(v.slug, 'tax')}>{t('tx_open')}</a></li>)}</ul>}</section></> }

/** How many players a game needs before it goes ahead: all of a small one, most of a large one. */
const enough = (spots: number) => spots <= 4 ? spots : Math.round(spots * 0.8)
export const Weekly = ({ x, v, courts, list, color }: { color: Color; x: C.Ctx; v: Venue; courts: Court[]; list: Data[] }) => {
  const { t } = x, names = dayNames(x.lang), full = dayNames(x.lang, 'long'), usable = courts.filter((c) => c.active), of = (c: Court) => DEFAULT_SPOTS[c.sport as keyof typeof DEFAULT_SPOTS], spots = usable[0] ? of(usable[0]) : 4
  /** One line of the sentence: its word, and what to choose after it. */
  const Say = ({ word, children }: { word: string; children?: Child }) => <div class="ogl"><b aria-hidden="true">{word}</b>{children}</div>
  const Count = ({ id, name, k, value, min }: { id: string; name: string; k: string; value: number; min: number }) => <div class="ogl"><label for={id}>{t(k)}</label><Num x={x} id={id} name={name} value={value} by={1} min={min} max={40} /></div>
  return <><ol class="how3">{([['late', 1], ['teams', 2], ['undo', 3]] as const).map(([icon, n]) => <li><Tile icon={icon} /><span><b>{t(`og_${n}`)}</b><small>{t(`og_${n}s`)}</small></span></li>)}</ol>
    {!x.players && <p class="note">{t('og_wait')}</p>}
    {list.length > 0 && <ul class="list games">{list.map((o) => <li><Facts items={[[t('og_when'), <>{full[o.weekday]} {C.fmtTime(at(today(v.tz), o.start_min, v.tz), x.lang, v.tz)}</>], [t('court'), courts.filter((c) => c.id === o.court_id).map((c) => <CourtTag c={c} color={color(c.id)} />)], [t('og_pays'), o.share_minor > 0 ? C.money(x.lang, o.share_minor, v.currency) : t('p_free')], [t('og_need'), t('og_need_n', { m: o.min_players, n: o.spots })]]} />
      <div class="row">{o.mode !== 'casual' && <span class="tag">{t(o.mode)}</span>}{x.players && o.next_id && <a class="btn quiet sm" href={`/games/${o.next_id}`}>{t('open_see')}</a>}<C.Post to={`/manage/${v.slug}/open/${o.id}/stop`} label={t('open_stop')} cls="bad sm" /></div></li>)}</ul>}
    {v.status !== 'live' || !usable.length ? <p class="soft">{t('open_live')}</p> : <details class="unfold og"><summary class="btn"><span>{t('og_add')}</span><i>{t('cancel')}</i></summary><form class="f" method="post" action={`/manage/${v.slug}/open`} data-weekly data-cur={v.currency}>
      <Say word={t('og_every')}><Pills name="weekday" legend={t('day_l')} bare options={names.map((n, i) => [i, n, { 'data-full': full[i]! }])} /></Say>
      <Say word={t('og_at')}><input type="time" name="time" aria-label={t('time')} value="18:00" required /></Say>
      <Say word={t('og_for')}><Pills name="minutes" legend={t('length')} bare value={90} options={[60, 90, 120].map((n) => [n, t('minutes', { n })])} /></Say>
      <Say word={t('og_on')}><CourtPick label={t('court')} bare courts={usable} value={usable[0]!.id} color={color} data={(c) => ({ 'data-spots': of(c), 'data-need': enough(of(c)), 'data-name': c.name })} /></Say>
      <details class="ogmore"><summary>{t('og_more')}</summary><div>
        <Count id="og-spots" name="spots" k="og_room" min={2} value={spots} /><Count id="og-need" name="need" k="og_least" min={1} value={enough(spots)} />
        <div class="ogl"><label for="share">{t('og_pays')}</label><span class="ogpay"><Cash x={x} v={v} id="share" name="share" near={5000} /><small>{t('og_share_s')}</small></span></div>
        <div class="ogl"><b aria-hidden="true">{t('og_kind')}</b><Pills name="mode" legend={t('og_kind')} bare value="casual" options={['casual', 'ranked', 'arcade'].map((m) => [m, t(m)])} /></div></div></details>
      <div class="ogend"><p class="js" hidden aria-live="polite"><b data-sum={t('og_sum', { d: '{d}', a: '{a}', b: '{b}', c: '{c}' })} data-none={t('og_sum0')}></b><small data-sum={t('og_sum2', { n: '{n}', p: '{p}', m: '{m}' })} data-free={t('og_sum2f', { n: '{n}', m: '{m}' })} data-equal={t('og_equal')}></small></p><button class="btn">{t('og_go')}</button></div></form></details>}</>
}

/** One kind of people who work at the venue: what they are called, how many there are and what they can do. */
const Crew = ({ title, n, can, cls = '', children }: { title: string; n: number; can: string; cls?: string; children: Child }) => <section class={`stack crew ${cls}`}><div class="crewh"><h4>{title} {n > 0 && <span class="num soft">{n}</span>}</h4><p class="soft">{can}</p></div>{children}</section>
/** WhatsApp with the invitation for a manager. The one who presses sends it. */
export const askManager = (x: C.Ctx, base: string, i: Pick<Invite, 'phone' | 'token'>, venues: Venue[]) => waLink(x.t('mg_wa', { b: BRAND, n: x.user!.name, v: venues.map((v) => C.venueName(x, v)).join(x.comma), u: `${base}/run/${i.token}` }), i.phone)
export const askCashier = (x: C.Ctx, base: string, c: Pick<Cashier, 'name' | 'phone' | 'token'>, v: Venue) => waLink(x.t('ca_wa', { n: c.name, v: C.venueName(x, v), u: `${base}/desk/connect#${c.token}` }), c.phone ?? '')
/** Who works at the counter. Each has a link of their own, which connects one phone. `all`: on the page for every venue, so each says where they work. */
const Cashiers = ({ x, base, list, all }: { x: C.Ctx; base: string; list: { v: Venue; cashiers: Cashier[] }[]; all?: boolean }) => {
  const { t } = x, to = all ? '/manage/settings/cashiers' : `/manage/${list[0]!.v.slug}/cashiers`, rows = list.flatMap(({ v, cashiers }) => cashiers.map((c) => ({ v, c }))), at = (v: Venue): Record<string, string | number> => (all ? { all: 1, venue: v.slug } : {})
  return <Crew title={t('ca_title')} n={rows.length} can={t('ca_s')} cls="cashiers">
    {rows.length > 0 && <ul class="list mgrs">{rows.map(({ v, c }) => { const url = c.token && `${base}/desk/connect#${c.token}`; return <li><span class="who"><Tile icon={c.seen_at ? 'phone' : 'clock'} /><span><b>{c.name}</b><small class="num">{t('ca_is')}. {all && <>{C.venueName(x, v)}. </>}{c.seen_at ? t('ca_on', { w: `${C.fmtDay(c.seen_at, x.lang, v.tz, t)} ${C.fmtTime(c.seen_at, x.lang, v.tz)}` }) : url ? t('ca_waits', { d: C.fmtDay(c.token_until!, x.lang, v.tz) }) : t('ca_off')}</small>{c.pin && <small class="num">{t('ca_pin')} <b dir="ltr">{c.pin}</b></small>}</span></span>
      <div class="row">{url ? <><a class="btn say sm" href={askCashier(x, base, c, v)} rel="noopener" target="_blank"><C.Icon name="chat" />{t('mg_send')}</a><a class="btn quiet sm" href={url} data-link={t('ca_copied', { n: c.name })}>{t('bl_copy')}</a></> : <C.Post to={`${to}/${c.id}/link`} label={t('ca_new')} fields={at(v)} />}<C.Post to={`${to}/${c.id}/pin`} label={t('ca_pin_new')} fields={at(v)} />
        <details class="sure"><summary class="btn quiet sm">{t('v_remove')}</summary><div class="stack"><p>{t('ca_remove_s', { n: c.name })}</p><div class="row"><C.Post to={`${to}/${c.id}/remove`} label={t('mg_remove_yes')} cls="bad sm" fields={at(v)} /><C.Shut label={t('sure_no')} /></div></div></details></div></li> })}</ul>}
    {rows.some((r) => r.c.token) && <p class="soft hint">{t('ca_once')}{base.startsWith('http:') && ` ${t('bl_local')}`}</p>}
    <details class="unfold" open={!rows.length}><summary class="btn">{t('ca_add')}</summary><form class="f" method="post" action={to}>{all && <label>{t('venue_l')}<select name="venue">{list.map(({ v }) => <option value={v.slug}>{C.venueName(x, v)}</option>)}</select></label>}
      <div class="cols"><label>{t('dk_person_l')}<input name="name" minlength={2} maxlength={40} dir="auto" autocomplete="off" required /></label><label>{t('ca_phone')}<input name="phone" type="tel" inputmode="tel" autocomplete="off" dir="ltr" pattern="[+0-9٠-٩ \(\)\-]{7,20}" placeholder="079 123 4567" required /></label></div><p class="soft hint">{t('ca_only')}</p><div class="row"><button class="btn say" name="send" value="1" data-say formtarget="_blank"><C.Icon name="chat" />{t('mg_send')}</button><C.Shut label={t('cancel')} sm={false} /></div></form></details></Crew>
}

export const People = ({ x, v, base, people, asked, cashiers }: { cashiers: Cashier[]; x: C.Ctx; v: Venue; base: string; people: { id: number; name: string }[]; asked: Invite[] }) => {
  const { t } = x, alone = people.length < 2
  return <><Crew title={t('mg_title')} n={people.length} can={t('mg_can')}>
    <ul class="list mgrs">{people.map((p) => { const me = p.id === x.user!.id; return <li><span class="who"><Tile icon="me" /><span><b>{p.name}{me && ` (${t('v_you')})`}</b><small>{t('mg_is')}</small></span></span>
      {(!alone || x.user!.is_admin) && <details class="sure"><summary class="btn quiet sm">{t(me ? 'v_leave' : 'v_remove')}</summary><div class="stack"><p>{t(me ? 'mg_leave_s' : 'mg_remove_s', { n: p.name })} {t('v_people_text')}</p><div class="row"><C.Post to={`/manage/${v.slug}/people/${p.id}/remove`} label={t(me ? 'mg_leave_yes' : 'mg_remove_yes')} cls="bad sm" /><C.Shut label={t('sure_no')} /></div></div></details>}</li> })}
      {asked.map((i) => <li><span class="who"><Tile icon="clock" /><span><b><bdi dir="ltr">{i.phone}</bdi></b><small>{t('mg_waits', { d: C.fmtDay(i.expires_at, x.lang, v.tz) })}</small></span></span>
        <div class="row"><a class="btn say sm" href={askManager(x, base, i, [v])} rel="noopener" target="_blank"><C.Icon name="chat" />{t('mg_send')}</a><C.Post to={`/manage/${v.slug}/people/invites/${i.id}/cancel`} label={t('mg_back')} /></div></li>)}</ul>
    {asked.length > 0 && <p class="soft hint">{t('say_opens')}{base.startsWith('http:') && ` ${t('bl_local')}`}</p>}
    <details class="unfold"><summary class="btn">{t('mg_add')}</summary><form class="f" method="post" action={`/manage/${v.slug}/people`}><div class="inline"><label>{t('mg_phone')}<input name="phone" type="tel" inputmode="tel" autocomplete="off" dir="ltr" placeholder="079 123 4567" required /></label><button class="btn say" name="send" value="1" data-say formtarget="_blank"><C.Icon name="chat" />{t('mg_send')}</button><C.Shut label={t('cancel')} sm={false} /></div><p class="soft hint">{t('mg_how')}</p></form></details></Crew><Cashiers x={x} base={base} list={[{ v, cashiers }]} /></>
}
/** Who can manage the venues, on the page for all of them: each person once, with the venues they are in. */
export const PeopleAll = ({ x, base, rows }: { x: C.Ctx; base: string; rows: { v: Venue; people: { id: number; name: string }[]; asked: Invite[]; cashiers: Cashier[] }[] }) => {
  const { t } = x, to = '/manage/settings/people', named = (l: Venue[]) => l.length === rows.length ? t('mg_every') : l.map((v) => C.venueName(x, v)).join(x.comma)
  const people = [...new Map(rows.flatMap((r) => r.people.map((p) => [p.id, p]))).values()], asked = [...Map.groupBy(rows.flatMap((r) => r.asked.map((i) => ({ ...i, v: r.v }))), (i) => i.phone).values()]
  return <><Crew title={t('mg_title')} n={people.length} can={t('mg_can')}>
    <ul class="list mgrs">{people.map((p) => { const me = p.id === x.user!.id; return <li><span class="who"><Tile icon="me" /><span><b>{p.name}{me && ` (${t('v_you')})`}</b><small>{t('mg_is')}. {named(rows.filter((r) => r.people.some((o) => o.id === p.id)).map((r) => r.v))}</small></span></span>
      {!me && <details class="sure"><summary class="btn quiet sm">{t('v_remove')}</summary><div class="stack"><p>{t('mg_all_off', { n: p.name })} {t('v_people_text')}</p><div class="row"><C.Post to={`${to}/${p.id}/remove`} label={t('mg_remove_yes')} cls="bad sm" /><C.Shut label={t('sure_no')} /></div></div></details>}</li> })}
      {asked.map((l) => <li><span class="who"><Tile icon="clock" /><span><b><bdi dir="ltr">{l[0]!.phone}</bdi></b><small>{named(l.map((i) => i.v))}{x.comma}{t('mg_waits', { d: C.fmtDay(l[0]!.expires_at, x.lang, l[0]!.v.tz) })}</small></span></span>
        <div class="row"><a class="btn say sm" href={askManager(x, base, l[0]!, l.map((i) => i.v))} rel="noopener" target="_blank"><C.Icon name="chat" />{t('mg_send')}</a><C.Post to={`${to}/cancel`} label={t('mg_back')} fields={{ phone: l[0]!.phone }} /></div></li>)}</ul>
    {asked.length > 0 && <p class="soft hint">{t('say_opens')}{base.startsWith('http:') && ` ${t('bl_local')}`}</p>}
    <details class="unfold"><summary class="btn">{t('mg_add')}</summary><form class="f" method="post" action={to}><div class="inline"><label>{t('mg_phone')}<input name="phone" type="tel" inputmode="tel" autocomplete="off" dir="ltr" placeholder="079 123 4567" required /></label><button class="btn say" name="send" value="1" data-say formtarget="_blank"><C.Icon name="chat" />{t('mg_send')}</button><C.Shut label={t('cancel')} sm={false} /></div><p class="soft hint">{t('mg_all_how')}</p></form></details></Crew><Cashiers x={x} base={base} list={rows} all /></>
}
/** What the person who was asked sees. It says the same to everybody who holds the link and is not that person. */
export const Asked = ({ x, i, demo, fresh, used, f = {} }: { x: C.Ctx; demo: boolean; /** They can open their account right here. */ fresh?: boolean; /** Their number has an account, so they need its link first. */ used?: boolean; f?: { name?: string; phone?: string }; i: { venue: Venue; also: { venue: Venue }[]; by: string | null; asked: string | null; phone: string; token: string } }) => {
  const { t } = x, v = C.venueName(x, i.venue), here = `/run/${i.token}`, next = encodeURIComponent(here), right = x.user?.phone === i.phone
  const title = i.asked ? t('rd_title', { v }) : t('iv_title', { v })
  return <C.Page x={x} title={title} narrow lean><h1>{title}</h1><section class="panel stack wide"><p>{i.asked ? t('rd_text', { n: `\u2068${i.asked}\u2069` }) : <>{i.by ? t('iv_by', { n: i.by }) : t('iv_by0')} {t('mg_can2')}</>}</p>
    {right && i.also.length > 0 && <p>{t('iv_also', { v: i.also.map((o) => C.venueName(x, o.venue)).join(x.comma) })}</p>}
    {right ? <C.Post to={here} label={t(i.asked ? 'rd_open' : 'iv_yes')} cls="full" /> : used ? <><p>{t('rd_used')}</p><C.Post to="/login/link" fields={{ phone: i.phone }} label={t('si_send')} cls="full" /></> : fresh ? <><p>{t(i.asked ? 'rd_new' : 'iv_new', { p: hidden(i.phone) })}</p><form class="f" method="post" action={`${here}/new`}>{i.asked ? <input type="hidden" name="name" value={i.asked} /> : <label>{t('name')}<input name="name" autocomplete="name" minlength={2} maxlength={60} value={f.name} required /></label>}<label>{t('phone')}<input name="phone" type="tel" autocomplete="tel" dir="ltr" value={f.phone} required /></label><label class="check"><input type="checkbox" name="agree" value="1" required /><span>{t('agree')} <a href="/privacy" target="_blank">{t('privacy_read')}</a></span></label><button class="btn full">{t(i.asked ? 'rd_open' : 'iv_yes')}</button></form><p class="soft hint">{t('iv_have')} <a href={`/login?next=${next}`}>{t('sign_in')}</a></p></>
      : <><p>{t(x.user ? 'iv_wrong' : 'iv_sign', { p: hidden(i.phone) })}</p>{!x.user || demo ? <a class="btn full" href={`/login?${x.user ? 'switch=1&' : ''}next=${next}`}>{t('sign_in')}</a> : <><p class="soft">{t('iv_out')}</p><a class="btn quiet full" href="/logout">{t('sign_out')}</a></>}</>}
    <p class="soft hint">{t('iv_no')}</p></section></C.Page>
}
