/** Get found on Google: the steps for a venue, in its settings. We do what we can (texts, links, a message to send), and the venue does the rest on its own pages. */
import type { Child } from 'hono/jsx'
import type * as B from '../core/bookings.ts'
import { FOUND, doneOf, missingOf, profilesOf, type FoundStep } from '../core/found.ts'
import { linksOf, type LinkKind } from '../core/links.ts'
import type * as V from '../core/venues.ts'
import { openText } from './hours.tsx'
import { Copy, LINK_ICON, bookLink, placeOf, waLink } from './link.tsx'
import { settingUrl } from './setup.tsx'
import * as C from './ui.tsx'

type Stats = Awaited<ReturnType<typeof B.linkStats>>
const cameBy = (stats: Stats) => stats.find((s) => s.channel === 'google')?.n ?? 0
/** How far a venue is, for the row in its settings. */
export const foundNow = (x: C.Ctx, v: V.Venue, courts: V.Court[], stats: Stats) => { const n = doneOf(v, courts.length, cameBy(stats)).length; return n === FOUND.length ? x.t('gf_all') : x.t('gf_n', { n, m: FOUND.length }) }

const PIN = 'M0 0c-9-12-19-20-19-33a19 19 0 0 1 38 0c0 13-10 21-19 33z'
/** Small drawings of what to look for. Our own, not a picture of anybody's page. Their colours are in app.css, so they fit both looks. */
const Sketch = ({ name }: { name: string }) => { const map = <><rect class="g" width="240" height="150" rx="12" /><path class="park" d="M0 92h62v58H12a12 12 0 0 1-12-12zM150 0h48v44h-48z" /><path class="road" d="M0 82h240M72 0v150M140 0v150M140 54h100" /></>, court = <path class="ink" d="M-10-41h20v14h-20zM0-41v14" />
  return <svg class="sketch" viewBox="0 0 240 150" aria-hidden="true">{
    name === 'google1' ? <>{map}<ellipse class="shade" cx="106" cy="112" rx="14" ry="4" /><g transform="translate(106 112) scale(1.5)"><path class="solid" d={PIN} />{court}</g></>
    : name === 'google2' ? <>{map}<g transform="translate(72 116) scale(1.4)"><path class="solid" d={PIN} />{court}</g><circle class="yes" cx="98" cy="50" r="13" /><path class="ink big" d="m92 50 4.500 4.500 8-9" /><rect class="paper" x="140" y="38" width="56" height="92" rx="9" /><path class="line" d="M150 60v-8h8M186 60v-8h-8M150 98v8h8M186 98v8h-8" /><path class="solid" d="M155 72h26v16h-26z" /><circle class="rec" cx="168" cy="118" r="5" /></>
    : name === 'google3' ? <>{map}<g transform="translate(52 74)"><path class="solid" d={PIN} />{court}</g><rect class="paper" x="92" y="24" width="124" height="102" rx="10" /><path class="bar" d="M106 44h62" /><path class="bar thin" d="M106 60h90M106 73h70" /><rect class="press" x="106" y="88" width="96" height="24" rx="7" /><path class="ink big" d="M130 100h48" /></>
    : name === 'instagram' ? <><rect class="g" width="240" height="150" rx="12" /><path class="paper" d="M66 150V28a14 14 0 0 1 14-14h80a14 14 0 0 1 14 14v122z" /><circle class="solid" cx="92" cy="44" r="13" /><path class="bar" d="M116 38h40" /><path class="bar thin" d="M116 51h28" /><rect class="press" x="79" y="70" width="82" height="20" rx="7" /><path class="ink big" d="M98 80h44" /><path class="tile" d="M79 102h24v24H79zM108 102h24v24h-24zM137 102h24v24h-24z" /></>
    : <><rect class="g" width="240" height="150" rx="12" /><rect class="paper" x="28" y="20" width="184" height="112" rx="10" /><path class="line" d="M28 42h184" /><path class="dots" d="M41 31h.01M52 31h.01M63 31h.01" /><path class="bar" d="M46 62h76" /><path class="bar thin" d="M46 78h100M46 90h84" /><rect class="press" x="46" y="102" width="70" height="20" rx="7" /><path class="ink big" d="M62 112h38" /><path class="tile" d="M160 56h38v64h-38z" /></>}</svg> }
const Lines = ({ x, of }: { x: C.Ctx; of: string }) => <ul class="plain-list">{[1, 2, 3].map((n) => <li>{x.t(`${of}${n}`)}</li>)}</ul>

