/** Everything a player sees: quick match, games, results, ranks and their own page. */
import { AppError, DEFAULT_SPOTS, SPORTS, addDays, isDate, isSport, localDate, localTime, parseTime, today, type User } from '../core/base.ts'
import * as B from '../core/bookings.ts'
import * as M from '../core/matches.ts'
import * as P from '../core/play.ts'
import * as Q from '../core/queue.ts'
import * as U from '../core/users.ts'
import * as V from '../core/venues.ts'
import * as O from '../oauth.ts'
import type { App, Ctx, Kit } from './app.tsx'
import { WaButton } from './proof.tsx'
import { Icon, Stage, TIER_LIST } from './art.tsx'
import { Court } from './court.tsx'
import { isLang, spotsLeft, translator, type Lang } from './i18n.ts'
import { preview, resultCard } from './images.tsx'
import * as C from './ui.tsx'
import { OwnRows } from './link.tsx'
import { Mine } from './packages.tsx'
import { myPasses } from '../core/passes.ts'
import { myCards, ruleOf } from '../core/loyalty.ts'
import { MyCards } from './loyalty.tsx'
import { isNext, ownBookings } from './mine.ts'

const MODES = ['casual', 'ranked', 'arcade']

export function registerPlay(app: App, { db, cfg, me, id, form, go, proofs }: Kit) {
  const Player = async ({ x, user }: { x: C.Ctx; user: User }) => {
    const { t } = x, lvl = P.playerLevel(user.xp), st = await P.streak(db, user.id, x.city.tz), best = (await P.badges(db, user.id))[0]
    return <section class="pcard">
      <a href={best ? `/ranks?sport=${best.sport}` : '/ranks'} aria-label={t('nav_ranks')}><C.Emblem tier={best?.tier ?? null} division={best?.division} size={92} /></a>
      <a class="who" href={`/u/${user.id}`}><small>{user.name}</small><b>{best ? C.rankName(t, best) : t('no_ranks')}</b><small class="num">{best ? `${t(best.sport)}${x.comma}${best.points === null ? t('place_n', { n: best.played }) : t('points_n', { n: best.points })}` : t('ranked_hint')}</small></a>
      <div class="meters"><a href="/me#quests"><span class="lvl num" aria-hidden="true">{lvl.level}</span><span><b>{t('level_n', { n: lvl.level })}</b><C.Bar value={lvl.into / lvl.span} label={t('xp_left', { n: lvl.span - lvl.into })} /></span></a>
      <a href="/me#quests"><Flame on={st.weeks > 0} safe={st.playedThisWeek} /><span><b>{st.weeks ? t('streak_n', { n: st.weeks }) : t('streak_0')}</b><small>{t(st.playedThisWeek ? 'streak_safe' : st.shieldsNeeded ? 'streak_shield' : st.weeks ? 'streak_keep' : 'streak_start')}</small></span></a></div>
    </section>
  }

  const QuickMatch = async ({ x, sport, q }: { x: C.Ctx; sport?: string; q: Record<string, string | undefined> }) => {
    const { t, user } = x, tk = user && (await Q.myTicket(db, user))
    if (tk?.match_id) return <section class="qm found" data-buzz><Stage><Court sport={tk.sport} total={tk.size} filled={tk.size} /></Stage><div class="stack"><h1>{t('found')}</h1><p>{t(tk.sport)}{x.comma}{C.fmtDay(tk.starts_at, x.lang, x.city.tz, t)} {C.fmtTime(tk.starts_at, x.lang, x.city.tz)}</p><div class="row"><a class="btn go" href={`/games/${tk.match_id}`}>{t('open_match')}</a></div></div></section>
    if (tk) return <section class="qm seek" data-poll="/queue/status"><Stage><Court sport={tk.sport} total={tk.size} filled={Math.min(tk.waiting, tk.size)} /></Stage><div class="stack"><p class="count num" dir="ltr" aria-hidden="true">{tk.waiting}/{tk.size}</p><h1>{t('searching')}</h1><p class="num" aria-live="polite" data-waiting>{t('queue_n', { n: tk.waiting, m: tk.size })}</p><p>{t(tk.sport)}{x.comma}{t(tk.mode)}{x.comma}{C.fmtDay(tk.day, x.lang, x.city.tz, t)}</p><p class="dim small">{t('queue_note')}</p><C.Post to="/queue/leave" label={t('stop')} cls="ghost" /></div></section>
    const s = sport ?? (isSport(q.sport) ? q.sport : 'padel')
    const levels = user ? await U.levels(db, user.id) : [], known = levels.find((l) => l.sport === s)?.level, held = levels.some((l) => l.outside !== null)
    return <section class="qm form"><Stage><Court sport={s} total={DEFAULT_SPOTS[s as keyof typeof DEFAULT_SPOTS]} filled={0} /></Stage><h1>{t('qm_title')}</h1>
      <form class="f" method="post" action="/queue">
        <div class="modes" role="radiogroup" aria-label={t('mode')}>{MODES.map((m) => <label class={m}><input type="radio" name="mode" value={m} checked={m === (MODES.includes(q.mode ?? '') ? q.mode : 'casual')} /><span><Icon name={m} /><b>{t(m)}</b><small>{t(`${m}_hint`)}</small></span></label>)}</div>
        <div class="cols"><C.SportSelect x={x} value={s} /><label>{t('day_l')}<select name="day">{Array.from({ length: 8 }, (_, i) => addDays(today(x.city.tz), i)).map((d, i) => <option value={d} selected={isDate(q.day) ? d === q.day : i === 1}>{C.fmtDay(d, x.lang, x.city.tz, t)}</option>)}</select></label>
          <C.TimeInput x={x} label={t('free_from')} name="from" value={q.from ?? '18:00'} /><C.TimeInput x={x} label={t('free_to')} name="to" value={q.to ?? '22:00'} />
          <C.LevelSelect x={x} label={t('level')} value={Number(q.level) || known || 3} />
          {user?.gender && <label>{t('who')}<select name="who"><option value="anyone">{t('anyone')}</option><option value={user.gender === 'woman' ? 'women' : 'men'}>{t(user.gender === 'woman' ? 'women' : 'men')}</option></select></label>}</div>
        {!held && <C.HeldLevel x={x} />}
        <button class="btn go full">{t('qm_btn')}</button>
      </form></section>
  }

  app.get('/', async (c) => {
    const x = c.get('x'), { t, user } = x, q = c.req.query()
    const sport = isSport(q.sport) ? q.sport : undefined
    const keeper = sport === 'soccer' && q.keeper === '1', all = await M.listMatches(db, x.city, { sport }), list = keeper ? all.filter(M.needsKeeper) : all
    const todo = user ? await P.toSettle(db, user) : []
    const top = list.filter((m) => m.boosted), days = Map.groupBy(list.filter((m) => !m.boosted), (m) => C.fmtDay(m.starts_at, x.lang, m.tz, t))
    const cards = (ms: M.Match[]) => <div class="cards">{ms.map((m) => <C.MatchCard x={x} m={m} />)}</div>
    return c.html(<C.Page x={x} title={t('qm_title')} nav="play">
      {user?.name ? <div class="lobby"><Player x={x} user={user} /><QuickMatch x={x} sport={sport} q={q} /></div> : <QuickMatch x={x} sport={sport} q={q} />}
      {todo.length > 0 && <section class="panel stack"><h2>{t('to_settle')}</h2><ul class="list">{(await Promise.all(todo.map(async (d) => ({ ...d, ...(await M.getMatch(db, d.id, user)).match })))).map((m) => <li><span>{C.matchTitle(x, m)}{x.comma}{C.fmtDay(m.starts_at, x.lang, m.tz, t)}</span><a class="btn sm" href={`/games/${m.id}#result`}>{t(m.needs === 'result' ? 'needs_result' : 'needs_answer')}</a></li>)}</ul></section>}
      <div class="stack wide" id="games">
        <div class="row between"><h2 class="big">{t('games_title', { c: C.venueName(x, x.city) })}</h2><div class="row"><a class="btn quiet sm" href={sport ? `/games/new?sport=${sport}` : '/games/new'}>{t('or_open')}</a><a class="btn quiet sm" href="/players">{t('find_me')}</a></div></div>
        <C.Chips x={x} base="/" sport={sport} />
        {sport === 'soccer' && <nav class="chips"><a href={keeper ? '/?sport=soccer#games' : '/?sport=soccer&keeper=1#games'} aria-current={keeper ? 'true' : undefined}>{t('needs_keeper')}</a></nav>}
      </div>
      {!list.length && <p class="panel">{t('games_none')}</p>}
      {top.length > 0 && <section class="stack"><h3>{t('in_spotlight')}</h3>{cards(top)}</section>}
      {[...days].map(([day, ms]) => <section class="stack"><h3>{day}</h3>{cards(ms)}</section>)}
    </C.Page>)
  })
  app.post('/queue', async (c) => {
    const user = me(c), f = await form(c), x = c.get('x')
    const back = (e: AppError) => { const k = new URLSearchParams(); for (const n of ['mode', 'sport', 'day', 'from', 'to', 'level']) if (f[n]) k.set(n, f[n]!); return { to: `/?${k}`, key: e.key } }
    try {
      await Q.enqueue(db, user, x.city, { sport: f.sport, mode: f.mode, who: f.who, day: f.day, from_min: parseTime(f.from ?? ''), to_min: parseTime(f.to ?? ''), level: f.level, outside: f.outside })
      return go(c, '/')
    } catch (e) {
      if (!(e instanceof AppError) || e.key === 'err_name') throw e
      const b = back(e)
      return c.html(<C.Page x={{ ...x, flash: { text: x.t(b.key), bad: true } }} title={x.t('qm_title')} nav="play"><QuickMatch x={x} q={Object.fromEntries(new URL(b.to, 'http://x').searchParams)} /></C.Page>, 400)
    }
  })
  app.post('/queue/leave', async (c) => { await Q.leaveQueue(db, me(c)); return go(c, '/') })
  app.get('/queue/status', async (c) => { const t = await Q.myTicket(db, me(c)); return c.json({ key: `${t ? 'in' : 'out'}/${t?.match_id ?? ''}`, ...(t ? { count: `${t.waiting}/${t.size}`, text: c.get('x').t('queue_n', { n: t.waiting, m: t.size }) } : {}) }) })

  // ---- One game ----
  app.get('/games/:id{[0-9]+}', async (c) => {
    const x = c.get('x'), { t } = x, user = c.get('user')
    const { match: m, players, me: mine, isHost, captains, removed } = await M.getMatch(db, id(c), user)
    const n = M.free(m), started = m.starts_at <= new Date(), off = m.status === 'cancelled', open = !off && !started
    const title = `${C.matchTitle(x, m)}${x.comma}${C.fmtDay(m.starts_at, x.lang, m.tz)} ${C.fmtTime(m.starts_at, x.lang, m.tz)}`
    const link = `${cfg.baseUrl}/games/${m.id}${x.lang === 'en' ? '' : `?l=${x.lang}`}`
    // The chat app that reads this page for a preview has no language of its own, so the link carries the sender's.
    const l: Lang = isLang(c.req.query('l')) ? c.req.query('l') as Lang : x.lang, px = { ...x, lang: l, t: translator(l) }
    const image = `${cfg.baseUrl}/games/${m.id}/preview-${l}.png?v=${[m.joined, m.guests, m.away_team_id ? 1 : 0, off ? 1 : 0, +m.starts_at / 60_000, m.slug ?? m.place_slug ?? ''].join('-')}`
    const desc = [off ? px.t('off') : !open ? '' : m.kind === 'teams' ? px.t(n ? 'needs_team' : 'full') : n ? spotsLeft(px.t, n) : px.t('full'), C.levelRange(px.t, m.level_min, m.level_max), m.by_venue ? px.t('hosted_venue') : px.t('hosted_by', { n: m.host })].filter(Boolean).join(', ')
    const change = open && user ? await M.pendingChange(db, m.id, user) : null
    const myLevel = user && (await U.levels(db, user.id)).find((l) => l.sport === m.sport)?.level
    const suggestions = isHost && open && m.kind === 'players' && n > 0 ? await M.suggestPlayers(db, user!, m.id) : []
    const myTeams = open && m.kind === 'teams' && !m.away_team_id && user && !isHost ? await M.listTeams(db, { captain: user.id, sport: m.sport }) : []
    const spare = isHost && open && !m.by_venue ? (await B.myBookings(db, user!)).filter((b) => b.sport === m.sport && b.starts > new Date() && ['pending', 'confirmed'].includes(b.status) && b.id !== m.booking_id) : []
    const inGame = players.filter((p) => p.state === 'in'), sided = inGame.length > 1 && inGame.every((p) => p.side)
    const mySide: P.Side | null = m.kind === 'teams' ? (user && captains.find((k) => k.id === user.id)?.team_id === m.home_team_id ? 'a' : user && captains.some((k) => k.id === user.id) ? 'b' : null) : mine?.state === 'in' ? mine.side ?? 'a' : null
    const sideName = (s: P.Side) => m.kind === 'teams' ? (s === 'a' ? m.home : m.away) ?? '' : t(`side_${s}`)
    const r = started ? await P.getResult(db, m.id) : undefined
    const mayAnswer = !!r && !!user && (await P.canAnswer(db, m, r, user.id))
    const got = r?.status === 'confirmed' && user ? await P.matchRewards(db, m.id, user.id) : undefined
    const hand = m.mode === 'arcade' && mySide && (m.kind === 'teams' || sided) ? await P.cards(db, m.id, mySide) : []
    const powers = open && user && mine?.state === 'in' ? (await P.powerUps(db, user.id)).filter((p) => p.qty > 0 && (p.kind === 'double_xp' ? !mine.double_xp : p.kind === 'spotlight' && isHost && !m.boosted)) : []
    const place = isHost && open && m.place_slug ? await V.getVenue(db, m.place_slug) : undefined
    // Jordanian mobiles start +9627. A landline can't take a WhatsApp message.
    const waTo = place && (place.whatsapp ?? place.phones.find((p) => !p.startsWith('+962') || p.startsWith('+9627')))?.replace(/\D/g, '')
    const person = (p: (typeof players)[number]) => <li><span>{user ? <a class="plain" href={`/u/${p.id}`}>{p.name}</a> : p.name}{p.id === m.host_id && <span class="soft">, {t('hosting')}</span>}{p.level && <span class="soft small"> · {t('lvl' + p.level)}</span>}{p.pos && <span class={p.pos === 'keeper' ? 'small' : 'soft small'}> · {t(`pos_${p.pos}`)}</span>}</span>{p.phone && p.id !== user?.id && <a href={`https://wa.me/${p.phone.slice(1)}`} dir="ltr">{p.phone}</a>}{isHost && open && !m.cup_id && p.id !== user!.id && <details class="more"><summary>{t('p_opts')}</summary><div class="row"><C.Post to={`/games/${m.id}/remove`} label={t('p_remove')} cls="bad sm" fields={{ player: p.id }} /><C.Post to={`/games/${m.id}/remove`} label={t('p_block')} cls="bad sm" fields={{ player: p.id, block: 1 }} /></div></details>}</li>
    const asks = open ? players.filter((p) => p.state === 'asking' && isHost) : [], hostFirst = M.asksHost(m) && !(mine?.state === 'invited' && mine.approved)
    const positions = m.sport === 'soccer' && m.kind === 'players' && <form method="post" action={`/games/${m.id}/position`} data-auto class="inline"><C.PositionSelect x={x} value={mine?.pos} /><noscript><button class="btn quiet">{t('save')}</button></noscript></form>
    const canReport = started && !off && mySide && (!r || r.status === 'disputed') && (m.kind === 'players' || m.away_team_id)
    return c.html(<C.Page x={x} title={l === x.lang ? title : `${C.matchTitle(px, m)}${x.comma}${C.fmtDay(m.starts_at, l, m.tz)} ${C.fmtTime(m.starts_at, l, m.tz)}`} desc={desc} image={image} nav="play">
      <div class="two">
        <div class="stack wide">
          <div class="hero-court"><div class="floor"><C.MatchCourt m={m} /></div></div>
          <div class="stack">
            <div class="row">{open && <C.Need x={x} m={m} />}{open && M.needsKeeper(m) && <span class="tag live">{t('needs_keeper')}</span>}{m.mode !== 'casual' && <span class={`tag ${m.mode}`}>{t(m.mode)}</span>}{m.boosted && <span class="tag spot">{t('in_spotlight')}</span>}{m.is_sample && <span class="tag">{t('sample')}</span>}</div>
            <h1>{C.matchTitle(x, m)}</h1>
            <dl class="facts">
              <dt>{t('date')}</dt><dd>{C.fmtDay(m.starts_at, x.lang, m.tz, t)}{x.comma}{C.fmtTime(m.starts_at, x.lang, m.tz)} ({t('minutes', { n: m.minutes })})</dd>
              <dt>{t('court')}</dt><dd>{m.slug || m.place_slug ? <a href={`/venues/${m.slug ?? m.place_slug}`}><C.Place x={x} m={m} /></a> : <C.Place x={x} m={m} />}</dd>
              <dt>{t('level')}</dt><dd>{C.levelRange(t, m.level_min, m.level_max)}</dd>
              <dt>{t('who')}</dt><dd>{t(m.who)}</dd>
              {m.share_minor > 0 && <><dt>{t('price')}</dt><dd>{t('each', { p: C.money(x.lang, m.share_minor, m.currency) })}</dd></>}
            </dl>
            {m.note && <p>{m.note}</p>}
            {m.cup_id && <p><a href={`/cups/${m.cup_id}`}>{m.cup}</a></p>}
            <p class="soft">{m.by_venue ? t('hosted_venue') : t('hosted_by', { n: m.host })}</p>
          </div>
        </div>
        <div class="stack wide">
          {asks.length > 0 && <section class="panel stack change"><h2>{t('asks_t')}</h2><p class="soft small">{t('asks_text')}</p><ul class="list">{asks.map((p) => <li><span><a class="plain" href={`/u/${p.id}`}>{p.team ? `${p.team} (${p.name})` : p.name}</a>{p.level && <span class="soft small"> · {t('lvl' + p.level)}</span>}</span><div class="row"><C.Post to={`/games/${m.id}/answer-player`} label={t('accept')} cls="sm" fields={{ player: p.id, ok: 1 }} /><C.Post to={`/games/${m.id}/answer-player`} label={t('decline')} cls="bad sm" fields={{ player: p.id, ok: 0 }} /></div></li>)}</ul></section>}
          {off && <p class="flash err">{t('game_cancelled')}</p>}
          {change && (change.mustAnswer || isHost || mine?.state === 'in') && <section class="panel stack change"><h2>{t('change_t')}</h2><p class="when">{C.fmtDay(change.starts_at, x.lang, m.tz, t)}{x.comma}{C.fmtTime(change.starts_at, x.lang, m.tz)}{change.name_en && <><br />{C.venueName(x, change)}</>}</p>
            {change.mustAnswer ? <><p>{t('change_q')}</p><div class="row"><C.Post to={`/games/${m.id}/change`} label={t('change_yes')} cls="" fields={{ agree: 1 }} /><C.Post to={`/games/${m.id}/change`} label={t('change_no')} cls="bad" fields={{ agree: 0 }} /></div></> : <p class="soft">{change.waiting === 1 ? t('change_wait1') : t('change_wait', { n: change.waiting })}</p>}
            {isHost && <C.Post to={`/games/${m.id}/change/drop`} label={t('change_drop')} />}</section>}
          {got && <section class={`win ${got.outcome}`} data-win={got.outcome === 'won' ? m.id : undefined}><h2>{t(`w_${got.outcome}`)}</h2>{r?.score && <bdi class="soft num">{r.score}</bdi>}<p class="xp num">{t('xp_n', { n: got.xp })}</p>{got.points_after !== null && <p class={`move num ${got.points_after >= got.points_before ? 'up' : 'down'}`}><bdi dir="ltr">{got.points_after >= got.points_before ? '▲ +' : '▼ '}{got.points_after - got.points_before}</bdi> <span class="soft small">{t('points_move', { a: got.points_before, b: got.points_after })}</span></p>}</section>}
          {got && <section class="panel share-card"><img src={`/games/${m.id}/card.png?l=${x.lang}`} alt="" loading="lazy" width="112" height="199" /><div class="stack"><h2>{t('card_t')}</h2><p class="soft small">{t('card_note')}</p><a class="btn" data-share href={`/games/${m.id}/card.png?l=${x.lang}`} download="result.png">{t('card_share')}</a></div></section>}
          {started && !off && (r || canReport) && <section class="panel stack" id="result"><h2>{t('result')}</h2>
            {r?.status === 'pending' && <p>{r.winner === 'draw' ? t('r_pending_draw', { n: r.reporter }) : t('r_pending', { n: r.reporter, w: sideName(r.winner) })} {r.score && <bdi class="num">({r.score})</bdi>}</p>}
            {mayAnswer && <div class="row"><C.Post to={`/games/${m.id}/answer`} label={t('r_right')} cls="" fields={{ agree: 1 }} /><C.Post to={`/games/${m.id}/answer`} label={t('r_wrong')} cls="bad" fields={{ agree: 0 }} /></div>}
            {r?.status === 'confirmed' && <><p class="when">{r.winner === 'draw' ? t('draw') : t('r_final', { w: sideName(r.winner) })} {r.score && <bdi class="num">{r.score}</bdi>}</p>{m.mode === 'ranked' && !r.counted_for_rank && <p class="soft">{t('r_not_ranked')}</p>}</>}
            {r?.status === 'disputed' && <p class="note">{t('r_disputed')}</p>}
            {canReport && <form class="f" method="post" action={`/games/${m.id}/result`}><C.Radios legend={t('who_won')} name="winner" value="" options={[['a', sideName('a')], ['b', sideName('b')], ...(m.cup_id ? [] : [['draw', t('draw')] as [string, string]])]} /><label><span>{t('score')} <span class="soft">({t('optional')})</span></span><input name="score" maxlength={40} placeholder={P.RACKET.includes(m.sport) ? '6-4 6-3' : '5-3'} dir="ltr" /></label><button class="btn full">{t('send_result')}</button><p class="soft small">{t('result_note')}</p></form>}
          </section>}
          {hand.length > 0 && <section class="cards-panel stack" data-refresh={started && !r ? '20' : undefined}><h2>{t('cards')}</h2><p class="small">{t(started ? 'cards_note' : 'cards_wait')}</p><ul class="hand">{hand.map((k) => <li class={k.used_at ? 'used' : ''}><b>{t('c_' + k.card)}</b>{k.used_at ? <small>{t('played_by', { s: sideName(k.side) })}</small> : started && !r ? <C.Post to={`/games/${m.id}/card`} label={t('play_it')} cls="go sm" fields={{ card: k.card }} /> : null}</li>)}</ul></section>}
          {open && m.kind === 'players' && !isHost && <div class="panel stack">
            {mine?.state === 'in' && <><p>{t('you_in')}</p>{positions}<C.Post to={`/games/${m.id}/leave`} label={t('leave')} cls="bad" /></>}
            {mine?.state === 'asking' && <><p>{t('you_asking')}</p><C.Post to={`/games/${m.id}/leave`} label={t('ask_stop')} cls="bad" /></>}
            {mine?.state === 'waiting' && <><p>{t('you_waiting')}</p><C.Post to={`/games/${m.id}/leave`} label={t('leave_wait')} cls="bad" /></>}
            {(!mine || mine.state === 'invited') && (user
              ? <><form class="f" method="post" action={`/games/${m.id}/join`}>
                  {mine && <p>{t('invited_you')}</p>}
                  {!myLevel && <C.LevelSelect x={x} label={t('your_level', { s: t(m.sport) })} />}
                  {!myLevel && m.sport === 'padel' && <C.HeldLevel x={x} />}
                  {m.sport === 'soccer' && <C.PositionSelect x={x} value={mine?.pos ?? (M.needsKeeper(m) && c.req.query('keeper') ? 'keeper' : '')} />}
                  <button class="btn go full">{t(hostFirst ? 'ask_join' : !n ? 'join_wait' : mine ? 'accept_invite' : 'join')}</button><p class="soft small">{t(hostFirst ? 'ask_note' : 'join_note')}</p>
                </form>{mine && <C.Post to={`/games/${m.id}/leave`} label={t('decline')} cls="quiet" />}</>
              : <><a class="btn go full" href={`/login?next=/games/${m.id}`}>{t(hostFirst ? 'ask_join' : n ? 'join' : 'join_wait')}</a><p class="soft small">{t(hostFirst ? 'ask_note' : 'join_note')}</p></>)}
          </div>}
          {open && m.kind === 'teams' && !m.away_team_id && !isHost && <div class="panel stack">
            <h2>{t('accept_challenge')}</h2>
            {mine?.state === 'asking' ? <><p>{t('you_asking')}</p><C.Post to={`/games/${m.id}/leave`} label={t('ask_stop')} cls="bad" /></> : !user ? <a class="btn full" href={`/login?next=/games/${m.id}`}>{t('sign_in')}</a>
              : myTeams.length ? <form class="f" method="post" action={`/games/${m.id}/accept`}><label>{t('team')}<select name="team_id">{myTeams.map((tm) => <option value={tm.id}>{tm.name}</option>)}</select></label><button class="btn full">{t('accept_btn')}</button><p class="soft small">{t(hostFirst ? 'ask_note' : 'challenge_note')}</p></form>
              : <><p>{t('need_team', { s: t(m.sport) })}</p><a class="btn" href={`/teams?sport=${m.sport}#new`}>{t('make_team')}</a></>}
          </div>}
          {open && (n > 0 || isHost) && <a class="btn quiet full" href={`https://wa.me/?text=${encodeURIComponent(t('share_text', { t: title, u: link }))}`}>{t('share_wa')}</a>}
          {(powers.length > 0 || (open && mine?.double_xp)) && <section class="panel stack"><h2>{t('power_ups')}</h2>{mine?.double_xp && <p class="tag ok">{t('xp_on')}</p>}<div class="row">{powers.map((p) => <C.Post to={`/games/${m.id}/power`} label={t('use', { n: t('p_' + p.kind) })} fields={{ kind: p.kind }} />)}</div></section>}
          {m.kind === 'players' && <section class="panel stack"><h2>{t('whos_playing')}</h2>
            {isHost && open && mine?.state === 'in' && positions}
            {sided ? <div class="sides">{(['a', 'b'] as const).map((s) => <div class={`side ${s}`}><h3>{t(`side_${s}`)}</h3><ul class="list">{inGame.filter((p) => p.side === s).map(person)}</ul></div>)}</div> : <ul class="list">{inGame.map(person)}</ul>}
            {m.guests > 0 && <p>{t('guests_n', { n: m.guests })}</p>}
            {!sided && open && <p class="soft small">{t('sides_note')}</p>}
            {sided && isHost && open && m.mode !== 'ranked' && <C.Post to={`/games/${m.id}/shuffle`} label={t('shuffle')} />}
            {players.some((p) => p.state === 'waiting') && <><h3>{t('waiting_list')}</h3><ul class="list">{players.filter((p) => p.state === 'waiting').map(person)}</ul></>}
            {isHost && players.some((p) => p.state === 'invited') && <><h3>{t('invited')}</h3><ul class="list">{players.filter((p) => p.state === 'invited').map(person)}</ul></>}
            {open && removed.length > 0 && <details><summary>{t('p_removed')}</summary><ul class="list f-more">{removed.map((p) => <li><span>{p.name}</span><C.Post to={`/games/${m.id}/remove`} label={t('p_back')} fields={{ player: p.id, back: 1 }} /></li>)}</ul></details>}
          </section>}
          {captains.some((k) => k.phone) && <section class="panel stack"><h2>{t('captain')}</h2><ul class="list">{captains.filter((k) => k.id !== user?.id).map((k) => <li><span>{k.name}</span>{k.phone && <a href={`https://wa.me/${k.phone.slice(1)}`} dir="ltr">{k.phone}</a>}</li>)}</ul></section>}
          {isHost && open && m.kind === 'players' && n > 0 && <section class="panel stack"><h2>{t('suggested')}</h2>
            {suggestions.length ? <ul class="list">{suggestions.map((s) => <li><span>{s.name}<span class="soft small"> · {t('lvl' + s.level)}{s.area && `${x.comma}${C.areaName(x, s.area)}`}</span></span><C.Post to={`/games/${m.id}/invite`} label={t('invite')} fields={{ player: s.id }} /></li>)}</ul> : <p class="soft">{t('suggested_none')}</p>}
          </section>}
          {isHost && open && !m.slug && !m.by_venue && <section class="panel stack"><h2>{t('when_where')}</h2>
            {place && !m.host_booked && <><p>{n === 0 && <b>{t('ask_full')} </b>}{t('ask_text')}</p><div class="row">{place.booking_url && <a class="btn quiet" href={place.booking_url} rel="noopener">{t('own_booking')}</a>}{waTo && <a class="btn quiet" href={`https://wa.me/${waTo}?text=${encodeURIComponent(t('ask_msg', { s: t(m.sport), d: C.fmtDay(m.starts_at, x.lang, m.tz), t: C.fmtTime(m.starts_at, x.lang, m.tz), n: m.minutes }))}`}>{t('whatsapp')}</a>}{place.phones.slice(0, 2).map((p) => <a class="btn quiet" href={`tel:${p}`}>{t('call')} <bdi dir="ltr">&nbsp;{p}</bdi></a>)}</div></>}
            <form class="f" method="post" action={`/games/${m.id}/place`}><div class="cols"><C.DateInput x={x} value={localDate(m.starts_at, m.tz)} max={60} /><C.TimeInput x={x} value={localTime(m.starts_at, m.tz)} /></div><C.PlaceInput x={x} venues={await V.listVenues(db, { city: m.city_id, sport: m.sport })} value={m.place_slug ? C.venueName(x, { name_en: m.place_en, name_ar: m.place_ar }) : m.area} /><label class="check"><input type="checkbox" name="booked" value="1" checked={m.host_booked} />{t('i_booked')}</label>{inGame.length > 1 && <p class="soft small">{t('change_rule')}</p>}<button class="btn quiet">{t('save')}</button></form></section>}
          {isHost && open && <section class="panel stack wide">
            {(spare.length
              ? <form class="inline" method="post" action={`/games/${m.id}/court`}><label>{t('attach')}<select name="booking">{spare.map((b) => <option value={b.id}>{C.venueName(x, b)}{x.comma}{C.fmtDay(b.starts, x.lang, b.tz, t)} {C.fmtTime(b.starts, x.lang, b.tz)}</option>)}</select></label><button class="btn quiet">{t('attach_btn')}</button></form>
              : !m.slug && !m.by_venue && <a class="btn quiet" href={`/venues?bookable=1&sport=${m.sport}`}>{t('book_court')}</a>)}
            {m.kind === 'players' && m.mode !== 'ranked' && <form class="inline" method="post" action={`/games/${m.id}/guests`}><label>{t('guests_label')}<input type="number" name="guests" min="0" max="38" value={String(m.guests)} /></label><button class="btn quiet">{t('save')}</button></form>}
            {!m.cup_id && <C.Post to={`/games/${m.id}/cancel`} label={t('cancel_game')} cls="bad" />}
          </section>}
        </div>
      </div>
    </C.Page>)
  })
  app.post('/games/:id/answer-player', async (c) => { const f = await form(c), yes = f.ok === '1'; await M.letIn(db, me(c), id(c), Number(f.player), yes); return go(c, `/games/${id(c)}`, yes ? 'ask_yes' : 'ask_no') })
  app.post('/games/:id/remove', async (c) => {
    const f = await form(c), user = me(c), who = Number(f.player)
    if (f.back) { await M.allowBack(db, user, id(c), who); return go(c, `/games/${id(c)}`, 'saved') }
    await M.removePlayer(db, user, id(c), who)
    if (f.block) await M.block(db, user, who)
    return go(c, `/games/${id(c)}`, f.block ? 'blocked' : 'v_removed')
  })
  app.post('/u/:id/block', async (c) => { const off = !!(await form(c)).off; await (off ? M.unblock : M.block)(db, me(c), id(c)); return go(c, off ? '/me/profile' : '/', off ? 'saved' : 'blocked') })
  app.post('/games/:id/place', async (c) => { const f = await form(c); return go(c, `/games/${id(c)}`, await M.changeMatch(db, me(c), id(c), { date: f.date || undefined, start_min: parseTime(f.time ?? ''), place: f.place, booked: !!f.booked })) })
  app.post('/games/:id/court', async (c) => go(c, `/games/${id(c)}`, await M.changeMatch(db, me(c), id(c), { booking_id: Number((await form(c)).booking) || -1 })))
  app.post('/games/:id/change', async (c) => { await M.answerChange(db, me(c), id(c), (await form(c)).agree === '1'); return go(c, `/games/${id(c)}`, 'saved') })
  app.post('/games/:id/change/drop', async (c) => { await M.dropChange(db, me(c), id(c)); return go(c, `/games/${id(c)}`, 'saved') })
  app.post('/games/:id/position', async (c) => { await M.setPosition(db, me(c), id(c), (await form(c)).pos); return go(c, `/games/${id(c)}`, 'saved') })

  // ---- Pictures ----
  const drawn = new Map<string, Promise<Uint8Array>>()
  const picture = (key: string, draw: () => Promise<Uint8Array>) => {
    const have = drawn.get(key) ?? draw()
    drawn.delete(key); drawn.set(key, have); have.catch(() => drawn.delete(key))
    if (drawn.size > 60) drawn.delete(drawn.keys().next().value!)
    return have
  }
  const png = async (c: Ctx, body: Promise<Uint8Array>, cache: string) => c.body(new Uint8Array(await body), 200, { 'content-type': 'image/png', 'cache-control': cache })
  app.get('/games/:id/:file{preview-[a-z]+\\.png}', async (c) => {
    const lang = c.req.param('file').slice(8, -4)
    if (!isLang(lang)) throw new AppError('err_not_found', 404)
    const x = { ...c.get('x'), lang, t: translator(lang) }, { match: m } = await M.getMatch(db, id(c))
    // Days are written out, because a chat keeps the picture after "tomorrow" has passed.
    return png(c, picture(JSON.stringify([lang, m]), () => preview(x, m)), 'public, max-age=300')
  })
  app.get('/games/:id/card.png', async (c) => {
    const user = me(c), x = c.get('x'), { match: m } = await M.getMatch(db, id(c), user)
    const got = await P.matchRewards(db, m.id, user.id), r = await P.getResult(db, m.id)
    if (!got || r?.status !== 'confirmed') throw new AppError('err_not_found', 404)
    const badge = m.mode === 'ranked' ? (await P.badges(db, user.id)).find((b) => b.sport === m.sport) : undefined
    const d = { name: user.name, outcome: got.outcome, score: r.score, xp: got.xp, move: got.points_after === null ? null : [got.points_before, got.points_after] as [number, number], badge, streak: (await P.streak(db, user.id, x.city.tz)).weeks }
    return png(c, picture(JSON.stringify([x.lang, m.id, user.id, d]), () => resultCard(x, m, d)), 'private, no-store')
  })
  app.post('/games/:id/result', async (c) => { const f = await form(c); await P.report(db, me(c), id(c), { winner: f.winner ?? '', score: f.score }); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/answer', async (c) => { await P.answer(db, me(c), id(c), (await form(c)).agree === '1'); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/card', async (c) => { await P.playCard(db, me(c), id(c), (await form(c)).card ?? ''); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/power', async (c) => { await P.usePowerUp(db, me(c), id(c), (await form(c)).kind ?? ''); return go(c, `/games/${id(c)}`) })
  app.post('/games/:id/shuffle', async (c) => { await M.shuffle(db, me(c), id(c)); return go(c, `/games/${id(c)}`) })

  // ---- Ranks and people ----
  app.get('/ranks', async (c) => {
    const x = c.get('x'), { t, user } = x, sport = isSport(c.req.query('sport')) ? c.req.query('sport')! : 'padel'
    const { season, rows } = await P.ladder(db, x.city.id, sport), teams = await P.teamLadder(db, x.city.id, sport)
    const mine = user && (await P.badges(db, user.id)).find((b) => b.sport === sport)
    return c.html(<C.Page x={x} title={t('ranks_title', { s: t(sport) })} nav="ranks">
      <div class="stack wide"><div class="row between"><h1>{t('ranks_title', { s: t(sport) })}</h1><span class="tag live">{season.id ? t('season_n', { n: season.id }) : t('preseason')}</span></div><p>{t('ladder_how')}</p>
        <nav class="chips" aria-label={t('sport')}>{SPORTS.map((s) => <a href={`/ranks?sport=${s}`} aria-current={s === sport ? 'true' : undefined}>{t(s)}</a>)}</nav></div>
      <ol class="road" aria-label={t('my_ranks')}>{TIER_LIST.map((k, i) => { const at = TIER_LIST.indexOf(mine?.tier ?? ''); return <li class={i === at ? 'here' : i < at ? 'past' : ''} aria-current={i === at ? 'true' : undefined}><C.Emblem tier={k} division={3} size={76} />{t(k)}</li> })}</ol>
      {user && <RankCard x={x} b={mine ?? { sport, played: 0, won: 0, points: null, tier: null, division: null, progress: 0 }} />}
      <div class="two"><section class="stack"><h2>{t('players_l')}</h2>{rows.length > 2 && <ol class="podium">{rows.slice(0, 3).map((r, i) => <li class={`p${i + 1}`}><span class="pos num">{i + 1}</span><C.Emblem tier={r.tier} division={r.division} size={i ? 62 : 84} /><span class="who">{user ? <a class="plain" href={`/u/${r.id}`}>{r.name}</a> : r.name}</span><span class="pts num">{r.points}</span></li>)}</ol>}{rows.length ? <ol class="ladder panel" start={rows.length > 2 ? 4 : 1}>{rows.map((r, i) => (rows.length < 3 || i > 2) && <li class={r.id === user?.id ? 'you' : ''}><span class="pos num">{i + 1}</span><C.Emblem tier={r.tier} division={r.division} size={38} /><span class="who">{user ? <a class="plain" href={`/u/${r.id}`}>{r.name}</a> : r.name}<small>{C.rankName(t, r)}{x.comma}{t('won_n', { w: r.won, n: r.played })}</small></span><b class="num">{r.points}</b></li>)}</ol> : <p class="panel">{t('ladder_none')}</p>}</section>
        <section class="stack"><h2>{t('teams_l')}</h2>{teams.length ? <ol class="ladder panel">{teams.map((r, i) => <li><span class="pos num">{i + 1}</span><span class="who">{r.name}<small>{t('won_n', { w: r.won, n: r.played })}</small></span><b class="num">{r.points}</b></li>)}</ol> : <p class="panel">{t('teams_none')}</p>}<a class="btn go" href={`/?mode=ranked&sport=${sport}`}>{t('play_ranked')}</a></section></div>
    </C.Page>)
  })

  const Ranks = ({ x, list }: { x: C.Ctx; list: P.Badge[] }) => <section class="stack" id="ranks"><h2>{x.t('my_ranks')}</h2>{list.length ? <div class="cards">{list.map((b) => <RankCard x={x} b={b} />)}</div> : <p class="soft">{x.t('no_ranks')}</p>}</section>
  const Recent = async ({ x, userId }: { x: C.Ctx; userId: number }) => {
    const rows = await P.history(db, userId)
    return rows.length ? <section class="stack"><h2>{x.t('recent')}</h2><div class="panel"><ul class="list">{rows.map((r) => <li><a class="plain" href={`/games/${r.match_id}`}><span class={`form ${r.outcome}`}>{x.t(r.outcome)}</span> {x.t(r.sport)}{x.comma}{C.fmtDay(r.played_at, x.lang, x.city.tz)} {r.score && <bdi class="soft num">{r.score}</bdi>}</a><span class="num">{r.points_after !== null ? `${x.t('points_n', { n: `${r.points_after - r.points_before >= 0 ? '+' : ''}${r.points_after - r.points_before}` })}` : x.t('xp_n', { n: r.xp })}</span></li>)}</ul></div></section> : null
  }
  app.get('/u/:id', async (c) => {
    const user = me(c) // Profiles are for members, not for search engines.
    const x = c.get('x'), { t } = x, u = await U.userById(db, id(c))
    if (!u?.name) throw new AppError('err_not_found', 404)
    return c.html(<C.Page x={x} title={u.name} narrow nav="ranks"><h1>{u.name}</h1><Player x={x} user={u} /><Ranks x={x} list={await P.badges(db, u.id)} /><Recent x={x} userId={u.id} />{u.id !== user.id && <details class="panel"><summary>{t('block_t', { n: u.name })}</summary><div class="f-more stack"><p>{t('block_text')}</p><C.Post to={`/u/${u.id}/block`} label={t('block_btn')} cls="bad" /></div></details>}</C.Page>)
  })

  /** Their loyalty cards, each with what is needed to draw it. */
  const cards = async (user: Parameters<typeof myCards>[1]) => Promise.all((await myCards(db, user)).map(async ({ slug, card }) => { const v = await V.getVenue(db, slug); return { v, card, look: (await ruleOf(db, v.id))?.look } }))
  app.get('/me', async (c) => {
    const user = me(c), x = c.get('x'), { t } = x
    if (!user.name) throw new AppError('err_name')
    if (!x.players) {
      const proof = !x.practice && !await U.isChecked(db, user.id) && (await proofs.state()).signIn ? await proofs.start(c, 'D', '/me') : undefined
      const list = await ownBookings(db, c, user), next = list.filter((o) => isNext(o)), old = list.filter((o) => !next.includes(o)).reverse()
      return c.html(<C.Page x={x} title={user.name} narrow nav="me"><div class="row between"><h1>{user.name}</h1>{cfg.signIn === 'invite' ? <a class="btn quiet sm" href="/logout">{t('sign_out')}</a> : <C.Post to="/logout" label={t('sign_out')} cls="quiet sm" />}</div>
        <section class="panel stack"><h2>{t('hm_mine')}</h2>{next.length ? <OwnRows x={x} of={next} /> : <p class="soft">{t('none_bookings')}</p>}{old.length > 0 && <details><summary>{t('hm_old')}</summary><div class="f-more"><OwnRows x={x} of={old} /></div></details>}{!x.practice && <p><a class="btn" href="/venues">{t('hm_book')}</a></p>}</section>
        {!x.practice && <MyCards x={x} list={await cards(user)} />}{!x.practice && <Mine x={x} list={(await myPasses(db, user)).filter((p) => !p.gift)} />}
        {!x.practice && <section class="panel stack"><h2>{t('hm_you')}</h2><form class="f" method="post" action="/me/profile"><input type="hidden" name="gender" value={user.gender ?? ''} /><label>{t('name')}<input name="name" value={user.name} autocomplete="name" minlength={2} maxlength={60} required /></label><p class="soft">{t('phone')}: <bdi dir="ltr" class="num">{user.phone}</bdi></p><button class="btn">{t('save')}</button></form>
          {cfg.signIn === 'code' && !await U.isChecked(db, user.id) && <><p class="soft small">{t('check_number_text')}</p><C.Post to="/login" label={t('send_code')} fields={{ phone: user.phone, next: '/me' }} /></>}
          {proof && <><p class="soft small">{t('pr_check')}</p><WaButton x={x} send={proof} next="/me" /></>}
          {/* With a code to the phone every device can sign in by itself. Only a personal link has to be passed on. */}
          {cfg.signIn === 'invite' && <div class="row between"><span>{t('other_device')}</span><C.Post to="/me/device" label={t('get_device')} cls="quiet sm" /></div>}
          <details><summary>{t('hm_leave')}</summary><div class="f-more stack"><p class="soft small">{t(cfg.assistants === false ? 'out_all_text0' : 'out_all_text')}</p><C.Post to="/me/sign-out-others" label={t('out_all_btn')} cls="quiet" /><form class="f" method="post" action="/me/delete"><p>{t('hm_del')}</p><label class="check"><input type="checkbox" name="sure" value="1" required />{t('delete_check')}</label><button class="btn bad">{t('delete_title')}</button></form></div></details></section>}
        {cfg.assistants !== false && !x.practice && <section class="panel row between"><h2>{t('as_c_title')}</h2><a class="btn quiet" href="/assistant">{t('as_connect')}</a></section>}
        {!x.mine.length && <section class="panel row between"><h2>{t('hm_run')}</h2><a class="btn quiet" href="/for-venues">{t('hm_run_go')}</a></section>}</C.Page>)
    }
    const games = await M.myMatches(db, user), bookings = await B.myBookings(db, user), apps = await O.grants(db, user), powers = await P.powerUps(db, user.id), quests = await P.quests(db, user.id, x.city.tz)
    const tag = (m: (typeof games)[number]) => m.host_id === user.id ? t('hosting') : m.my_state === 'invited' ? t('invited_you') : m.my_state === 'waiting' ? t('waiting') : m.my_state === 'asking' ? t('asking_tag') : t('playing')
    return c.html(<C.Page x={x} title={user.name} nav="me">
      <div class="row between"><h1>{user.name}</h1><div class="row"><a class="btn quiet sm" href="/me/profile">{t('profile')}</a>{cfg.signIn === 'invite' ? <a class="btn quiet sm" href="/logout">{t('sign_out')}</a> : <C.Post to="/logout" label={t('sign_out')} cls="quiet sm" />}</div></div>
      <Player x={x} user={user} />
      <div class="two">
        <section class="panel stack" id="quests"><h2>{t('quests')}</h2><ul class="list">{quests.map((k) => <li class="quest"><div><h3>{t('q_' + k.id)}</h3><p class="soft small">{t('reward', { r: `${t('p_' + k.gives)}, 50 XP` })}</p><C.Bar value={k.have / k.goal} label={t('q_' + k.id)} /></div><b class="num">{k.have >= k.goal ? t('done') : `${k.have}/${k.goal}`}</b></li>)}</ul></section>
        <section class="panel stack"><h2>{t('power_ups')}</h2><ul class="powers">{powers.map((p) => <li class={p.qty ? '' : 'none'}><div class="top-row"><Icon name={p.kind} /><b class="qty num">{p.qty}</b></div><h3>{t('p_' + p.kind)}</h3><p class="soft small">{t('pd_' + p.kind)}</p></li>)}</ul><p class="soft small">{t('pu_rule')}</p></section>
      </div>
      <section class="stack"><h2>{t('my_games')}</h2>{games.length ? <div class="cards">{games.map((m) => <div class="stack"><span class="soft small">{C.fmtDay(m.starts_at, x.lang, m.tz, t)}</span><C.MatchCard x={x} m={m} tag={tag(m)} /></div>)}</div> : <p class="soft">{t('none_games')}</p>}</section>
      <section class="stack"><h2>{t('my_bookings')}</h2>{bookings.length ? <div class="panel"><ul class="list">{bookings.map((b) => <li><a href={`/bookings/${b.id}`}>{C.venueName(x, b)}{x.comma}{b.court}</a><span class="row"><span class="num">{C.fmtDay(b.starts, x.lang, b.tz, t)} {C.fmtTime(b.starts, x.lang, b.tz)}</span><C.Status x={x} b={b} /></span></li>)}</ul></div> : <p class="soft">{t('none_bookings')}</p>}</section>
      {!x.practice && <MyCards x={x} list={await cards(user)} />}{!x.practice && <Mine x={x} list={(await myPasses(db, user)).filter((p) => !p.gift)} />}
      <Ranks x={x} list={await P.badges(db, user.id)} />
      <Recent x={x} userId={user.id} />
      {cfg.assistants !== false && <section class="panel stack"><h2>{t('assistant')}</h2><p>{t('assistant_text')}</p><input readonly dir="ltr" aria-label={t('assistant')} value={`${cfg.baseUrl}/mcp`} />
        {apps.length > 0 && <><h3>{t('connected')}</h3><ul class="list">{apps.map((a) => <li><span>{a.name}{a.place === 'venue' && <> <span class="tag">{t('as_venue_only')}</span></>}</span><C.Post to={`/me/assistants/${a.id}/disconnect`} label={t('disconnect')} /></li>)}</ul></>}</section>}
    </C.Page>)
  })
}

const RankCard = ({ x, b }: { x: C.Ctx; b: P.Badge }) => <a class="rank" href={`/ranks?sport=${b.sport}`}><C.Emblem tier={b.tier} division={b.division} size={72} /><span><small>{x.t(b.sport)}</small><b>{C.rankName(x.t, b)}</b><small class="num">{b.points === null ? x.t('place_n', { n: b.played }) : `${x.t('points_n', { n: b.points })}${x.comma}${x.t('won_n', { w: b.won, n: b.played })}`}</small><C.Bar value={b.progress} label={C.rankName(x.t, b)} /></span></a>
const Flame = ({ on, safe }: { on: boolean; safe: boolean }) => <svg class={`flame ${on ? 'on' : ''} ${safe ? 'safe' : ''}`} width="42" height="48" viewBox="0 0 42 48" aria-hidden="true"><path d="M22 2c2 9 14 13 14 27a15 15 0 0 1-30 0c0-7 4-10 6-15 2 2 3 4 4 6 4-4 6-10 6-18z" /><path class="core" d="M21 26c1 4 7 6 7 12a7 7 0 0 1-14 0c0-4 5-6 7-12z" /></svg>
