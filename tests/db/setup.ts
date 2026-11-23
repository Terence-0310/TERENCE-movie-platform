// ============================================
// DB test setup — runs before every tests/db file
// ============================================
// Points the app's Prisma singleton at TEST_DATABASE_URL, and refuses anything
// that is not a local database, so these tests (which write rows) can never
// reach production even if DATABASE_URL in the shell points there.

import { randomBytes } from 'crypto'

const raw = process.env.TEST_DATABASE_URL
if (!raw) {
  throw new Error('TEST_DATABASE_URL is required for DB tests (a migrated local PostgreSQL).')
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const host = new URL(raw).hostname
if (!LOCAL_HOSTS.has(host)) {
  throw new Error(`Refusing to run DB tests against non-local host "${host}". Use a local/CI database.`)
}

process.env.DATABASE_URL = raw
process.env.DIRECT_URL = raw
// Wallet metadata is encrypted with this key; any value works for a test run.
// Generated per run so no secret-looking literal lives in the repo.
process.env.NEXTAUTH_SECRET = randomBytes(32).toString('hex')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(process.env as any).NODE_ENV = 'test'
