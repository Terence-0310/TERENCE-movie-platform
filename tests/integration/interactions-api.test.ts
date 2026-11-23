// ============================================
// Integration Tests — POST /api/v1/interactions
// ============================================

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockPrisma, type MockPrisma } from '@/tests/helpers/mock-prisma'
import { createMockRequest } from '@/tests/helpers/mock-request'
import { POST } from '@/app/api/v1/interactions/route'

let mockPrisma: MockPrisma
const getServerSession = vi.fn()

vi.mock('@/src/be/shared/db/prisma', () => ({
  get prisma() { return mockPrisma },
}))
vi.mock('@/src/lib/redis', () => ({ redis: null }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: (...args: unknown[]) => getServerSession(...args) }))

function post(body: unknown) {
  return POST(createMockRequest('/api/v1/interactions', { method: 'POST', body }))
}

describe('POST /api/v1/interactions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPrisma = createMockPrisma()
    getServerSession.mockResolvedValue({ user: { id: `user-${Math.random()}` } })
    mockPrisma.movie.findMany.mockResolvedValue([{ id: 'm1', slug: 'phim-a' }])
    mockPrisma.episode.findMany.mockResolvedValue([
      { id: 'e1', movieId: 'm1' },
      { id: 'e9', movieId: 'other-movie' },
    ])
  })

  it('returns 401 for guests', async () => {
    getServerSession.mockResolvedValue(null)
    const res = await post({ events: [{ movieId: 'm1', eventType: 'click' }] })
    expect(res.status).toBe(401)
    expect(mockPrisma.userInteraction.createMany).not.toHaveBeenCalled()
  })

  it('returns 400 for an invalid payload', async () => {
    const res = await post({ events: [{ movieId: 'm1', eventType: 'unknown' }] })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('stores events with server-computed weights and resolves slugs', async () => {
    const res = await post({
      events: [
        { movieId: 'phim-a', episodeId: 'e1', eventType: 'progress', completion: 0.95, watchSeconds: 2700, source: 'for_you' },
        { movieId: 'm1', eventType: 'dismiss', source: 'home' },
      ],
    })
    expect(res.status).toBe(201)
    expect((await res.json()).data).toEqual({ accepted: 2, rejected: 0 })

    const { data } = mockPrisma.userInteraction.createMany.mock.calls[0][0]
    expect(data).toHaveLength(2)
    expect(data[0]).toMatchObject({ movieId: 'm1', episodeId: 'e1', eventType: 'progress', weight: 1.5, source: 'for_you' })
    expect(data[1]).toMatchObject({ movieId: 'm1', episodeId: null, eventType: 'dismiss', weight: -1.0 })
  })

  it('drops unknown movies and episodes of another movie', async () => {
    const res = await post({
      events: [
        { movieId: 'missing', eventType: 'click' },
        { movieId: 'm1', episodeId: 'e9', eventType: 'play' },
        { movieId: 'm1', eventType: 'favorite' },
      ],
    })
    expect((await res.json()).data).toEqual({ accepted: 1, rejected: 2 })
    expect(mockPrisma.userInteraction.createMany.mock.calls[0][0].data).toHaveLength(1)
  })

  it('resolves a TMDB numeric id to the catalog movie', async () => {
    mockPrisma.movie.findMany.mockResolvedValue([{ id: 'm7', slug: 'phim-b', tmdbId: 12345 }])
    const res = await post({ events: [{ movieId: '12345', eventType: 'click', source: 'similar' }] })
    expect((await res.json()).data).toEqual({ accepted: 1, rejected: 0 })
    const where = mockPrisma.movie.findMany.mock.calls[0][0].where
    expect(where.OR).toContainEqual({ tmdbId: { in: [12345] } })
    expect(mockPrisma.userInteraction.createMany.mock.calls[0][0].data[0]).toMatchObject({ movieId: 'm7', weight: 0.2 })
  })

  it('does not write when nothing is accepted', async () => {
    mockPrisma.movie.findMany.mockResolvedValue([])
    const res = await post({ events: [{ movieId: 'missing', eventType: 'click' }] })
    expect((await res.json()).data).toEqual({ accepted: 0, rejected: 1 })
    expect(mockPrisma.userInteraction.createMany).not.toHaveBeenCalled()
  })

  it('rate-limits a user after 60 batches per minute', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'busy-user' } })
    const body = { events: [{ movieId: 'm1', eventType: 'impression' }] }
    for (let i = 0; i < 60; i++) expect((await post(body)).status).toBe(201)
    expect((await post(body)).status).toBe(429)
  })
})
