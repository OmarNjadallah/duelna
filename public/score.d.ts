export function rulesOf(sport: string): { kind: 'sets' | 'rally' | 'goals'; to?: number; by?: number[]; long?: boolean }
export function isLog(s: unknown): s is string
export function letter(side: 'a' | 'b', by?: number): string
export function count(sport: string, log: string): { kind: 'sets' | 'rally' | 'goals'; by: number[]; big: string[]; sets: [number, number][]; live: boolean; won: [number, number]; over: boolean; winner: 'a' | 'b' | 'draw'; text: string; empty: boolean }
export function ahead(s: ReturnType<typeof count>): string
export function stake(sport: string, log: string): { a: '' | 'match' | 'set' | 'golden'; b: '' | 'match' | 'set' | 'golden' }
export function gain(sport: string, log: string): { side: 'a' | 'b'; what: string } | undefined
export function parse(text: string | null | undefined, winner: 'a' | 'b' | 'draw'): [number, number][] | undefined
