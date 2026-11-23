// ============================================
// Hybrid recommender — pure core (design mục 5.2–5.4)
// ============================================
// No I/O here: callers pass the catalog features and the interaction log, so
// the same code serves the API (recommendation.data.ts loads from Postgres)
// and the offline evaluation (evaluation.ts).
//
//   S_CB  cosine between the user profile u = Σ w'·v_i and the movie vector
//   S_CF  item-based collaborative filtering on the matrix R (cosine of columns)
//   S_POP log(1 + recent views), normalised
//   score = (1 − α)·S_CB + α·S_CF + β·S_POP,  α = 0.6·min(1, n/20), β = 0.1
//   (each component min–max normalised over the candidate set)

import { decayWeight } from '@/src/be/modules/interactions/interaction.weights'

// ─── Types ─────────────────────────────────────────────────────────

export interface MovieFeatures {
  id: string
  genreIds: string[]
  countryIds: string[]
  directorIds: string[]
  /** Lead actors, already ordered by billing; only the first 5 are used. */
  actorIds: string[]
  tags: string[]
  viewCount: number
  rating: number | null
}

export interface InteractionRow {
  userId: string
  movieId: string
  weight: number
  createdAt: Date
}

export type SparseVector = Map<string, number>
/** user → movie → time-decayed weight (matrix R of the design). */
export type RatingMatrix = Map<string, Map<string, number>>
/** movie → nearest neighbours [movieId, similarity], best first. */
export type ItemNeighbors = Map<string, Array<[string, number]>>

export type RecommenderConfig = 'popular' | 'genre' | 'content' | 'hybrid'

// ─── Constants from the design ─────────────────────────────────────

export const FEATURE_WEIGHTS = { genre: 1.0, country: 0.6, director: 0.8, actor: 0.5, tag: 0.3 } as const
export const MAX_ACTORS = 5
export const CF_MIN_COMMON_USERS = 2
export const CF_NEIGHBORS = 30
export const ALPHA_MAX = 0.6
export const ALPHA_FULL_AT = 20
export const HYBRID_MIN_INTERACTIONS = 5
export const BETA = 0.1
export const MAX_PER_MAIN_GENRE = 4
export const CANDIDATE_POOL = 300

// ─── Small vector helpers ──────────────────────────────────────────

function dot(a: SparseVector, b: SparseVector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  let s = 0
  for (const [k, v] of small) {
    const w = large.get(k)
    if (w !== undefined) s += v * w
  }
  return s
}

function norm(a: SparseVector): number {
  let s = 0
  for (const v of a.values()) s += v * v
  return Math.sqrt(s)
}

export function cosine(a: SparseVector, b: SparseVector): number {
  const na = norm(a), nb = norm(b)
  return na > 0 && nb > 0 ? dot(a, b) / (na * nb) : 0
}

/** Min–max normalisation to [0, 1]; a constant vector maps to 0. */
export function minMax(values: Map<string, number>): Map<string, number> {
  let lo = Infinity, hi = -Infinity
  for (const v of values.values()) { if (v < lo) lo = v; if (v > hi) hi = v }
  const out = new Map<string, number>()
  const span = hi - lo
  for (const [k, v] of values) out.set(k, span > 0 ? (v - lo) / span : 0)
  return out
}

// ─── Content-based vectors (IDF-weighted, L2-normalised) ───────────

function rawFeatures(m: MovieFeatures): Array<[string, number]> {
  const f: Array<[string, number]> = []
  for (const g of m.genreIds) f.push([`g:${g}`, FEATURE_WEIGHTS.genre])
  for (const c of m.countryIds) f.push([`c:${c}`, FEATURE_WEIGHTS.country])
  for (const d of m.directorIds) f.push([`d:${d}`, FEATURE_WEIGHTS.director])
  for (const a of m.actorIds.slice(0, MAX_ACTORS)) f.push([`a:${a}`, FEATURE_WEIGHTS.actor])
  for (const t of m.tags) f.push([`t:${t}`, FEATURE_WEIGHTS.tag])
  return f
}

