// Client-side types + fetch helper for /dashboard/licenses.
// Everything goes through /api/admin/licenses/* (RBAC + MFA + signed bridge).

export type LicenseStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED'
export type DeploymentStatus = 'PENDING' | 'ACTIVE' | 'REVOKED'

export interface License {
  id: string
  name: string
  ownerEmail: string
  status: LicenseStatus
  scopes: string[]
  quotaPerMinute: number
  quotaPerDay: number
  expiresAt: string | null
  notes: string | null
  statusReason: string | null
  createdAt: string
  approvedAt: string | null
  revokedAt: string | null
}

export interface Deployment {
  id: string
  licenseId: string
  name: string
  domain: string | null
  environment: string
  status: DeploymentStatus
  fingerprint: string
  createdAt: string
  activatedAt: string | null
  lastSeenAt: string | null
  revokedAt: string | null
  revokeReason: string | null
}

export interface AuditEntry {
  id: string
  at: string
  actorType: string
  actorId: string | null
  action: string
  licenseId: string | null
  deploymentId: string | null
  result: 'SUCCESS' | 'DENIED' | 'ERROR'
  reason: string | null
  ip: string | null
  metadata: Record<string, string | number | boolean | null>
}

export interface Overview {
  licenses: Record<LicenseStatus, number> & { total: number }
  deployments: { total: number; active: number; seenLast24h: number }
  securityEvents24h: number
  scopes: { id: string; description: string }[]
}

export interface Page<T> {
  items: T[]
  total: number
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/admin/licenses/${path}`, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, json.error ?? 'error', json.message ?? `Lỗi ${res.status}`)
  return json as T
}

export const STATUS_STYLE: Record<string, string> = {
  PENDING: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  ACTIVE: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  SUSPENDED: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  REVOKED: 'bg-red-500/15 text-red-400 border-red-500/30',
  EXPIRED: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30',
}

export const STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  ACTIVE: 'Hoạt động',
  SUSPENDED: 'Tạm dừng',
  REVOKED: 'Thu hồi',
  EXPIRED: 'Hết hạn',
}

export const fmtDate = (v: string | null) =>
  v ? new Date(v).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—'
