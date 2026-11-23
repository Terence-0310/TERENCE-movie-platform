// ============================================
// Simulated implicit feedback (F09 — data for offline evaluation, tuần 6)
// ============================================
// Generates users with a predefined taste profile and the interaction log such
// a user would leave: impressions, clicks, a watch outcome per movie
// (complete / progress / skip), favourites and dismissals.
//
// Model (assumptions, stated in the evaluation report):
//   - users belong to one of `groups` taste groups; a group has 1–2 favourite
//     genres and a shared list of "hit" titles in those genres — people with
//     the same taste end up watching many of the same movies (the signal
//     collaborative filtering relies on);
//   - a user picks `groupShare` of their movies from the group's hit list, the
//     rest from the favourite genres (`inProfileShare`) or anything else;
//   - popular titles are picked more often (weight √(1 + views));
//   - movies in the favourite genres are far more likely to be watched to the
//     end (the signal content-based filtering relies on).
//
// Pure and deterministic for a given seed — the DB script
// (scripts/seed-interactions.ts) only persists the result.

import { computeWeight, type InteractionEventType } from './interaction.weights'

export interface SimMovie {
  id: string
  genreIds: string[]
  /** Used to favour popular titles when sampling. */
  viewCount: number
}

export interface SimUser {
  key: string
  group: number
  favoriteGenres: string[]
}

export interface SimInteraction {
  userKey: string
  movieId: string
  eventType: InteractionEventType
  watchSeconds: number
  completion: number
  weight: number
  source: string
  createdAt: Date
}

export interface SimWatch {
  userKey: string
  movieId: string
  completion: number
  watchSeconds: number
  lastWatchedAt: Date
}

export interface SimFavorite {
  userKey: string
  movieId: string
  createdAt: Date
}

export interface SimulationOptions {
  users: number
  seed: number
  /** Movies each user interacts with: uniform in [min, max]. */
  minMovies?: number
  maxMovies?: number
  /** Share of a user's movies drawn from the favourite genres. */
  inProfileShare?: number
  /** Interactions are spread over the last `days` days before `now`. */
  days?: number
  now?: Date
  /** Number of most common genres used to build taste profiles. */
  profileGenres?: number
  /** Number of taste groups and size of each group's hit list. */
  groups?: number
  hitsPerGroup?: number
  /** Share of a user's movies taken from their group's hit list. */
  groupShare?: number
}

export interface SimulationResult {
  users: SimUser[]
  interactions: SimInteraction[]
  watches: SimWatch[]
  favorites: SimFavorite[]
}

/** Mulberry32 — small seeded PRNG so a run can be reproduced exactly. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SOURCES = ['home', 'for_you', 'search', 'similar'] as const
const TYPICAL_RUNTIME_S = 45 * 60

interface Outcome {
  kind: 'complete' | 'progress' | 'try' | 'skip' | 'ignore'
  completion: number
}

/** Probabilities differ for in-profile and out-of-profile movies. */
function drawOutcome(rng: () => number, inProfile: boolean): Outcome {
  const r = rng()
  const [pComplete, pProgress, pTry, pSkip] = inProfile ? [0.55, 0.2, 0.12, 0.08] : [0.08, 0.12, 0.25, 0.3]
  if (r < pComplete) return { kind: 'complete', completion: 0.9 + rng() * 0.1 }
  if (r < pComplete + pProgress) return { kind: 'progress', completion: 0.5 + rng() * 0.39 }
  if (r < pComplete + pProgress + pTry) return { kind: 'try', completion: 0.1 + rng() * 0.39 }
  if (r < pComplete + pProgress + pTry + pSkip) return { kind: 'skip', completion: rng() * 0.09 }
  return { kind: 'ignore', completion: 0 }
}

function pickWeighted<T>(rng: () => number, items: T[], weightOf: (t: T) => number): T {
  let total = 0
  for (const it of items) total += weightOf(it)
  let r = rng() * total
  for (const it of items) {
    r -= weightOf(it)
    if (r <= 0) return it
  }
  return items[items.length - 1]
}

