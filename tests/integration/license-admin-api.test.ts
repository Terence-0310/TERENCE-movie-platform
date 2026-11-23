// /api/admin/licenses/* — RBAC + MFA step-up in front of a REAL license server
// (harness). Proves the dashboard bridge cannot be used without license.manage
// and a fresh TOTP, and that only allow-listed operations are forwarded.

import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRequest } from '@/tests/helpers/mock-request'
import { base32Decode, currentStep, hotp } from '@/src/be/modules/licensing/mfa/totp'
import { startHarness, type Harness } from '../helpers/license-harness'

// ── session / RBAC mock ──
const mockRequireAdmin = vi.fn()
vi.mock('@/src/be/shared/guards/require-auth', () => ({
  requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
}))

// ── cookie jar standing in for next/headers ──
const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => {
      if (value) jar.set(name, value)
      else jar.delete(name)
    },
  }),
}))

// ── in-memory AdminMfaFactor table ──
type Factor = { userId: string; secretEncrypted: string; confirmedAt: Date | null; lastUsedStep: number | null }
const factors = new Map<string, Factor>()
vi.mock('@/src/be/shared/db/prisma', () => ({
  prisma: {
    adminMfaFactor: {
      findUnique: async ({ where }: { where: { userId: string } }) => factors.get(where.userId) ?? null,
      upsert: async ({ where, create, update }: { where: { userId: string }; create: Pick<Factor, 'userId' | 'secretEncrypted'>; update: Partial<Factor> }) => {
        const f = factors.get(where.userId)
        factors.set(where.userId, f ? { ...f, ...update } : { confirmedAt: null, lastUsedStep: null, ...create })
      },
      updateMany: async ({ where, data }: { where: { userId: string }; data: Partial<Factor> }) => {
        const f = factors.get(where.userId)
        if (!f || (f.lastUsedStep !== null && f.lastUsedStep >= (data.lastUsedStep ?? 0))) return { count: 0 }
        Object.assign(f, data)
        return { count: 1 }
      },
    },
  },
}))

import * as mfaRoute from '@/app/api/admin/licenses/mfa/route'
import * as bridge from '@/app/api/admin/licenses/[...path]/route'

// A fresh admin per test: the verify endpoint is rate limited per user (5 / 5 min).
let OWNER = { id: 'owner-0', email: 'owner@example.test', role: 'SUPER_ADMIN' }
let seq = 0
const params = (...path: string[]) => ({ params: Promise.resolve({ path }) })
const codeFor = (secret: string, stepOffset = 0) => hotp(base32Decode(secret), currentStep() + stepOffset)

let h: Harness

beforeAll(async () => {
  h = await startHarness()
  // Generated per run so no secret-looking literal lives in the repo (same as tests/db/setup.ts).
  process.env.NEXTAUTH_SECRET = randomBytes(32).toString('hex')
  process.env.TERENCE_LICENSE_ADMIN_URL = h.licenseUrl
  process.env.TERENCE_LICENSE_ADMIN_KEY = JSON.stringify(h.adminKey)
})

afterAll(async () => {
  await h.close()
  delete process.env.TERENCE_LICENSE_ADMIN_URL
  delete process.env.TERENCE_LICENSE_ADMIN_KEY
})

beforeEach(() => {
  jar.clear()
  jar.set('next-auth.session-token', 'session-of-owner')
  OWNER = { ...OWNER, id: `owner-${++seq}` }
  mockRequireAdmin.mockReset()
  mockRequireAdmin.mockResolvedValue({ user: OWNER })
})

async function enrolAndUnlock() {
  factors.clear()
  const enrol = await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'enroll' } }))
  const { secret } = await enrol.json()
  const verify = await mfaRoute.POST(
    createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'verify', code: codeFor(secret) } }),
  )
  expect(verify.status).toBe(200)
  return secret as string
}

