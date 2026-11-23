// ============================================
// Unit Tests — simulated interaction data (seed for offline evaluation)
// ============================================

import { describe, it, expect } from 'vitest'
import { createRng, simulateInteractions, type SimMovie } from '@/src/be/modules/interactions/interaction.simulator'
import { computeWeight } from '@/src/be/modules/interactions/interaction.weights'

const GENRES = ['action', 'drama', 'comedy', 'horror', 'romance', 'anime']
const movies: SimMovie[] = Array.from({ length: 300 }, (_, i) => ({
  id: `m${i}`,
  genreIds: [GENRES[i % GENRES.length], ...(i % 7 === 0 ? [GENRES[(i + 1) % GENRES.length]] : [])],
  viewCount: (i * 37) % 1000,
}))
const NOW = new Date('2026-11-15T00:00:00Z')

describe('interaction simulator', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = simulateInteractions(movies, { users: 20, seed: 1, now: NOW })
    const b = simulateInteractions(movies, { users: 20, seed: 1, now: NOW })
    const c = simulateInteractions(movies, { users: 20, seed: 2, now: NOW })
    expect(a).toEqual(b)
    expect(a.interactions).not.toEqual(c.interactions)
  })

  it('creates the requested users with 1–2 favourite genres', () => {
    const { users } = simulateInteractions(movies, { users: 50, seed: 3, now: NOW })
    expect(users).toHaveLength(50)
    expect(new Set(users.map((u) => u.key)).size).toBe(50)
    for (const u of users) {
      expect(u.favoriteGenres.length).toBeGreaterThanOrEqual(1)
      expect(u.favoriteGenres.length).toBeLessThanOrEqual(2)
      expect(new Set(u.favoriteGenres).size).toBe(u.favoriteGenres.length)
    }
  })

  it('uses the server weight table and keeps values in range', () => {
    const { interactions } = simulateInteractions(movies, { users: 30, seed: 4, now: NOW })
    const sixtyDaysAgo = NOW.getTime() - 61 * 24 * 3600 * 1000
    for (const i of interactions) {
      expect(i.weight).toBe(computeWeight(i.eventType, i.completion, i.watchSeconds))
      expect(i.completion).toBeGreaterThanOrEqual(0)
      expect(i.completion).toBeLessThanOrEqual(1)
      expect(i.createdAt.getTime()).toBeGreaterThan(sixtyDaysAgo)
    }
  })

  it('makes in-profile movies far more likely to be completed', () => {
    const sim = simulateInteractions(movies, { users: 200, seed: 5, now: NOW })
    const genresOf = new Map(movies.map((m) => [m.id, m.genreIds]))
    const favOf = new Map(sim.users.map((u) => [u.key, new Set(u.favoriteGenres)]))
    let inPlays = 0, inDone = 0, outPlays = 0, outDone = 0
    for (const w of sim.watches) {
      const inProfile = genresOf.get(w.movieId)!.some((g) => favOf.get(w.userKey)!.has(g))
      if (inProfile) { inPlays++; if (w.completion >= 0.9) inDone++ }
      else { outPlays++; if (w.completion >= 0.9) outDone++ }
    }
    expect(inDone / inPlays).toBeGreaterThan(0.5)
    expect(outDone / outPlays).toBeLessThan(0.25)
  })

  it('never repeats a movie for the same user in watches or favorites', () => {
    const sim = simulateInteractions(movies, { users: 40, seed: 6, now: NOW })
    const keys = sim.watches.map((w) => `${w.userKey}|${w.movieId}`)
    expect(new Set(keys).size).toBe(keys.length)
    const favKeys = sim.favorites.map((f) => `${f.userKey}|${f.movieId}`)
    expect(new Set(favKeys).size).toBe(favKeys.length)
  })

  it('returns nothing for an empty catalog', () => {
    expect(simulateInteractions([], { users: 5, seed: 1 }).users).toEqual([])
  })

  it('createRng yields values in [0, 1)', () => {
    const rng = createRng(123)
    for (let i = 0; i < 1000; i++) {
      const v = rng()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})
