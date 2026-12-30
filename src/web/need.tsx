/** One thing that waits for a person on Home, numbered in the order to do them. Only one is open at a time. */
import type { Child } from 'hono/jsx'
import * as C from './ui.tsx'

export const Need = ({ id, icon, title, sum, open, cls = '', children }: { id: string; icon: string; title: Child; sum?: Child; open?: boolean; cls?: string; children: Child }) =>
  <details class={`nd many ${cls}`} id={id} name="needs" open={open}><summary class="nd line"><h3><C.Icon name={icon} />{title}</h3><p class="num">{sum}</p><C.Icon name="down" /></summary>{children}</details>
