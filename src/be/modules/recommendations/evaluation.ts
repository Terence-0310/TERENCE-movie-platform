// ============================================
// Offline evaluation — Precision@K / Recall@K (design mục 5.5)
// ============================================
// Split per user with ≥ 5 interactions: movies are ordered by their first
// interaction and the latest 20 % go to the test set (all events of a movie
// stay on the same side, so a click in training cannot leak a test movie).
// Relevant = test movies whose summed weight is ≥ 1 (watched most of it,
// watched to the end, or favourited). Each configuration recommends from the
// training data only; movies the user already touched in training are
// excluded for every configuration alike.

import {
  buildModel,
  buildRatingMatrix,
  recommend,
  type InteractionRow,
  type MovieFeatures,
  type RecommenderConfig,
} from './hybrid'

export const EVAL_CONFIGS: RecommenderConfig[] = ['popular', 'genre', 'content', 'hybrid']
export const MIN_USER_INTERACTIONS = 5
export const TEST_SHARE = 0.2
export const RELEVANT_MIN_WEIGHT = 1

export interface ConfigResult {
  config: RecommenderConfig
  precision: number
  recall: number
  /** Share of users with at least one relevant movie in the top K. */
  hitRate: number
}

export interface EvaluationResult {
  k: number
  users: number
  movies: number
  interactions: number
  evaluatedUsers: number
  avgRelevant: number
  results: ConfigResult[]
  computedAt: string
  durationMs: number
}

interface UserSplit {
  userId: string
  testMovies: Set<string>
  relevant: Set<string>
}

export function splitTrainTest(rows: InteractionRow[]): { train: InteractionRow[]; splits: UserSplit[] } {
  const byUser = new Map<string, InteractionRow[]>()
  for (const r of rows) {
    if (r.weight === 0) continue // impression / play carry no preference
    let list = byUser.get(r.userId)
    if (!list) byUser.set(r.userId, (list = []))
    list.push(r)
  }

  const testKeys = new Set<string>()
  const splits: UserSplit[] = []
  for (const [userId, list] of byUser) {
    if (list.length < MIN_USER_INTERACTIONS) continue
    const firstSeen = new Map<string, number>()
    for (const r of list) {
      const t = r.createdAt.getTime()
      if (!firstSeen.has(r.movieId) || t < firstSeen.get(r.movieId)!) firstSeen.set(r.movieId, t)
    }
    const ordered = [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([m]) => m)
    const nTest = Math.ceil(ordered.length * TEST_SHARE)
    if (ordered.length - nTest < 1) continue
    const testMovies = new Set(ordered.slice(-nTest))

    const testWeight = new Map<string, number>()
    for (const r of list) {
      if (!testMovies.has(r.movieId)) continue
      testWeight.set(r.movieId, (testWeight.get(r.movieId) ?? 0) + r.weight)
    }
    const relevant = new Set([...testWeight].filter(([, w]) => w >= RELEVANT_MIN_WEIGHT).map(([m]) => m))
    if (relevant.size === 0) continue
    for (const m of testMovies) testKeys.add(`${userId}|${m}`)
    splits.push({ userId, testMovies, relevant })
  }

  const train = rows.filter((r) => !testKeys.has(`${r.userId}|${r.movieId}`))
  return { train, splits }
}

export function evaluate(
  movies: MovieFeatures[],
  rows: InteractionRow[],
  opts: { k?: number; now?: Date; configs?: RecommenderConfig[] } = {},
): EvaluationResult {
  const started = Date.now()
  const k = opts.k ?? 10
  const now = opts.now ?? new Date()
  const configs = opts.configs ?? EVAL_CONFIGS
  const sorted = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const { train, splits } = splitTrainTest(sorted)

  // Popularity must come from training data only (no peeking at the test set).
  const recent = new Map<string, number>()
  for (const r of train) if (r.weight > 0) recent.set(r.movieId, (recent.get(r.movieId) ?? 0) + 1)

  const R = buildRatingMatrix(train, now)
  const model = buildModel(movies, R, recent)
  const positives = new Map<string, number>()
  for (const r of train) if (r.weight > 0) positives.set(r.userId, (positives.get(r.userId) ?? 0) + 1)

  const sums = new Map(configs.map((c) => [c, { p: 0, r: 0, hit: 0 }]))
  for (const s of splits) {
    const ratings = R.get(s.userId) ?? new Map<string, number>()
    const exclude = new Set(ratings.keys())
    for (const config of configs) {
      const top = recommend(model, ratings, {
        k,
        config,
        exclude,
        positiveCount: positives.get(s.userId) ?? 0,
        diversify: config === 'hybrid', // evaluated exactly as served
      })
      const hits = top.filter((m) => s.relevant.has(m.id)).length
      const acc = sums.get(config)!
      acc.p += hits / k
      acc.r += hits / s.relevant.size
      acc.hit += hits > 0 ? 1 : 0
    }
  }

  const n = splits.length || 1
  const round = (x: number) => Math.round(x * 10000) / 10000
  return {
    k,
    users: new Set(rows.map((r) => r.userId)).size,
    movies: movies.length,
    interactions: rows.length,
    evaluatedUsers: splits.length,
    avgRelevant: round(splits.reduce((a, s) => a + s.relevant.size, 0) / n),
    results: configs.map((config) => {
      const a = sums.get(config)!
      return { config, precision: round(a.p / n), recall: round(a.r / n), hitRate: round(a.hit / n) }
    }),
    computedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  }
}
