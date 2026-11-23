// ============================================
// Integration Tests — admin user management respects the role hierarchy
// ============================================
// An ADMIN must not be able to reset the password of, block, unblock or
// restore a peer ADMIN (or anyone at/above their level). SUPER_ADMIN may
// manage anyone; an ADMIN may still manage accounts below them.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockRequest, parseResponse } from '@/tests/helpers/mock-request'
import { createMockPrisma, type MockPrisma } from '@/tests/helpers/mock-prisma'
import { canManageUser } from '@/src/be/modules/auth/permissions'

let mockPrisma: MockPrisma
const mockRequireAdmin = vi.fn()

vi.mock('@/src/be/shared/db/prisma', () => ({
  get prisma() { return mockPrisma },
}))

vi.mock('@/src/be/modules/admin/api-helpers', async (orig) => {
  const actual = await orig<typeof import('@/src/be/modules/admin/api-helpers')>()
  return { ...actual, requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args) }
})

vi.mock('@/src/be/modules/admin/audit', () => ({
  logAdminAction: vi.fn().mockResolvedValue(undefined),
  getClientIp: () => '127.0.0.1',
}))

vi.mock('@/src/be/modules/auth/account-status', () => ({
  invalidateAccountStatus: vi.fn(),
}))

vi.mock('@/src/be/modules/auth', () => ({
  AuthService: { getCurrentUser: vi.fn(), hashPassword: vi.fn().mockResolvedValue('hashed') },
}))

import { POST as resetPassword } from '@/app/api/admin/users/[id]/reset-password/route'
import { POST as blockUser } from '@/app/api/admin/users/[id]/block/route'
import { POST as unblockUser } from '@/app/api/admin/users/[id]/unblock/route'
import { POST as restoreUser } from '@/app/api/admin/users/[id]/restore/route'

const actor = (role: string) => ({ user: { id: `actor-${role}`, email: `${role.toLowerCase()}@test.local`, role } })
const target = (role: string, extra: Record<string, unknown> = {}) => ({
  id: 'target-1', email: 'target@test.local', name: 'Target', role, status: 'active', ...extra,
})
const params = { params: Promise.resolve({ id: 'target-1' }) }

describe('canManageUser', () => {
  it('SUPER_ADMIN manages every role, including another SUPER_ADMIN', () => {
    for (const r of ['SUPER_ADMIN', 'ADMIN', 'STAFF', 'EDITOR', 'USER']) {
      expect(canManageUser({ role: 'SUPER_ADMIN' } as never, r)).toBe(true)
    }
  })

  it('other roles manage only strictly lower roles', () => {
    expect(canManageUser({ role: 'ADMIN' } as never, 'ADMIN')).toBe(false)
    expect(canManageUser({ role: 'ADMIN' } as never, 'SUPER_ADMIN')).toBe(false)
    expect(canManageUser({ role: 'ADMIN' } as never, 'STAFF')).toBe(true)
    expect(canManageUser({ role: 'ADMIN' } as never, 'USER')).toBe(true)
    expect(canManageUser({ role: 'STAFF' } as never, 'STAFF')).toBe(false)
    expect(canManageUser({ role: 'USER' } as never, 'USER')).toBe(false)
  })

  it('unknown roles get no rights', () => {
    expect(canManageUser({ role: 'HACKER' } as never, 'USER')).toBe(false)
    expect(canManageUser({ role: undefined } as never, 'USER')).toBe(false)
  })
})

describe('admin user routes — hierarchy enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockPrisma = createMockPrisma()
    mockPrisma.user.update.mockResolvedValue({})
    mockPrisma.session.deleteMany.mockResolvedValue({ count: 0 })
  })

  it('ADMIN cannot reset a peer ADMIN password (403, nothing written)', async () => {
    mockRequireAdmin.mockResolvedValue(actor('ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('ADMIN'))

    const req = createMockRequest('/api/admin/users/target-1/reset-password', { method: 'POST', body: { password: 'NewPassw0rd!' } })
    const { status } = await parseResponse(await resetPassword(req, params))

    expect(status).toBe(403)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
    expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled()
  })

  it('ADMIN can still reset a USER password', async () => {
    mockRequireAdmin.mockResolvedValue(actor('ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('USER'))

    const req = createMockRequest('/api/admin/users/target-1/reset-password', { method: 'POST', body: { password: 'NewPassw0rd!' } })
    const { status } = await parseResponse(await resetPassword(req, params))

    expect(status).toBe(200)
    expect(mockPrisma.user.update).toHaveBeenCalledOnce()
  })

  it('SUPER_ADMIN can reset an ADMIN password', async () => {
    mockRequireAdmin.mockResolvedValue(actor('SUPER_ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('ADMIN'))

    const req = createMockRequest('/api/admin/users/target-1/reset-password', { method: 'POST', body: { password: 'NewPassw0rd!' } })
    const { status } = await parseResponse(await resetPassword(req, params))

    expect(status).toBe(200)
  })

  it('ADMIN cannot block a peer ADMIN', async () => {
    mockRequireAdmin.mockResolvedValue(actor('ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('ADMIN'))

    const req = createMockRequest('/api/admin/users/target-1/block', { method: 'POST', body: { reason: 'x' } })
    const { status } = await parseResponse(await blockUser(req, params))

    expect(status).toBe(403)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('ADMIN cannot unblock a banned peer ADMIN', async () => {
    mockRequireAdmin.mockResolvedValue(actor('ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('ADMIN', { status: 'banned' }))

    const req = createMockRequest('/api/admin/users/target-1/unblock', { method: 'POST' })
    const { status } = await parseResponse(await unblockUser(req, params))

    expect(status).toBe(403)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })

  it('ADMIN cannot restore a deleted peer ADMIN', async () => {
    mockRequireAdmin.mockResolvedValue(actor('ADMIN'))
    mockPrisma.user.findUnique.mockResolvedValue(target('ADMIN', { deletedAt: new Date() }))

    const req = createMockRequest('/api/admin/users/target-1/restore', { method: 'POST' })
    const { status } = await parseResponse(await restoreUser(req, params))

    expect(status).toBe(403)
    expect(mockPrisma.user.update).not.toHaveBeenCalled()
  })
})
