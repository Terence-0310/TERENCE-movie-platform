// ============================================
// Recommender data access — loads the inputs of the pure core (hybrid.ts)
// ============================================
// Preference signals (UC07 bước 2: lịch sử xem, yêu thích, đánh giá, phản hồi ngầm):
//   - UserInteraction rows (weight already computed on the server)
//   - WatchHistory → watchWeight(progress)    } only for (user, movie) pairs
//   - Favorite     → +2.0                      } without the matching
//   - Review       → (r − 3) / 2                 implicit event, so a watch
//                                                is never counted twice
// The model (content vectors + CF neighbours + popularity) is rebuilt at most
// once per MODEL_TTL_MS per server process (design: "tính lại mỗi đêm").

import { prisma } from '@/src/be/shared/db/prisma'
import { ratingWeight, watchWeight } from '@/src/be/modules/interactions/interaction.weights'
import { buildModel, buildRatingMatrix, type InteractionRow, type MovieFeatures, type RecommenderModel } from './hybrid'

export const MODEL_TTL_MS = 60 * 60 * 1000
const HISTORY_DAYS = 180
const RECENT_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const WATCH_EVENTS = new Set(['complete', 'progress', 'skip'])

const PUBLISHED = { isActive: true, deletedAt: null, status: 'published', isPublished: true } as const

