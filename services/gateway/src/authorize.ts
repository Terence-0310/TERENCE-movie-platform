// ============================================
// Gateway authorization pipeline — deny by default
// ============================================
// Every protected request must pass ALL of these, in order. Each check is
// independent of anything the calling deployment's code does: removing
// `verifyLicense()` from a cloned app changes nothing here.
//
//  1. Authorization: DPoP <access token>  (bearer tokens are refused)
//  2. Token signature (license-server JWKS, EdDSA only), iss, aud, typ, exp, nbf
//  3. Deployment identity: sub === did, token bound to a key (cnf.jkt)
//  4. DPoP proof: same key as cnf.jkt, htm/htu/ath match, fresh iat, unused jti
//  5. Live license + deployment status (cached ≤ TTL, fail closed when unknown)
//  6. Scope: in the token AND still granted by the license now
//  7. Rate limit (per deployment / minute) and quota (per license / day)

import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'
import { ProtocolError, verifyDpopProof } from '../../shared/jws'
import type { RequestContext } from '../../shared/http'
import { JWT_TYPES, LIMITS, type LicenseScope } from '../../shared/protocol'
import type { FixedWindowCounter } from '../../shared/rate-limiter'
import type { ReplayCache } from '../../shared/replay-cache'
import { StatusNotFoundError, StatusUnavailableError, type StatusSource } from './status-client'

export class GatewayError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly context: { licenseId?: string; deploymentId?: string } = {},
  ) {
    super(message)
    this.name = 'GatewayError'
  }
}

export interface AuthorizedCall {
  licenseId: string
  deploymentId: string
  scopes: string[]
  tokenId: string
}

export interface AuthorizeDeps {
  jwks: JWTVerifyGetKey
  issuer: string
  audience: string
  publicUrls: string[]
  status: StatusSource
  replay: ReplayCache
  counters: FixedWindowCounter
}

interface AccessClaims extends JWTPayload {
  scope?: string
  lid?: string
  did?: string
  cnf?: { jkt?: string }
}

export async function authorize(
  ctx: RequestContext,
  requiredScope: LicenseScope | null,
  deps: AuthorizeDeps,
): Promise<AuthorizedCall> {
  // 1. Sender-constrained token only.
  const authz = ctx.header('authorization') ?? ''
  if (/^bearer\s/i.test(authz)) throw new GatewayError(401, 'dpop_required', 'Bearer tokens are not accepted; use DPoP')
  const match = /^DPoP\s+([A-Za-z0-9._-]+)$/.exec(authz)
  if (!match) throw new GatewayError(401, 'invalid_token', 'Missing access token')
  const accessToken = match[1]
  const proof = ctx.header('dpop')
  if (!proof) throw new GatewayError(401, 'invalid_dpop_proof', 'Missing DPoP proof')

  // 2. Token signature and standard claims.
  let claims: AccessClaims
  try {
    const { payload } = await jwtVerify(accessToken, deps.jwks, {
      algorithms: ['EdDSA'],
      typ: JWT_TYPES.accessToken,
      issuer: deps.issuer,
      audience: deps.audience,
      requiredClaims: ['exp', 'iat', 'jti', 'sub'],
      clockTolerance: 30,
      maxTokenAge: `${LIMITS.accessTokenTtlMax + 60}s`,
    })
    claims = payload as AccessClaims
  } catch (err) {
    const expired = (err as { code?: string }).code === 'ERR_JWT_EXPIRED'
    throw new GatewayError(401, expired ? 'token_expired' : 'invalid_token', expired ? 'Access token expired' : 'Access token rejected')
  }

  // 3. Deployment identity + key binding.
  const { lid, did, sub } = claims
  const jkt = claims.cnf?.jkt
  if (!lid || !did || did !== sub || !jkt || typeof claims.scope !== 'string') {
    throw new GatewayError(401, 'invalid_token', 'Token is missing deployment binding')
  }
  const context = { licenseId: lid, deploymentId: did }

  // 4. Proof of possession.
  let dpopOk = false
  let lastError: ProtocolError | undefined
  for (const base of deps.publicUrls) {
    try {
      await verifyDpopProof({
        proof,
        htm: ctx.method,
        htu: `${base}${ctx.path}`,
        accessToken,
        expectedJkt: jkt,
        replay: deps.replay,
      })
      dpopOk = true
      break
    } catch (err) {
      lastError = err instanceof ProtocolError ? err : new ProtocolError('invalid_dpop_proof', 'DPoP proof rejected')
      // A replay or key mismatch is final — do not retry against other base URLs.
      if (lastError.code !== 'dpop_mismatch') break
    }
  }
  if (!dpopOk) {
    throw new GatewayError(401, lastError?.code ?? 'invalid_dpop_proof', lastError?.message ?? 'DPoP proof rejected', context)
  }

  // 5. Live status (revocation / suspension / expiry), fail closed.
  let status
  try {
    status = await deps.status.get(lid, did)
  } catch (err) {
    if (err instanceof StatusNotFoundError) throw new GatewayError(403, 'unknown_deployment', 'Deployment is not registered', context)
    if (err instanceof StatusUnavailableError) {
      throw new GatewayError(503, 'license_status_unavailable', 'License status cannot be verified right now', context)
    }
    throw new GatewayError(503, 'license_status_unavailable', 'License status cannot be verified right now', context)
  }
  if (status.deploymentStatus !== 'ACTIVE') {
    throw new GatewayError(403, 'deployment_not_active', `Deployment is ${status.deploymentStatus}`, context)
  }
  if (status.licenseStatus !== 'ACTIVE') {
    throw new GatewayError(403, 'license_not_active', `License is ${status.licenseStatus}`, context)
  }
  if (status.expiresAt && Date.parse(status.expiresAt) <= Date.now()) {
    throw new GatewayError(403, 'license_not_active', 'License is EXPIRED', context)
  }

  // 6. Scope must be in the token and still granted by the license.
  const tokenScopes = claims.scope.split(' ').filter(Boolean)
  if (requiredScope && (!tokenScopes.includes(requiredScope) || !status.scopes.includes(requiredScope))) {
    throw new GatewayError(403, 'insufficient_scope', `Scope ${requiredScope} is required`, context)
  }

  // 7. Rate limit and daily quota.
  const perMinute = deps.counters.consume(`rpm:${did}`, status.quota.requestsPerMinute, 60_000)
  if (!perMinute.allowed) throw new GatewayError(429, 'rate_limited', 'Per-minute rate limit exceeded', context)
  const perDay = deps.counters.consume(`day:${lid}`, status.quota.requestsPerDay, 86_400_000)
  if (!perDay.allowed) throw new GatewayError(429, 'quota_exceeded', 'Daily quota exceeded', context)

  return { licenseId: lid, deploymentId: did, scopes: tokenScopes, tokenId: claims.jti as string }
}