export function buildContentVectors(movies: MovieFeatures[]): Map<string, SparseVector> {
  const df = new Map<string, number>()
  const raw = movies.map((m) => {
    const feats = new Map(rawFeatures(m)) // dedupe repeated ids
    for (const k of feats.keys()) df.set(k, (df.get(k) ?? 0) + 1)
    return [m.id, feats] as const
  })
  const n = Math.max(1, movies.length)
  const vectors = new Map<string, SparseVector>()
  for (const [id, feats] of raw) {
    const v: SparseVector = new Map()
    for (const [k, w] of feats) v.set(k, w * (Math.log(n / (1 + (df.get(k) ?? 0))) + 1))
    const len = norm(v)
    if (len > 0) for (const [k, x] of v) v.set(k, x / len)
    vectors.set(id, v)
  }
  return vectors
}

// ─── Interaction matrix R and item-based CF ────────────────────────

export function buildRatingMatrix(rows: InteractionRow[], now: Date = new Date()): RatingMatrix {
  const R: RatingMatrix = new Map()
  for (const r of rows) {
    if (r.weight === 0) continue
    let u = R.get(r.userId)
    if (!u) R.set(r.userId, (u = new Map()))
    u.set(r.movieId, (u.get(r.movieId) ?? 0) + decayWeight(r.weight, r.createdAt, now))
  }
  return R
}

/** Number of interactions with w > 0 — drives the strategy (UC07 bước 3). */
export function positiveInteractionCount(rows: InteractionRow[], userId: string): number {
  let n = 0
  for (const r of rows) if (r.userId === userId && r.weight > 0) n++
  return n
}

/**
 * sim(i, j) = cos(column i, column j) of R, kept only when ≥ 2 users rated
 * both, then the 30 most similar positive neighbours per movie.
 */
export function buildItemNeighbors(
  R: RatingMatrix,
  opts: { minCommon?: number; neighbors?: number; maxItemsPerUser?: number } = {},
): ItemNeighbors {
  const minCommon = opts.minCommon ?? CF_MIN_COMMON_USERS
  const k = opts.neighbors ?? CF_NEIGHBORS
  const cap = opts.maxItemsPerUser ?? 300

  const sq = new Map<string, number>()
  const pairDot = new Map<string, Map<string, number>>()
  const pairCount = new Map<string, Map<string, number>>()
  const bump = (m: Map<string, Map<string, number>>, a: string, b: string, v: number) => {
    let row = m.get(a)
    if (!row) m.set(a, (row = new Map()))
    row.set(b, (row.get(b) ?? 0) + v)
  }

  for (const ratings of R.values()) {
    let items = [...ratings.entries()]
    if (items.length > cap) items = items.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, cap)
    for (const [i, ri] of items) sq.set(i, (sq.get(i) ?? 0) + ri * ri)
    for (let x = 0; x < items.length; x++) {
      const [i, ri] = items[x]
      for (let y = x + 1; y < items.length; y++) {
        const [j, rj] = items[y]
        const [a, b] = i < j ? [i, j] : [j, i]
        bump(pairDot, a, b, ri * rj)
        bump(pairCount, a, b, 1)
      }
    }
  }

  const all = new Map<string, Array<[string, number]>>()
  for (const [a, row] of pairDot) {
    for (const [b, d] of row) {
      if ((pairCount.get(a)?.get(b) ?? 0) < minCommon) continue
      const denom = Math.sqrt((sq.get(a) ?? 0) * (sq.get(b) ?? 0))
      const s = denom > 0 ? d / denom : 0
      if (s <= 0) continue
      if (!all.has(a)) all.set(a, [])
      if (!all.has(b)) all.set(b, [])
      all.get(a)!.push([b, s])
      all.get(b)!.push([a, s])
    }
  }
  for (const [id, list] of all) all.set(id, list.sort((x, y) => y[1] - x[1]).slice(0, k))
  return all
}

