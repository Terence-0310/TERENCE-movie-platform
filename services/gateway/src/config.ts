// Protected-gateway configuration. The gateway is the ONLY component that
// holds the owner's provider credentials (LiveKit API secret, TMDB key);
// licensed deployments get capabilities through it, never the secrets.

import { readFileSync } from 'node:fs'
import { parsePrivateJwk, type PrivateEd25519Jwk } from '../../shared/keys'
import { GATEWAY_AUDIENCE } from '../../shared/protocol'

export interface GatewayConfig {
  production: boolean
  port: number
  host: string
  /** Public base URLs the gateway is reached at (DPoP `htu` must use one). */
  publicUrls: string[]
  audience: string
  licenseIssuer: string
  /** Where to fetch the license server's JWKS and status (may be an internal URL). */
  licenseInternalUrl: string
  jwksUrl: string
  serviceId: string
  serviceKey: PrivateEd25519Jwk
  statusCacheTtlMs: number
  /** How long a cached status may be used while the license server is unreachable. */
  statusMaxStaleMs: number
  upstreamMode: 'live' | 'mock'
  livekit: { apiKey?: string; apiSecret?: string; httpUrl?: string }
  tmdb: { apiKey?: string; readAccessToken?: string; baseUrl: string }
  trustProxy: boolean
}

const trimSlash = (s: string) => s.replace(/\/+$/, '')

export function loadGatewayConfig(env: Record<string, string | undefined> = process.env): GatewayConfig {
  const production = env.NODE_ENV === 'production'
  const publicUrls = (env.GATEWAY_PUBLIC_URLS ?? env.GATEWAY_PUBLIC_URL ?? '')
    .split(',')
    .map((s) => trimSlash(s.trim()))
    .filter(Boolean)
  if (publicUrls.length === 0) throw new Error('GATEWAY_PUBLIC_URL is required (used to verify DPoP htu)')
  for (const u of publicUrls) new URL(u) // throws on malformed

  const licenseIssuer = env.LICENSE_ISSUER && trimSlash(env.LICENSE_ISSUER)
  if (!licenseIssuer) throw new Error('LICENSE_ISSUER is required')
  const licenseInternalUrl = trimSlash(env.LICENSE_INTERNAL_URL || licenseIssuer)

  const keyRaw = env.GATEWAY_SERVICE_KEY_FILE ? readFileSync(env.GATEWAY_SERVICE_KEY_FILE, 'utf8') : env.GATEWAY_SERVICE_KEY
  if (!keyRaw) throw new Error('GATEWAY_SERVICE_KEY is required (private JWK registered as a trusted service)')

  const upstreamMode = (env.GATEWAY_UPSTREAM_MODE ?? 'live') as 'live' | 'mock'
  if (upstreamMode !== 'live' && upstreamMode !== 'mock') throw new Error('GATEWAY_UPSTREAM_MODE must be live or mock')
  if (production && upstreamMode === 'mock') throw new Error('GATEWAY_UPSTREAM_MODE=mock is not allowed in production')

  const statusCacheTtlMs = Number(env.GATEWAY_STATUS_CACHE_TTL_SEC ?? 30) * 1000
  const statusMaxStaleMs = Number(env.GATEWAY_STATUS_MAX_STALE_SEC ?? 120) * 1000
  if (!(statusCacheTtlMs >= 1000 && statusCacheTtlMs <= 300_000)) throw new Error('GATEWAY_STATUS_CACHE_TTL_SEC must be 1..300')
  if (!(statusMaxStaleMs >= statusCacheTtlMs && statusMaxStaleMs <= 900_000)) {
    throw new Error('GATEWAY_STATUS_MAX_STALE_SEC must be >= the cache TTL and <= 900')
  }

  return {
    production,
    port: Number(env.GATEWAY_PORT ?? 4200),
    host: env.GATEWAY_HOST ?? '0.0.0.0',
    publicUrls,
    audience: env.GATEWAY_AUDIENCE ?? GATEWAY_AUDIENCE,
    licenseIssuer,
    licenseInternalUrl,
    jwksUrl: env.LICENSE_JWKS_URL || `${licenseInternalUrl}/.well-known/jwks.json`,
    serviceId: env.GATEWAY_SERVICE_ID ?? 'gateway',
    serviceKey: parsePrivateJwk(keyRaw),
    statusCacheTtlMs,
    statusMaxStaleMs,
    upstreamMode,
    livekit: {
      apiKey: env.LIVEKIT_API_KEY,
      apiSecret: env.LIVEKIT_API_SECRET,
      httpUrl: env.LIVEKIT_HTTP_URL || env.LIVEKIT_URL?.replace(/^ws/, 'http'),
    },
    tmdb: {
      apiKey: env.TMDB_API_KEY,
      readAccessToken: env.TMDB_READ_ACCESS_TOKEN,
      baseUrl: trimSlash(env.TMDB_BASE_URL || 'https://api.themoviedb.org/3'),
    },
    trustProxy: env.TRUST_PROXY === 'true',
  }
}
