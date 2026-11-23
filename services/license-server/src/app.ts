// ============================================
// License server HTTP API
// ============================================
// Public (deployment-facing) — every call is signed with the deployment key:
//   POST /v1/activations              register key + request a license
//   POST /v1/activations/status       own status (signed)
//   POST /v1/token/challenge          single-use nonce
//   POST /v1/token                    signed nonce → DPoP-bound access token
//   GET  /.well-known/jwks.json       public verification keys
// Internal (gateway)    — service assertion, role status:read / events:write
// Admin (dashboard BFF) — service assertion, role admin, actor with MFA

import type { Logger } from 'pino'
import { ProtocolError, readKid, verifyServiceAssertion } from '../../shared/jws'
import { HttpError, Router, objectBody, type RequestContext } from '../../shared/http'
import { ALL_SCOPES, DEPLOYMENT_STATUSES, LICENSE_SCOPES, LICENSE_STATUSES, type LicenseStatus } from '../../shared/protocol'
import { FixedWindowCounter } from '../../shared/rate-limiter'
import type { LicenseServerConfig, ServiceRole, TrustedService } from './config'
import { LicenseError, type LicenseService } from './service'
import type { SigningKeys } from './signing-keys'
import { ConflictError, type LicenseStore } from './store'
import type { AuditResult } from './types'

type AppConfig = Pick<LicenseServerConfig, 'issuer' | 'trustedServices' | 'trustProxy' | 'requireAdminMfa'>

const AUTH_SCHEME = 'TerenceService '

