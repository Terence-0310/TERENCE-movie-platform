// PostgreSQL implementation of LicenseStore (production).
// All queries are parameterised; dynamic column lists are built only from the
// fixed COLUMN maps below, never from request input.

import { Pool, type PoolClient, type PoolConfig } from 'pg'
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

const LICENSE_COLUMNS: Record<keyof LicensePatch, string> = {
  status: 'status',
  scopes: 'scopes',
  quotaPerMinute: 'quota_per_minute',
  quotaPerDay: 'quota_per_day',
  expiresAt: 'expires_at',
  notes: 'notes',
  statusReason: 'status_reason',
  approvedAt: 'approved_at',
  approvedBy: 'approved_by',
  suspendedAt: 'suspended_at',
  revokedAt: 'revoked_at',
}

const DEPLOYMENT_COLUMNS: Record<keyof DeploymentPatch, string> = {
  status: 'status',
  activatedAt: 'activated_at',
  revokedAt: 'revoked_at',
  revokeReason: 'revoke_reason',
}

type Row = Record<string, unknown>
const d = (v: unknown) => (v == null ? null : new Date(v as string))

function toLicense(r: Row): License {
  return {
    id: r.id as string,
    name: r.name as string,
    ownerEmail: r.owner_email as string,
    status: r.status as LicenseStatus,
    scopes: (r.scopes as License['scopes']) ?? [],
    quotaPerMinute: r.quota_per_minute as number,
    quotaPerDay: r.quota_per_day as number,
    expiresAt: d(r.expires_at),
    notes: (r.notes as string) ?? null,
    statusReason: (r.status_reason as string) ?? null,
    createdAt: d(r.created_at)!,
    updatedAt: d(r.updated_at)!,
    approvedAt: d(r.approved_at),
    approvedBy: (r.approved_by as string) ?? null,
    suspendedAt: d(r.suspended_at),
    revokedAt: d(r.revoked_at),
  }
}

function toDeployment(r: Row): Deployment {
  return {
    id: r.id as string,
    licenseId: r.license_id as string,
    name: r.name as string,
    domain: (r.domain as string) ?? null,
    environment: r.environment as Deployment['environment'],
    publicJwk: r.public_jwk as Deployment['publicJwk'],
    jkt: r.jkt as string,
    status: r.status as DeploymentStatus,
    createdAt: d(r.created_at)!,
    activatedAt: d(r.activated_at),
    lastSeenAt: d(r.last_seen_at),
    revokedAt: d(r.revoked_at),
    revokeReason: (r.revoke_reason as string) ?? null,
  }
}

function toAudit(r: Row): AuditEntry {
  return {
    id: String(r.id),
    at: d(r.at)!,
    actorType: r.actor_type as AuditEntry['actorType'],
    actorId: (r.actor_id as string) ?? null,
    action: r.action as string,
    licenseId: (r.license_id as string) ?? null,
    deploymentId: (r.deployment_id as string) ?? null,
    result: r.result as AuditEntry['result'],
    reason: (r.reason as string) ?? null,
    ip: (r.ip as string) ?? null,
    metadata: (r.metadata as AuditEntry['metadata']) ?? {},
  }
}