export async function loadCatalogFeatures(): Promise<MovieFeatures[]> {
  const movies = await prisma.movie.findMany({
    where: PUBLISHED,
    select: {
      id: true,
      viewCount: true,
      rating: true,
      tags: true,
      genres: { select: { genreId: true } },
      countries: { select: { countryId: true } },
      people: {
        where: { isActive: true, role: { in: ['director', 'actor'] } },
        select: { personId: true, role: true, sortOrder: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
  })
  return movies.map((m) => ({
    id: m.id,
    genreIds: m.genres.map((g) => g.genreId),
    countryIds: m.countries.map((c) => c.countryId),
    directorIds: m.people.filter((p) => p.role === 'director').map((p) => p.personId),
    actorIds: m.people.filter((p) => p.role === 'actor').map((p) => p.personId),
    tags: (m.tags ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
    viewCount: m.viewCount,
    rating: m.rating,
  }))
}

/** All preference signals of the last HISTORY_DAYS days, oldest first. */
export async function loadInteractionRows(now: Date = new Date(), userId?: string): Promise<InteractionRow[]> {
  const since = new Date(now.getTime() - HISTORY_DAYS * DAY_MS)
  const userFilter = userId ? { userId } : {}
  const [events, history, favorites, reviews] = await Promise.all([
    prisma.userInteraction.findMany({
      where: { ...userFilter, createdAt: { gte: since }, weight: { not: 0 } },
      select: { userId: true, movieId: true, eventType: true, weight: true, createdAt: true },
    }),
    prisma.watchHistory.findMany({
      where: { ...userFilter, lastWatchedAt: { gte: since } },
      select: { userId: true, movieId: true, progress: true, currentTime: true, lastWatchedAt: true },
    }),
    prisma.favorite.findMany({
      where: { ...userFilter, createdAt: { gte: since } },
      select: { userId: true, movieId: true, createdAt: true },
    }),
    prisma.review.findMany({
      where: { ...userFilter, createdAt: { gte: since } },
      select: { userId: true, movieId: true, rating: true, createdAt: true },
    }),
  ])
  return mergeSignals(events, history, favorites, reviews)
}

/** Exported for tests: combines the four sources without double counting. */
export function mergeSignals(
  events: Array<{ userId: string; movieId: string; eventType: string; weight: number; createdAt: Date }>,
  history: Array<{ userId: string; movieId: string; progress: number; currentTime: number | null; lastWatchedAt: Date }>,
  favorites: Array<{ userId: string; movieId: string; createdAt: Date }>,
  reviews: Array<{ userId: string; movieId: string; rating: number; createdAt: Date }>,
): InteractionRow[] {
  const key = (u: string, m: string) => `${u}|${m}`
  const hasWatch = new Set<string>()
  const hasFavorite = new Set<string>()
  const rows: InteractionRow[] = []
  for (const e of events) {
    if (WATCH_EVENTS.has(e.eventType)) hasWatch.add(key(e.userId, e.movieId))
    if (e.eventType === 'favorite') hasFavorite.add(key(e.userId, e.movieId))
    rows.push({ userId: e.userId, movieId: e.movieId, weight: e.weight, createdAt: e.createdAt })
  }
  // One WatchHistory row per episode — keep the best one per movie.
  const bestWatch = new Map<string, (typeof history)[number]>()
  for (const h of history) {
    const k = key(h.userId, h.movieId)
    if (hasWatch.has(k)) continue
    const cur = bestWatch.get(k)
    if (!cur || h.progress > cur.progress) bestWatch.set(k, h)
  }
  for (const h of bestWatch.values()) {
    const w = watchWeight(Math.min(1, Math.max(0, h.progress / 100)), h.currentTime ?? 0)
    if (w !== 0) rows.push({ userId: h.userId, movieId: h.movieId, weight: w, createdAt: h.lastWatchedAt })
  }
  for (const f of favorites) {
    if (!hasFavorite.has(key(f.userId, f.movieId))) rows.push({ userId: f.userId, movieId: f.movieId, weight: 2.0, createdAt: f.createdAt })
  }
  for (const r of reviews) {
    const w = ratingWeight(r.rating)
    if (w !== 0) rows.push({ userId: r.userId, movieId: r.movieId, weight: w, createdAt: r.createdAt })
  }
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

/** Views in the last 7 days: watch sessions recorded by the player or the history. */
export async function loadRecentViews(now: Date = new Date()): Promise<Map<string, number>> {
  const since = new Date(now.getTime() - RECENT_DAYS * DAY_MS)
  const [plays, history] = await Promise.all([
    prisma.userInteraction.groupBy({
      by: ['movieId'],
      where: { eventType: 'play', createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.watchHistory.groupBy({
      by: ['movieId'],
      where: { lastWatchedAt: { gte: since } },
      _count: { _all: true },
    }),
  ])
  const out = new Map<string, number>()
  for (const p of [...plays, ...history]) out.set(p.movieId, (out.get(p.movieId) ?? 0) + p._count._all)
  return out
}

/** Movies the user finished or dismissed recently — never recommended to them. */
export async function loadExcludedMovies(userId: string, now: Date = new Date()): Promise<Set<string>> {
  const since = new Date(now.getTime() - 30 * DAY_MS)
  const [completed, events] = await Promise.all([
    prisma.watchHistory.findMany({ where: { userId, isCompleted: true }, select: { movieId: true } }),
    prisma.userInteraction.findMany({
      where: {
        userId,
        OR: [{ eventType: 'complete' }, { eventType: 'dismiss', createdAt: { gte: since } }],
      },
      select: { movieId: true },
    }),
  ])
  return new Set([...completed, ...events].map((r) => r.movieId))
}

// ─── Model cache (per process) ─────────────────────────────────────

let cached: { model: RecommenderModel; rows: InteractionRow[]; builtAt: number } | null = null
let building: Promise<{ model: RecommenderModel; rows: InteractionRow[] }> | null = null

export async function getRecommenderModel(now: Date = new Date()): Promise<{ model: RecommenderModel; rows: InteractionRow[] }> {
  if (cached && now.getTime() - cached.builtAt < MODEL_TTL_MS) return cached
  if (!building) {
    building = (async () => {
      const [movies, rows, recent] = await Promise.all([loadCatalogFeatures(), loadInteractionRows(now), loadRecentViews(now)])
      const model = buildModel(movies, buildRatingMatrix(rows, now), recent)
      cached = { model, rows, builtAt: Date.now() }
      return cached
    })().finally(() => { building = null })
  }
  return building
}

/** Test hook / admin "rebuild now". */
export function resetRecommenderModel(): void {
  cached = null
}
