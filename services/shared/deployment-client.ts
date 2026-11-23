// ============================================
// DeploymentClient — what a licensed TERENCE deployment runs
// ============================================
//   1. discover the license server (issuer = audience of signed requests)
//   2. POST /v1/token/challenge → nonce
//   3. sign {iss: deploymentId, aud: issuer, nonce} with the deployment key
//   4. POST /v1/token → short-lived access token bound to that key (cnf.jkt)
//   5. call the gateway with  Authorization: DPoP <token>  +  a fresh DPoP proof
// The token is renewed automatically ~60 s before it expires.

import { createDpopProof, signDeploymentRequest } from './jws'
import type { PrivateEd25519Jwk } from './keys'
import { DEPLOYMENT_ENVIRONMENTS, JWT_TYPES, type DeploymentEnvironment } from './protocol'

export class LicenseClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'LicenseClientError'
  }
}

type FetchFn = typeof fetch

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    return { error: 'invalid_response', message: text.slice(0, 200) }
  }
}

async function postJson(fetchFn: FetchFn, url: string, body: unknown) {
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  })
  const json = await readJson(res)
  if (!res.ok) {
    throw new LicenseClientError(res.status, String(json.error ?? 'error'), String(json.message ?? res.statusText))
  }
  return json
}

const issuerCache = new Map<string, Promise<string>>()

/** The license server's `issuer` (may differ from the URL we reach it at). */
export function discoverIssuer(licenseServerUrl: string, fetchFn: FetchFn = fetch): Promise<string> {
  const base = licenseServerUrl.replace(/\/+$/, '')
  let p = issuerCache.get(base)
  if (!p) {
    p = fetchFn(`${base}/.well-known/terence-license`, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new LicenseClientError(res.status, 'discovery_failed', 'License server metadata unavailable')
        const issuer = (await res.json()).issuer
        if (typeof issuer !== 'string') throw new LicenseClientError(502, 'discovery_failed', 'No issuer in metadata')
        return issuer
      })
      .catch((err) => {
        issuerCache.delete(base)
        throw err
      })
    issuerCache.set(base, p)
  }
  return p
}

export interface ActivationInput {
  licenseServerUrl: string
  privateJwk: PrivateEd25519Jwk
  name: string
  contactEmail: string
  environment: DeploymentEnvironment
  domain?: string
  requestedScopes?: string[]
  fetch?: FetchFn
}

/** Register this deployment's public key and ask the owner for a license. */
export async function requestActivation(input: ActivationInput) {
  if (!DEPLOYMENT_ENVIRONMENTS.includes(input.environment)) throw new Error('Invalid environment')
  const fetchFn = input.fetch ?? fetch
  const base = input.licenseServerUrl.replace(/\/+$/, '')
  const issuer = await discoverIssuer(base, fetchFn)
  const request = await signDeploymentRequest({
    privateJwk: input.privateJwk,
    typ: JWT_TYPES.activationRequest,
    embedJwk: true,
    payload: {
      aud: issuer,
      name: input.name,
      contactEmail: input.contactEmail,
      environment: input.environment,
      ...(input.domain ? { domain: input.domain } : {}),
      requestedScopes: input.requestedScopes ?? [],
    },
  })
  return (await postJson(fetchFn, `${base}/v1/activations`, { request })) as {
    licenseId: string
    deploymentId: string
    status: string
    jkt: string
  }
}

export interface DeploymentClientOptions {
  deploymentId: string
  privateJwk: PrivateEd25519Jwk
  licenseServerUrl: string
  gatewayUrl?: string
  /** Space-separated subset of the license scopes; default = all granted scopes. */
  scope?: string
  fetch?: FetchFn
  now?: () => number
}

export class DeploymentClient {
  private token: { value: string; expiresAt: number; scope: string } | null = null
  private pending: Promise<string> | null = null
  private readonly base: string

  constructor(private readonly opts: DeploymentClientOptions) {
    this.base = opts.licenseServerUrl.replace(/\/+$/, '')
  }

  get deploymentId() {
    return this.opts.deploymentId
  }

  private get fetchFn() {
    return this.opts.fetch ?? fetch
  }

  private get now() {
    return (this.opts.now ?? Date.now)()
  }

  /** A valid access token, renewed through challenge-response when close to expiry. */
  async getAccessToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt - this.now > 60_000) return this.token.value
    if (!this.pending) {
      this.pending = this.fetchToken().finally(() => {
        this.pending = null
      })
    }
    return this.pending
  }

  private async fetchToken(): Promise<string> {
    const issuer = await discoverIssuer(this.base, this.fetchFn)
    const { nonce } = await postJson(this.fetchFn, `${this.base}/v1/token/challenge`, {
      deploymentId: this.opts.deploymentId,
    })
    const assertion = await signDeploymentRequest({
      privateJwk: this.opts.privateJwk,
      typ: JWT_TYPES.tokenRequest,
      kid: this.opts.deploymentId,
      payload: {
        iss: this.opts.deploymentId,
        aud: issuer,
        nonce,
        ...(this.opts.scope ? { scope: this.opts.scope } : {}),
      },
    })
    const res = await postJson(this.fetchFn, `${this.base}/v1/token`, { assertion })
    const value = String(res.access_token)
    const expiresIn = Number(res.expires_in) || 60
    this.token = { value, expiresAt: this.now + expiresIn * 1000, scope: String(res.scope ?? '') }
    return value
  }

  /** Own license/deployment status, signed with the deployment key. */
  async status() {
    const issuer = await discoverIssuer(this.base, this.fetchFn)
    const assertion = await signDeploymentRequest({
      privateJwk: this.opts.privateJwk,
      typ: JWT_TYPES.statusRequest,
      kid: this.opts.deploymentId,
      payload: { iss: this.opts.deploymentId, aud: issuer },
    })
    return postJson(this.fetchFn, `${this.base}/v1/activations/status`, { assertion })
  }

  /** Call a gateway capability with a fresh DPoP proof. Retries once after renewing an expired token. */
  async gateway<T = unknown>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; query?: Record<string, string | number | undefined> } = {},
  ): Promise<T> {
    if (!this.opts.gatewayUrl) throw new Error('gatewayUrl is not configured')
    const url = new URL(`${this.opts.gatewayUrl.replace(/\/+$/, '')}${path}`)
    for (const [k, v] of Object.entries(options.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v))
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const accessToken = await this.getAccessToken(attempt > 0)
      const proof = await createDpopProof({ privateJwk: this.opts.privateJwk, htm: method, htu: url.toString(), accessToken })
      const res = await this.fetchFn(url, {
        method,
        headers: {
          Authorization: `DPoP ${accessToken}`,
          DPoP: proof,
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      })
      const json = await readJson(res)
      if (res.ok) return json as T
      if (res.status === 401 && json.error === 'token_expired' && attempt === 0) continue
      throw new LicenseClientError(res.status, String(json.error ?? 'error'), String(json.message ?? res.statusText))
    }
    throw new LicenseClientError(401, 'token_expired', 'Access token could not be renewed')
  }
}
