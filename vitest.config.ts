import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // tests/db needs a real PostgreSQL: run with npm run test:db (vitest.db.config.ts).
    exclude: ['node_modules', '.next', 'dist', 'tests/db/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov'],
      // Server-side code: API routes, backend modules, shared libs. (The old
      // list named files that had since moved, so it measured ~90 statements.)
      include: [
        'app/api/**/*.ts',
        'src/be/**/*.ts',
        'src/lib/**/*.ts',
        'lib/**/*.ts',
      ],
      exclude: ['node_modules', '.next', '**/*.d.ts'],
      // A floor just under the measured baseline (see docs/portfolio/TESTING.md):
      // it stops coverage from sliding; raise it as tests are added.
      thresholds: {
        statements: 20,
        branches: 17,
        functions: 20,
        lines: 20,
      },
    },
    setupFiles: ['tests/helpers/setup.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
})
