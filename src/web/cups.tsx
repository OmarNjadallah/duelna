/** Tournaments: the list, starting one, and the bracket. */
import { AppError, addDays, isSport, parseTime, today } from '../core/base.ts'
import * as K from '../core/cups.ts'
import * as M from '../core/matches.ts'
import * as V from '../core/venues.ts'
import type { App, Kit } from './app.tsx'
import type { T } from './i18n.ts'
import * as C from './ui.tsx'

/** Rounds are named from the end, the way people say them. */
export const roundName = (t: T, round: number, all: number) => t(['final', 'semi', 'quarter', 'last16'][all - round] ?? 'last16')
const where = (x: C.Ctx, c: K.Cup) => C.venueName(x, { name_en: c.place_en ?? c.area, name_ar: c.place_ar ?? C.areaName(x, c.area) })

export const CupCard = ({ x, c }: { x: C.Ctx; c: K.Cup }) => <a class="rank cup" href={`/cups/${c.id}`}><Trophy /><span><small>{x.t(c.sport)}</small><b>{c.name}</b>
  <small>{c.status === 'done' ? x.t('cup_winner', { w: c.winner ?? '' }) : c.status === 'running' ? x.t('cup_running') : `${C.fmtDay(c.starts_at, x.lang, c.tz, x.t)} · ${x.t('cup_teams_n', { n: c.teams, m: c.size })}`}</small></span></a>
const Trophy = () => <svg width="52" height="52" viewBox="0 0 48 48" aria-hidden="true"><path d="M13 6h22v13a11 11 0 0 1-22 0z" fill="#f2cd4e" /><path d="M13 10H6c0 8 3 12 8 13M35 10h7c0 8-3 12-8 13" fill="none" stroke="#b98a10" stroke-width="3" /><path d="M21 29h6v7h6v5H15v-5h6z" fill="#b98a10" /></svg>

