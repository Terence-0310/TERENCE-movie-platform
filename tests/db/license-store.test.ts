// PgLicenseStore on a real PostgreSQL: the guarantees that an in-memory store
// cannot prove — conditional transitions under concurrency, single-use
// challenges, DB-level constraints and the append-only audit trail.
// Runs in its own schema (license_test_<random>) of TEST_DATABASE_URL and drops it afterwards.

import { randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '@/services/license-server/src/migrate'
import { PgLicenseStore } from '@/services/license-server/src/pg-store'
import { LicenseService } from '@/services/license-server/src/service'
import { SigningKeys } from '@/services/license-server/src/signing-keys'
import { generateEd25519KeyPair, jwkThumbprint } from '@/services/shared/keys'
import { signDeploymentRequest } from '@/services/shared/jws'
import { JWT_TYPES } from '@/services/shared/protocol'
import type { License, Deployment } from '@/services/license-server/src/types'

const schema = `license_test_${randomBytes(4).toString('hex')}`
let pool: Pool
let store: PgLicenseStore
let service: LicenseService
const ISSUER = 'https://license.db.test'
const ADMIN = { id: 'admin-1', email: 'a@test', role: 'SUPER_ADMIN', amr: ['pwd', 'otp'] }

const hex = () => randomBytes(16).toString('hex')

async function seedPending() {
  const { privateJwk, publicJwk } = await generateEd25519KeyPair()
  const now = new Date()
  const license: License = {
    id: `lic_${hex()}`, name: 'db test', ownerEmail: 'o@test', status: 'PENDING', scopes: ['rtc:token'],
    quotaPerMinute: 60, quotaPerDay: 1000, expiresAt: null, notes: null, statusReason: null,
    createdAt: now, updatedAt: now, approvedAt: null, approvedBy: null, suspendedAt: null, revokedAt: null,
  }
  const deployment: Deployment = {
    id: `dep_${hex()}`, licenseId: license.id, name: 'db test', domain: null, environment: 'development',
    publicJwk, jkt: await jwkThumbprint(publicJwk), status: 'PENDING', createdAt: now,
    activatedAt: null, lastSeenAt: null, revokedAt: null, revokeReason: null,
  }
  await store.createActivation(license, deployment)
  return { license, deployment, privateJwk }
}

beforeAll(async () => {
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  await admin.query(`CREATE SCHEMA ${schema}`)
  await admin.end()
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${schema}`, max: 10 })
  expect(await migrate(pool)).toEqual(['001_init.sql'])
  expect(await migrate(pool)).toEqual([]) // idempotent
  store = new PgLicenseStore(pool)
  service = new LicenseService(store, await SigningKeys.ephemeral(), {
    issuer: ISSUER, gatewayAudience: 'terence-gateway', accessTokenTtlSec: 300, defaultLicenseDays: 30,
  })
})

afterAll(async () => {
  await pool?.end()
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  await admin.end()
})

describe('PgLicenseStore', () => {
  it('one public key can be registered only once (UNIQUE jkt)', async () => {
    const { deployment } = await seedPending()
    const now = new Date()
    const dup: License = { ...(await store.getLicense(deployment.licenseId))!, id: `lic_${hex()}`, createdAt: now, updatedAt: now }
    await expect(store.createActivation(dup, { ...deployment, id: `dep_${hex()}`, licenseId: dup.id })).rejects.toThrow(/already registered/)
    // The failed activation rolled back completely: the license row does not exist.
    expect(await store.getLicense(dup.id)).toBeNull()
  })

  it('the database refuses a deployment row carrying a private key', async () => {
    const { privateJwk } = await generateEd25519KeyPair()
    await expect(
      pool.query(
        `INSERT INTO deployments (id, license_id, name, environment, public_jwk, jkt, status) VALUES ($1, $2, 'x', 'demo', $3, $4, 'PENDING')`,
        [`dep_${hex()}`, (await seedPending()).license.id, privateJwk, hex()],
      ),
    ).rejects.toThrow(/deployments_public_only/)
  })

  it('concurrent approve vs revoke: exactly one wins, the state stays legal', async () => {
    for (let round = 0; round < 10; round++) {
      const { license } = await seedPending()
      const results = await Promise.allSettled([
        service.approve(ADMIN, '127.0.0.1', license.id, {}),
        service.reject(ADMIN, '127.0.0.1', license.id, { reason: 'race test' }),
        service.approve(ADMIN, '127.0.0.1', license.id, {}),
      ])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const final = await store.getLicense(license.id)
      expect(['ACTIVE', 'REVOKED']).toContain(final!.status)
    }
  })

  it('a challenge nonce is consumed exactly once under 10 concurrent token requests', async () => {
    const { license, deployment, privateJwk } = await seedPending()
    await service.approve(ADMIN, '127.0.0.1', license.id, {})
    const { nonce } = await service.issueChallenge(deployment.id)
    const assertions = await Promise.all(
      Array.from({ length: 10 }, () =>
        signDeploymentRequest({ privateJwk, typ: JWT_TYPES.tokenRequest, kid: deployment.id, payload: { iss: deployment.id, aud: ISSUER, nonce } }),
      ),
    )
    const results = await Promise.allSettled(assertions.map((a) => service.issueToken(a, '127.0.0.1')))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it('service-assertion jti replay guard is atomic', async () => {
    const jti = `svc:test:${hex()}`
    const exp = new Date(Date.now() + 60_000)
    const results = await Promise.all(Array.from({ length: 8 }, () => store.rememberJti(jti, exp)))
    expect(results.filter(Boolean)).toHaveLength(1)
  })

  it('the audit log is append-only at the database level', async () => {
    await store.appendAudit({ actorType: 'SYSTEM', actorId: null, action: 'TEST', licenseId: null, deploymentId: null, result: 'SUCCESS', reason: null, ip: null, metadata: {} })
    await expect(pool.query(`UPDATE audit_log SET action = 'TAMPERED'`)).rejects.toThrow(/append-only/)
    await expect(pool.query(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/)
    await expect(pool.query(`TRUNCATE audit_log`)).rejects.toThrow(/append-only/)
  })

  it('search, filters and overview counts work in SQL', async () => {
    const { license } = await seedPending()
    const found = await store.listLicenses({ q: license.id.slice(4, 14), limit: 10, offset: 0 })
    expect(found.items.map((l) => l.id)).toContain(license.id)
    // LIKE wildcards in user input are literals, not patterns
    expect((await store.listLicenses({ q: '%', limit: 10, offset: 0 })).total).toBe(0)
    const ov = await store.overview(new Date())
    expect(ov.licenses.total).toBeGreaterThan(0)
    expect(ov.licenses.PENDING).toBeGreaterThan(0)
  })
})