/**
 * S_CF(u, i) = Σ_j sim(i, j)·r_uj over the neighbours j of i that the user rated.
 *
 * Deviation from design mục 5.3 (recorded in the week 6 report): the design
 * divides by Σ_j |sim(i, j)|, which predicts a rating but ranks poorly for
 * top-N — a movie with one very weak neighbour gets the same score as one
 * with many strong neighbours. On the simulated data the plain weighted sum
 * gave about 2.5× the Precision@10 of the normalised form. `normalized: true`
 * keeps the original formula for comparison.
 */
export function cfScore(
  neighbors: ItemNeighbors,
  userRatings: Map<string, number>,
  movieId: string,
  normalized = false,
): number {
  const list = neighbors.get(movieId)
  if (!list) return 0
  let num = 0, den = 0
  for (const [j, s] of list) {
    const r = userRatings.get(j)
    if (r === undefined) continue
    num += s * r
    den += Math.abs(s)
  }
  if (!normalized) return num
  return den > 0 ? num / den : 0
}

// ─── Popularity ────────────────────────────────────────────────────

/** S_POP = log(1 + recent views); total views break ties between equal recent counts. */
export function popularityScores(
  movies: MovieFeatures[],
  recentViews: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const m of movies) {
    out.set(m.id, Math.log1p(recentViews.get(m.id) ?? 0) + 0.01 * Math.log1p(Math.max(0, m.viewCount)))
  }
  return out
}

// ─── Model + recommendation ────────────────────────────────────────

export interface RecommenderModel {
  movies: Map<string, MovieFeatures>
  vectors: Map<string, SparseVector>
  neighbors: ItemNeighbors
  popularity: Map<string, number>
  /** Movies sorted by popularity, best first. */
  popularOrder: string[]
}