function setClause<P extends object>(patch: P, columns: Record<keyof P, string>, startIndex: number) {
  const sets: string[] = []
  const values: unknown[] = []
  for (const [key, value] of Object.entries(patch)) {
    const col = columns[key as keyof P]
    if (!col || value === undefined) continue
    values.push(value)
    sets.push(`${col} = $${startIndex + values.length - 1}`)
  }
  return { sets, values }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`)

export class PgLicenseStore implements LicenseStore {
  readonly pool: Pool

  constructor(config: PoolConfig | Pool) {
    this.pool = config instanceof Pool ? config : new Pool({ max: 10, ...config })
  }

  private async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const out = await fn(client)
      await client.query('COMMIT')
      return out
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
  }

  private async insertLicense(c: Pool | PoolClient, l: License) {
    await c.query(
      `INSERT INTO licenses (id, name, owner_email, status, scopes, quota_per_minute, quota_per_day,
         expires_at, notes, status_reason, created_at, updated_at, approved_at, approved_by, suspended_at, revoked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        l.id, l.name, l.ownerEmail, l.status, l.scopes, l.quotaPerMinute, l.quotaPerDay,
        l.expiresAt, l.notes, l.statusReason, l.createdAt, l.updatedAt, l.approvedAt, l.approvedBy,
        l.suspendedAt, l.revokedAt,
      ],
    )
  }

  async createActivation(license: License, dep: Deployment) {
    try {
      await this.tx(async (c) => {
        await this.insertLicense(c, license)
        await c.query(
          `INSERT INTO deployments (id, license_id, name, domain, environment, public_jwk, jkt, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [dep.id, dep.licenseId, dep.name, dep.domain, dep.environment, dep.publicJwk, dep.jkt, dep.status, dep.createdAt],
        )
      })
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictError('This key is already registered')
      throw err
    }
  }

  async createLicense(license: License) {
    try {
      await this.insertLicense(this.pool, license)
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictError('Duplicate id')
      throw err
    }
  }

  async getLicense(id: string) {
    const { rows } = await this.pool.query('SELECT * FROM licenses WHERE id = $1', [id])
    return rows[0] ? toLicense(rows[0]) : null
  }

  async listLicenses(q: ListLicensesQuery): Promise<Page<License>> {
    const where: string[] = []
    const values: unknown[] = []
    if (q.status) {
      values.push(q.status)
      where.push(`status = $${values.length}`)
    }
    if (q.q) {
      values.push(`%${escapeLike(q.q)}%`)
      where.push(`(id ILIKE $${values.length} OR name ILIKE $${values.length} OR owner_email ILIKE $${values.length})`)
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number((await this.pool.query(`SELECT count(*) FROM licenses ${w}`, values)).rows[0].count)
    const { rows } = await this.pool.query(
      `SELECT * FROM licenses ${w} ORDER BY created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, q.limit, q.offset],
    )
    return { items: rows.map(toLicense), total }
  }

  async transitionLicense(id: string, from: readonly LicenseStatus[], patch: LicensePatch) {
    const { sets, values } = setClause(patch, LICENSE_COLUMNS, 3)
    const { rows } = await this.pool.query(
      `UPDATE licenses SET ${[...sets, 'updated_at = now()'].join(', ')}
       WHERE id = $1 AND status = ANY($2::text[]) RETURNING *`,
      [id, from, ...values],
    )
    return rows[0] ? toLicense(rows[0]) : null
  }

  async getDeployment(id: string) {
    const { rows } = await this.pool.query('SELECT * FROM deployments WHERE id = $1', [id])
    return rows[0] ? toDeployment(rows[0]) : null
  }

  async listDeployments(q: ListDeploymentsQuery): Promise<Page<Deployment>> {
    const where: string[] = []
    const values: unknown[] = []
    if (q.licenseId) {
      values.push(q.licenseId)
      where.push(`license_id = $${values.length}`)
    }
    if (q.status) {
      values.push(q.status)
      where.push(`status = $${values.length}`)
    }
    if (q.q) {
      values.push(`%${escapeLike(q.q)}%`)
      where.push(`(id ILIKE $${values.length} OR name ILIKE $${values.length} OR domain ILIKE $${values.length})`)
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number((await this.pool.query(`SELECT count(*) FROM deployments ${w}`, values)).rows[0].count)
    const { rows } = await this.pool.query(
      `SELECT * FROM deployments ${w} ORDER BY created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, q.limit, q.offset],
    )
    return { items: rows.map(toDeployment), total }
  }

  async transitionDeployment(id: string, from: readonly DeploymentStatus[], patch: DeploymentPatch) {
    const { sets, values } = setClause(patch, DEPLOYMENT_COLUMNS, 3)
    if (!sets.length) return this.getDeployment(id)
    const { rows } = await this.pool.query(
      `UPDATE deployments SET ${sets.join(', ')} WHERE id = $1 AND status = ANY($2::text[]) RETURNING *`,
      [id, from, ...values],
    )
    return rows[0] ? toDeployment(rows[0]) : null
  }

  async activatePendingDeployments(licenseId: string, at: Date) {
    const { rowCount } = await this.pool.query(
      `UPDATE deployments SET status = 'ACTIVE', activated_at = $2 WHERE license_id = $1 AND status = 'PENDING'`,
      [licenseId, at],
    )
    return rowCount ?? 0
  }

  async touchDeployment(id: string, at: Date) {
    await this.pool.query('UPDATE deployments SET last_seen_at = $2 WHERE id = $1', [id, at])
  }

  async createChallenge(nonce: string, deploymentId: string, expiresAt: Date) {
    await this.pool.query(
      'INSERT INTO token_challenges (nonce, deployment_id, expires_at) VALUES ($1, $2, $3)',
      [nonce, deploymentId, expiresAt],
    )
  }

  async consumeChallenge(nonce: string, deploymentId: string, now: Date) {
    // One UPDATE decides: concurrent token requests with the same nonce → exactly one wins.
    const { rowCount } = await this.pool.query(
      `UPDATE token_challenges SET consumed_at = $3
       WHERE nonce = $1 AND deployment_id = $2 AND consumed_at IS NULL AND expires_at > $3`,
      [nonce, deploymentId, now],
    )
    return rowCount === 1
  }

  async rememberJti(jti: string, expiresAt: Date) {
    const { rowCount } = await this.pool.query(
      `INSERT INTO used_jtis (jti, expires_at) VALUES ($1, $2)
       ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at WHERE used_jtis.expires_at <= now()`,
      [jti, expiresAt],
    )
    return rowCount === 1
  }

  async appendAudit(e: NewAuditEntry) {
    await this.pool.query(
      `INSERT INTO audit_log (at, actor_type, actor_id, action, license_id, deployment_id, result, reason, ip, metadata)
       VALUES (COALESCE($1, now()), $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [e.at ?? null, e.actorType, e.actorId, e.action, e.licenseId, e.deploymentId, e.result, e.reason, e.ip, e.metadata],
    )
  }

  async listAudit(q: ListAuditQuery): Promise<Page<AuditEntry>> {
    const where: string[] = []
    const values: unknown[] = []
    for (const [col, v] of [['license_id', q.licenseId], ['deployment_id', q.deploymentId], ['result', q.result]] as const) {
      if (!v) continue
      values.push(v)
      where.push(`${col} = $${values.length}`)
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number((await this.pool.query(`SELECT count(*) FROM audit_log ${w}`, values)).rows[0].count)
    const { rows } = await this.pool.query(
      `SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, q.limit, q.offset],
    )
    return { items: rows.map(toAudit), total }
  }

  async overview(now: Date): Promise<Overview> {
    const day = new Date(now.getTime() - 86_400_000)
    const [lic, dep, sec] = await Promise.all([
      this.pool.query<{ status: LicenseStatus; n: string }>('SELECT status, count(*) AS n FROM licenses GROUP BY status'),
      this.pool.query(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE status = 'ACTIVE') AS active,
                count(*) FILTER (WHERE last_seen_at >= $1) AS seen
         FROM deployments`,
        [day],
      ),
      this.pool.query(`SELECT count(*) AS n FROM audit_log WHERE result = 'DENIED' AND at >= $1`, [day]),
    ])
    const counts = Object.fromEntries(LICENSE_STATUSES.map((s) => [s, 0])) as Record<LicenseStatus, number>
    let total = 0
    for (const r of lic.rows) {
      counts[r.status] = Number(r.n)
      total += Number(r.n)
    }
    return {
      licenses: { ...counts, total },
      deployments: {
        total: Number(dep.rows[0].total),
        active: Number(dep.rows[0].active),
        seenLast24h: Number(dep.rows[0].seen),
      },
      securityEvents24h: Number(sec.rows[0].n),
    }
  }

  async purgeExpired(now: Date) {
    await this.pool.query('DELETE FROM token_challenges WHERE expires_at <= $1', [now])
    await this.pool.query('DELETE FROM used_jtis WHERE expires_at <= $1', [now])
  }

  async ping() {
    await this.pool.query('SELECT 1')
  }

  async close() {
    await this.pool.end()
  }
}