describe('license admin bridge', () => {
  it('T11: without license.manage the RBAC guard refuses (and nothing is forwarded)', async () => {
    mockRequireAdmin.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    const res = await bridge.GET(createMockRequest('/api/admin/licenses/overview'), params('overview'))
    expect(res.status).toBe(403)
    expect(mockRequireAdmin).toHaveBeenCalledWith('license.manage')
  })

  it('with the permission but no MFA step-up → 403 mfa_required, nothing forwarded', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await bridge.GET(createMockRequest('/api/admin/licenses/overview'), params('overview'))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('mfa_required')
    // Refused in the dashboard itself — the license server (which would refuse too) is never contacted.
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('enrol + verify a TOTP code → bridge reaches the real license server', async () => {
    await enrolAndUnlock()
    const res = await bridge.GET(createMockRequest('/api/admin/licenses/overview'), params('overview'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.licenses).toHaveProperty('total')
    expect(body.scopes.map((s: { id: string }) => s.id)).toContain('rtc:token')
  })

  it('full admin cycle through the bridge: create → approve → suspend, with audit', async () => {
    await enrolAndUnlock()
    const created = await bridge.POST(
      createMockRequest('/api/admin/licenses/licenses', { method: 'POST', body: { name: 'Partner A', ownerEmail: 'a@example.test', scopes: ['catalog:read'] } }),
      params('licenses'),
    )
    expect(created.status).toBe(201)
    const { id } = await created.json()
    const approved = await bridge.POST(createMockRequest(`/api/admin/licenses/licenses/${id}/approve`, { method: 'POST', body: {} }), params('licenses', id, 'approve'))
    expect((await approved.json()).status).toBe('ACTIVE')
    const suspended = await bridge.POST(
      createMockRequest(`/api/admin/licenses/licenses/${id}/suspend`, { method: 'POST', body: { reason: 'contract paused' } }),
      params('licenses', id, 'suspend'),
    )
    expect((await suspended.json()).status).toBe('SUSPENDED')
    const audit = await bridge.GET(createMockRequest('/api/admin/licenses/audit', { searchParams: { licenseId: id } }), params('audit'))
    const entries = (await audit.json()).items as { action: string; actorId: string }[]
    expect(entries.map((e) => e.action)).toEqual(['LICENSE_SUSPENDED', 'LICENSE_APPROVED', 'LICENSE_CREATED'])
    expect(entries.every((e) => e.actorId === OWNER.id)).toBe(true)
  })

  it('a TOTP code cannot be used twice', async () => {
    factors.clear()
    const { secret } = await (await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'enroll' } }))).json()
    const code = codeFor(secret)
    const first = await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'verify', code } }))
    expect(first.status).toBe(200)
    const replay = await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'verify', code } }))
    expect(replay.status).toBe(401)
  })

  it('a confirmed factor cannot be re-enrolled from the web (would let a session hijacker swap the secret)', async () => {
    await enrolAndUnlock()
    const again = await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'enroll' } }))
    expect(again.status).toBe(409)
  })

  it('the step-up does not survive a different session', async () => {
    await enrolAndUnlock()
    jar.set('next-auth.session-token', 'some-other-session')
    const res = await bridge.GET(createMockRequest('/api/admin/licenses/overview'), params('overview'))
    expect(res.status).toBe(403)
  })

  it('wrong codes are rate limited per admin', async () => {
    factors.clear()
    await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'enroll' } }))
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const r = await mfaRoute.POST(createMockRequest('/api/admin/licenses/mfa', { method: 'POST', body: { action: 'verify', code: '000000' } }))
      statuses.push(r.status)
    }
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true)
    expect(statuses[5]).toBe(429)
  })

  it('only allow-listed operations are forwarded', async () => {
    await enrolAndUnlock()
    for (const path of [['internal', 'v1', 'security-events'], ['licenses', 'lic_x', 'delete'], ['..', 'admin', 'v1', 'overview']]) {
      const res = await bridge.POST(createMockRequest('/api/admin/licenses/x', { method: 'POST', body: {} }), params(...path))
      expect(res.status).toBe(404)
    }
  })
})
