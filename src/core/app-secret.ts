/** The secret an admin's authenticator app shares with the site, sealed before it goes into the database.
 * Whoever only reads the database, or a copy of it, can then make no codes. The key comes from ADMIN_APP_KEY. Without one, as on the test site, the secret is stored as it is. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'

const FORM = 'v1'
let key: Buffer | undefined
/** Each program that touches these secrets says once, at its start, which key it has. */
export const useAppKey = (k?: Buffer) => { key = k }

/** Tied to the admin, so a value moved to somebody else's row opens nothing. */
export function sealApp(userId: number, secret: string) {
  if (!key) return secret
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 }).setAAD(Buffer.from(String(userId)))
  return `${FORM}.${iv.toString('base64')}.${Buffer.concat([c.update(secret, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')}`
}
/** The secret, or nothing when it can't be opened. With a key, a value that isn't sealed counts as one that can't: only somebody writing to the database themselves could have put it there. */
export function openApp(userId: number, stored: string): string | undefined {
  const [form, iv, rest] = stored.split('.'), sealed = form === FORM
  if (!key && !sealed) return stored
  try {
    if (!key) throw new Error('ADMIN_APP_KEY is missing')
    if (!sealed) throw new Error('it is not sealed')
    const b = Buffer.from(rest!, 'base64'), d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv!, 'base64'), { authTagLength: 16 }).setAAD(Buffer.from(String(userId)))
    d.setAuthTag(b.subarray(-16))
    return Buffer.concat([d.update(b.subarray(0, -16)), d.final()]).toString('utf8')
  } catch (e) { console.error(`The authenticator secret of admin ${userId} can't be opened: ${(e as Error).message}`) }
}
/** Seals what was stored before there was a key. It runs at the start, before anybody can sign in. */
export async function sealOld(db: Db) {
  if (!key) return 0
  let n = 0
  for (const [table, id] of [['admin_keys', 'user_id'], ['admin_links', 'token_hash']] as const)
    for (const r of await db.all<{ id: string; user_id: number; app_secret: string }>(`select ${id} id, user_id, app_secret from ${table} where app_secret not like '${FORM}.%'`))
      n += (await db.all(`update ${table} set app_secret=$3 where ${id}=$1 and app_secret=$2 returning 1`, [r.id, r.app_secret, sealApp(r.user_id, r.app_secret)])).length
  return n
}
