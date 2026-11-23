// In-memory LicenseStore for unit tests and the local demo. Not for production:
// state is lost on restart. The license server refuses it when NODE_ENV=production.

import type { DeploymentStatus, LicenseStatus } from '../../shared/protocol'
import { LICENSE_STATUSES } from '../../shared/protocol'
import {
  ConflictError,
  type DeploymentPatch,
  type LicensePatch,
  type LicenseStore,
  type ListAuditQuery,
  type ListDeploymentsQuery,
  type ListLicensesQuery,
} from './store'
import type { AuditEntry, Deployment, License, NewAuditEntry, Overview, Page } from './types'

const clone = <T>(v: T): T => structuredClone(v)

export class MemoryLicenseStore implements LicenseStore {
  private licenses = new Map<string, License>()
  private deployments = new Map<string, Deployment>()
  private challenges = new Map<string, { deploymentId: string; expiresAt: Date; consumed: boolean }>()
  private jtis = new Map<string, Date>()
  private audit: AuditEntry[] = []
  private seq = 0

  async createActivation(license: License, deployment: Deployment) {
    if ([...this.deployments.values()].some((d) => d.jkt === deployment.jkt)) {
      throw new ConflictError('This key is already registered')
    }
    if (this.licenses.has(license.id) || this.deployments.has(deployment.id)) throw new ConflictError('Duplicate id')
    this.licenses.set(license.id, clone(license))
    this.deployments.set(deployment.id, clone(deployment))
  }

  async createLicense(license: License) {
    if (this.licenses.has(license.id)) throw new ConflictError('Duplicate id')
    this.licenses.set(license.id, clone(license))
  }

  async getLicense(id: string) {
    const l = this.licenses.get(id)
    return l ? clone(l) : null
  }

  async listLicenses(q: ListLicensesQuery): Promise<Page<License>> {
    const needle = q.q?.toLowerCase()
    const all = [...this.licenses.values()]
      .filter((l) => !q.status || l.status === q.status)
      .filter(
        (l) =>
          !needle ||
          l.id.toLowerCase().includes(needle) ||
          l.name.toLowerCase().includes(needle) ||
          l.ownerEmail.toLowerCase().includes(needle),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    return { items: all.slice(q.offset, q.offset + q.limit).map(clone), total: all.length }
  }

  async transitionLicense(id: string, from: readonly LicenseStatus[], patch: LicensePatch) {
    const l = this.licenses.get(id)
    if (!l || !from.includes(l.status)) return null
    Object.assign(l, patch, { updatedAt: new Date() })
    return clone(l)
  }

  async getDeployment(id: string) {
    const d = this.deployments.get(id)
    return d ? clone(d) : null
  }

  async listDeployments(q: ListDeploymentsQuery): Promise<Page<Deployment>> {
    const needle = q.q?.toLowerCase()
    const all = [...this.deployments.values()]
      .filter((d) => !q.licenseId || d.licenseId === q.licenseId)
      .filter((d) => !q.status || d.status === q.status)
      .filter(
        (d) =>
          !needle ||
          d.id.toLowerCase().includes(needle) ||
          d.name.toLowerCase().includes(needle) ||
          (d.domain ?? '').toLowerCase().includes(needle),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    return { items: all.slice(q.offset, q.offset + q.limit).map(clone), total: all.length }
  }

  async transitionDeployment(id: string, from: readonly DeploymentStatus[], patch: DeploymentPatch) {
    const d = this.deployments.get(id)
    if (!d || !from.includes(d.status)) return null
    Object.assign(d, patch)
    return clone(d)
  }

  async activatePendingDeployments(licenseId: string, at: Date) {
    let n = 0
    for (const d of this.deployments.values()) {
      if (d.licenseId === licenseId && d.status === 'PENDING') {
        d.status = 'ACTIVE'
        d.activatedAt = at
        n++
      }
    }
    return n
  }

  async touchDeployment(id: string, at: Date) {
    const d = this.deployments.get(id)
    if (d) d.lastSeenAt = at
  }

  async createChallenge(nonce: string, deploymentId: string, expiresAt: Date) {
    this.challenges.set(nonce, { deploymentId, expiresAt, consumed: false })
  }

  async consumeChallenge(nonce: string, deploymentId: string, now: Date) {
    const c = this.challenges.get(nonce)
    if (!c || c.consumed || c.deploymentId !== deploymentId || c.expiresAt <= now) return false
    c.consumed = true
    return true
  }

  async rememberJti(jti: string, expiresAt: Date) {
    const existing = this.jtis.get(jti)
    if (existing && existing > new Date()) return false
    this.jtis.set(jti, expiresAt)
    return true
  }

  async appendAudit(entry: NewAuditEntry) {
    this.audit.push({ ...clone(entry), id: String(++this.seq), at: entry.at ?? new Date() })
  }

  async listAudit(q: ListAuditQuery): Promise<Page<AuditEntry>> {
    const all = this.audit
      .filter((e) => !q.licenseId || e.licenseId === q.licenseId)
      .filter((e) => !q.deploymentId || e.deploymentId === q.deploymentId)
      .filter((e) => !q.result || e.result === q.result)
      .slice()
      .reverse()
    return { items: all.slice(q.offset, q.offset + q.limit).map(clone), total: all.length }
  }

  async overview(now: Date): Promise<Overview> {
    const counts = Object.fromEntries(LICENSE_STATUSES.map((s) => [s, 0])) as Record<LicenseStatus, number>
    for (const l of this.licenses.values()) counts[l.status]++
    const day = now.getTime() - 86_400_000
    const deps = [...this.deployments.values()]
    return {
      licenses: { ...counts, total: this.licenses.size },
      deployments: {
        total: deps.length,
        active: deps.filter((d) => d.status === 'ACTIVE').length,
        seenLast24h: deps.filter((d) => d.lastSeenAt && d.lastSeenAt.getTime() >= day).length,
      },
      securityEvents24h: this.audit.filter((e) => e.result === 'DENIED' && e.at.getTime() >= day).length,
    }
  }

  async purgeExpired(now: Date) {
    for (const [k, c] of this.challenges) if (c.expiresAt <= now) this.challenges.delete(k)
    for (const [k, exp] of this.jtis) if (exp <= now) this.jtis.delete(k)
  }

  async ping() {}
  async close() {}
}
