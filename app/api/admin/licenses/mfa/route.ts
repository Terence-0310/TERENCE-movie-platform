// ============================================
// /api/admin/licenses/mfa — TOTP step-up for license management
// ============================================
// GET                      → { enrolled, pendingEnrollment, stepUp }
// POST { action: 'enroll' }          → { secret, otpauthUri }  (only before confirmation)
// POST { action: 'verify', code }    → sets the step-up cookie (10 min)
// DELETE                   → drops the step-up cookie ("lock")

import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireLicenseAdmin } from '@/src/be/modules/licensing/admin-guard'
import {
  MfaError,
  STEP_UP_COOKIE,
  beginEnrollment,
  getMfaStatus,
  hasValidStepUp,
  issueStepUp,
  stepUpCookieOptions,
  verifyCode,
} from '@/src/be/modules/licensing/mfa/mfa.service'
import { rateLimit } from '@/src/be/shared/rate-limit'
import { logger } from '@/src/be/shared/utils/logger'

const log = logger.child({ module: 'license-mfa' })
const verifyLimiter = rateLimit({ windowMs: 5 * 60_000, maxRequests: 5 })

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enroll') }),
  z.object({ action: z.literal('verify'), code: z.string().regex(/^\d{6}$/) }),
])

function mfaErrorResponse(err: unknown) {
  if (err instanceof MfaError) return NextResponse.json({ error: err.code, message: err.message }, { status: err.status })
  log.error({ err: err instanceof Error ? err.message : String(err) }, 'MFA request failed')
  return NextResponse.json({ error: 'internal_error' }, { status: 500 })
}

export async function GET() {
  const auth = await requireLicenseAdmin({ requireStepUp: false })
  if (auth instanceof NextResponse) return auth
  try {
    const status = await getMfaStatus(auth.user.id)
    return NextResponse.json({ ...status, stepUp: hasValidStepUp(auth.user.id, await cookies()) })
  } catch (err) {
    return mfaErrorResponse(err)
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireLicenseAdmin({ requireStepUp: false })
  if (auth instanceof NextResponse) return auth
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 })

  try {
    if (parsed.data.action === 'enroll') {
      const result = await beginEnrollment(auth.user)
      log.info({ userId: auth.user.id }, 'MFA enrolment started')
      return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
    }

    if (!(await verifyLimiter.check(`mfa:${auth.user.id}`)).allowed) {
      return NextResponse.json({ error: 'rate_limited', message: 'Quá nhiều lần thử, vui lòng đợi vài phút' }, { status: 429 })
    }
    const ok = await verifyCode(auth.user.id, parsed.data.code)
    if (!ok) {
      log.warn({ userId: auth.user.id }, 'MFA code rejected')
      return NextResponse.json({ error: 'invalid_code', message: 'Mã xác thực không đúng hoặc đã được dùng' }, { status: 401 })
    }
    const cookieStore = await cookies()
    cookieStore.set(STEP_UP_COOKIE, issueStepUp(auth.user.id, cookieStore), stepUpCookieOptions)
    log.info({ userId: auth.user.id }, 'MFA step-up granted')
    return NextResponse.json({ stepUp: true })
  } catch (err) {
    return mfaErrorResponse(err)
  }
}

export async function DELETE() {
  const auth = await requireLicenseAdmin({ requireStepUp: false })
  if (auth instanceof NextResponse) return auth
  const cookieStore = await cookies()
  cookieStore.set(STEP_UP_COOKIE, '', { ...stepUpCookieOptions, maxAge: 0 })
  return NextResponse.json({ stepUp: false })
}
