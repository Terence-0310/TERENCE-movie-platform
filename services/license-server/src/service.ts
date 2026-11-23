// ============================================
// LicenseService — the license state machine and token issuance
// ============================================
//
//            approve                suspend
//  PENDING ──────────► ACTIVE ◄──────────────► SUSPENDED
//     │                │  ▲      reactivate        │
//     │ reject         │  │ renew                  │
//     │                ▼  │                        │
//     │             EXPIRED (expiresAt passed)     │
//     ▼                │                           │
//  REVOKED ◄───────────┴───── revoke ──────────────┘   (terminal)
//
// Tokens are issued only for ACTIVE license + ACTIVE deployment, through a
// single-use challenge signed with the deployment's registered key.

import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ProtocolError, readKid, verifyActivationRequest, verifyRegisteredRequest, type ServiceActor } from '../../shared/jws'
import {
  DEPLOYMENT_ENVIRONMENTS,
  JWT_TYPES,
  LICENSE_STATUSES,
  LIMITS,
  normalizeScopes,
  type LicenseStatus,
  type LicenseStatusView,
} from '../../shared/protocol'
import { shortFingerprint } from '../../shared/keys'
import type { LicenseServerConfig } from './config'
import type { SigningKeys } from './signing-keys'
import { ConflictError, type LicensePatch, type LicenseStore } from './store'
import type { ActorType, AuditMetadata, AuditResult, Deployment, License } from './types'

export class LicenseError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'LicenseError'
  }
}

type Cfg = Pick<LicenseServerConfig, 'issuer' | 'gatewayAudience' | 'accessTokenTtlSec' | 'defaultLicenseDays'>

const ID = /^(lic|dep)_[a-f0-9]{32}$/
const MAX_EXPIRY_MS = 3 * 365 * 86_400_000
const newId = (prefix: 'lic' | 'dep') => `${prefix}_${randomBytes(16).toString('hex')}`

const reasonSchema = z.string().trim().min(3).max(500)
const quotaSchema = {
  quotaPerMinute: z.number().int().min(1).max(100_000).optional(),
  quotaPerDay: z.number().int().min(1).max(100_000_000).optional(),
}
const scopesSchema = z.array(z.string().max(64)).max(20)
const isoDate = z.iso.datetime({ offset: true })

const activationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  domain: z.string().trim().toLowerCase().max(253).regex(/^[a-z0-9.-]+(:\d{1,5})?$/).optional(),
  environment: z.enum(DEPLOYMENT_ENVIRONMENTS),
  contactEmail: z.email().max(254),
  requestedScopes: scopesSchema.default([]),
})

export const adminInputs = {
  create: z.object({
    name: z.string().trim().min(1).max(120),
    ownerEmail: z.email().max(254),
    scopes: scopesSchema.default([]),
    notes: z.string().max(2000).optional(),
    ...quotaSchema,
  }),
  approve: z.object({ expiresAt: isoDate.optional(), scopes: scopesSchema.optional(), ...quotaSchema }),
  reason: z.object({ reason: reasonSchema }),
  renew: z.object({ expiresAt: isoDate }),
  update: z
    .object({
      scopes: scopesSchema.optional(),
      notes: z.string().max(2000).nullable().optional(),
      expiresAt: isoDate.optional(),
      ...quotaSchema,
    })
    .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update'),
}

const SENSITIVE_KEY = /token|secret|password|assertion|jwk|private|key$/i

/** Audit metadata: primitives only, bounded, never anything that looks like a credential. */
export function sanitizeMetadata(input: Record<string, unknown>): AuditMetadata {
  const out: AuditMetadata = {}
  for (const [k, v] of Object.entries(input).slice(0, 20)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(k) || SENSITIVE_KEY.test(k)) continue
    if (typeof v === 'string') out[k] = v.slice(0, 200)
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v
    else if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === 'string').join(' ').slice(0, 200)
  }
  return out
}

export interface AuditContext {
  actorType: ActorType
  actorId: string | null
  ip: string | null
}