export function buildModel(
  movies: MovieFeatures[],
  R: RatingMatrix,
  recentViews: Map<string, number>,
): RecommenderModel {
  const popularity = popularityScores(movies, recentViews)
  return {
    movies: new Map(movies.map((m) => [m.id, m])),
    vectors: buildContentVectors(movies),
    neighbors: buildItemNeighbors(R),
    popularity,
    popularOrder: [...popularity.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
  }
}

export interface RecommendOptions {
  k: number
  config?: RecommenderConfig
  /** Movies never to return (watched to the end, dismissed, …). */
  exclude?: Set<string>
  /** Number of interactions with w > 0 (strategy switch). */
  positiveCount: number
  /** Apply "≤ 4 movies per main genre" (on for the live API). */
  diversify?: boolean
}

export interface ScoredMovie {
  id: string
  score: number
  cb: number
  cf: number
  pop: number
}

/** α from the design: 0 below 5 interactions, then 0.6·min(1, n/20). */
export function alphaFor(n: number): number {
  return n < HYBRID_MIN_INTERACTIONS ? 0 : ALPHA_MAX * Math.min(1, n / ALPHA_FULL_AT)
}

function userProfile(model: RecommenderModel, ratings: Map<string, number>): SparseVector {
  const u: SparseVector = new Map()
  for (const [movieId, r] of ratings) {
    const v = model.vectors.get(movieId)
    if (!v) continue
    for (const [k, x] of v) u.set(k, (u.get(k) ?? 0) + r * x)
  }
  return u
}

function popularFill(model: RecommenderModel, picked: string[], exclude: Set<string>, k: number): string[] {
  const out = [...picked]
  const seen = new Set(out)
  for (const id of model.popularOrder) {
    if (out.length >= k) break
    if (!seen.has(id) && !exclude.has(id)) { out.push(id); seen.add(id) }
  }
  return out
}

/** Greedy "max N per main genre"; the main genre is the first genre of the movie. */
export function diversify(model: RecommenderModel, ranked: string[], k: number, maxPerGenre = MAX_PER_MAIN_GENRE): string[] {
  const out: string[] = []
  const perGenre = new Map<string, number>()
  for (const id of ranked) {
    if (out.length >= k) break
    const g = model.movies.get(id)?.genreIds[0] ?? '∅'
    const c = perGenre.get(g) ?? 0
    if (c >= maxPerGenre) continue
    perGenre.set(g, c + 1)
    out.push(id)
  }
  return out
}

/** The pre-ĐACN algorithm, kept as the "genre" baseline (recommendation.service.ts before week 6). */
function genreBaseline(model: RecommenderModel, ratings: Map<string, number>, exclude: Set<string>, k: number): string[] {
  const watched = [...ratings.keys()].slice(-50)
  const gf = new Map<string, number>(), cf = new Map<string, number>(), tf = new Map<string, number>()
  for (const id of watched) {
    const m = model.movies.get(id)
    if (!m) continue
    for (const g of m.genreIds) gf.set(g, (gf.get(g) ?? 0) + 1)
    for (const c of m.countryIds) cf.set(c, (cf.get(c) ?? 0) + 1)
    for (const t of m.tags) tf.set(t, (tf.get(t) ?? 0) + 1)
  }
  const top = (f: Map<string, number>, n: number) => new Set([...f.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([x]) => x))
  const tg = top(gf, 3), tc = top(cf, 2), tt = top(tf, 5)
  if (tg.size === 0 && tc.size === 0) return popularFill(model, [], exclude, k)

  const scored: Array<[string, number, number, number]> = []
  for (const m of model.movies.values()) {
    if (exclude.has(m.id)) continue
    const hitG = m.genreIds.filter((g) => tg.has(g)).length
    const hitC = m.countryIds.filter((c) => tc.has(c)).length
    if (hitG === 0 && hitC === 0) continue
    const s = 3 * hitG + 2 * hitC + m.tags.filter((t) => tt.has(t)).length
    scored.push([m.id, s, m.rating ?? 0, m.viewCount])
  }
  scored.sort((a, b) => b[1] - a[1] || b[2] - a[2] || b[3] - a[3])
  return popularFill(model, scored.slice(0, k).map(([id]) => id), exclude, k)
}

/**
 * Top-k movies for a user. `ratings` is the user's row of R (decayed weights).
 * Returns ids, best first; always fills up to k with popular movies.
 */
export function recommend(model: RecommenderModel, ratings: Map<string, number>, opts: RecommendOptions): ScoredMovie[] {
  const k = opts.k
  const config = opts.config ?? 'hybrid'
  const exclude = new Set(opts.exclude ?? [])
  const asScored = (ids: string[]) => ids.map((id) => ({ id, score: 0, cb: 0, cf: 0, pop: model.popularity.get(id) ?? 0 }))

  if (config === 'popular' || opts.positiveCount === 0 || ratings.size === 0) {
    return asScored(popularFill(model, [], exclude, k))
  }
  if (config === 'genre') return asScored(genreBaseline(model, ratings, exclude, k))

  const alpha = config === 'content' ? 0 : alphaFor(opts.positiveCount)
  const profile = userProfile(model, ratings)

  // Candidate pool: best content matches + CF neighbours of rated movies + popular.
  // Movie vectors are unit length, so cos(u, v) = u·v / |u|.
  const profileNorm = norm(profile)
  const cbAll: Array<[string, number]> = []
  for (const [id, v] of model.vectors) {
    if (exclude.has(id)) continue
    cbAll.push([id, profileNorm > 0 ? dot(profile, v) / profileNorm : 0])
  }
  cbAll.sort((a, b) => b[1] - a[1])
  const pool = new Set(cbAll.slice(0, CANDIDATE_POOL).map(([id]) => id))
  if (alpha > 0) {
    for (const [j, r] of ratings) {
      if (r <= 0) continue
      for (const [i] of model.neighbors.get(j) ?? []) if (!exclude.has(i)) pool.add(i)
    }
  }
  for (const id of model.popularOrder.slice(0, 50)) if (!exclude.has(id)) pool.add(id)

  const cbMap = new Map(cbAll)
  const rawCb = new Map<string, number>(), rawCf = new Map<string, number>(), rawPop = new Map<string, number>()
  for (const id of pool) {
    rawCb.set(id, cbMap.get(id) ?? 0)
    rawCf.set(id, alpha > 0 ? cfScore(model.neighbors, ratings, id) : 0)
    rawPop.set(id, model.popularity.get(id) ?? 0)
  }
  const ncb = minMax(rawCb), ncf = minMax(rawCf), npop = minMax(rawPop)

  const scored: ScoredMovie[] = [...pool].map((id) => {
    const cb = ncb.get(id) ?? 0, cf = ncf.get(id) ?? 0, pop = npop.get(id) ?? 0
    return { id, cb, cf, pop, score: (1 - alpha) * cb + alpha * cf + BETA * pop }
  })
  scored.sort((a, b) => b.score - a.score)

  const byId = new Map(scored.map((s) => [s.id, s]))
  const ranked = scored.map((s) => s.id)
  const top = opts.diversify ? diversify(model, ranked, k) : ranked.slice(0, k)
  return popularFill(model, top, exclude, k).map((id) => byId.get(id) ?? asScored([id])[0])
}

/**
 * "Phim tương tự" (F08): sim = 0.5·cos(content) + 0.5·sim_CF. Without CF
 * neighbours the content cosine is used alone.
 */
export function similarMovies(model: RecommenderModel, movieId: string, k: number): Array<{ id: string; score: number }> {
  const v = model.vectors.get(movieId)
  if (!v) return []
  const cf = new Map(model.neighbors.get(movieId) ?? [])
  const useCf = cf.size > 0
  const out: Array<{ id: string; score: number }> = []
  for (const [id, w] of model.vectors) {
    if (id === movieId) continue
    const c = cosine(v, w)
    const s = useCf ? 0.5 * c + 0.5 * (cf.get(id) ?? 0) : c
    if (s > 0) out.push({ id, score: s })
  }
  out.sort((a, b) => b.score - a.score || (model.popularity.get(b.id) ?? 0) - (model.popularity.get(a.id) ?? 0))
  return out.slice(0, k)
}

// ─── Explanations ("Vì bạn đã xem …", mockup MK01) ─────────────────

export type RecommendationReason =
  | { kind: 'cf'; movieId: string }
  | { kind: 'genre'; genreId: string }
  | { kind: 'popular' }

/**
 * Why `movieId` was recommended: the rated movie that contributed most to its
 * CF score (only when CF was used), else the movie's genre that weighs most in
 * the user's profile, else popularity.
 */
export function explainRecommendation(
  model: RecommenderModel,
  ratings: Map<string, number>,
  movieId: string,
  useCf: boolean,
): RecommendationReason {
  if (useCf) {
    let best: [string, number] | null = null
    for (const [j, s] of model.neighbors.get(movieId) ?? []) {
      const r = ratings.get(j)
      if (r === undefined || r <= 0) continue
      const c = s * r
      if (!best || c > best[1]) best = [j, c]
    }
    if (best) return { kind: 'cf', movieId: best[0] }
  }
  const movie = model.movies.get(movieId)
  if (movie && ratings.size > 0) {
    const profile = userProfile(model, ratings)
    let best: [string, number] | null = null
    for (const g of movie.genreIds) {
      const w = profile.get(`g:${g}`) ?? 0
      if (w > 0 && (!best || w > best[1])) best = [g, w]
    }
    if (best) return { kind: 'genre', genreId: best[0] }
  }
  return { kind: 'popular' }
}
