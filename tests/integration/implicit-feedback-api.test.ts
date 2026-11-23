// ============================================
// Integration Tests — implicit feedback wired into existing APIs (F06, F07, F09)
// ============================================
// - POST /api/v1/favorites records a `favorite` interaction (+2.0) on add only
// - GET /api/v1/movies/recommendations hides movies dismissed in the last 30 days

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockPrisma, type MockPrisma } from '@/tests/helpers/mock-prisma'
import { createMockRequest } from '@/tests/helpers/mock-request'
import { POST as favoritesPost } from '@/app/api/v1/favorites/route'
import { GET as recommendationsGet } from '@/app/api/v1/movies/recommendations/route'

let mockPrisma: MockPrisma
const getServerSession = vi.fn()
const getRecommendationsForUser = vi.fn()
const getSimilarMovies = vi.fn()

vi.mock('@/src/be/shared/db/prisma', () => ({
  get prisma() { return mockPrisma },
}))
vi.mock('@/src/lib/redis', () => ({ redis: null }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: (...args: unknown[]) => getServerSession(...args) }))
vi.mock('@/src/be/modules/movies/recommendation.service', () => ({
  getRecommendationsForUser: (...args: unknown[]) => getRecommendationsForUser(...args),
  getSimilarMovies: (...args: unknown[]) => getSimilarMovies(...args),
}))


const card = (id: string) => ({ id, slug: `phim-${id}`, title: `Phim ${id}`, contentType: 'single', viewCount: 1 })

beforeEach(() => {
  vi.clearAllMocks()
  mockPrisma = createMockPrisma()
  getServerSession.mockResolvedValue({ user: { id: 'u1' } })
})

describe('POST /api/v1/favorites → favorite interaction', () => {
  function toggle(movieId: string) {
    return favoritesPost(createMockRequest('/api/v1/favorites', { method: 'POST', body: { movieId } }))
  }

  it('records a favorite event with weight 2.0 when a movie is added', async () => {
    mockPrisma.movie.findFirst.mockResolvedValue({ id: 'm1' })
    mockPrisma.favorite.findUnique.mockResolvedValue(null)

    const res = await toggle('phim-m1')
    expect((await res.json()).favorited).toBe(true)
    expect(mockPrisma.userInteraction.create).toHaveBeenCalledWith({
      data: { userId: 'u1', movieId: 'm1', eventType: 'favorite', weight: 2.0, source: null },
    })
  })

  it('does not record anything when a favorite is removed', async () => {
    mockPrisma.movie.findFirst.mockResolvedValue({ id: 'm1' })
    mockPrisma.favorite.findUnique.mockResolvedValue({ id: 'f1' })

    const res = await toggle('m1')
    expect((await res.json()).favorited).toBe(false)
    expect(mockPrisma.userInteraction.create).not.toHaveBeenCalled()
  })

  it('still succeeds when writing the interaction fails', async () => {
    mockPrisma.movie.findFirst.mockResolvedValue({ id: 'm1' })
    mockPrisma.userInteraction.create.mockRejectedValue(new Error('db down'))

    const res = await toggle('m1')
    expect(res.status).toBe(200)
    expect((await res.json()).favorited).toBe(true)
  })
})

describe('GET /api/v1/movies/recommendations → dismissed movies hidden', () => {
  const get = () => recommendationsGet(createMockRequest('/api/v1/movies/recommendations?limit=12'))

  it('filters out movies the user dismissed within 30 days', async () => {
    getRecommendationsForUser.mockResolvedValue([card('a'), card('b'), card('c')])
    mockPrisma.userInteraction.findMany.mockResolvedValue([{ movieId: 'b' }])

    const json = await (await get()).json()
    expect(json.data.map((m: { id: string }) => m.id)).toEqual(['a', 'c'])

    const { where } = mockPrisma.userInteraction.findMany.mock.calls[0][0]
    expect(where).toMatchObject({ userId: 'u1', eventType: 'dismiss' })
    const ageDays = (Date.now() - where.createdAt.gte.getTime()) / 86_400_000
    expect(ageDays).toBeCloseTo(30, 1)
  })

  it('does not query dismissals for guests', async () => {
    getServerSession.mockResolvedValue(null)
    getRecommendationsForUser.mockResolvedValue([card('a')])

    const json = await (await get()).json()
    expect(getRecommendationsForUser).toHaveBeenCalledWith('guest', 12)
    expect(json.data).toHaveLength(1)
    expect(mockPrisma.userInteraction.findMany).not.toHaveBeenCalled()
  })

  it('keeps recommendations when the dismissal lookup fails', async () => {
    getRecommendationsForUser.mockResolvedValue([card('a'), card('b')])
    mockPrisma.userInteraction.findMany.mockRejectedValue(new Error('db down'))

    const json = await (await get()).json()
    expect(json.data).toHaveLength(2)
  })
})

describe('GET /api/v1/movies/recommendations — type & k (F07, F08)', () => {
  const get = (qs: string) => recommendationsGet(createMockRequest(`/api/v1/movies/recommendations?${qs}`))

  it('type=similar returns similar movies for the given movie', async () => {
    getSimilarMovies.mockResolvedValue([card('x'), card('y')])
    const res = await get('type=similar&movie=phim-a&k=5')
    expect(res.status).toBe(200)
    expect((await res.json()).data.map((m: { id: string }) => m.id)).toEqual(['x', 'y'])
    expect(getSimilarMovies).toHaveBeenCalledWith('phim-a', 5)
    expect(getRecommendationsForUser).not.toHaveBeenCalled()
  })

  it('type=similar without movie → 400', async () => {
    expect((await get('type=similar')).status).toBe(400)
  })

  it('unknown type → 400', async () => {
    expect((await get('type=trending')).status).toBe(400)
  })

  it('accepts k, caps it at 30 and falls back to 12 for bad values', async () => {
    getRecommendationsForUser.mockResolvedValue([])
    await get('k=100')
    await get('k=abc')
    await get('limit=7')
    expect(getRecommendationsForUser.mock.calls.map((c) => c[1])).toEqual([30, 12, 7])
  })
})

describe('GET /api/v1/movies/recommendations — reasons (MK01)', () => {
  it('returns the reason caption with each card', async () => {
    getRecommendationsForUser.mockResolvedValue([{ ...card('a'), reason: 'Vì bạn đã xem “Phim b”' }, card('c')])
    const json = await (await recommendationsGet(createMockRequest('/api/v1/movies/recommendations?k=2'))).json()
    expect(json.data.map((m: { reason: string | null }) => m.reason)).toEqual(['Vì bạn đã xem “Phim b”', null])
  })
})