export function createLicenseApp(deps: {
  config: AppConfig
  service: LicenseService
  store: LicenseStore
  keys: SigningKeys
  logger: Logger
}) {
  const { config, service, store, keys, logger } = deps
  const limiter = new FixedWindowCounter()

  const router = new Router({
    logger,
    trustProxy: config.trustProxy,
    maxBodyBytes: 32 * 1024,
    mapError: (err) => {
      if (err instanceof LicenseError) return new HttpError(err.status, err.code, err.message)
      if (err instanceof ProtocolError) return new HttpError(err.status, err.code, err.message)
      if (err instanceof ConflictError) return new HttpError(409, 'conflict', err.message)
      return undefined
    },
  })

  const rateLimit = (ctx: RequestContext, bucket: string, limit: number, windowMs: number) => {
    const r = limiter.consume(`${bucket}:${ctx.ip}`, limit, windowMs)
    if (!r.allowed) {
      throw new HttpError(429, 'rate_limited', 'Too many requests', {
        'Retry-After': String(Math.ceil((r.resetAt - Date.now()) / 1000)),
      })
    }
  }

  /** Authenticate a trusted service call and return the verified claims. */
  async function requireService(ctx: RequestContext, role: ServiceRole) {
    const header = ctx.header('authorization')
    if (!header?.startsWith(AUTH_SCHEME)) throw new HttpError(401, 'unauthorized', 'Service assertion required')
    const jws = header.slice(AUTH_SCHEME.length).trim()
    const kid = readKid(jws)
    const service: TrustedService | undefined = config.trustedServices.find((s) => s.id === kid)
    if (!service) throw new HttpError(401, 'unauthorized', 'Unknown service')
    if (!service.roles.includes(role)) throw new HttpError(403, 'forbidden', 'Service lacks the required role')
    const claims = await verifyServiceAssertion({
      jws,
      key: service.publicJwk,
      serviceId: service.id,
      audience: config.issuer,
      method: ctx.method,
      path: ctx.path + ctx.search,
      body: ctx.rawBody,
    })
    if (!(await store.rememberJti(`svc:${service.id}:${claims.jti}`, new Date((claims.exp as number) * 1000)))) {
      throw new HttpError(401, 'replay', 'Assertion was already used')
    }
    return { service, claims }
  }

  async function requireAdmin(ctx: RequestContext) {
    const { claims } = await requireService(ctx, 'admin')
    const act = claims.act
    if (!act || typeof act.id !== 'string' || !act.id || !Array.isArray(act.amr)) {
      throw new HttpError(401, 'unauthorized', 'Admin actor missing')
    }
    if (config.requireAdminMfa && !act.amr.includes('otp')) {
      await service.audit({ actorType: 'ADMIN', actorId: act.id, ip: ctx.ip }, 'ADMIN_ACCESS', 'DENIED', { reason: 'mfa_required' })
      throw new HttpError(403, 'mfa_required', 'Multi-factor authentication is required')
    }
    return act
  }

  const page = (ctx: RequestContext) => {
    const limit = Math.min(Math.max(Number(ctx.query.get('limit')) || 25, 1), 100)
    const offset = Math.max(Number(ctx.query.get('offset')) || 0, 0)
    return { limit, offset }
  }
  const optional = <T extends string>(v: string | null, allowed: readonly T[]): T | undefined =>
    v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined
  const search = (ctx: RequestContext) => ctx.query.get('q')?.trim().slice(0, 100) || undefined

  // ── health / discovery ──
  router.get('/health', () => ({ body: { status: 'ok' } }))
  router.get('/health/ready', async () => {
    try {
      await store.ping()
      return { body: { status: 'ready' } }
    } catch {
      return { status: 503, body: { status: 'unavailable' } }
    }
  })
  router.get('/.well-known/jwks.json', () => ({
    body: keys.jwks,
    headers: { 'Cache-Control': 'public, max-age=300' },
  }))
  router.get('/.well-known/terence-license', () => ({
    body: {
      issuer: config.issuer,
      jwks_uri: `${config.issuer}/.well-known/jwks.json`,
      activation_endpoint: `${config.issuer}/v1/activations`,
      challenge_endpoint: `${config.issuer}/v1/token/challenge`,
      token_endpoint: `${config.issuer}/v1/token`,
      token_type: 'DPoP',
      signing_alg: 'EdDSA',
      scopes_supported: LICENSE_SCOPES,
    },
  }))

  // ── deployment-facing ──
  router.post('/v1/activations', async (ctx) => {
    rateLimit(ctx, 'activation', 10, 3_600_000)
    const result = await service.submitActivation(objectBody(ctx).request, ctx.ip)
    return { status: 202, body: result }
  })
  router.post('/v1/activations/status', async (ctx) => {
    rateLimit(ctx, 'status', 30, 60_000)
    return { body: await service.deploymentSelfStatus(objectBody(ctx).assertion) }
  })
  router.post('/v1/token/challenge', async (ctx) => {
    rateLimit(ctx, 'challenge', 60, 60_000)
    return { body: await service.issueChallenge(objectBody(ctx).deploymentId) }
  })
  router.post('/v1/token', async (ctx) => {
    rateLimit(ctx, 'token', 60, 60_000)
    return { body: await service.issueToken(objectBody(ctx).assertion, ctx.ip) }
  })

  // ── gateway-facing ──
  router.get('/internal/v1/licenses/:lid/deployments/:did/status', async (ctx) => {
    await requireService(ctx, 'status:read')
    return { body: await service.statusFor(ctx.params.lid, ctx.params.did) }
  })
  router.post('/internal/v1/security-events', async (ctx) => {
    const { service: svc } = await requireService(ctx, 'events:write')
    const events = objectBody(ctx).events
    if (!Array.isArray(events) || events.length > 50) throw new HttpError(400, 'invalid_request', 'events[] (max 50) required')
    for (const e of events) {
      if (!e || typeof e !== 'object') continue
      const ev = e as Record<string, unknown>
      const str = (v: unknown, max = 64) => (typeof v === 'string' ? v.slice(0, max) : null)
      await service.audit({ actorType: 'GATEWAY', actorId: svc.id, ip: str(ev.ip) }, 'GATEWAY_REQUEST', 'DENIED', {
        licenseId: str(ev.licenseId),
        deploymentId: str(ev.deploymentId),
        reason: str(ev.code),
        metadata: { path: str(ev.path, 200), status: typeof ev.status === 'number' ? ev.status : null },
      })
    }
    return { status: 202, body: { accepted: events.length } }
  })

  // ── admin ──
  router.get('/admin/v1/overview', async (ctx) => {
    await requireAdmin(ctx)
    return { body: { ...(await service.overview()), scopes: ALL_SCOPES.map((s) => ({ id: s, description: LICENSE_SCOPES[s] })) } }
  })
  router.get('/admin/v1/licenses', async (ctx) => {
    await requireAdmin(ctx)
    const status = optional<LicenseStatus>(ctx.query.get('status'), LICENSE_STATUSES)
    return { body: await service.listLicenses({ status, q: search(ctx), ...page(ctx) }) }
  })
  router.post('/admin/v1/licenses', async (ctx) => {
    const actor = await requireAdmin(ctx)
    return { status: 201, body: await service.createLicense(actor, ctx.ip, ctx.body) }
  })
  router.get('/admin/v1/licenses/:id', async (ctx) => {
    await requireAdmin(ctx)
    return { body: await service.getLicenseDetail(ctx.params.id) }
  })
  router.patch('/admin/v1/licenses/:id', async (ctx) => {
    const actor = await requireAdmin(ctx)
    return { body: await service.update(actor, ctx.ip, ctx.params.id, ctx.body) }
  })
  const actions = {
    approve: service.approve.bind(service),
    reject: service.reject.bind(service),
    suspend: service.suspend.bind(service),
    reactivate: (a: Parameters<LicenseService['reactivate']>[0], ip: string, id: string) => service.reactivate(a, ip, id),
    revoke: service.revoke.bind(service),
    renew: service.renew.bind(service),
  } as const
  for (const [name, fn] of Object.entries(actions)) {
    router.post(`/admin/v1/licenses/:id/${name}`, async (ctx) => {
      const actor = await requireAdmin(ctx)
      return { body: await fn(actor, ctx.ip, ctx.params.id, ctx.body) }
    })
  }
  router.get('/admin/v1/deployments', async (ctx) => {
    await requireAdmin(ctx)
    return {
      body: await service.listDeployments({
        licenseId: ctx.query.get('licenseId') || undefined,
        status: optional(ctx.query.get('status'), DEPLOYMENT_STATUSES),
        q: search(ctx),
        ...page(ctx),
      }),
    }
  })
  router.post('/admin/v1/deployments/:id/revoke', async (ctx) => {
    const actor = await requireAdmin(ctx)
    return { body: await service.revokeDeployment(actor, ctx.ip, ctx.params.id, ctx.body) }
  })
  router.get('/admin/v1/audit', async (ctx) => {
    await requireAdmin(ctx)
    return {
      body: await service.listAudit({
        licenseId: ctx.query.get('licenseId') || undefined,
        deploymentId: ctx.query.get('deploymentId') || undefined,
        result: optional<AuditResult>(ctx.query.get('result'), ['SUCCESS', 'DENIED', 'ERROR']),
        ...page(ctx),
      }),
    }
  })

  return router
}
