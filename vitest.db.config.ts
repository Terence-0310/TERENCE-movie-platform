import { defineConfig } from 'vitest/config'
import path from 'path'

// DB-backed integration tests (tests/db/**) against a real PostgreSQL.
// Run with: TEST_DATABASE_URL=postgresql://...@localhost:5432/<db> npm run test:db
// The database must already be migrated (`npx prisma migrate deploy`).
// Kept out of `npm test` so the default suite stays fast and needs no DB.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/db/**/*.test.ts'],
    setupFiles: ['tests/db/setup.ts'],
    // One shared database: run files one after another so their data and
    // connection counts never overlap.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
})
