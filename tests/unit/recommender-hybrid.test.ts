// ============================================
// Unit Tests — hybrid recommender core (design mục 5.2–5.4)
// ============================================

import { describe, it, expect } from 'vitest'
import {
  alphaFor,
  buildContentVectors,
  buildItemNeighbors,
  buildModel,
  buildRatingMatrix,
  cfScore,
  cosine,
  minMax,
  positiveInteractionCount,
  recommend,
  similarMovies,
  type InteractionRow,
  type MovieFeatures,
} from '@/src/be/modules/recommendations/hybrid'

const NOW = new Date('2026-11-15T00:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000)

function movie(id: string, genre: string, extra: Partial<MovieFeatures> = {}): MovieFeatures {
  return { id, genreIds: [genre], countryIds: [], directorIds: [], actorIds: [], tags: [], viewCount: 0, rating: null, ...extra }
}
const row = (userId: string, movieId: string, weight: number, d = 0): InteractionRow => ({ userId, movieId, weight, createdAt: daysAgo(d) })

describe('vector helpers', () => {
  it('cosine and min–max behave on edge cases', () => {
    expect(cosine(new Map([['a', 1]]), new Map([['a', 2]]))).toBeCloseTo(1)
    expect(cosine(new Map([['a', 1]]), new Map([['b', 1]]))).toBe(0)
    expect(cosine(new Map(), new Map([['a', 1]]))).toBe(0)
    expect([...minMax(new Map([['x', 2], ['y', 4], ['z', 3]])).values()]).toEqual([0, 1, 0.5])
    expect([...minMax(new Map([['x', 5], ['y', 5]])).values()]).toEqual([0, 0])
  })
})

describe('content vectors', () => {
  it('are unit length and weight rare features higher (IDF)', () => {
    const movies = [
      movie('a', 'drama', { directorIds: ['d1'] }),
      movie('b', 'drama'),
      movie('c', 'drama'),
      movie('d', 'horror'),
    ]
    const v = buildContentVectors(movies)
    for (const vec of v.values()) {
      const len = Math.sqrt([...vec.values()].reduce((s, x) => s + x * x, 0))
      expect(len).toBeCloseTo(1)
    }
    const a = v.get('a')!
    expect(a.get('d:d1')!).toBeGreaterThan(a.get('g:drama')!)
  })

  it('uses only the first 5 actors', () => {
    const v = buildContentVectors([movie('a', 'x', { actorIds: ['1', '2', '3', '4', '5', '6', '7'] })])
    expect([...v.get('a')!.keys()].filter((k) => k.startsWith('a:'))).toHaveLength(5)
  })
})

describe('rating matrix and CF', () => {
  it('sums decayed weights per (user, movie) and skips zero weights', () => {
    const R = buildRatingMatrix([row('u', 'm', 1.5, 0), row('u', 'm', 0.2, 30), row('u', 'n', 0)], NOW)
    expect(R.get('u')!.get('m')).toBeCloseTo(1.5 + 0.1)
    expect(R.get('u')!.has('n')).toBe(false)
  })

  it('counts positive interactions for the strategy switch', () => {
    expect(positiveInteractionCount([row('u', 'a', 1), row('u', 'b', -1), row('v', 'a', 1)], 'u')).toBe(1)
  })

  it('keeps only pairs with ≥ 2 common users', () => {
    const R = buildRatingMatrix([row('u1', 'a', 1), row('u1', 'b', 1), row('u2', 'a', 1), row('u2', 'b', 1), row('u1', 'c', 1)], NOW)
    const nb = buildItemNeighbors(R)
    expect(nb.get('a')?.map(([id]) => id)).toEqual(['b'])
    expect(nb.has('c')).toBe(false)
  })

  it('cfScore: weighted sum by default, design formula when normalized', () => {
    const nb = new Map([['i', [['j', 0.5], ['k', 0.1]] as Array<[string, number]>]])
    const ratings = new Map([['j', 2], ['k', 1]])
    expect(cfScore(nb, ratings, 'i')).toBeCloseTo(1.1)
    expect(cfScore(nb, ratings, 'i', true)).toBeCloseTo(1.1 / 0.6)
    expect(cfScore(nb, ratings, 'missing')).toBe(0)
  })

  it('alpha follows 0.6·min(1, n/20) from 5 interactions on', () => {
    expect(alphaFor(0)).toBe(0)
    expect(alphaFor(4)).toBe(0)
    expect(alphaFor(10)).toBeCloseTo(0.3)
    expect(alphaFor(50)).toBeCloseTo(0.6)
  })
})

describe('recommend', () => {
  // 10 drama + 10 horror; horror is more popular.
  const movies = [
    ...Array.from({ length: 10 }, (_, i) => movie(`d${i}`, 'drama', { viewCount: i })),
    ...Array.from({ length: 10 }, (_, i) => movie(`h${i}`, 'horror', { viewCount: 100 + i })),
  ]
  const recent = new Map<string, number>()

  it('gives popular movies to guests / users without interactions', () => {
    const model = buildModel(movies, new Map(), recent)
    const top = recommend(model, new Map(), { k: 3, positiveCount: 0 })
    expect(top.map((m) => m.id)).toEqual(['h9', 'h8', 'h7'])
  })

  it('ranks the genre the user likes first and skips excluded movies', () => {
    const model = buildModel(movies, new Map(), recent)
    const ratings = new Map([['d0', 1.5], ['d1', 1.5]])
    const top = recommend(model, ratings, { k: 5, positiveCount: 2, exclude: new Set(['d0', 'd1']) })
    expect(top).toHaveLength(5)
    expect(top.every((m) => m.id.startsWith('d'))).toBe(true)
    expect(top.some((m) => m.id === 'd0' || m.id === 'd1')).toBe(false)
  })

  it('limits each main genre to 4 movies when diversifying, then fills to k', () => {
    const model = buildModel(movies, new Map(), recent)
    const ratings = new Map([['d0', 1.5]])
    const top = recommend(model, ratings, { k: 8, positiveCount: 3, exclude: new Set(['d0']), diversify: true })
    expect(top).toHaveLength(8)
    expect(top.filter((m) => m.id.startsWith('d'))).toHaveLength(4)
  })

  it('uses collaborative filtering once the user has ≥ 5 positive interactions', () => {
    // Other users who liked d0 also liked d9 (the least popular drama).
    const rows: InteractionRow[] = []
    for (const u of ['x', 'y', 'z']) rows.push(row(u, 'd0', 1.5), row(u, 'd9', 1.5))
    const model = buildModel(movies, buildRatingMatrix(rows, NOW), recent)
    const ratings = new Map([['d0', 1.5]])
    const exclude = new Set(['d0'])
    const cbOnly = recommend(model, ratings, { k: 1, positiveCount: 1, exclude, config: 'content' })
    const hybrid = recommend(model, ratings, { k: 1, positiveCount: 20, exclude })
    expect(hybrid[0].id).toBe('d9')
    expect(hybrid[0].cf).toBe(1)
    expect(cbOnly[0].cf).toBe(0)
  })

  it('genre baseline returns movies of the watched genres', () => {
    const model = buildModel(movies, new Map(), recent)
    const top = recommend(model, new Map([['d0', 1]]), { k: 4, positiveCount: 1, config: 'genre', exclude: new Set(['d0']) })
    expect(top.map((m) => m.id).every((id) => id.startsWith('d'))).toBe(true)
  })
})

describe('similarMovies', () => {
  it('ranks same-genre movies first and never returns the movie itself', () => {
    const movies = [movie('a', 'drama', { directorIds: ['p'] }), movie('b', 'drama', { directorIds: ['p'] }), movie('c', 'drama'), movie('d', 'horror')]
    const model = buildModel(movies, new Map(), new Map())
    const sim = similarMovies(model, 'a', 5).map((m) => m.id)
    expect(sim[0]).toBe('b')
    expect(sim).not.toContain('a')
    expect(sim).not.toContain('d')
    expect(similarMovies(model, 'unknown', 5)).toEqual([])
  })
})
