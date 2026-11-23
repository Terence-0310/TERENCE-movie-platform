import { NextRequest } from 'next/server'
import { prisma } from '@/src/be/shared/db/prisma'
import { requireAdmin, errorResponse, successResponse } from '@/src/be/modules/admin/api-helpers'
import { logAdminAction, getClientIp } from '@/src/be/modules/admin/audit'
import { canManageUser } from '@/src/be/modules/auth/permissions'
import { invalidateAccountStatus } from '@/src/be/modules/auth/account-status'

type Params = { params: Promise<{ id: string }> }

// POST /api/admin/users/[id]/unblock
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAdmin('users.block')
  if (auth instanceof Response) return auth
  const { id } = await params

  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) return errorResponse('User not found', 404)

  // Only accounts strictly below the actor's role (SUPER_ADMIN: anyone).
  if (!canManageUser(auth.user, user.role)) {
    return errorResponse('Không có quyền thao tác tài khoản cùng cấp hoặc cao hơn', 403)
  }

  if (user.status !== 'banned' && user.status !== 'suspended') {
    return errorResponse('Tài khoản không bị khóa')
  }

  await prisma.user.update({
    where: { id },
    data: { status: 'active', isActive: true, blockedReason: null },
  })
  invalidateAccountStatus(id)

  await logAdminAction({
    actorId: auth.user.email, action: 'unblock', targetType: 'user', targetId: id,
    metadata: { email: user.email }, ipAddress: getClientIp(req.headers),
  })

  return successResponse({ ok: true, message: 'Đã mở khóa tài khoản' })
}
