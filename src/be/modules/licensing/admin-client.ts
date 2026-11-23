// ============================================
// Dashboard → license server (admin API) bridge
// ============================================
// The dashboard never talks to the license server from the browser. These
// server-side calls are signed as the trusted service "terence-admin" with a
// per-request assertion bound to method + path + body, and carry the acting
// admin (id, email, role, amr). No static API key is involved.
//
// Env: TERENCE_LICENSE_ADMIN_KEY  private Ed25519 JWK of the admin service (secret)
//      TERENCE_LICENSE_ADMIN_URL  license server URL (default TERENCE_LICENSE_SERVER_URL)
//      TERENCE_LICENSE_ADMIN_SERVICE_ID  default "terence-admin"

import { discoverIssuer } from '@/services/shared/deployment-client'
import { createServiceAssertion, type ServiceActor } from '@/services/shared/jws'
import { parsePrivateJwk } from '@/services/shared/keys'

function adminConfig() {
  const url = (process.env.TERENCE_LICENSE_ADMIN_URL || process.env.TERENCE_LICENSE_SERVER_URL || '').replace(/\/+$/, '')
  const key = process.env.TERENCE_LICENSE_ADMIN_KEY
  if (!url || !key) return null
  return { url, key, serviceId: process.env.TERENCE_LICENSE_ADMIN_SERVICE_ID || 'terence-admin' }
}

export function isLicenseAdminConfigured(): boolean {
  return adminConfig() !== null
}

export async function licenseAdminFetch(
  method: 'GET' | 'POST' | 'PATCH',
  pathAndQuery: string,
  body: string,
  actor: ServiceActor,
): Promise<{ status: number; body: unknown }> {
  const cfg = adminConfig()
  if (!cfg) return { status: 503, body: { error: 'license_admin_not_configured', message: 'License server is not configured for this dashboard' } }

  let issuer: string
  try {
    issuer = await discoverIssuer(cfg.url)
  } catch {
    return { status: 503, body: { error: 'license_server_unavailable', message: 'License server is unreachable' } }
  }
  const assertion = await createServiceAssertion({
    serviceId: cfg.serviceId,
    privateJwk: parsePrivateJwk(cfg.key),
    audience: issuer,
    method,
    path: pathAndQuery,
    body,
    actor,
  })
  try {
    const res = await fetch(`${cfg.url}${pathAndQuery}`, {
      method,
      headers: {
        Authorization: `TerenceService ${assertion}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body || undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    const text = await res.text()
    let json: unknown = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { error: 'invalid_response' }
    }
    return { status: res.status, body: json }
  } catch {
    return { status: 503, body: { error: 'license_server_unavailable', message: 'License server is unreachable' } }
  }
}
