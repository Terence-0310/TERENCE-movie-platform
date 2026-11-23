// ============================================
// Playwright E2E — the recruiter demo path in a real browser
// ============================================
// Runs against the production build served by the custom server (server.ts:
// Next.js + Socket.IO), so Watch Party realtime is exercised for real.
//
//   npm run build
//   E2E_DATABASE_URL=postgresql://...@localhost:5432/<db> npm run test:e2e
//
// The database must be migrated and seeded (`npx prisma migrate deploy` and
// `npx prisma db seed`). Tests create their own users; they write rows, so the
// database must be local: anything else is refused.

import { defineConfig, devices } from '@playwright/test'
import { randomBytes } from 'crypto'

const PORT = Number(process.env.E2E_PORT || 3000)
const BASE_URL = `http://localhost:${PORT}`

function e2eDatabaseUrl(): string {
  const raw = process.env.E2E_DATABASE_URL
  if (!raw) throw new Error('E2E_DATABASE_URL is required (a migrated + seeded local PostgreSQL).')
  const host = new URL(raw).hostname
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run E2E against non-local database host "${host}".`)
  }
  return raw
}

export default defineConfig({
  testDir: 'e2e',
  // One app + one database: run tests one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // One retry in CI for realtime timing; a retried pass is reported as flaky.
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    locale: 'vi-VN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npx tsx server.ts',
    url: `${BASE_URL}/api/health/live`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...(process.env as Record<string, string>),
      NODE_ENV: 'production',
      PORT: String(PORT),
      HOSTNAME: '0.0.0.0',
      DATABASE_URL: e2eDatabaseUrl(),
      DIRECT_URL: e2eDatabaseUrl(),
      NEXTAUTH_URL: BASE_URL,
      APP_URL: BASE_URL,
      ALLOWED_ORIGINS: BASE_URL,
      // Per-run values: no secret-looking literals in the repo.
      NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
      CRON_SECRET: randomBytes(32).toString('hex'),
      // Keep boot quiet and offline: no seed/sync on start.
      RUN_MIGRATIONS: 'false',
      SEED_ON_START: 'false',
      SYNC_OPHIM_ON_START: 'false',
      SYNC_KKPHIM_ON_START: 'false',
      SYNC_SHORTS_ON_START: 'false',
    },
  },
})