export function simulateInteractions(movies: SimMovie[], opts: SimulationOptions): SimulationResult {
  const rng = createRng(opts.seed)
  const minMovies = opts.minMovies ?? 6
  const maxMovies = opts.maxMovies ?? 40
  const inShare = opts.inProfileShare ?? 0.75
  const days = opts.days ?? 60
  const now = opts.now ?? new Date()
  const spanMs = days * 24 * 60 * 60 * 1000
  const popWeight = (m: SimMovie) => Math.sqrt(1 + Math.max(0, m.viewCount))
  const groupShare = opts.groupShare ?? 0.5

  // Taste profiles come from the genres that actually have enough movies.
  const genreCount = new Map<string, number>()
  for (const m of movies) for (const g of m.genreIds) genreCount.set(g, (genreCount.get(g) ?? 0) + 1)
  const profileGenres = [...genreCount.entries()]
    .filter(([, n]) => n >= 5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, opts.profileGenres ?? 8)
    .map(([g]) => g)
  if (profileGenres.length === 0 || movies.length === 0) {
    return { users: [], interactions: [], watches: [], favorites: [] }
  }

  const result: SimulationResult = { users: [], interactions: [], watches: [], favorites: [] }

  // Taste groups: favourite genres + a shared hit list drawn from those genres.
  const groups = Array.from({ length: Math.max(1, opts.groups ?? 12) }, () => {
    const first = profileGenres[Math.floor(rng() * profileGenres.length)]
    const favoriteGenres = [first]
    if (rng() < 0.5 && profileGenres.length > 1) {
      let second = first
      while (second === first) second = profileGenres[Math.floor(rng() * profileGenres.length)]
      favoriteGenres.push(second)
    }
    const fav = new Set(favoriteGenres)
    const inPool = movies.filter((m) => m.genreIds.some((g) => fav.has(g)))
    const outPool = movies.filter((m) => !m.genreIds.some((g) => fav.has(g)))
    const hits = new Set<string>()
    const hitTarget = Math.min(opts.hitsPerGroup ?? 30, inPool.length)
    let tries = 0
    while (hits.size < hitTarget && tries++ < hitTarget * 50) hits.add(pickWeighted(rng, inPool, popWeight).id)
    const byId = new Map(movies.map((m) => [m.id, m]))
    return { favoriteGenres, fav, inPool, outPool, hitList: [...hits].map((id) => byId.get(id)!) }
  })

  for (let u = 0; u < opts.users; u++) {
    const gi = Math.floor(rng() * groups.length)
    const { favoriteGenres, fav, inPool, outPool, hitList } = groups[gi]
    const user: SimUser = { key: `u${String(u + 1).padStart(4, '0')}`, group: gi, favoriteGenres }
    result.users.push(user)

    const target = minMovies + Math.floor(rng() * (maxMovies - minMovies + 1))
    const chosen = new Set<string>()
    let guard = 0

    while (chosen.size < target && guard++ < target * 20) {
      const r = rng()
      const fromHits = r < groupShare && hitList.length > 0
      const fromIn = !fromHits && ((rng() < inShare && inPool.length > 0) || outPool.length === 0)
      const movie = fromHits
        ? hitList[Math.floor(rng() * hitList.length)]
        : pickWeighted(rng, fromIn ? inPool : outPool, popWeight)
      if (chosen.has(movie.id)) continue
      chosen.add(movie.id)

      const inProfile = movie.genreIds.some((g) => fav.has(g))
      const source = SOURCES[Math.floor(rng() * SOURCES.length)]
      let t = now.getTime() - rng() * spanMs
      const at = () => new Date((t += 1000 + rng() * 60_000))
      const push = (eventType: InteractionEventType, completion = 0, watchSeconds = 0) =>
        result.interactions.push({
          userKey: user.key,
          movieId: movie.id,
          eventType,
          watchSeconds,
          completion,
          weight: computeWeight(eventType, completion, watchSeconds),
          source,
          createdAt: at(),
        })

      push('impression')
      const outcome = drawOutcome(rng, inProfile)
      if (outcome.kind === 'ignore') {
        if (!inProfile && rng() < 0.25) push('dismiss')
        continue
      }

      push('click')
      const completion = Number(outcome.completion.toFixed(3))
      const watchSeconds =
        outcome.kind === 'skip' ? 30 + Math.floor(rng() * 150) : Math.round(completion * TYPICAL_RUNTIME_S)
      push('play')
      if (outcome.kind === 'complete') push('complete', completion, watchSeconds)
      else if (outcome.kind === 'skip') push('skip', completion, watchSeconds)
      else push('progress', completion, watchSeconds)

      const last = new Date(t)
      result.watches.push({ userKey: user.key, movieId: movie.id, completion, watchSeconds, lastWatchedAt: last })

      if (outcome.kind === 'complete' && rng() < (inProfile ? 0.3 : 0.05)) {
        push('favorite')
        result.favorites.push({ userKey: user.key, movieId: movie.id, createdAt: new Date(t) })
      }
    }
  }

  return result
}