export function registerCups(app: App, { db, cfg, me, id, form, go }: Kit) {
  app.get('/cups', async (c) => {
    const x = c.get('x'), { t } = x, sport = isSport(c.req.query('sport')) ? c.req.query('sport') : undefined, list = await K.listCups(db, x.city, sport)
    return c.html(<C.Page x={x} title={t('cups')} nav="teams"><div class="row between"><h1>{t('cups')}</h1><a class="btn" href={sport ? `/cups/new?sport=${sport}` : '/cups/new'}>{t('cup_new')}</a></div><C.Chips x={x} base="/cups" sport={sport} />
      {list.length ? <div class="cards">{list.map((k) => <CupCard x={x} c={k} />)}</div> : <p class="panel">{t('cups_none')}</p>}</C.Page>)
  })
  app.get('/cups/new', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x, q = c.req.query()
    if (!user.name) throw new AppError('err_name')
    return c.html(<C.Page x={x} title={t('cup_new')} narrow nav="teams"><h1>{t('cup_new')}</h1><form class="f panel" method="post" action="/cups">
      <label>{t('name')}<input name="name" minlength={2} maxlength={60} required /></label>
      <div class="cols"><C.SportSelect x={x} value={isSport(q.sport) ? q.sport : 'soccer'} /><label>{t('cup_size')}<select name="size">{K.SIZES.map((n) => <option value={n} selected={n === 8}>{t('cup_upto', { n })}</option>)}</select></label></div>
      <C.Radios legend={t('who')} name="who" value="anyone" options={[['anyone', t('anyone')], ['women', t('women')], ['men', t('men')]]} />
      <div class="cols"><C.DateInput x={x} max={120} value={addDays(today(x.city.tz), 7)} /><C.TimeInput x={x} value="20:00" /></div>
      <div class="cols"><C.LengthSelect x={x} options={[30, 45, 60, 90, 120]} /><label>{t('cup_courts')}<input type="number" name="courts" min="1" max="16" value="1" required /></label></div>
      <label>{t('cup_gap')}<select name="gap">{([[0, 'gap_same'], [1, 'gap_day'], [2, 'gap_two'], [7, 'gap_week']] as const).map(([n, k]) => <option value={n} selected={n === 1}>{t(k)}</option>)}</select></label>
      <C.PlaceInput x={x} venues={await V.listVenues(db, { city: x.city.id })} />
      <label><span>{t('note')} <span class="soft">({t('optional')})</span></span><input name="note" maxlength={500} /></label>
      <button class="btn full">{t('cup_create')}</button><p class="soft small">{t('cup_how')}</p></form></C.Page>)
  })
  app.post('/cups', async (c) => {
    const f = await form(c)
    return go(c, `/cups/${await K.createCup(db, me(c), c.get('x').city, { name: f.name, sport: f.sport, size: f.size, who: f.who, date: f.date, start_min: parseTime(f.time ?? ''), minutes: f.minutes, courts: f.courts, gap: f.gap, place: f.place, note: f.note })}`)
  })

  app.get('/cups/:id{[0-9]+}', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user'), { cup, teams, asking, games } = await K.getCup(db, id(c), user)
    const host = user?.id === cup.host_id, all = Math.max(0, ...games.map((g) => g.round)), open = cup.status === 'open'
    const mine = teams.find((tm) => tm.captain_id === user?.id && !tm.withdrawn), asked = asking.find((tm) => tm.captain_id === user?.id), canEnter = open && !mine && !asked && teams.length < cup.size
    const myTeams = canEnter && user ? await M.listTeams(db, { captain: user.id, sport: cup.sport }) : []
    const place = where(x, cup), when = `${C.fmtDay(cup.starts_at, x.lang, cup.tz)}${x.comma}${C.fmtTime(cup.starts_at, x.lang, cup.tz)}`
    const undecided = games.filter((g) => g.match_id && !g.winner_id)
    const team = (g: K.CupGame, side: 'a' | 'b') => { const tid = side === 'a' ? g.team_a : g.team_b, name = side === 'a' ? g.a : g.b; return <span class={tid && tid === g.winner_id ? 'bt won' : g.winner_id ? 'bt out' : 'bt'}>{name ?? (g.round === 1 ? t('cup_bye') : t('cup_tbd'))}</span> }
    return c.html(<C.Page x={x} title={cup.name} desc={[t(cup.sport), when, place, open ? t('cup_teams_n', { n: cup.teams, m: cup.size }) : ''].filter(Boolean).join(x.comma)} nav="teams">
      <div class="stack"><div class="row">{cup.status === 'cancelled' ? <span class="tag bad">{t('off')}</span> : open ? <span class="need">{t('cup_teams_n', { n: cup.teams, m: cup.size })}</span> : <span class="tag live">{t(cup.status === 'done' ? 'cup_over' : 'cup_running')}</span>}</div><h1>{cup.name}</h1>
        <p>{t(cup.sport)}{cup.who !== 'anyone' && `${x.comma}${t(cup.who)}`} · {when}{place && ` · ${place}`}</p>{cup.note && <p>{cup.note}</p>}<p class="soft">{t('hosted_by', { n: cup.by_venue ? place : cup.host })}</p></div>
      {cup.status === 'done' && <section class="win cup-win"><Trophy /><div><p>{t('cup_champ')}</p><h2>{cup.winner}</h2></div></section>}
      {games.length > 0 && <section class="stack wide"><h2>{t('cup_bracket')}</h2><div class="bracket" tabindex={0} role="group" aria-label={t('cup_bracket')}>{Array.from({ length: all }, (_, i) => i + 1).map((r) => <section><h3>{roundName(t, r, all)}</h3><ol>{games.filter((g) => g.round === r).map((g) => {
        const body = <>{team(g, 'a')}{team(g, 'b')}{(g.score || g.starts_at || (g.walkover && g.match_id)) && <small class="soft">{g.score ? <bdi class="num">{g.score}</bdi> : g.walkover ? t('cup_walk') : g.starts_at && `${C.fmtDay(g.starts_at, x.lang, cup.tz, t)} ${C.fmtTime(g.starts_at, x.lang, cup.tz)}`}</small>}</>
        return <li>{g.match_id ? <a class="tie" href={`/games/${g.match_id}`}>{body}</a> : <div class="tie">{body}</div>}</li>
      })}</ol></section>)}</div></section>}
      <div class="two"><div class="stack wide">
        {host && open && asking.length > 0 && <section class="panel stack change"><h2>{t('cup_asks_t')}</h2><p class="soft small">{t('cup_asks_text')}</p><ul class="list">{asking.map((tm) => <li><span>{tm.name} <a class="plain soft small" href={`/u/${tm.captain_id}`}>{tm.captain}</a><span class="soft small"> · {t('lvl' + tm.level)}</span></span><div class="row"><C.Post to={`/cups/${cup.id}/answer`} label={t('accept')} cls="sm" fields={{ team: tm.id, ok: 1 }} /><C.Post to={`/cups/${cup.id}/answer`} label={t('decline')} cls="bad sm" fields={{ team: tm.id, ok: 0 }} /></div></li>)}</ul></section>}
        {asked && open && <section class="panel stack"><p>{t('cup_asked', { n: asked.name })}</p><C.Post to={`/cups/${cup.id}/withdraw`} label={t('ask_stop')} cls="bad" fields={{ team: asked.id }} /></section>}
        {(open || !games.length) && <section class="panel stack"><h2>{t('teams_l')}</h2>{teams.length ? <ul class="list">{teams.map((tm) => <li><span>{tm.name} <span class="soft small">{tm.captain}</span></span>{open && (host || tm.captain_id === user?.id) && <C.Post to={`/cups/${cup.id}/withdraw`} label={t('cup_out')} fields={{ team: tm.id }} />}</li>)}</ul> : <p class="soft">{t('cup_empty')}</p>}</section>}
        {host && undecided.length > 0 && <section class="panel stack"><h2>{t('cup_settle')}</h2><p class="soft">{t('cup_settle_text')}</p>{undecided.map((g) => <details><summary>{t('versus', { a: g.a ?? '', b: g.b ?? '' })}</summary><div class="row f-more">{([[g.team_a, g.a], [g.team_b, g.b]] as const).map(([tid, n]) => <C.Post to={`/cups/${cup.id}/decide`} label={t('cup_sends', { n: n ?? '' })} fields={{ match: g.match_id!, team: tid! }} />)}</div></details>)}</section>}
      </div><div class="stack wide">
        {canEnter && <section class="panel stack"><h2>{t('cup_enter')}</h2>{!user ? <a class="btn full" href={`/login?next=/cups/${cup.id}`}>{t('sign_in')}</a>
          : myTeams.length ? <form class="f" method="post" action={`/cups/${cup.id}/enter`}><label>{t('team')}<select name="team">{myTeams.map((tm) => <option value={tm.id}>{tm.name}</option>)}</select></label><button class="btn full">{t(M.asksHost(cup) && !host ? 'cup_ask_btn' : 'cup_enter')}</button><p class="soft small">{t(M.asksHost(cup) && !host ? 'cup_ask_note' : 'challenge_note')}</p></form>
          : <><p>{t('need_team', { s: t(cup.sport) })}</p><a class="btn" href={`/teams?sport=${cup.sport}#new`}>{t('make_team')}</a></>}</section>}
        {open && <a class="btn quiet full" href={`https://wa.me/?text=${encodeURIComponent(t('share_text', { t: `${cup.name}${x.comma}${when}`, u: `${cfg.baseUrl}/cups/${cup.id}` }))}`}>{t('share_wa')}</a>}
        {host && open && <section class="panel stack"><h2>{t('cup_draw')}</h2><p>{t(teams.length < 3 ? 'err_cup_few' : 'cup_draw_text')}</p>{teams.length >= 3 && <C.Post to={`/cups/${cup.id}/draw`} label={t('cup_draw')} cls="" />}</section>}
        {cup.status === 'running' && mine && !games.some((g) => g.winner_id && g.winner_id !== mine.id && [g.team_a, g.team_b].includes(mine.id)) && <details class="panel"><summary>{t('cup_out')}</summary><div class="f-more"><p>{t('cup_out_text')}</p><C.Post to={`/cups/${cup.id}/withdraw`} label={t('cup_out')} cls="bad" fields={{ team: mine.id }} /></div></details>}
        {host && ['open', 'running'].includes(cup.status) && <details class="panel"><summary>{t('cup_cancel')}</summary><div class="f-more"><p>{t('cup_cancel_text')}</p><C.Post to={`/cups/${cup.id}/cancel`} label={t('cup_cancel')} cls="bad" /></div></details>}
      </div></div></C.Page>)
  })
  app.post('/cups/:id/enter', async (c) => { const s = await K.enterCup(db, me(c), id(c), Number((await form(c)).team) || 0); return go(c, `/cups/${id(c)}`, s === 'in' ? 'cup_entered' : 'cup_sent') })
  app.post('/cups/:id/answer', async (c) => { const f = await form(c); await K.acceptTeam(db, me(c), id(c), Number(f.team) || 0, f.ok === '1'); return go(c, `/cups/${id(c)}`, 'saved') })
  app.post('/cups/:id/withdraw', async (c) => { await K.withdraw(db, me(c), id(c), Number((await form(c)).team) || 0); return go(c, `/cups/${id(c)}`, 'saved') })
  app.post('/cups/:id/draw', async (c) => { await K.drawCup(db, me(c), id(c)); return go(c, `/cups/${id(c)}`, 'cup_drawn') })
  app.post('/cups/:id/decide', async (c) => { const f = await form(c); await K.decide(db, me(c), id(c), Number(f.match) || 0, Number(f.team) || 0); return go(c, `/cups/${id(c)}`, 'saved') })
  app.post('/cups/:id/cancel', async (c) => { await K.cancelCup(db, me(c), id(c)); return go(c, `/cups/${id(c)}`, 'saved') })
}
