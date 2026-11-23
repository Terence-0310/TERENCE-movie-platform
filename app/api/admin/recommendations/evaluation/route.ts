// ============================================
// GET /api/admin/recommendations/evaluation — offline evaluation (F09)
// ============================================
//   ?source=db (default) | simulated   &k=10   &users=200 &seed=42 (simulated)
//   &refresh=1  recompute instead of returning the cached (1 h) result
// Returns Precision@K, Recall@K and hit rate for the 4 configurations
// (popular, genre, content, hybrid). Requires report.read.

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, errorResponse, successResponse } from '@/src/be/modules/admin/api-helpers'
import { PERMISSIONS } from '@/src/constants/permissions'
import { getEvaluation, type EvaluationSource } from '@/src/be/modules/recommendations/evaluation.service'

export const dynamic = 'force-dynamic'

function intParam(sp: URLSearchParams, name: string, def: number, min: number, max: number): number | null {
  const raw = sp.get(name)
  if (raw === null || raw === '') return def
  const n = Number(raw)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

export async function GET(req: NextRequest) {
  const guard = await requireAdmin(PERMISSIONS.REPORT_READ)
  if (guard instanceof NextResponse) return guard

  const sp = req.nextUrl.searchParams
  const source = (sp.get('source') ?? 'db') as EvaluationSource
  if (source !== 'db' && source !== 'simulated') return errorResponse('source phải là db hoặc simulated')
  const k = intParam(sp, 'k', 10, 1, 50)
  const users = intParam(sp, 'users', 200, 10, 2000)
  const seed = intParam(sp, 'seed', 42, 0, 2_147_483_647)
  if (k === null || users === null || seed === null) return errorResponse('Tham số k, users hoặc seed không hợp lệ')

  try {
    const report = await getEvaluation(
      source === 'simulated' ? { source, k, users, seed } : { source, k },
      sp.get('refresh') === '1',
    )
    return successResponse(report)
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : 'Không tính được kết quả đánh giá', 500)
  }
}
