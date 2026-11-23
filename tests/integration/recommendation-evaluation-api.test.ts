// ============================================
// Integration Tests — GET /api/admin/recommendations/evaluation (F09)
// ============================================

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'
import { createMockRequest } from '@/tests/helpers/mock-request'

const requireAdmin = vi.fn()
const getEvaluation = vi.fn()

vi.mock('@/src/be/modules/admin/api-helpers', async () => {
  const actual = await vi.importActual<typeof import('@/src/be/modules/admin/api-helpers')>('@/src/be/modules/admin/api-helpers')
  return { ...actual, requireAdmin: (...a: unknown[]) => requireAdmin(...a) }
})
vi.mock('@/src/be/modules/recommendations/evaluation.service', () => ({
  getEvaluation: (...a: unknown[]) => getEvaluation(...a),
}))

import { GET } from '@/app/api/admin/recommendations/evaluation/route'

const get = (qs = '') => GET(createMockRequest(`/api/admin/recommendations/evaluation${qs}`))

describe('GET /api/admin/recommendations/evaluation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAdmin.mockResolvedValue({ id: 'admin' })
    getEvaluation.mockResolvedValue({ source: 'db', k: 10, results: [] })
  })

  it('requires report.read', async () => {
    requireAdmin.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    expect((await get()).status).toBe(403)
    expect(requireAdmin).toHaveBeenCalledWith('report.read')
    expect(getEvaluation).not.toHaveBeenCalled()
  })

  it('defaults to real data with K = 10 and uses the cache', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(getEvaluation).toHaveBeenCalledWith({ source: 'db', k: 10 }, false)
  })

  it('passes simulation parameters and refresh', async () => {
    await get('?source=simulated&users=300&seed=7&k=5&refresh=1')
    expect(getEvaluation).toHaveBeenCalledWith({ source: 'simulated', k: 5, users: 300, seed: 7 }, true)
  })

  it('rejects an unknown source or out-of-range numbers', async () => {
    expect((await get('?source=prod')).status).toBe(400)
    expect((await get('?k=0')).status).toBe(400)
    expect((await get('?source=simulated&users=99999')).status).toBe(400)
    expect(getEvaluation).not.toHaveBeenCalled()
  })

  it('returns 500 when the evaluation fails', async () => {
    getEvaluation.mockRejectedValue(new Error('db down'))
    expect((await get()).status).toBe(500)
  })
})
