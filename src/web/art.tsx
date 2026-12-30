/** The drawn parts that make it feel like a game: rank badges, icons, and the floodlit court. */
import type { Child } from 'hono/jsx'

const METAL: Record<string, [deep: string, mid: string, light: string]> = {
  none: ['#1b2360', '#3a4590', '#6572c4'], bronze: ['#6b2e14', '#c4682f', '#ffb07a'], silver: ['#44527c', '#98a8d6', '#eef3ff'], gold: ['#8a5200', '#f0ab16', '#fff0a0'],
  platinum: ['#00606e', '#1fc7c0', '#c2fff2'], diamond: ['#2b2fd0', '#6f8dff', '#e2eaff'], legend: ['#7a0f4d', '#ff4a63', '#ffd1a8'],
}
const STEPS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'legend']
/**
 * A rank badge. Each tier adds something, so it reads from its shape as well as its colour:
 * side blades from silver, a second pair from platinum, a crown from diamond, rays for legend.
 * The bars at the bottom count the divisions.
 */
export const Emblem = ({ tier, division, size = 56 }: { tier: string | null; division?: number | null; size?: number }) => {
  const [deep, mid, light] = METAL[tier ?? 'none']!, n = STEPS.indexOf(tier ?? ''), bars = !tier || tier === 'legend' ? 0 : 4 - (division ?? 3), id = `m-${tier ?? 'none'}`
  const blade = (d: string) => <><path d={d} fill={mid} /><path d={d} fill={deep} transform="translate(120 0) scale(-1 1)" /></>
  return <svg class="emblem" width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color={light} /><stop offset=".5" stop-color={mid} /><stop offset="1" stop-color={deep} /></linearGradient></defs>
    {n >= 5 && <g fill={light} opacity=".55">{[-54, -36, -18, 0, 18, 36, 54].map((a) => <path d="M58 2h4l3 30H55z" transform={`rotate(${a} 60 62)`} />)}</g>}
    {n >= 1 && blade('M32 34 6 22l8 26 20 16z')}{n >= 3 && blade('M32 60 4 56l14 24 20 6z')}
    {n >= 4 && <path d="M40 22 34 4l14 9L60 0l12 13 14-9-6 18z" fill={light} />}
    <path d="M60 14 96 28v32c0 24-15 40-36 50C39 100 24 84 24 60V28z" fill={deep} />
    <path d="M60 20 90 32v28c0 20-12 34-30 43C42 94 30 80 30 60V32z" fill={`url(#${id})`} />
    <path d="M60 20v83C42 94 30 80 30 60V32z" fill="#fff" opacity=".17" />
    <path d="M60 30 82 39v21c0 14-8 24-22 32-14-8-22-18-22-32V39z" fill={deep} />
    {/* A court seen from above, with the ball in play. */}
    <g fill="none" stroke={light} stroke-width="3"><path d="M46 45h28v24H46zM60 45v24" /></g><circle cx={n < 0 ? 60 : 68} cy="57" r="4.5" fill={n < 0 ? mid : '#e4ff1a'} />
    {Array.from({ length: bars }, (_, i) => <path d={`M${60 - bars * 5 + i * 10 + 2} 75h6v7h-6z`} fill={light} />)}
  </svg>
}
export const TIER_LIST = STEPS

