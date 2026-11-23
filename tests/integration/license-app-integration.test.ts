// The real TERENCE modules in "gateway mode": a deployment that holds NO
// LiveKit / TMDB secrets gets Watch Party tokens and catalog data from the
// owner's gateway, and loses them the moment its license is revoked.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startHarness, type Harness } from '../helpers/license-harness'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let h: Harness
let dep: Awaited<ReturnType<Harness['newDeployment']>>

beforeAll(async () => {
  h = await startHarness()
  dep = await h.newDeployment({ approve: true })
  // No provider secrets in this deployment:
  delete process.env.LIVEKIT_API_KEY
  delete process.env.LIVEKIT_API_SECRET
  delete process.env.TMDB_API_KEY
  delete process.env.TMDB_READ_ACCESS_TOKEN
  process.env.NEXT_PUBLIC_LIVEKIT_URL = 'wss://rtc.example.test'
  process.env.TERENCE_LICENSE_SERVER_URL = h.licenseUrl
  process.env.TERENCE_GATEWAY_URL = h.gatewayUrl
  process.env.TERENCE_DEPLOYMENT_ID = dep.deploymentId
  process.env.TERENCE_DEPLOYMENT_KEY = Buffer.from(JSON.stringify(dep.privateJwk)).toString('base64url')
  vi.resetModules()
})

afterAll(async () => {
  for (const k of ['TERENCE_LICENSE_SERVER_URL', 'TERENCE_GATEWAY_URL', 'TERENCE_DEPLOYMENT_ID', 'TERENCE_DEPLOYMENT_KEY', 'NEXT_PUBLIC_LIVEKIT_URL']) delete process.env[k]
  await h.close()
})

describe('gateway mode', () => {
  it('LiveKit counts as configured without any local LiveKit secret', async () => {
    const { isLiveKitConfigured } = await import('@/lib/livekit')
    expect(isLiveKitConfigured()).toBe(true)
  })

  it('generateToken() returns a gateway-minted token for the namespaced room', async () => {
    const { generateToken } = await import('@/lib/livekit')
    const token = await generateToken('ABC123', 'participant-1', 'Alice')
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    expect(claims.video.room).toBe(`d${dep.deploymentId.slice(4, 20)}__ABC123`)
    expect(claims.sub).toBe('participant-1')
  })

  it('tmdbFetch() reads the catalog through the gateway (no TMDB key here)', async () => {
    const { tmdbFetch } = await import('@/src/be/modules/tmdb/legacy/client')
    const movie = await tmdbFetch<{ id: number; mock: boolean }>('/movie/603')
    expect(movie).toMatchObject({ id: 603, mock: true })
  })

  it('after revocation both capabilities fail — with the usual error types callers already handle', async () => {
    await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/revoke`, { reason: 'integration test' })
    await sleep(80)
    const { generateToken } = await import('@/lib/livekit')
    await expect(generateToken('ABC123', 'participant-1', 'Alice')).rejects.toMatchObject({ code: 'deployment_not_active' })
    const { tmdbFetch, TmdbApiError } = await import('@/src/be/modules/tmdb/legacy/client')
    await expect(tmdbFetch('/movie/603')).rejects.toBeInstanceOf(TmdbApiError)
  })
})
