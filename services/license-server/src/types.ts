import type {
  DeploymentEnvironment,
  DeploymentStatus,
  LicenseScope,
  LicenseStatus,
} from '../../shared/protocol'
import type { PublicEd25519Jwk } from '../../shared/keys'

export interface License {
  id: string
  name: string
  ownerEmail: string
  status: LicenseStatus
  scopes: LicenseScope[]
  quotaPerMinute: number
  quotaPerDay: number
  expiresAt: Date | null
  notes: string | null
  /** Why the license is in its current state (rejection / suspension / revocation reason). */
  statusReason: string | null
  createdAt: Date
  updatedAt: Date
  approvedAt: Date | null
  approvedBy: string | null
  suspendedAt: Date | null
  revokedAt: Date | null
}

export interface Deployment {
  id: string
  licenseId: string
  name: string
  domain: string | null
  environment: DeploymentEnvironment
  publicJwk: PublicEd25519Jwk
  /** RFC 7638 thumbprint of publicJwk — unique: one key, one deployment. */
  jkt: string
  status: DeploymentStatus
  createdAt: Date
  activatedAt: Date | null
  lastSeenAt: Date | null
  revokedAt: Date | null
  revokeReason: string | null
}

export type ActorType = 'ADMIN' | 'DEPLOYMENT' | 'GATEWAY' | 'SYSTEM' | 'ANONYMOUS'
export type AuditResult = 'SUCCESS' | 'DENIED' | 'ERROR'
export type AuditMetadata = Record<string, string | number | boolean | null>

export interface AuditEntry {
  id: string
  at: Date
  actorType: ActorType
  actorId: string | null
  action: string
  licenseId: string | null
  deploymentId: string | null
  result: AuditResult
  reason: string | null
  ip: string | null
  metadata: AuditMetadata
}

export type NewAuditEntry = Omit<AuditEntry, 'id' | 'at'> & { at?: Date }

export interface Page<T> {
  items: T[]
  total: number
}

export interface Overview {
  licenses: Record<LicenseStatus, number> & { total: number }
  deployments: { total: number; active: number; seenLast24h: number }
  securityEvents24h: number
}
