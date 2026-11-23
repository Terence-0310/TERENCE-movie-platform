// ============================================
// GET /api/v1/movies/recommendations
// ============================================
//   ?type=for-you (default) &k=12      "Dành cho bạn" (F07); guests get popular movies
//   ?type=similar &movie=<id|slug> &k  "Phim tương tự" (F08)
// `limit` is still accepted as an alias of `k` (home row).

import { NextRequest } from 'next/server'
import { getRecommendationsForUser, getSimilarMovies } from '@/src/be/modules/movies/recommendation.service'
import { serializeMovieCard } from '@/src/be/modules/movies/serializers'
import { apiSuccess, apiError } from '@/src/be/shared/api-response'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { logger } from '@/src/be/shared/utils/logger'
import { getDismissedMovieIds } from '@/src/be/modules/interactions/interaction.service'

const log = logger.child({ module: 'movies-recommendations' })
const MAX_K = 30

function parseK(sp: URLSearchParams): number {
  const raw = Number.parseInt(sp.get('k') ?? sp.get('limit') ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_K) : 12
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const type = sp.get('type') ?? 'for-you'
    const k = parseK(sp)

    if (type === 'similar') {
      const movie = sp.get('movie')?.trim()
      if (!movie) return apiError('Thiếu tham số movie', 400)
      const similar = await getSimilarMovies(movie, k)
      return apiSuccess(similar.map((m) => ({ ...serializeMovieCard(m), languages: m.languages ?? [] })))
    }
    if (type !== 'for-you') return apiError('type phải là for-you hoặc similar', 400)

    const session = await getServerSession(authOptions)
    const userId = session?.user?.id || 'guest'
    let recommendations = await getRecommendationsForUser(userId, k)

    // UC07 5a: movies marked "Không quan tâm" stay hidden for 30 days. Filtered
    // here (not in the cached list) so a dismissal applies on the next load.
    if (session?.user?.id) {
      const dismissed = await getDismissedMovieIds(session.user.id).catch(() => new Set<string>())
      if (dismissed.size) recommendations = recommendations.filter((m) => !dismissed.has(m.id))
    }

    // apiSuccess already returns a NextResponse — return it directly
    // (wrapping it in NextResponse.json double-encodes the body).
    return apiSuccess(recommendations.map((m) => ({ ...serializeMovieCard(m), reason: m.reason ?? null, languages: m.languages ?? [] })))
  } catch (error) {
    log.error({ err: error instanceof Error ? error.message : error }, '/v1/movies/recommendations GET error')
    return apiError('Internal Server Error', 500)
  }
}
