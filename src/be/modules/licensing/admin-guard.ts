// Guard for every /api/admin/licenses/* route:
//   1. signed-in user with dashboard access + license.manage (existing RBAC)
//   2. a valid MFA step-up bound to this user and session
// Returns the actor forwarded to the license server, or an error response.

import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { PERMISSIONS } from '@/src/constants/permissions'
import { requireAdmin } from '@/src/be/shared/guards/require-auth'
import type { ServiceActor } from '@/services/shared/jws'
import { hasValidStepUp } from './mfa/mfa.service'

export async function requireLicenseAdmin(
  options: { requireStepUp?: boolean } = {},
): Promise<{ actor: ServiceActor; user: { id: string; email: string; role: string } } | NextResponse> {
  const auth = await requireAdmin(PERMISSIONS.LICENSE_MANAGE)
  if (auth instanceof NextResponse) return auth
  const user = { id: String(auth.user.id), email: String(auth.user.email), role: String(auth.user.role) }
  const cookieStore = await cookies()
  const stepUp = hasValidStepUp(user.id, cookieStore)
  if (options.requireStepUp !== false && !stepUp) {
    return NextResponse.json({ error: 'mfa_required', message: 'Xác thực hai lớp (TOTP) là bắt buộc' }, { status: 403 })
  }
  return {
    user,
    actor: { id: user.id, email: user.email, role: user.role, amr: stepUp ? ['pwd', 'otp'] : ['pwd'] },
  }
}
