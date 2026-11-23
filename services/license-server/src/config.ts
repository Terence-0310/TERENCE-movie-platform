// License-server configuration from environment variables.
// Fails fast on anything unsafe for production (memory store, ephemeral keys,
// missing trusted services) instead of silently degrading.

import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parsePublicJwk, type PublicEd25519Jwk } from '../../shared/keys'
import { GATEWAY_AUDIENCE, LIMITS } from '../../shared/protocol'

export const SERVICE_ROLES = ['status:read', 'events:write', 'admin'] as const
export type ServiceRole = (typeof SERVICE_ROLES)[number]

export interface TrustedService {
  id: string
  publicJwk: PublicEd25519Jwk
  roles: ServiceRole[]
}

export interface LicenseServerConfig {
  production: boolean
  port: number
  host: string
  /** `iss` of every token and the `aud` deployments/services sign for. */
  issuer: string
  gatewayAudience: string
  accessTokenTtlSec: number
  store: 'postgres' | 'memory'
  databaseUrl?: string
  signingKeys?: string
  trustedServices: TrustedService[]
  trustProxy: boolean
  /** Admin actions require the admin's assertion to carry amr: ['otp']. */
  requireAdminMfa: boolean
  /** Default lifetime (days) of a license approved without an explicit expiry. */
  defaultLicenseDays: number
}

const trustedServiceSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
  jwk: z.unknown(),
  roles: z.array(z.enum(SERVICE_ROLES)).min(1),
})

export function parseTrustedServices(raw: string | undefined): TrustedService[] {
  if (!raw?.trim()) return []
  const text = raw.trim()
  const json = JSON.parse(text.startsWith('[') ? text : Buffer.from(text, 'base64url').toString('utf8'))
  const list = z.array(trustedServiceSchema).parse(json)
  const ids = new Set<string>()
  return list.map((s) => {
    if (ids.has(s.id)) throw new Error(`Duplicate trusted service id: ${s.id}`)
    ids.add(s.id)
    return { id: s.id, publicJwk: parsePublicJwk(s.jwk), roles: s.roles }
  })
}

function readMaybeFile(value: string | undefined, file: string | undefined) {
  if (file) return readFileSync(file, 'utf8')
  return value
}

export function loadConfig(env: Record<string, string | undefined> = process.env): LicenseServerConfig {
  const production = env.NODE_ENV === 'production'
  const store = (env.LICENSE_STORE ?? 'postgres') as 'postgres' | 'memory'
  if (store !== 'postgres' && store !== 'memory') throw new Error('LICENSE_STORE must be postgres or memory')

  const issuer = env.LICENSE_ISSUER?.replace(/\/+$/, '')
  if (!issuer) throw new Error('LICENSE_ISSUER is required (public URL of this server)')
  if (production && !issuer.startsWith('https://')) throw new Error('LICENSE_ISSUER must be https in production')

  const signingKeys = readMaybeFile(env.LICENSE_SIGNING_KEYS, env.LICENSE_SIGNING_KEYS_FILE)
  const trustedServices = parseTrustedServices(
    readMaybeFile(env.LICENSE_TRUSTED_SERVICES, env.LICENSE_TRUSTED_SERVICES_FILE),
  )

  if (production) {
    if (store === 'memory') throw new Error('LICENSE_STORE=memory is not allowed in production')
    if (!signingKeys) throw new Error('LICENSE_SIGNING_KEYS is required in production')
    if (!trustedServices.some((s) => s.roles.includes('status:read'))) {
      throw new Error('LICENSE_TRUSTED_SERVICES must include the gateway (status:read) in production')
    }
  }
  if (store === 'postgres' && !env.LICENSE_DATABASE_URL) {
    throw new Error('LICENSE_DATABASE_URL is required when LICENSE_STORE=postgres')
  }

  const ttl = Number(env.LICENSE_ACCESS_TOKEN_TTL ?? LIMITS.accessTokenTtlDefault)
  if (!Number.isInteger(ttl) || ttl < 30 || ttl > LIMITS.accessTokenTtlMax) {
    throw new Error(`LICENSE_ACCESS_TOKEN_TTL must be 30..${LIMITS.accessTokenTtlMax} seconds`)
  }

  return {
    production,
    port: Number(env.LICENSE_PORT ?? 4100),
    host: env.LICENSE_HOST ?? '0.0.0.0',
    issuer,
    gatewayAudience: env.LICENSE_GATEWAY_AUDIENCE ?? GATEWAY_AUDIENCE,
    accessTokenTtlSec: ttl,
    store,
    databaseUrl: env.LICENSE_DATABASE_URL,
    signingKeys,
    trustedServices,
    trustProxy: env.TRUST_PROXY === 'true',
    // MFA can only be turned off outside production (local demo without the dashboard).
    requireAdminMfa: production ? true : env.LICENSE_REQUIRE_ADMIN_MFA !== 'false',
    defaultLicenseDays: Number(env.LICENSE_DEFAULT_DAYS ?? 90),
  }
}
