// ============================================
// Integration Tests — GET /api/payments/sepay/webhook (status page)
// ============================================
// Anonymous visitors get only the endpoint description; the latest paid order
// and webhook log (order codes, amounts, errors) are for dashboard users.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { parseResponse } from '@/tests/helpers/mock-request'

const getCurrentUser = vi.fn()
const canAccessDashboard = vi.fn()
const topupFindFirst = vi.fn()
const webhookFindFirst = vi.fn()

vi.mock('@/src/be/shared/db/prisma', () => ({
  prisma: {
    topupOrder: { findFirst: (...a: unknown[]) => topupFindFirst(...a) },
    bankWebhookLog: { findFirst: (...a: unknown[]) => webhookFindFirst(...a) },
  },
}))
vi.mock('@/src/be/modules/auth', () => ({ AuthService: { getCurrentUser: () => getCurrentUser() } }))
vi.mock('@/src/be/modules/auth/permissions', () => ({ canAccessDashboard: (u: unknown) => canAccessDashboard(u) }))
vi.mock('@/src/be/modules/payments/provider-registry', () => ({ getPaymentProvider: vi.fn() }))

import { GET } from '@/app/api/payments/sepay/webhook/route'

describe('GET /api/payments/sepay/webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    topupFindFirst.mockResolvedValue({ paidAt: new Date(), code: 'TCOINSECRET1', amountVnd: 50000 })
    webhookFindFirst.mockResolvedValue({ createdAt: new Date(), provider: 'SEPAY', processed: true, orderCode: 'TCOINSECRET1', error: null })
  })

  it('anonymous visitor sees no payment activity', async () => {
    getCurrentUser.mockResolvedValue(null)
    canAccessDashboard.mockResolvedValue(false)

    const { status, body } = await parseResponse<Record<string, unknown>>(await GET())

    expect(status).toBe(200)
    expect(body).toHaveProperty('endpoint')
    expect(body).not.toHaveProperty('lastSuccessfulPayment')
    expect(body).not.toHaveProperty('lastWebhookReceived')
    expect(JSON.stringify(body)).not.toContain('TCOINSECRET1')
    expect(topupFindFirst).not.toHaveBeenCalled()
  })

  it('dashboard user sees the last payment and webhook', async () => {
    getCurrentUser.mockResolvedValue({ id: 'a1', role: 'ADMIN' })
    canAccessDashboard.mockResolvedValue(true)

    const { body } = await parseResponse<Record<string, unknown>>(await GET())

    expect(body).toHaveProperty('lastSuccessfulPayment')
    expect(body).toHaveProperty('config')
  })
})
