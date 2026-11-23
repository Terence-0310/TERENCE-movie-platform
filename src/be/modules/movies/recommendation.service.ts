// ============================================
// Movie Recommendation Service (F07, F08) — hybrid recommender
// ============================================
// "Dành cho bạn": content-based + item-based collaborative filtering +
// popularity, strategy chosen by the number of positive interactions
// (design mục 5.4, UC07). "Phim tương tự": 0.5·content + 0.5·CF.
// The scoring itself lives in src/be/modules/recommendations/hybrid.ts; the
// pre-ĐACN genre-counting algorithm is kept there as the "genre" baseline for
// the offline evaluation.

import { prisma } from '@/src/be/shared/db/prisma'
import { getCache, setCache } from '@/src/lib/cache'
import { CARD_SELECT, PUBLISHED_FILTER } from './movie-service'
import {
  alphaFor,
  buildRatingMatrix,
  explainRecommendation,
  positiveInteractionCount,
  recommend,
  similarMovies,
  type RecommendationReason,
} from '@/src/be/modules/recommendations/hybrid'
import {
  getRecommenderModel,
  loadExcludedMovies,
  loadInteractionRows,
} from '@/src/be/modules/recommendations/recommendation.data'
import { logger } from '@/src/be/shared/utils/logger'
import { loadMovieVersions } from './card-badges.service'

const log = logger.child({ module: 'recommendation-service' })

/** UC07: kết quả lưu cache 30 phút. */
const FOR_YOU_TTL_S = 30 * 60
const SIMILAR_TTL_S = 60 * 60

type CardMovie = Awaited<ReturnType<typeof fetchCards>>[number]
/** A "Dành cho bạn" card with the reason shown under it. */
export type ForYouMovie = CardMovie & { reason?: string }

/** Turns reasons into short Vietnamese captions (one DB query per kind). */
async function reasonTexts(reasons: Map<string, RecommendationReason>): Promise<Map<string, string>> {
  const cfIds = [...new Set([...reasons.values()].flatMap((r) => (r.kind === 'cf' ? [r.movieId] : [])))]
  const genreIds = [...new Set([...reasons.values()].flatMap((r) => (r.kind === 'genre' ? [r.genreId] : [])))]
  const [movies, genres] = await Promise.all([
    cfIds.length ? prisma.movie.findMany({ where: { id: { in: cfIds } }, select: { id: true, title: true } }) : [],
    genreIds.length ? prisma.genre.findMany({ where: { id: { in: genreIds } }, select: { id: true, name: true } }) : [],
  ])
  const title = new Map(movies.map((m) => [m.id, m.title]))
  const genre = new Map(genres.map((g) => [g.id, g.name]))
  const out = new Map<string, string>()
  for (const [id, r] of reasons) {
    if (r.kind === 'cf' && title.has(r.movieId)) out.set(id, `Vì bạn đã xem “${title.get(r.movieId)}”`)
    else if (r.kind === 'genre' && genre.has(r.genreId)) out.set(id, `Vì bạn thích ${genre.get(r.genreId)!.toLowerCase()}`)
    else out.set(id, 'Đang được xem nhiều')
  }
  return out
}

/** Loads card data and keeps the order of `ids`. */
async function fetchCards(ids: string[]) {
  if (ids.length === 0) return []
  const [rows, versions] = await Promise.all([
    prisma.movie.findMany({ where: { ...PUBLISHED_FILTER, id: { in: ids } }, select: CARD_SELECT }),
    loadMovieVersions(ids).catch(() => new Map<string, string[]>()),
  ])
  const byId = new Map(rows.map((m) => [m.id, { ...m, languages: versions.get(m.id) ?? [] }]))
  return ids.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m)
}

async function trendingFallback(limit: number, exclude: string[] = []) {
  const rows = await prisma.movie.findMany({
    where: { ...PUBLISHED_FILTER, ...(exclude.length ? { id: { notIn: exclude } } : {}) },
    select: { id: true },
    orderBy: { viewCount: 'desc' },
    take: limit,
  })
  return fetchCards(rows.map((r) => r.id))
}

/**
 * Top `limit` movies for a user ("guest" → popular movies only).
 * Errors in the recommender fall back to trending so the home row never breaks.
 */
export async function getRecommendationsForUser(userId: string, limit = 12): Promise<ForYouMovie[]> {
  const isGuest = !userId || userId === 'guest'
  const cacheKey = isGuest ? `reco:v3:popular:${limit}` : `reco:v3:for-you:${userId}:${limit}`
  const cached = await getCache<ForYouMovie[]>(cacheKey)
  if (cached) return cached

  let result: ForYouMovie[]
  try {
    const now = new Date()
    const { model } = await getRecommenderModel(now)
    let ids: string[]
    const reasons = new Map<string, RecommendationReason>()
    if (isGuest) {
      ids = recommend(model, new Map(), { k: limit, positiveCount: 0 }).map((m) => m.id)
    } else {
      // The user's own row is read fresh, so a new favourite or a finished
      // movie counts right away even though the shared model is cached.
      const [rows, exclude] = await Promise.all([loadInteractionRows(now, userId), loadExcludedMovies(userId, now)])
      const ratings = buildRatingMatrix(rows, now).get(userId) ?? new Map<string, number>()
      const positiveCount = positiveInteractionCount(rows, userId)
      ids = recommend(model, ratings, { k: limit, exclude, positiveCount, diversify: true }).map((m) => m.id)
      const useCf = alphaFor(positiveCount) > 0
      for (const id of ids) reasons.set(id, explainRecommendation(model, ratings, id, useCf))
    }
    const texts = await reasonTexts(new Map(ids.map((id) => [id, reasons.get(id) ?? { kind: 'popular' as const }])))
    result = (await fetchCards(ids)).map((m) => ({ ...m, reason: texts.get(m.id) }))
    if (result.length < limit) {
      result.push(...(await trendingFallback(limit - result.length, result.map((m) => m.id))))
    }
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : error }, 'hybrid recommender failed, using trending')
    return trendingFallback(limit)
  }

  await setCache(cacheKey, result, FOR_YOU_TTL_S)
  return result
}

/** "Phim tương tự" for a catalog movie (id or slug). Empty when the movie is unknown. */
export async function getSimilarMovies(movieRef: string, limit = 12): Promise<CardMovie[]> {
  const movie = await prisma.movie.findFirst({
    where: { OR: [{ id: movieRef }, { slug: movieRef }], deletedAt: null },
    select: { id: true },
  })
  if (!movie) return []
  const cacheKey = `reco:v2:similar:${movie.id}:${limit}`
  const cached = await getCache<CardMovie[]>(cacheKey)
  if (cached) return cached

  let result: CardMovie[] = []
  try {
    const { model } = await getRecommenderModel()
    result = await fetchCards(similarMovies(model, movie.id, limit).map((m) => m.id))
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : error }, 'similar movies failed')
    return []
  }
  await setCache(cacheKey, result, SIMILAR_TTL_S)
  return result
}
