import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import pg from 'pg'
import { PGlite, types } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { AppError } from './core/base.ts'

export type Row = Record<string, any>
export interface Q {
  all<T = Row>(sql: string, params?: unknown[]): Promise<T[]>
  one<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined>
}
export interface Db extends Q {
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const dir = new URL('./migrations/', import.meta.url)
/** Applies each file in migrations/ once, in order. Add a new file to change the tables; never edit an old one. */
async function migrate(db: Db, exec: (q: Q, sql: string) => Promise<unknown>) {
  await db.all('create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())')
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.tx(async (q) => {
      // Two copies of the app starting together take turns here.
      await q.all('lock table migrations in exclusive mode')
      if (await q.one('select 1 from migrations where name=$1', [name])) return
      await exec(q, readFileSync(new URL(name, dir), 'utf8'))
      await q.all('insert into migrations (name) values ($1)', [name])
    })
  }
}

/** Postgres refuses a zero character in any text. Nobody types one, so it is refused here with an answer instead of an error page. It is never dropped: the checks before this saw the text with it. */
const plain = (p: unknown) => { if (typeof p === 'string' && p.includes('\0')) throw new AppError('err_input'); return p }
const wrap = (run: (sql: string, params: unknown[]) => Promise<{ rows: any[] }>): Q => ({
  all: async (sql, params = []) => (await run(sql, params.map(plain))).rows,
  one: async (sql, params = []) => (await run(sql, params.map(plain))).rows[0],
})

/**
 * With DATABASE_URL this is a normal Postgres. Without one it is Postgres running
 * in-process (PGlite), so the app starts with nothing to install.
 */
export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  if (opts.url) {
    pg.types.setTypeParser(pg.types.builtins.INT8, Number)
    // PlanetScale and psql write "system" for the certificates every computer trusts. Node trusts those by itself, and would look for a file of that name.
    const url = new URL(opts.url)
    if (url.searchParams.get('sslrootcert') === 'system') url.searchParams.delete('sslrootcert')
    const pool = new pg.Pool({ connectionString: url.href, max: 10 })
    // A database that sleeps or restarts closes idle connections. The pool opens new ones; without this the app would stop.
    pool.on('error', (e) => console.error(`The database closed a connection: ${e.message}`))
    const db: Db = {
      ...wrap((s, p) => pool.query(s, p as any[])),
      async tx(fn) {
        const c = await pool.connect()
        try {
          await c.query('begin')
          const out = await fn(wrap((s, p) => (p.length ? c.query(s, p as any[]) : c.query(s))))
          await c.query('commit')
          return out
        } catch (e) {
          await c.query('rollback')
          throw e
        } finally {
          c.release()
        }
      },
      close: () => pool.end(),
    }
    await migrate(db, (q, sql) => q.all(sql))
    return db
  }
  if (opts.dir) mkdirSync(opts.dir, { recursive: true })
  const lite = new PGlite(opts.dir ?? 'memory://', { extensions: { btree_gist }, parsers: { [types.INT8]: Number } })
  const raw = new WeakMap<Q, { exec: (sql: string) => Promise<unknown> }>()
  const db: Db = {
    ...wrap((s, p) => lite.query(s, p as any[])),
    tx: (fn) => lite.transaction((t) => {
      const q = wrap((s, p) => t.query(s, p as any[]))
      raw.set(q, t)
      return fn(q)
    }) as any,
    close: () => lite.close(),
  }
  await migrate(db, (q, sql) => raw.get(q)!.exec(sql))
  return db
}