export const Found = ({ x, v, courts, base, stats, real }: { x: C.Ctx; v: V.Venue; courts: V.Court[]; base: string; stats: Stats; /** The links may stand on real pages. Those of a trial may not. */ real: boolean }) => {
  const { t } = x, name = C.venueName(x, v), came = cameBy(stats), done = doneOf(v, courts.length, came), first = FOUND.find((k) => !done.includes(k)), missing = missingOf(v, courts.length), pages = new Map(linksOf(v).map((l) => [l.kind, l])), maps = pages.get('google')?.url
  const city = x.cities.find((c) => c.id === v.city_id), place = [v.area && C.areaName(x, v.area), city && C.venueName(x, city)].filter(Boolean).join(x.comma), about = v.about || t('gf_about', { n: name, p: place, s: v.sports.map((s) => C.sportName(t, s)).join(x.comma) })
  /** What goes onto somebody else's site. A test address must not end up there, so on a trial it can be seen and not copied. */
  const Out = ({ k, html }: { k: B.Channel; html?: boolean }) => { const url = bookLink(base, v.slug, k), value = html ? `<a href="${url}">${t('book_court')}</a>` : url; return real ? <Copy x={x} value={value} label={t(`ch_${k}`)} /> : <p class="soft trial" dir="ltr">{value}</p> }
  const Text = ({ k, value, long }: { k: string; value: string; long?: boolean }) => <div class="stack tight"><b>{t(k)}</b><Copy x={x} value={value} label={t(k)} long={long} /></div>
  const Help = ({ draw, children }: { draw: string; children?: Child }) => <div class="how2"><div class="stack">{children}</div><Sketch name={draw} /></div>
  const Steps = ({ of }: { of: string }) => <ol class="plain-list">{[1, 2, 3].map((n) => <li>{t(`bl_${of}${n}`)}</li>)}</ol>
  /** Where their page is, which customers then see. */
  const Mine = ({ k }: { k: LinkKind }) => { const l = pages.get(k), typed = l ? (['website', 'google'].includes(k) ? l.kept : `@${l.kept}`) : ''; return <form class="stack tight" method="post" action={`/manage/${v.slug}/links`}><input type="hidden" name="kind" value={k} /><div class="inline"><label>{t(k === 'google' ? 'ln_maps' : k === 'website' ? 'ln_address' : 'ln_name')}<input name="link" dir="ltr" maxlength={500} autocomplete="off" autocapitalize="off" spellcheck={false} value={typed} placeholder={k === 'website' ? 'yourvenue.com' : k === 'google' ? 'https://maps.app.goo.gl/…' : '@yourvenue'} /></label><button class="btn quiet">{t('save')}</button></div>
    {l && <p class="soft">{t('ln_shown')} <a href={l.url} target="_blank" rel="noopener nofollow ugc">{t('ln_open')} ↗</a></p>}</form> }
  // Both ways in one place: their page shown to customers, and the booking link put on their page.
  const Place = ({ k, children }: { k: LinkKind; children?: Child }) => { const l = pages.get(k); return <details class="item page" id={`page-${k}`}><summary><span class="cname"><C.Icon name={LINK_ICON[k]} /><b>{t(`link_${k}`)}</b></span>{l ? <span class="kept" dir="ltr">{['website', 'google'].includes(k) ? l.kept.replace(/^https:\/\/(www\.)?/, '') : `@${l.kept}`}</span> : <span class="soft">{t('ln_add')}</span>}</summary><div class="f-more stack">
    <div class="stack tight"><h4>{t('ln_show')}</h4><Mine k={k} /></div><div class="stack tight"><h4>{t('ln_back')}</h4>{children}</div></div></details> }
  /** One step is open, the others are a line. */
  const Step = ({ k, children }: { k: FoundStep; children?: Child }) => { const yes = done.includes(k), ticked = v.found_done.includes(k); return <li class={yes ? 'done' : ''} id={`found-${k}`}><details name="found" open={k === first}><summary><h3>{t(`gf_${k}`)}</h3>{yes && <span class="tag ok">{t('gg_yes')}</span>}</summary><div class="fstep stack">{children}
    {k !== 'page' && (ticked || !yes) && <form method="post" action={`/manage/${v.slug}/found`}><input type="hidden" name="step" value={k} /><button class="btn quiet" data-step name="on" value={ticked ? 0 : 1}>{t(ticked ? 'gg_undo' : 'gg_done')}</button></form>}</div></details></li> }
  return <div class="stack wide">
    <div class="stack tight"><p>{t('gf_lead')}</p><p class="soft">{t('gf_true')} <a href={`https://support.google.com/business/answer/7091?hl=${x.lang}`} target="_blank" rel="noopener">{t('gf_more')} ↗</a></p></div>
    {!real && <p class="note">{t('gf_trial')}</p>}
    <ol class="path">
      <Step k="page"><p>{t('gf_page_s')}</p>{missing.length ? <ul class="plain-list">{missing.map((m) => <li><a href={m === 'live' ? `/manage/${v.slug}/setup#live` : settingUrl(v.slug, m === 'court' ? 'new-court' : 'about')}>{t(`gf_m_${m}`)}</a></li>)}</ul> : <p>{t('gf_page_ok')}</p>}</Step>
      <Step k="claim"><Help draw="google1"><h4>{t('gg_1')}</h4><p>{t('gg_1s')}</p><div class="row"><a class="btn" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, v.area].filter(Boolean).join(' '))}`} target="_blank" rel="noopener">{t('gg_1b')}</a><a class="btn quiet" href="https://business.google.com/add" target="_blank" rel="noopener">{t('gg_1c')}</a></div></Help>
        <Help draw="google2"><h4>{t('gg_2')}</h4><p>{t('gg_2s')}</p><details><summary>{t('gg_video')}</summary><ul class="plain-list f-more">{[1, 2, 3].map((n) => <li>{t(`gg_v${n}`)}</li>)}</ul></details><p><a href={`https://support.google.com/business/answer/7107242?hl=${x.lang}`} target="_blank" rel="noopener">{t('gg_help')} ↗</a></p></Help>
        <div class="stack tight page" id="page-google"><h4>{t('gf_claim_h')}</h4><p>{t('gf_claim_save')}</p><Mine k="google" /></div></Step>
      <Step k="profile"><p>{t('gf_profile_s')}</p><div class="ftexts"><Text k="gf_p_name" value={name} />{v.phones[0] && <Text k="gf_p_phone" value={v.phones[0]} />}{placeOf(x, v) && <Text k="gf_p_address" value={placeOf(x, v)} />}{pages.has('website') && <Text k="gf_p_site" value={pages.get('website')!.url} />}<Text k="gf_p_about" value={about} long />{courts.length > 0 && <div class="stack tight"><b>{t('gf_p_hours')}</b><p>{openText(x, Math.min(...courts.map((c) => c.open_min)), Math.max(...courts.map((c) => c.close_min)))}</p></div>}</div><Lines x={x} of="gf_p_" /></Step>
      <Step k="button"><Help draw="google3">{came > 0 && <p>{t('gf_came', { n: came })}</p>}<p>{t('gg_3s')}</p><Out k="google" /><p class="soft">{t('gf_button_no')}</p></Help></Step>
      <Step k="pages"><p>{t('gf_pages_s')}</p><div class="stack">
        <Place k="instagram"><Help draw="instagram"><Steps of="ig" /><Out k="instagram" /></Help></Place>
        <Place k="facebook"><Steps of="fb" /><Out k="facebook" /></Place>
        <Place k="tiktok"><Steps of="tt" /><Out k="tiktok" /></Place>
        <Place k="website"><Help draw="website"><p>{t('bl_web')}</p><Out k="website" html /></Help></Place></div>
        <h4>{t('gf_soc')}</h4>{profilesOf(v).length ? <><p>{t('gf_soc_s')}</p><div class="ftexts">{profilesOf(v).map((l) => <Text k={`link_${l.kind}`} value={l.url} />)}</div></> : <p class="soft">{t('gf_soc0')}</p>}</Step>
      <Step k="reviews"><p>{t('gf_reviews_s')}</p>{maps ? <><Copy x={x} value={t('gf_ask', { v: name, u: maps })} label={t('gf_reviews')} long /><div class="row"><a class="btn say" href={waLink(t('gf_ask', { v: name, u: maps }))} rel="noopener" target="_blank"><C.Icon name="chat" />{t('bl_send')}</a></div></> : <p>{t('gf_ask0')} <a href={settingUrl(v.slug, 'found', 'page-google')}>{t('gf_ask0_b')}</a></p>}<Lines x={x} of="gf_r_" /></Step></ol>
    <section class="stack tight sub"><h4>{t('gf_keep')}</h4><Lines x={x} of="gf_k_" /></section></div>
}
