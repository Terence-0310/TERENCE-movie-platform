// Spins up a real license server + gateway on ephemeral ports (in-memory
// store, throwaway keys) so tests exercise the actual HTTP protocol.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createLocalJWKSet } from 'jose'
import pino from 'pino'
import { createLicenseApp } from '@/services/license-server/src/app'
import { MemoryLicenseStore } from '@/services/license-server/src/memory-store'
import { LicenseService } from '@/services/license-server/src/service'
import { SigningKeys } from '@/services/license-server/src/signing-keys'
import { createGatewayApp } from '@/services/gateway/src/app'
import { LicenseStatusClient } from '@/services/gateway/src/status-client'
import { createUpstreams } from '@/services/gateway/src/upstreams'
import type { GatewayConfig } from '@/services/gateway/src/config'
import { createServiceAssertion, type ServiceActor } from '@/services/shared/jws'
import { generateEd25519KeyPair, type PrivateEd25519Jwk } from '@/services/shared/keys'
import { FixedWindowCounter } from '@/services/shared/rate-limiter'
import { MemoryReplayCache } from '@/services/shared/replay-cache'
import { DeploymentClient, requestActivation } from '@/services/shared/deployment-client'

export const ISSUER = 'https://license.terence.test'
export const AUDIENCE = 'terence-gateway'
const silent = pino({ level: 'silent' })

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

export const ADMIN: ServiceActor = { id: 'admin-user-1', email: 'owner@example.test', role: 'SUPER_ADMIN', amr: ['pwd', 'otp'] }

export async function startHarness(opts: { statusTtlMs?: number; statusMaxStaleMs?: number } = {}) {
  const clock = { offsetMs: 0 }
  const now = () => new Date(Date.now() + clock.offsetMs)

  const signing = await generateEd25519KeyPair('test-key-1')
  const gatewayKey = await generateEd25519KeyPair()
  const adminKey = await generateEd25519KeyPair()

  // ── license server ──
  const store = new MemoryLicenseStore()
  const keys = await SigningKeys.fromJwks([signing.privateJwk])
  const config = {
    issuer: ISSUER,
    gatewayAudience: AUDIENCE,
    accessTokenTtlSec: 300,
    defaultLicenseDays: 30,
    trustProxy: false,
    requireAdminMfa: true,
    trustedServices: [
      { id: 'gateway', publicJwk: gatewayKey.publicJwk, roles: ['status:read' as const, 'events:write' as const] },
      { id: 'terence-admin', publicJwk: adminKey.publicJwk, roles: ['admin' as const] },
    ],
  }
  const service = new LicenseService(store, keys, config, now)
  const licenseServer = createServer(createLicenseApp({ config, service, store, keys, logger: silent }).listener)
  const licenseUrl = await listen(licenseServer)

  // ── gateway (URL must be known before building its htu allow-list) ──
  const gatewayServer = createServer()
  const gatewayUrl = await listen(gatewayServer)
  const status = new LicenseStatusClient({
    baseUrl: licenseUrl,
    issuer: ISSUER,
    serviceId: 'gateway',
    serviceKey: gatewayKey.privateJwk,
    ttlMs: opts.statusTtlMs ?? 50,
    maxStaleMs: opts.statusMaxStaleMs ?? 100,
  })
  const gatewayConfig = {
    upstreamMode: 'mock',
    livekit: {},
    tmdb: { baseUrl: 'https://api.themoviedb.org/3' },
  } as unknown as GatewayConfig
  const router = createGatewayApp({
    authorizeDeps: {
      jwks: createLocalJWKSet(keys.jwks as never),
      issuer: ISSUER,
      audience: AUDIENCE,
      publicUrls: [gatewayUrl],
      status,
      replay: new MemoryReplayCache(),
      counters: new FixedWindowCounter(),
    },
    upstreams: createUpstreams(gatewayConfig),
    logger: silent,
    trustProxy: false,
  })
  gatewayServer.on('request', router.listener)

  async function admin(method: string, path: string, body?: unknown, actor: ServiceActor = ADMIN) {
    const text = body === undefined ? '' : JSON.stringify(body)
    const assertion = await createServiceAssertion({
      serviceId: 'terence-admin',
      privateJwk: adminKey.privateJwk,
      audience: ISSUER,
      method,
      path,
      body: text,
      actor,
    })
    const res = await fetch(`${licenseUrl}${path}`, {
      method,
      headers: { Authorization: `TerenceService ${assertion}`, ...(text ? { 'Content-Type': 'application/json' } : {}) },
      body: text || undefined,
    })
    return { status: res.status, body: (await res.json()) as Record<string, any> }
  }

  /** Register a fresh deployment; optionally approve it with the given scopes. */
  async function newDeployment(options: { approve?: boolean; scopes?: string[]; approveBody?: Record<string, unknown> } = {}) {
    const { privateJwk } = await generateEd25519KeyPair()
    const activation = await requestActivation({
      licenseServerUrl: licenseUrl,
      privateJwk,
      name: 'Recruiter demo',
      contactEmail: 'dev@example.test',
      environment: 'demo',
      domain: 'demo.example.test',
      requestedScopes: options.scopes ?? ['rtc:token', 'rtc:data', 'catalog:read'],
    })
    if (options.approve) {
      const r = await admin('POST', `/admin/v1/licenses/${activation.licenseId}/approve`, options.approveBody ?? {})
      if (r.status !== 200) throw new Error(`approve failed: ${JSON.stringify(r.body)}`)
    }
    const client = new DeploymentClient({
      deploymentId: activation.deploymentId,
      privateJwk,
      licenseServerUrl: licenseUrl,
      gatewayUrl,
    })
    return { ...activation, privateJwk, client }
  }

  return {
    licenseUrl,
    gatewayUrl,
    store,
    service,
    clock,
    signingKey: signing.privateJwk as PrivateEd25519Jwk,
    adminKey: adminKey.privateJwk as PrivateEd25519Jwk,
    admin,
    newDeployment,
    stopLicenseServer: () => {
      const closed = new Promise<void>((r) => licenseServer.close(() => r()))
      licenseServer.closeAllConnections?.()
      return closed
    },
    async close() {
      licenseServer.closeAllConnections?.()
      gatewayServer.closeAllConnections?.()
      await Promise.all([
        new Promise<void>((r) => licenseServer.close(() => r())),
        new Promise<void>((r) => gatewayServer.close(() => r())),
      ])
    },
  }
}

export type Harness = Awaited<ReturnType<typeof startHarness>>
