// ============================================
// Unit Tests — implicit-feedback weights (design mục 5.2)
// ============================================

import { describe, it, expect } from 'vitest'
import {
  computeWeight,
  decayWeight,
  ratingWeight,
  watchWeight,
} from '@/src/be/modules/interactions/interaction.weights'
import { interactionBatchSchema, MAX_BATCH_SIZE } from '@/src/be/modules/interactions/interaction.schema'

describe('watchWeight', () => {
  it.each([
    [1, 0, 1.5],
    [0.9, 0, 1.5],
    [0.89, 0, 1.0],
    [0.5, 0, 1.0],
    [0.49, 0, 0.4],
    [0.1, 0, 0.4],
  ])('completion %f → %f', (completion, seconds, expected) => {
    expect(watchWeight(completion, seconds)).toBe(expected)
  })

  it('counts a short watch as a skip only after 30 seconds', () => {
    expect(watchWeight(0.05, 29)).toBe(0)
    expect(watchWeight(0.05, 30)).toBe(-0.3)
  })
})

describe('computeWeight', () => {
  it('maps fixed-weight events', () => {
    expect(computeWeight('complete')).toBe(1.5)
    expect(computeWeight('favorite')).toBe(2.0)
    expect(computeWeight('click')).toBe(0.2)
    expect(computeWeight('dismiss')).toBe(-1.0)
    expect(computeWeight('skip')).toBe(-0.3)
    expect(computeWeight('impression')).toBe(0)
    expect(computeWeight('play')).toBe(0)
  })

  it('derives progress weight from completion', () => {
    expect(computeWeight('progress', 0.95, 3000)).toBe(1.5)
    expect(computeWeight('progress', 0.3, 600)).toBe(0.4)
  })
})

describe('ratingWeight', () => {
  it('is (r − 3) / 2', () => {
    expect(ratingWeight(5)).toBe(1)
    expect(ratingWeight(3)).toBe(0)
    expect(ratingWeight(1)).toBe(-1)
  })
})

describe('decayWeight', () => {
  const now = new Date('2026-11-02T00:00:00Z')

  it('halves the weight every 30 days', () => {
    expect(decayWeight(2, now, now)).toBe(2)
    expect(decayWeight(2, new Date('2026-10-03T00:00:00Z'), now)).toBeCloseTo(1, 10)
    expect(decayWeight(2, new Date('2026-09-03T00:00:00Z'), now)).toBeCloseTo(0.5, 10)
  })

  it('does not amplify events dated in the future', () => {
    expect(decayWeight(1, new Date('2026-12-01T00:00:00Z'), now)).toBe(1)
  })
})

describe('interactionBatchSchema', () => {
  const event = { movieId: 'movie-1', eventType: 'progress', completion: 0.5, watchSeconds: 1200 }

  it('accepts a valid batch', () => {
    expect(interactionBatchSchema.safeParse({ events: [event] }).success).toBe(true)
  })

  it('rejects unknown event types, out-of-range completion and bad source', () => {
    expect(interactionBatchSchema.safeParse({ events: [{ ...event, eventType: 'like' }] }).success).toBe(false)
    expect(interactionBatchSchema.safeParse({ events: [{ ...event, completion: 1.2 }] }).success).toBe(false)
    expect(interactionBatchSchema.safeParse({ events: [{ ...event, source: 'For You!' }] }).success).toBe(false)
  })

  it('rejects empty and oversized batches', () => {
    expect(interactionBatchSchema.safeParse({ events: [] }).success).toBe(false)
    const tooMany = Array.from({ length: MAX_BATCH_SIZE + 1 }, () => event)
    expect(interactionBatchSchema.safeParse({ events: tooMany }).success).toBe(false)
  })
})
