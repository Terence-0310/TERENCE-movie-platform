// ============================================
// Unit Tests — offline evaluation + preference signal merge (F09)
// ============================================

import { describe, it, expect, vi } from 'vitest'

vi.mock('@/src/be/shared/db/prisma', () => ({ prisma: {} }))

import { evaluate, splitTrainTest } from '@/src/be/modules/recommendations/evaluation'
import { mergeSignals } from '@/src/be/modules/recommendations/recommendation.data'
import { simulateInteractions } from '@/src/be/modules/interactions/interaction.simulator'
import type { InteractionRow, MovieFeatures } from '@/src/be/modules/recommendations/hybrid'

const NOW = new Date('2026-11-15T00:00:00Z')
const at = (min: number) => new Date(NOW.getTime() - 86_400_000 + min * 60_000)

describe('splitTrainTest', () => {
  // One user, 10 movies seen in order m0..m9; m8 and m9 are the latest 20 %.
  const rows: InteractionRow[] = []
  for (let i = 0; i < 10; i++) {
    rows.push({ userId: 'u', movieId: `m${i}`, weight: 0.2, createdAt: at(i * 10) })
    rows.push({ userId: 'u', movieId: `m${i}`, weight: i === 9 ? 1.5 : 0.4, createdAt: at(i * 10 + 5) })
  }

  it('puts every event of a test movie in the test set (no leakage)', () => {
    const { train, splits } = splitTrainTest(rows)
    expect(splits).toHaveLength(1)
    expect([...splits[0].testMovies].sort()).toEqual(['m8', 'm9'])
    expect(train.some((r) => r.movieId === 'm8' || r.movieId === 'm9')).toBe(false)
  })

  it('marks only test movies with total weight ≥ 1 as relevant', () => {
    expect([...splitTrainTest(rows).splits[0].relevant]).toEqual(['m9'])
  })

  it('skips users with fewer than 5 interactions', () => {
    expect(splitTrainTest(rows.slice(0, 4)).splits).toHaveLength(0)
  })
})

describe('evaluate', () => {
  const G = ['action', 'drama', 'comedy', 'horror', 'romance', 'anime', 'scifi', 'crime']
  const movies: MovieFeatures[] = Array.from({ length: 600 }, (_, i) => ({
    id: `m${i}`,
    genreIds: [G[i % G.length]],
    countryIds: [`c${i % 4}`],
    directorIds: [`d${i % 120}`],
    actorIds: [`a${i % 200}`],
    tags: [],
    viewCount: (i * 37) % 1000,
    rating: null,
  }))
  const sim = simulateInteractions(movies, { users: 120, seed: 42, now: NOW })
  const rows = sim.interactions.map((i) => ({ userId: i.userKey, movieId: i.movieId, weight: i.weight, createdAt: i.createdAt }))
  const result = evaluate(movies, rows, { now: NOW })

  it('reports the 4 configurations with metrics in [0, 1]', () => {
    expect(result.results.map((r) => r.config)).toEqual(['popular', 'genre', 'content', 'hybrid'])
    expect(result.evaluatedUsers).toBeGreaterThan(100)
    for (const r of result.results) {
      for (const v of [r.precision, r.recall, r.hitRate]) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
    }
  })

  it('hybrid beats the old genre algorithm on Precision@10 and Recall@10 (design criterion)', () => {
    const by = Object.fromEntries(result.results.map((r) => [r.config, r]))
    expect(by.hybrid.precision).toBeGreaterThan(by.genre.precision)
    expect(by.hybrid.recall).toBeGreaterThan(by.genre.recall)
  })

  it('returns zero evaluated users when nobody has enough data', () => {
    const r = evaluate(movies, rows.slice(0, 3), { now: NOW })
    expect(r.evaluatedUsers).toBe(0)
    expect(r.results.every((x) => x.precision === 0)).toBe(true)
  })
})

describe('mergeSignals', () => {
  const t = new Date('2026-11-10T00:00:00Z')

  it('does not count a watch or a favorite twice', () => {
    const rows = mergeSignals(
      [
        { userId: 'u', movieId: 'a', eventType: 'complete', weight: 1.5, createdAt: t },
        { userId: 'u', movieId: 'a', eventType: 'favorite', weight: 2, createdAt: t },
      ],
      [{ userId: 'u', movieId: 'a', progress: 100, currentTime: 3000, lastWatchedAt: t }],
      [{ userId: 'u', movieId: 'a', createdAt: t }],
      [],
    )
    expect(rows.map((r) => r.weight).sort()).toEqual([1.5, 2])
  })

  it('turns history, favorites and reviews into weights (table 5.2)', () => {
    const rows = mergeSignals(
      [],
      [
        { userId: 'u', movieId: 'a', progress: 40, currentTime: 600, lastWatchedAt: t },
        { userId: 'u', movieId: 'a', progress: 95, currentTime: 2800, lastWatchedAt: t }, // another episode
        { userId: 'u', movieId: 'b', progress: 2, currentTime: 5, lastWatchedAt: t },     // too short → 0, dropped
      ],
      [{ userId: 'u', movieId: 'c', createdAt: t }],
      [{ userId: 'u', movieId: 'd', rating: 1, createdAt: t }, { userId: 'u', movieId: 'e', rating: 3, createdAt: t }],
    )
    const w = Object.fromEntries(rows.map((r) => [r.movieId, r.weight]))
    expect(w).toEqual({ a: 1.5, c: 2, d: -1 })
  })
})