/** Day and night: for the two looks and for the two prices of a court. */
export const SUN = 'M12 8a4 4 0 1 1 0 8a4 4 0 1 1 0-8M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400', MOON = 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z'
const ICONS: Record<string, Child> = {
  close: <path d="M6 6l12 12M18 6 6 18" />,
  /** Exactly in the middle, which a plus from a font never is. */ plus: <path d="M12 4.500v15M4.500 12h15" />,
  bag: <><path d="M5 8.500h14l-1 12H6z" /><path d="M8.500 11V7.500a3.500 3.500 0 0 1 7 0V11" /></>,
  minus: <path d="M4.500 12h15" />,
  /* What a venue sells next to its courts. */
  i_water: <path d="M9.500 2.800h5M10 2.800v3L7.800 8.700A2 2 0 0 0 7.500 9.800v9.700a1.700 1.700 0 0 0 1.700 1.700h5.600a1.700 1.700 0 0 0 1.700-1.700V9.800a2 2 0 0 0-.3-1.100L14 5.800v-3M7.500 12.500h9M7.500 16.500h9" />,
  i_drink: <><path d="M7 6h10v13.500a1.700 1.700 0 0 1-1.700 1.700H8.700A1.700 1.700 0 0 1 7 19.500zM8.500 6l.8-3h5.400l.8 3" /><path d="m12.600 9.500-2.300 4h3.400l-2.300 4" /></>,
  i_coffee: <><path d="M5 9h12v6.500a4.500 4.500 0 0 1-4.500 4.500h-3A4.500 4.500 0 0 1 5 15.500zM17 10.500h1a2.700 2.700 0 0 1 0 5.400h-1.200" /><path d="M9 3v2.500M13 3v2.500" /></>,
  i_snack: <><path d="M4 12.500c0-4.700 3.600-7.500 8-7.500s8 2.800 8 7.500zM4 16h16M5 16v1.500A2.500 2.500 0 0 0 7.500 20h9a2.500 2.500 0 0 0 2.500-2.500V16" /><path d="M9 9.200v.1M12.500 8v.1M15.500 9.800v.1" /></>,
  i_balls: <><circle cx="12" cy="12" r="8.500" /><path d="M5.500 6.500a8 8 0 0 1 0 11M18.500 6.500a8 8 0 0 0 0 11" /></>,
  i_racket: <><path d="M9.500 3a6.500 6.500 0 0 1 4.900 10.800c-1.300 1.500-3.200 1.700-4.400 2.900l-1.200-1.200C7.600 14.300 5.300 14 4.200 12.500A6.500 6.500 0 0 1 9.500 3z" transform="rotate(-45 10 9.500) translate(1.500 0)" /><path d="m13.700 14.700 6 6M7.500 8v.1M10.700 8v.1M9.100 10.700v.1" /></>,
  i_towel: <><path d="M6.500 4h9A2.500 2.500 0 0 1 18 6.500V20H9V6.500A2.500 2.500 0 0 0 6.500 4 2.500 2.500 0 0 0 4 6.500V15h5" /><path d="M9 16.500h9" /></>,
  i_bibs: <path d="M8 3.500v4.200L5.500 10v10.500h13V10L16 7.700V3.500h-2a2 2 0 0 1-4 0zM5.500 15h13" />,
  i_other: <><path d="M12 3.500 20 8v8.500L12 21l-8-4.500V8zM4 8l8 4.500L20 8M12 12.500V21" /></>,
  cash: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.600" /></>,
  clock: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500V12l3 2" /></>,
  undo: <path d="M8.500 5 4 9.500 8.500 14M4 9.500h10a5 5 0 0 1 0 10h-3" />,
  home: <path d="M3.500 11 12 4l8.500 7M6 9.200V20h12V9.200M10 20v-5.500h4V20" />,
  prices: <><path d="M3.500 12.500V4.500a1 1 0 0 1 1-1h8L21 12l-8.500 8.500z" /><circle cx="8" cy="8" r="1.500" /></>,
  history: <><path d="M4 12a8 8 0 1 0 2.600-5.900M4 4v4h4" /><path d="M12 7.500V12l3 2" /></>,
  sun: <path d={SUN} />, moon: <path d={MOON} />,
  late: <><path d={MOON} transform="translate(1 1) scale(.92)" /><path d="M4 4h4L4 8.500h4" /></>,
  search: <><circle cx="10.500" cy="10.500" r="6.500" /><path d="m15.500 15.500 5 5" /></>,
  bell: <path d="M6 17V10.500a6 6 0 0 1 12 0V17l1.500 2h-15zM10 21.500h4" />,
  check: <><circle cx="12" cy="12" r="8.500" /><path d="m8.500 12 2.500 2.500 4.500-5" /></>,
  coins: <><circle cx="9" cy="9" r="5.500" /><path d="M14.700 9.600a5.500 5.500 0 1 1-5.100 8.300" /></>,
  scan: <path d="M4 8.500V6a2 2 0 0 1 2-2h2.500M15.500 4H18a2 2 0 0 1 2 2v2.500M20 15.500V18a2 2 0 0 1-2 2h-2.500M8.500 20H6a2 2 0 0 1-2-2v-2.500M4 12h16" />,
  card: <path d="M4.500 5.500h15a1.500 1.500 0 0 1 1.500 1.500v10a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17V7a1.500 1.500 0 0 1 1.500-1.500zM3 10h18M7 15h3" />,
  percent: <><path d="M18.500 5.500l-13 13" /><circle cx="7.500" cy="7.500" r="2.500" /><circle cx="16.500" cy="16.500" r="2.500" /></>,
  power: <path d="M12 3.500v8M7.200 6.700a7.300 7.300 0 1 0 9.600 0" />,
  flame: <path d="M12 2.500c.6 3.200 5.700 5.600 5.700 11.200a5.700 5.700 0 0 1-11.400 0c0-2.300 1-4 2.300-5.200.1 1.600.8 2.500 1.700 2.900C9.900 8 10.200 4.600 12 2.500zM12 19.400a2.400 2.400 0 0 1-2.400-2.500c0-1.500 1.500-2.200 2.400-3.700.9 1.500 2.400 2.200 2.400 3.700a2.400 2.400 0 0 1-2.400 2.500z" />,
  send: <path d="M20.500 3.500 10 14M20.500 3.500 14 20.500 10 14 3.500 10z" />,
  plug: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />,
  repeat: <path d="M4 11V9.500a3 3 0 0 1 3-3h12M16 3.500l3 3-3 3M20 13v1.500a3 3 0 0 1-3 3H5M8 20.500l-3-3 3-3" />,
  camera: <><path d="M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM16.500 7.500v.1" /><circle cx="12" cy="12" r="3.700" /></>,
  face: <><circle cx="12" cy="12" r="8.500" /><path d="M12.200 20.500v-9c0-2 1-3 3.200-2.800M9.500 13h5.300" /></>,
  globe: <><circle cx="12" cy="12" r="8.500" /><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17" /></>,
  image: <><path d="M5 4.500h14A1.500 1.500 0 0 1 20.500 6v12a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 18V6A1.500 1.500 0 0 1 5 4.500zM4 17l5-5 4 4 2.500-2.500L20 18" /><circle cx="15.500" cy="9" r="1.500" /></>,
  shut: <><circle cx="12" cy="12" r="8.500" /><path d="M6 18 18 6" /></>,
  edit: <path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500" />,
  chat: <path d="M12 3.500a8.500 8.500 0 0 0-7.300 12.800L3.500 20.500l4.300-1.100A8.500 8.500 0 1 0 12 3.500zM8.500 10.500h7M8.500 13.700h4.500" />,
  people: <><circle cx="9" cy="8.500" r="3.500" /><path d="M2.500 19.500c.5-3.700 3-5.500 6.500-5.500s6 1.800 6.500 5.500M15.500 5.300a3.500 3.500 0 0 1 0 6.400M17.500 14.400c2.200.7 3.600 2.400 4 5.100" /></>,
  phone: <path d="M6.500 3.500h3l1.500 4-2 1.500a11 11 0 0 0 5.500 5.500l1.500-2 4 1.500v3a2 2 0 0 1-2.200 2A15.500 15.500 0 0 1 4.500 5.700a2 2 0 0 1 2-2.200z" />,
  near: <><circle cx="12" cy="12" r="6.500" /><circle cx="12" cy="12" r="1.500" /><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3" /></>,
  join: <path d="M4 5h16v14H4zM12 5v3.500M12 15.500V19M7 12h10M9.500 9.500 7 12l2.500 2.500M14.500 9.500 17 12l-2.500 2.500" />,
  down: <path d="M7 9.500l5 5 5-5" />,
  clip: <><path d="M7 3.500h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" /><path d="m10 8.500 5 3.500-5 3.500z" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.700 0l3.500-3.500a4 4 0 0 0-5.700-5.700L12 6.300M14 10a4 4 0 0 0-5.700 0l-3.500 3.500a4 4 0 0 0 5.700 5.700l1.500-1.500" />,
  desk: <><path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5zM3.5 10.5h17M8 3v4M16 3v4" /></>,
  accounts: <><path d="M4 20V4M4 20h16M8.5 16v-4M13 16V7.5M17.5 16v-6" /></>,
  map_l: <><path d="M3.5 6h17v12h-17zM12 6v12M3.5 12h17" /></>,
  setup: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  play: <><circle cx="12" cy="12" r="9" /><path d="M5.5 6.2c3 2.6 3 9 0 11.6M18.5 6.200c-3 2.6-3 9 0 11.6" /></>,
  venues: <><path d="M12 21.500s7-6.2 7-11.700a7 7 0 0 0-14 0c0 5.5 7 11.7 7 11.700z" /><circle cx="12" cy="9.8" r="2.5" /></>,
  ranks: <><path d="M12 2.5 20 6v6c0 5-3.3 8-8 9.700C7.3 20 4 17 4 12V6z" /><path d="m8.5 11.5 2.5 2.5 4.5-5" /></>,
  teams: <><circle cx="8.5" cy="8" r="3.3" /><path d="M2.5 19.500c0-3.7 2.6-6 6-6s6 2.3 6 6M15.5 4.900a3.3 3.3 0 0 1 0 6.200M17.5 13.900c2.5.7 4 2.8 4 5.6" /></>,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.5 3.4-7 8-7s8 2.5 8 7" /></>,
  casual: <><circle cx="12" cy="12" r="9" /><path d="M8 14.200c1 1.5 2.4 2.2 4 2.200s3-.7 4-2.200M9 9.300v.4M15 9.300v.4" /></>,
  ranked: <path d="m4 9 8-5.500L20 9M4 14.5 12 9l8 5.500M4 20l8-5.500L20 20" />,
  arcade: <path d="M13 2 5 13.500h5.500L10 22l9-12h-6z" />,
  double_xp: <path d="M4 6l7 12M11 6 4 18M15 9.500a2.7 2.7 0 1 1 5 1.500l-5 7h5.5" />,
  spotlight: <><path d="M8 3h8l1 6H7z" /><path d="M7 9 3 21M17 9l4 12M12 13v3M12 19v2" /></>,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3" />,
  shield: <path d="M12 2.5 20 6v6c0 5-3.3 8-8 9.700C7.3 20 4 17 4 12V6z" />,
}
export const Icon = ({ name }: { name: string }) => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{ICONS[name]}</svg>
/** The court lying down under two floodlights. */
export const Stage = ({ children }: { children?: Child }) => <div class="stage" aria-hidden="true"><div class="floor">{children}</div><i></i><i></i></div>
