// ============================================
// Evaluation runner (F09) — shared by the admin API and the CLI script
// ============================================
//   source "db"        real preference signals stored in the database
//   source "simulated" users generated in memory on the real catalog
//                      (interaction.simulator.ts) — nothing is written to the DB

import { getCache, setCache } from '@/src/lib/cache'
import { simulateInteractions } from '@/src/be/modules/interactions/interaction.simulator'
import { evaluate, type EvaluationResult } from './evaluation'
import { loadCatalogFeatures, loadInteractionRows } from './recommendation.data'
import type { InteractionRow } from './hybrid'

export type EvaluationSource = 'db' | 'simulated'

export interface EvaluationRequest {
  source: EvaluationSource
  k?: number
  /** simulated only */
  users?: number
  seed?: number
}

export interface EvaluationReport extends EvaluationResult {
  source: EvaluationSource
  simulation?: { users: number; seed: number }
}

const CACHE_TTL_S = 60 * 60

export function evaluationCacheKey(req: EvaluationRequest): string {
  const k = req.k ?? 10
  return req.source === 'simulated'
    ? `reco:eval:v1:simulated:${req.users ?? 200}:${req.seed ?? 42}:${k}`
    : `reco:eval:v1:db:${k}`
}

export async function runEvaluation(req: EvaluationRequest): Promise<EvaluationReport> {
  const k = req.k ?? 10
  const now = new Date()
  const movies = await loadCatalogFeatures()

  let rows: InteractionRow[]
  let simulation: EvaluationReport['simulation']
  if (req.source === 'simulated') {
    const users = req.users ?? 200
    const seed = req.seed ?? 42
    const sim = simulateInteractions(
      movies.map((m) => ({ id: m.id, genreIds: m.genreIds, viewCount: m.viewCount })),
      { users, seed, now },
    )
    rows = sim.interactions.map((i) => ({ userId: i.userKey, movieId: i.movieId, weight: i.weight, createdAt: i.createdAt }))
    simulation = { users, seed }
  } else {
    rows = await loadInteractionRows(now)
  }

  return { ...evaluate(movies, rows, { k, now }), source: req.source, simulation }
}

/** Cached for an hour; `refresh` forces a new run. */
export async function getEvaluation(req: EvaluationRequest, refresh = false): Promise<EvaluationReport> {
  const key = evaluationCacheKey(req)
  if (!refresh) {
    const cached = await getCache<EvaluationReport>(key)
    if (cached) return cached
  }
  const report = await runEvaluation(req)
  await setCache(key, report, CACHE_TTL_S)
  return report
}
