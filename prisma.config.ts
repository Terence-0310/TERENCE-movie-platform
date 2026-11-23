// ============================================
// Prisma CLI configuration (Prisma 7)
// ============================================
// Used by `prisma generate | migrate | db | studio | validate`. The app does
// not read this file: at runtime PrismaClient gets a driver adapter instead
// (src/be/shared/db/prisma.ts).
//
// Prisma 7 no longer loads .env itself, so load it here the way `next dev`
// does (.env, .env.local, ...). On Render/Docker there are no .env files and
// the real environment is used.

import { loadEnvConfig } from '@next/env'
import { defineConfig } from 'prisma/config'

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production')

export default defineConfig({
  schema: 'src/dta/prisma/schema.prisma',
  migrations: {
    path: 'src/dta/prisma/migrations',
    seed: 'npx tsx --require dotenv/config src/dta/prisma/seed.ts',
  },
  datasource: {
    // Migrate must use the direct (non-pooled) connection: Neon's PgBouncer
    // pooler cannot run migrations. Locally DIRECT_URL may be unset.
    url: process.env.DIRECT_URL || process.env.DATABASE_URL,
  },
})