export class LicenseService {
  constructor(
    private readonly store: LicenseStore,
    private readonly keys: SigningKeys,
    private readonly cfg: Cfg,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ───────────────────────── audit ─────────────────────────

  async audit(
    ctx: AuditContext,
    action: string,
    result: AuditResult,
    ref: { licenseId?: string | null; deploymentId?: string | null; reason?: string | null; metadata?: Record<string, unknown> } = {},
  ) {
    await this.store.appendAudit({
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action,
      licenseId: ref.licenseId ?? null,
      deploymentId: ref.deploymentId ?? null,
      result,
      reason: ref.reason ?? null,
      ip: ctx.ip,
      metadata: sanitizeMetadata(ref.metadata ?? {}),
    })
  }

  private async deny(ctx: AuditContext, action: string, code: string, message: string, ref: { licenseId?: string | null; deploymentId?: string | null } = {}, status = 403): Promise<never> {
    await this.audit(ctx, action, 'DENIED', { ...ref, reason: code })
    throw new LicenseError(status, code, message)
  }

  // ───────────────────── deployment-facing ─────────────────────

  /** Step 1 of activation: a deployment registers its public key and asks for a license. */
  async submitActivation(requestJws: unknown, ip: string) {
    const ctx: AuditContext = { actorType: 'ANONYMOUS', actorId: null, ip }
    if (typeof requestJws !== 'string' || requestJws.length > 8192) {
      throw new LicenseError(400, 'invalid_request', 'request must be a compact JWS string')
    }
    let verified
    try {
      verified = await verifyActivationRequest<Record<string, unknown>>(requestJws, this.cfg.issuer)
    } catch (err) {
      await this.audit(ctx, 'ACTIVATION_REQUESTED', 'DENIED', { reason: (err as ProtocolError).code ?? 'invalid' })
      throw err
    }
    const parsed = activationSchema.safeParse(verified.payload)
    if (!parsed.success) throw new LicenseError(400, 'invalid_request', 'Activation fields are invalid')
    if (!(await this.store.rememberJti(`act:${verified.payload.jti}`, new Date(this.now().getTime() + 600_000)))) {
      throw new LicenseError(409, 'replay', 'This activation request was already submitted')
    }

    const at = this.now()
    const input = parsed.data
    const license: License = {
      id: newId('lic'),
      name: input.name,
      ownerEmail: input.contactEmail,
      status: 'PENDING',
      scopes: normalizeScopes(input.requestedScopes),
      quotaPerMinute: 60,
      quotaPerDay: 20_000,
      expiresAt: null,
      notes: null,
      statusReason: null,
      createdAt: at,
      updatedAt: at,
      approvedAt: null,
      approvedBy: null,
      suspendedAt: null,
      revokedAt: null,
    }
    const deployment: Deployment = {
      id: newId('dep'),
      licenseId: license.id,
      name: input.name,
      domain: input.domain ?? null,
      environment: input.environment,
      publicJwk: verified.publicJwk,
      jkt: verified.jkt,
      status: 'PENDING',
      createdAt: at,
      activatedAt: null,
      lastSeenAt: null,
      revokedAt: null,
      revokeReason: null,
    }
    try {
      await this.store.createActivation(license, deployment)
    } catch (err) {
      if (err instanceof ConflictError) {
        await this.audit(ctx, 'ACTIVATION_REQUESTED', 'DENIED', { reason: 'key_already_registered' })
        throw new LicenseError(409, 'key_already_registered', 'This deployment key is already registered')
      }
      throw err
    }
    await this.audit({ ...ctx, actorType: 'DEPLOYMENT', actorId: deployment.id }, 'ACTIVATION_REQUESTED', 'SUCCESS', {
      licenseId: license.id,
      deploymentId: deployment.id,
      metadata: { environment: deployment.environment, domain: deployment.domain, scopes: license.scopes, fingerprint: shortFingerprint(deployment.jkt) },
    })
    return { licenseId: license.id, deploymentId: deployment.id, status: license.status, jkt: deployment.jkt }
  }

  /** Step 1 of token issuance: a single-use nonce the deployment must sign. */
  async issueChallenge(deploymentId: unknown) {
    const nonce = randomBytes(24).toString('base64url')
    if (typeof deploymentId !== 'string' || !ID.test(deploymentId)) {
      throw new LicenseError(400, 'invalid_request', 'deploymentId is required')
    }
    // Unknown ids get a nonce too (nothing stored), so the endpoint does not
    // reveal which deployment ids exist. Their token request will fail.
    const dep = await this.store.getDeployment(deploymentId)
    if (dep) {
      await this.store.createChallenge(nonce, deploymentId, new Date(this.now().getTime() + LIMITS.challengeTtl * 1000))
    }
    return { nonce, expiresIn: LIMITS.challengeTtl }
  }

  /** Step 2: verify the signed challenge and issue a short-lived, key-bound access token. */
  async issueToken(assertion: unknown, ip: string) {
    const ctx: AuditContext = { actorType: 'ANONYMOUS', actorId: null, ip }
    if (typeof assertion !== 'string' || assertion.length > 8192) {
      throw new LicenseError(400, 'invalid_request', 'assertion must be a compact JWS string')
    }
    const deploymentId = readKid(assertion)
    const dep = deploymentId && ID.test(deploymentId) ? await this.store.getDeployment(deploymentId) : null
    if (!dep) return this.deny(ctx, 'TOKEN_ISSUED', 'unknown_deployment', 'Deployment is not registered', {}, 401)
    ctx.actorType = 'DEPLOYMENT'
    ctx.actorId = dep.id
    const ref = { licenseId: dep.licenseId, deploymentId: dep.id }

    let payload: Record<string, unknown>
    try {
      payload = await verifyRegisteredRequest(assertion, dep.publicJwk, JWT_TYPES.tokenRequest, this.cfg.issuer)
    } catch (err) {
      return this.deny(ctx, 'TOKEN_ISSUED', (err as ProtocolError).code ?? 'invalid_signature', 'Token request signature is invalid', ref, 401)
    }
    if (payload.iss !== dep.id || typeof payload.nonce !== 'string') {
      return this.deny(ctx, 'TOKEN_ISSUED', 'invalid_request', 'Token request claims are invalid', ref, 400)
    }
    if (!(await this.store.consumeChallenge(payload.nonce, dep.id, this.now()))) {
      return this.deny(ctx, 'TOKEN_ISSUED', 'invalid_nonce', 'Challenge is unknown, expired or already used', ref, 401)
    }
    if (dep.status !== 'ACTIVE') {
      return this.deny(ctx, 'TOKEN_ISSUED', 'deployment_not_active', `Deployment is ${dep.status}`, ref)
    }
    const license = await this.currentLicense(dep.licenseId)
    if (!license || license.status !== 'ACTIVE') {
      return this.deny(ctx, 'TOKEN_ISSUED', 'license_not_active', `License is ${license?.status ?? 'missing'}`, ref)
    }

    const requested = typeof payload.scope === 'string' ? payload.scope.split(' ').filter(Boolean) : license.scopes
    const scopes = normalizeScopes(requested).filter((s) => license.scopes.includes(s))
    if (scopes.length === 0) return this.deny(ctx, 'TOKEN_ISSUED', 'invalid_scope', 'No permitted scope requested', ref)

    const now = this.now()
    const untilExpiry = license.expiresAt ? Math.floor((license.expiresAt.getTime() - now.getTime()) / 1000) : Infinity
    const ttl = Math.max(1, Math.min(this.cfg.accessTokenTtlSec, untilExpiry))
    const jti = randomUUID()
    const accessToken = await this.keys.sign(
      { scope: scopes.join(' '), lid: license.id, did: dep.id, cnf: { jkt: dep.jkt } },
      { typ: JWT_TYPES.accessToken, issuer: this.cfg.issuer, audience: this.cfg.gatewayAudience, subject: dep.id, jti, ttlSec: ttl },
    )
    await this.store.touchDeployment(dep.id, now)
    await this.audit(ctx, 'TOKEN_ISSUED', 'SUCCESS', { ...ref, metadata: { tokenId: jti, scope: scopes, ttl } })
    return { access_token: accessToken, token_type: 'DPoP', expires_in: ttl, scope: scopes.join(' ') }
  }

  /** A deployment asking for its own status (CLI: npm run license:status). */
  async deploymentSelfStatus(assertion: unknown) {
    if (typeof assertion !== 'string' || assertion.length > 8192) {
      throw new LicenseError(400, 'invalid_request', 'assertion must be a compact JWS string')
    }
    const deploymentId = readKid(assertion)
    const dep = deploymentId && ID.test(deploymentId) ? await this.store.getDeployment(deploymentId) : null
    if (!dep) throw new LicenseError(401, 'unknown_deployment', 'Deployment is not registered')
    const payload = await verifyRegisteredRequest(assertion, dep.publicJwk, JWT_TYPES.statusRequest, this.cfg.issuer)
    if (payload.iss !== dep.id) throw new LicenseError(400, 'invalid_request', 'iss must be the deployment id')
    if (!(await this.store.rememberJti(`st:${payload.jti}`, new Date(this.now().getTime() + 300_000)))) {
      throw new LicenseError(401, 'replay', 'Status request was already used')
    }
    const license = await this.currentLicense(dep.licenseId)
    return {
      deploymentId: dep.id,
      deploymentStatus: dep.status,
      licenseId: dep.licenseId,
      licenseStatus: license?.status ?? 'REVOKED',
      scopes: license?.scopes ?? [],
      expiresAt: license?.expiresAt?.toISOString() ?? null,
    }
  }

  // ───────────────────── gateway-facing ─────────────────────

  async statusFor(licenseId: string, deploymentId: string): Promise<LicenseStatusView> {
    if (!ID.test(licenseId) || !ID.test(deploymentId)) throw new LicenseError(400, 'invalid_request', 'Bad id')
    const [license, dep] = await Promise.all([this.currentLicense(licenseId), this.store.getDeployment(deploymentId)])
    if (!license || !dep || dep.licenseId !== license.id) throw new LicenseError(404, 'not_found', 'Unknown license/deployment')
    return {
      licenseId: license.id,
      deploymentId: dep.id,
      licenseStatus: license.status,
      deploymentStatus: dep.status,
      scopes: license.scopes,
      quota: { requestsPerMinute: license.quotaPerMinute, requestsPerDay: license.quotaPerDay },
      expiresAt: license.expiresAt?.toISOString() ?? null,
      checkedAt: this.now().toISOString(),
    }
  }

  /** Lazily move an overdue ACTIVE license to EXPIRED. */
  private async currentLicense(id: string): Promise<License | null> {
    const license = await this.store.getLicense(id)
    if (!license || license.status !== 'ACTIVE' || !license.expiresAt) return license
    if (license.expiresAt.getTime() > this.now().getTime()) return license
    const expired = await this.store.transitionLicense(id, ['ACTIVE'], { status: 'EXPIRED', statusReason: 'Expiry date reached' })
    if (expired) {
      await this.audit({ actorType: 'SYSTEM', actorId: null, ip: null }, 'LICENSE_EXPIRED', 'SUCCESS', { licenseId: id })
      return expired
    }
    return this.store.getLicense(id)
  }

  /** Periodic sweep so dashboards show EXPIRED without waiting for traffic. */
  async expireDue(): Promise<number> {
    let n = 0
    const page = await this.store.listLicenses({ status: 'ACTIVE', limit: 500, offset: 0 })
    for (const l of page.items) {
      if (l.expiresAt && l.expiresAt.getTime() <= this.now().getTime()) {
        const after = await this.currentLicense(l.id)
        if (after?.status === 'EXPIRED') n++
      }
    }
    return n
  }

  // ───────────────────── admin ─────────────────────

  private adminCtx(actor: ServiceActor, ip: string): AuditContext {
    return { actorType: 'ADMIN', actorId: actor.id, ip }
  }

  private parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
    const r = schema.safeParse(input ?? {})
    if (!r.success) {
      throw new LicenseError(400, 'invalid_request', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '))
    }
    return r.data
  }

  private futureDate(iso: string): Date {
    const date = new Date(iso)
    const delta = date.getTime() - this.now().getTime()
    if (delta <= 0) throw new LicenseError(400, 'invalid_request', 'expiresAt must be in the future')
    if (delta > MAX_EXPIRY_MS) throw new LicenseError(400, 'invalid_request', 'expiresAt is more than 3 years away')
    return date
  }

  private async mustGet(id: string): Promise<License> {
    const l = ID.test(id) ? await this.currentLicense(id) : null
    if (!l) throw new LicenseError(404, 'not_found', 'License not found')
    return l
  }

  private async transition(
    actor: ServiceActor,
    ip: string,
    action: string,
    id: string,
    from: readonly LicenseStatus[],
    patch: LicensePatch,
    metadata: Record<string, unknown> = {},
  ): Promise<License> {
    const before = await this.mustGet(id)
    const after = await this.store.transitionLicense(id, from, patch)
    if (!after) {
      await this.audit(this.adminCtx(actor, ip), action, 'DENIED', { licenseId: id, reason: `invalid_transition_from_${before.status}` })
      throw new LicenseError(409, 'invalid_transition', `Cannot ${action.toLowerCase().replace('license_', '')} a ${before.status} license`)
    }
    await this.audit(this.adminCtx(actor, ip), action, 'SUCCESS', {
      licenseId: id,
      reason: patch.statusReason ?? null,
      metadata: { from: before.status, to: after.status, actorEmail: actor.email ?? null, ...metadata },
    })
    return after
  }

  async createLicense(actor: ServiceActor, ip: string, input: unknown) {
    const data = this.parse(adminInputs.create, input)
    const at = this.now()
    const license: License = {
      id: newId('lic'),
      name: data.name,
      ownerEmail: data.ownerEmail,
      status: 'PENDING',
      scopes: normalizeScopes(data.scopes),
      quotaPerMinute: data.quotaPerMinute ?? 60,
      quotaPerDay: data.quotaPerDay ?? 20_000,
      expiresAt: null,
      notes: data.notes ?? null,
      statusReason: null,
      createdAt: at,
      updatedAt: at,
      approvedAt: null,
      approvedBy: null,
      suspendedAt: null,
      revokedAt: null,
    }
    await this.store.createLicense(license)
    await this.audit(this.adminCtx(actor, ip), 'LICENSE_CREATED', 'SUCCESS', {
      licenseId: license.id,
      metadata: { scopes: license.scopes, actorEmail: actor.email ?? null },
    })
    return license
  }

  async approve(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const data = this.parse(adminInputs.approve, input)
    const at = this.now()
    const expiresAt = data.expiresAt
      ? this.futureDate(data.expiresAt)
      : new Date(at.getTime() + this.cfg.defaultLicenseDays * 86_400_000)
    const patch: LicensePatch = {
      status: 'ACTIVE',
      approvedAt: at,
      approvedBy: actor.id,
      expiresAt,
      statusReason: null,
    }
    if (data.scopes) patch.scopes = normalizeScopes(data.scopes)
    if (data.quotaPerMinute) patch.quotaPerMinute = data.quotaPerMinute
    if (data.quotaPerDay) patch.quotaPerDay = data.quotaPerDay
    const license = await this.transition(actor, ip, 'LICENSE_APPROVED', id, ['PENDING'], patch, {
      expiresAt: expiresAt.toISOString(),
    })
    await this.store.activatePendingDeployments(id, at)
    return license
  }

  async reject(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const { reason } = this.parse(adminInputs.reason, input)
    const license = await this.transition(actor, ip, 'LICENSE_REJECTED', id, ['PENDING'], {
      status: 'REVOKED',
      revokedAt: this.now(),
      statusReason: `Rejected: ${reason}`,
    })
    await this.revokeAllDeployments(id, 'License request rejected')
    return license
  }

  async suspend(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const { reason } = this.parse(adminInputs.reason, input)
    return this.transition(actor, ip, 'LICENSE_SUSPENDED', id, ['ACTIVE'], {
      status: 'SUSPENDED',
      suspendedAt: this.now(),
      statusReason: reason,
    })
  }

  async reactivate(actor: ServiceActor, ip: string, id: string) {
    const current = await this.mustGet(id)
    if (current.expiresAt && current.expiresAt.getTime() <= this.now().getTime()) {
      throw new LicenseError(409, 'expired', 'License has expired — renew it instead')
    }
    return this.transition(actor, ip, 'LICENSE_REACTIVATED', id, ['SUSPENDED'], {
      status: 'ACTIVE',
      suspendedAt: null,
      statusReason: null,
    })
  }

  async revoke(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const { reason } = this.parse(adminInputs.reason, input)
    const license = await this.transition(actor, ip, 'LICENSE_REVOKED', id, ['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED'], {
      status: 'REVOKED',
      revokedAt: this.now(),
      statusReason: reason,
    })
    await this.revokeAllDeployments(id, `License revoked: ${reason}`)
    return license
  }

  async renew(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const { expiresAt } = this.parse(adminInputs.renew, input)
    const date = this.futureDate(expiresAt)
    const current = await this.mustGet(id)
    if (current.status === 'SUSPENDED') {
      // Extends the term but keeps the suspension in force.
      return this.transition(actor, ip, 'LICENSE_RENEWED', id, ['SUSPENDED'], { expiresAt: date }, { expiresAt })
    }
    return this.transition(actor, ip, 'LICENSE_RENEWED', id, ['ACTIVE', 'EXPIRED'], {
      status: 'ACTIVE',
      expiresAt: date,
      statusReason: null,
    }, { expiresAt })
  }

  async update(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const data = this.parse(adminInputs.update, input)
    const patch: LicensePatch = {}
    if (data.scopes) patch.scopes = normalizeScopes(data.scopes)
    if (data.quotaPerMinute) patch.quotaPerMinute = data.quotaPerMinute
    if (data.quotaPerDay) patch.quotaPerDay = data.quotaPerDay
    if (data.notes !== undefined) patch.notes = data.notes
    if (data.expiresAt) patch.expiresAt = this.futureDate(data.expiresAt)
    const current = await this.mustGet(id)
    return this.transition(actor, ip, 'LICENSE_UPDATED', id, LICENSE_STATUSES.filter((s) => s !== 'REVOKED'), patch, {
      changed: Object.keys(patch),
      scopes: patch.scopes ?? current.scopes,
    })
  }

  async revokeDeployment(actor: ServiceActor, ip: string, id: string, input: unknown) {
    const { reason } = this.parse(adminInputs.reason, input)
    const dep = ID.test(id) ? await this.store.getDeployment(id) : null
    if (!dep) throw new LicenseError(404, 'not_found', 'Deployment not found')
    const after = await this.store.transitionDeployment(id, ['PENDING', 'ACTIVE'], {
      status: 'REVOKED',
      revokedAt: this.now(),
      revokeReason: reason,
    })
    if (!after) throw new LicenseError(409, 'invalid_transition', 'Deployment is already revoked')
    await this.audit(this.adminCtx(actor, ip), 'DEPLOYMENT_REVOKED', 'SUCCESS', {
      licenseId: dep.licenseId,
      deploymentId: id,
      reason,
      metadata: { actorEmail: actor.email ?? null },
    })
    return after
  }

  private async revokeAllDeployments(licenseId: string, reason: string) {
    const deps = await this.store.listDeployments({ licenseId, limit: 1000, offset: 0 })
    for (const d of deps.items) {
      await this.store.transitionDeployment(d.id, ['PENDING', 'ACTIVE'], {
        status: 'REVOKED',
        revokedAt: this.now(),
        revokeReason: reason,
      })
    }
  }

  async getLicenseDetail(id: string) {
    const license = await this.mustGet(id)
    const [deployments, audit] = await Promise.all([
      this.store.listDeployments({ licenseId: id, limit: 100, offset: 0 }),
      this.store.listAudit({ licenseId: id, limit: 50, offset: 0 }),
    ])
    return { license, deployments: deployments.items.map(publicDeployment), audit: audit.items }
  }

  listLicenses(q: { status?: LicenseStatus; q?: string; limit: number; offset: number }) {
    return this.store.listLicenses(q)
  }

  async listDeployments(q: { licenseId?: string; status?: Deployment['status']; q?: string; limit: number; offset: number }) {
    const page = await this.store.listDeployments(q)
    return { ...page, items: page.items.map(publicDeployment) }
  }

  listAudit(q: { licenseId?: string; deploymentId?: string; result?: AuditResult; limit: number; offset: number }) {
    return this.store.listAudit(q)
  }

  overview() {
    return this.store.overview(this.now())
  }
}

/** Dashboard view of a deployment: fingerprint instead of key material. */
export function publicDeployment(d: Deployment) {
  const { publicJwk: _publicJwk, ...rest } = d
  return { ...rest, fingerprint: shortFingerprint(d.jkt) }
}
