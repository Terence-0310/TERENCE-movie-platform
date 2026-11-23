// ============================================
// Implicit-feedback weights (docs/design, mục 5.2)
// ============================================
// The weight is always computed on the server from eventType + completion so a
// client cannot inflate its own preference signal.

export const INTERACTION_EVENT_TYPES = [
  'impression',
  'click',
  'play',
  'progress',
  'complete',
  'skip',
  'favorite',
  'dismiss',
] as const

export type InteractionEventType = (typeof INTERACTION_EVENT_TYPES)[number]

/** A play counts as "skipped" only if the user actually watched this long. */
export const SKIP_MIN_WATCH_SECONDS = 30

/** Half-life of the time decay w' = w · 2^(−Δt / half-life). */
export const DECAY_HALF_LIFE_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/** Weight of a watch session from its completion ratio (table 5.2, rows 1–4). */
export function watchWeight(completion: number, watchSeconds: number): number {
  if (completion >= 0.9) return 1.5
  if (completion >= 0.5) return 1.0
  if (completion >= 0.1) return 0.4
  if (watchSeconds >= SKIP_MIN_WATCH_SECONDS) return -0.3
  return 0
}

/** Weight of a 1–5 star rating: (r − 3) / 2. */
export function ratingWeight(rating: number): number {
  return (rating - 3) / 2
}

export function computeWeight(
  eventType: InteractionEventType,
  completion = 0,
  watchSeconds = 0,
): number {
  switch (eventType) {
    case 'complete':
      return 1.5
    case 'progress':
      return watchWeight(completion, watchSeconds)
    case 'skip':
      return -0.3
    case 'favorite':
      return 2.0
    case 'click':
      return 0.2
    case 'dismiss':
      return -1.0
    case 'impression':
    case 'play':
      return 0
  }
}

/** Time-decayed weight used when building the interaction matrix R. */
export function decayWeight(weight: number, createdAt: Date, now: Date = new Date()): number {
  const ageDays = Math.max(0, now.getTime() - createdAt.getTime()) / DAY_MS
  return weight * Math.pow(2, -ageDays / DECAY_HALF_LIFE_DAYS)
}
