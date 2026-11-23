// Forward-only SQL migration runner for the license database.
// Each file in ../migrations runs once, inside a transaction, under an
// advisory lock so two instances starting together cannot both migrate.
// Rollback policy: migrations are additive; to undo, restore the pre-deploy
// backup (docs/ROLLBACK.md) — no destructive "down" scripts run automatically.

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { Pool } from 'pg'

const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'migrations')
const LOCK_ID = 7_310_310 // arbitrary, constant

export async function migrate(pool: Pool, dir = MIGRATIONS_DIR): Promise<string[]> {
  const client = await pool.connect()
  const applied: string[] = []
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID])
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`)
    const done = new Set(
      (await client.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
    )
    const files = readdirSync(dir).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort()
    for (const file of files) {
      if (done.has(file)) continue
      const sql = readFileSync(path.join(dir, file), 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file])
        await client.query('COMMIT')
        applied.push(file)
      } catch (err) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`)
      }
    }
    return applied
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined)
    client.release()
  }
}
