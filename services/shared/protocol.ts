// ============================================
// License protocol constants (shared by server, gateway and clients)
// ============================================

/** JOSE `typ` values. Each kind of signed object has its own type so a
 *  token minted for one purpose can never be replayed as another. */
export const JWT_TYPES = {
  accessToken: 'at+jwt',
  dpop: 'dpop+jwt',
  activationRequest: 'terence-activation+jwt',
  tokenRequest: 'terence-token-request+jwt',
  statusRequest: 'terence-status-request+jwt',
  serviceAssertion: 'terence-service+jwt',
} as const

export const ALG = 'EdDSA' as const

/** Default audience of access tokens: the protected gateway. */
export const GATEWAY_AUDIENCE = 'terence-gateway'

/** Scopes a license can grant. Each maps to a gateway route group. */
export const LICENSE_SCOPES = {
  'rtc:token': 'Mint LiveKit room tokens (Watch Party video/voice)',
  'rtc:data': 'Send server-side data messages into LiveKit rooms',
  'catalog:read': 'Read movie metadata through the owner-held TMDB credentials',
} as const

export type LicenseScope = keyof typeof LICENSE_SCOPES
export const ALL_SCOPES = Object.keys(LICENSE_SCOPES) as LicenseScope[]

export function isLicenseScope(value: string): value is LicenseScope {
  return Object.prototype.hasOwnProperty.call(LICENSE_SCOPES, value)
}

export function normalizeScopes(values: readonly string[]): LicenseScope[] {
  return [...new Set(values.filter(isLicenseScope))].sort()
}

export const LICENSE_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED'] as const
export type LicenseStatus = (typeof LICENSE_STATUSES)[number]

export const DEPLOYMENT_STATUSES = ['PENDING', 'ACTIVE', 'REVOKED'] as const
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number]

export const DEPLOYMENT_ENVIRONMENTS = ['production', 'staging', 'development', 'demo'] as const
export type DeploymentEnvironment = (typeof DEPLOYMENT_ENVIRONMENTS)[number]

/** Lifetimes and windows (seconds). */
export const LIMITS = {
  /** Access tokens are short-lived; deployments renew via challenge-response. */
  accessTokenTtlDefault: 300,
  accessTokenTtlMax: 900,
  /** A token-request challenge (nonce) is single-use and expires quickly. */
  challengeTtl: 60,
  /** Max clock skew tolerated on `iat` of signed requests / DPoP proofs. */
  clockSkew: 60,
  /** Service assertions (gateway / admin backend → license server). */
  serviceAssertionMaxTtl: 120,
} as const

/** Status payload the license server returns to the gateway. */
export interface LicenseStatusView {
  licenseId: string
  deploymentId: string
  licenseStatus: LicenseStatus
  deploymentStatus: DeploymentStatus
  scopes: LicenseScope[]
  quota: { requestsPerMinute: number; requestsPerDay: number }
  expiresAt: string | null
  checkedAt: string
}
