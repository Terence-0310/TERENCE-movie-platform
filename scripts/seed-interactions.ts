// ============================================
// Seed simulated interaction data (F09 — offline evaluation data, tuần 6)
// ============================================
// Creates simulated users (email *@seed.terence.local, no password — they can
// not sign in) with a taste profile, and writes their UserInteraction,
// WatchHistory and Favorite rows. Deterministic for a given --seed.
//
//   npm run seed:interactions                       # 200 users, seed 42
//   npm run seed:interactions -- --users 500 --seed 7
//   npm run seed:interactions -- --clean            # remove all simulated users
//   npm run seed:interactions -- --dry-run          # print stats only
//
// Re-running first removes the previous simulated users (cascade deletes their
// rows), so the data set always matches the given options.

import { prisma } from '@/src/be/shared/db/prisma'
import { simulateInteractions, type SimMovie } from '../src/be/modules/interactions/interaction.simulator'

export const SEED_EMAIL_DOMAIN = 'seed.terence.local'
const CHUNK = 1000

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const flag = (name: string) => process.argv.includes(`--${name}`)

async function clean(): Promise<number> {
  const { count } = await prisma.user.deleteMany({ where: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` } } })
  return count
}

async function insertChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK))
}

async function main() {
  if (flag('clean')) {
    console.log(`Removed ${await clean()} simulated users (and their rows).`)
    return
  }

  const users = Number(arg('users') ?? 200)
  const seed = Number(arg('seed') ?? 42)
  if (!Number.isInteger(users) || users < 1 || users > 5000) throw new Error('--users must be 1..5000')

  const movies = await prisma.movie.findMany({
    // Same as PUBLISHED_FILTER in movie-service (not imported: it pulls in Redis).
    where: { isActive: true, deletedAt: null, status: 'published', isPublished: true },
    select: { id: true, viewCount: true, genres: { select: { genreId: true } } },
    orderBy: { viewCount: 'desc' },
    take: 3000,
  })
  const simMovies: SimMovie[] = movies.map((m) => ({
    id: m.id,
    viewCount: m.viewCount,
    genreIds: m.genres.map((g) => g.genreId),
  }))
  console.log(`Catalog: ${simMovies.length} published movies.`)

  const sim = simulateInteractions(simMovies, { users, seed })
  const byType = new Map<string, number>()
  for (const i of sim.interactions) byType.set(i.eventType, (byType.get(i.eventType) ?? 0) + 1)
  console.log(
    `Simulated ${sim.users.length} users, ${sim.interactions.length} interactions, ` +
      `${sim.watches.length} watch histories, ${sim.favorites.length} favorites.`,
  )
  console.log('By event type:', Object.fromEntries([...byType.entries()].sort()))
  if (flag('dry-run')) return

  const removed = await clean()
  if (removed) console.log(`Removed ${removed} simulated users from a previous run.`)

  const idByKey = new Map<string, string>()
  const now = new Date()
  const userRows = sim.users.map((u) => {
    const id = `seed_${seed}_${u.key}`
    idByKey.set(u.key, id)
    return {
      id,
      name: `Người dùng mô phỏng ${u.key.slice(1)}`,
      email: `${u.key}@${SEED_EMAIL_DOMAIN}`,
      role: 'USER' as const,
      isEmailVerified: true,
      emailVerified: now,
      bio: `seed=${seed}; group=${u.group}; genres=${u.favoriteGenres.join(',')}`,
    }
  })
  await insertChunks(userRows, (c) => prisma.user.createMany({ data: c }))

  await insertChunks(sim.interactions, (c) =>
    prisma.userInteraction.createMany({
      data: c.map(({ userKey, ...rest }) => ({ ...rest, userId: idByKey.get(userKey)! })),
    }),
  )
  await insertChunks(sim.watches, (c) =>
    prisma.watchHistory.createMany({
      data: c.map((w) => ({
        userId: idByKey.get(w.userKey)!,
        movieId: w.movieId,
        watchedAt: w.lastWatchedAt,
        lastWatchedAt: w.lastWatchedAt,
        progress: Math.round(w.completion * 100),
        currentTime: w.watchSeconds,
        isCompleted: w.completion >= 0.9,
        deviceType: 'seed',
      })),
      skipDuplicates: true,
    }),
  )
  await insertChunks(sim.favorites, (c) =>
    prisma.favorite.createMany({
      data: c.map((f) => ({ userId: idByKey.get(f.userKey)!, movieId: f.movieId, createdAt: f.createdAt })),
      skipDuplicates: true,
    }),
  )
  console.log('Done. Remove with: npm run seed:interactions -- --clean')
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
