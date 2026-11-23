// ============================================
// LicenseStore — persistence port of the license server
// ============================================
// Business rules (state machine, token issuance) live in service.ts; the store
// only persists. Every state change goes through a CONDITIONAL transition
// ("UPDATE ... WHERE status IN (...)"), so two admins clicking at once, or an
// approval racing a revocation, can never produce an illegal state.
//
// Implementations: PgLicenseStore (production), MemoryLicenseStore (tests, demo).

import type { DeploymentStatus, LicenseStatus } from '../../shared/protocol'
import type {
  AuditEntry,
  AuditResult,
  Deployment,
  License,
  NewAuditEntry,
  Overview,
  Page,
} from './types'

export class ConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConflictError'
  }
}

export type LicensePatch = Partial<
  Pick<
    License,
    | 'status'
    | 'scopes'
    | 'quotaPerMinute'
    | 'quotaPerDay'
    | 'expiresAt'
    | 'notes'
    | 'statusReason'
    | 'approvedAt'
    | 'approvedBy'
    | 'suspendedAt'
    | 'revokedAt'
  >
>

export type DeploymentPatch = Partial<
  Pick<Deployment, 'status' | 'activatedAt' | 'revokedAt' | 'revokeReason'>
>

export interface ListLicensesQuery {
  status?: LicenseStatus
  /** Matches id, name or owner e-mail (case-insensitive substring). */
  q?: string
  limit: number
  offset: number
}

export interface ListDeploymentsQuery {
  licenseId?: string
  status?: DeploymentStatus
  q?: string
  limit: number
  offset: number
}

export interface ListAuditQuery {
  licenseId?: string
  deploymentId?: string
  result?: AuditResult
  limit: number
  offset: number
}

export interface LicenseStore {
  /** Atomically create a PENDING license with its first deployment. Throws ConflictError on a duplicate key. */
  createActivation(license: License, deployment: Deployment): Promise<void>
  createLicense(license: License): Promise<void>
  getLicense(id: string): Promise<License | null>
  listLicenses(query: ListLicensesQuery): Promise<Page<License>>
  /** Apply `patch` only if the license is currently in one of `from`. Returns the updated row or null. */
  transitionLicense(id: string, from: readonly LicenseStatus[], patch: LicensePatch): Promise<License | null>

  getDeployment(id: string): Promise<Deployment | null>
  listDeployments(query: ListDeploymentsQuery): Promise<Page<Deployment>>
  transitionDeployment(
    id: string,
    from: readonly DeploymentStatus[],
    patch: DeploymentPatch,
  ): Promise<Deployment | null>
  /** Activate every PENDING deployment of a license (on approval). */
  activatePendingDeployments(licenseId: string, at: Date): Promise<number>
  touchDeployment(id: string, at: Date): Promise<void>

  createChallenge(nonce: string, deploymentId: string, expiresAt: Date): Promise<void>
  /** Single-use: true exactly once for a live, matching challenge. */
  consumeChallenge(nonce: string, deploymentId: string, now: Date): Promise<boolean>

  /** Replay guard for service assertions shared by every license-server instance. */
  rememberJti(jti: string, expiresAt: Date): Promise<boolean>

  appendAudit(entry: NewAuditEntry): Promise<void>
  listAudit(query: ListAuditQuery): Promise<Page<AuditEntry>>
  overview(now: Date): Promise<Overview>

  /** Delete expired challenges and jti records. */
  purgeExpired(now: Date): Promise<void>
  ping(): Promise<void>
  close(): Promise<void>
}
