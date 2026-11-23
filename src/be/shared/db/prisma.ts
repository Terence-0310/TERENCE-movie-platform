// ============================================
// Prisma Client Singleton — Canonical Entry Point
// ============================================
// ALL server modules MUST import Prisma from here.
// This ensures a single PrismaClient instance (and one pg pool) across the app.
//
// Usage:
//   import { prisma } from '@/src/be/shared/db/prisma'
//
// Standalone scripts that need their own short-lived client use
// createPrismaClient() (same connection settings) and $disconnect() at the end.

import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import type { PoolConfig } from 'pg'

// Query parameters understood by Prisma's old Rust engine but not by `pg`.
// They are translated below and removed so they never reach the server.
const PRISMA_ONLY_PARAMS = [
  'connection_limit', 'pool_timeout', 'connect_timeout', 'socket_timeout',
  'pgbouncer', 'schema', 'statement_cache_size',
]

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000

/**
 * Turn a Prisma-style DATABASE_URL into a pg pool config, keeping the
 * meaning of the Prisma parameters we use in production:
 *   connection_limit → max pool size (Neon free: 5)
 *   pool_timeout / connect_timeout (seconds) → connectionTimeoutMillis
 *   schema → adapter schema option
 * pgbouncer=true is dropped: the pg adapter does not use named prepared
 * statements, so it already works behind PgBouncer in transaction mode.
 */
export function pgConfigFromUrl(rawUrl: string | undefined): { pool: PoolConfig; schema?: string } {
  if (!rawUrl) return { pool: { connectionTimeoutMillis: DEFAULT_CONNECT_TIMEOUT_MS } }

  const url = new URL(rawUrl)
  const params = url.searchParams
  const seconds = (key: string) => {
    const n = Number(params.get(key))
    return Number.isFinite(n) && n > 0 ? n * 1000 : 0
  }

  const max = Number(params.get('connection_limit'))
  const timeout = Math.max(seconds('pool_timeout'), seconds('connect_timeout')) || DEFAULT_CONNECT_TIMEOUT_MS
  const schema = params.get('schema') || undefined
  for (const key of PRISMA_ONLY_PARAMS) params.delete(key)

  return {
    pool: {
      connectionString: url.toString(),
      connectionTimeoutMillis: timeout,
      ...(Number.isInteger(max) && max > 0 ? { max } : {}),
    },
    schema: schema && schema !== 'public' ? schema : undefined,
  }
}

export function createPrismaClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  const { pool, schema } = pgConfigFromUrl(databaseUrl)
  const adapter = new PrismaPg(pool, {
    ...(schema ? { schema } : {}),
    // An idle pooled connection dropped by the server (e.g. Neon scaling to
    // zero) emits 'error' on the pool; without a listener Node would crash.
    onPoolError: (err) => console.warn('[prisma] pg pool error:', err.message),
  })
  return new PrismaClient({ adapter })
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const prisma = globalForPrisma.prisma ?? createPrismaClient()

// Cache in every environment, not only dev: in production the custom server
// (dist/server.js) and the Next.js bundles each carry their own copy of this
// module in one process — without the global they'd open two pools.
globalForPrisma.prisma = prisma
