// Unit Tests — Prisma 7 pg adapter config from a Prisma-style DATABASE_URL
import { describe, it, expect } from 'vitest'
import { pgConfigFromUrl } from '@/src/be/shared/db/prisma'

// Shape of the production (Neon pooled) URL; credentials are fake.
const NEON =
  'postgresql://user:pass@ep-x-pooler.c-4.ap-southeast-1.aws.neon.tech/neondb' +
  '?sslmode=require&channel_binding=require&pgbouncer=true&connection_limit=5&pool_timeout=20'

describe('pgConfigFromUrl', () => {
  it('keeps the production pool size and timeout', () => {
    const { pool } = pgConfigFromUrl(NEON)
    expect(pool.max).toBe(5)
    expect(pool.connectionTimeoutMillis).toBe(20_000)
  })

  it('strips Prisma-only params but keeps the ones pg understands', () => {
    const url = new URL(pgConfigFromUrl(NEON).pool.connectionString!)
    for (const k of ['pgbouncer', 'connection_limit', 'pool_timeout']) expect(url.searchParams.has(k)).toBe(false)
    expect(url.searchParams.get('sslmode')).toBe('require')
    expect(url.searchParams.get('channel_binding')).toBe('require')
    expect(url.hostname).toBe('ep-x-pooler.c-4.ap-southeast-1.aws.neon.tech')
    expect(url.username).toBe('user')
  })

  it('maps schema=public to the default and a custom schema to the adapter option', () => {
    expect(pgConfigFromUrl('postgresql://u:p@localhost:5432/db?schema=public').schema).toBeUndefined()
    const custom = pgConfigFromUrl('postgresql://u:p@localhost:5432/db?schema=tenant_a')
    expect(custom.schema).toBe('tenant_a')
    expect(new URL(custom.pool.connectionString!).searchParams.has('schema')).toBe(false)
  })

  it('defaults to a 10 s connect timeout and no explicit pool size', () => {
    const { pool } = pgConfigFromUrl('postgresql://u:p@localhost:5432/db')
    expect(pool.connectionTimeoutMillis).toBe(10_000)
    expect(pool.max).toBeUndefined()
  })

  it('uses the larger of pool_timeout and connect_timeout', () => {
    expect(pgConfigFromUrl('postgresql://u:p@h/db?connect_timeout=30&pool_timeout=5').pool.connectionTimeoutMillis).toBe(30_000)
  })

  it('ignores invalid numbers and a missing URL', () => {
    expect(pgConfigFromUrl('postgresql://u:p@h/db?connection_limit=abc').pool.max).toBeUndefined()
    expect(pgConfigFromUrl(undefined).pool.connectionString).toBeUndefined()
  })
})
