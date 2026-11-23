// ============================================
// License status client (gateway → license server), fail-closed
// ============================================
// Each license/deployment status is cached for `ttl` (default 30 s) — that is
// the longest a revocation can take to reach the gateway while the license
// server is healthy.
//
// License server unreachable:
//   cached status younger than `maxStale` (default 120 s) → used as-is
//   anything older, or never fetched                     → 503, request DENIED
// The gateway never falls back to "allow".

import { createServiceAssertion } from '../../shared/jws'
import type { PrivateEd25519Jwk } from '../../shared/keys'
import type { LicenseStatusView } from '../../shared/protocol'

export class StatusUnavailableError extends Error {
  constructor() {
    super('License status unavailable')
    this.name = 'StatusUnavailableError'
  }
}

export class StatusNotFoundError extends Error {
  constructor() {
    super('License or deployment not registered')
    this.name = 'StatusNotFoundError'
  }
}

export interface StatusSource {
  get(licenseId: string, deploymentId: string): Promise<LicenseStatusView>
}

interface Entry {
  view: LicenseStatusView
  fetchedAt: number
}

export class LicenseStatusClient implements StatusSource {
  private readonly cache = new Map<string, Entry>()
  private readonly inflight = new Map<string, Promise<LicenseStatusView>>()

  constructor(
    private readonly opts: {
      baseUrl: string
      issuer: string
      serviceId: string
      serviceKey: PrivateEd25519Jwk
      ttlMs: number
      maxStaleMs: number
      fetch?: typeof fetch
      now?: () => number
      onDegraded?: (info: { licenseId: string; ageMs: number }) => void
    },
  ) {}

  private get now() {
    return this.opts.now ?? Date.now
  }

  async get(licenseId: string, deploymentId: string): Promise<LicenseStatusView> {
    const key = `${licenseId}:${deploymentId}`
    const entry = this.cache.get(key)
    const age = entry ? this.now() - entry.fetchedAt : Infinity
    if (entry && age < this.opts.ttlMs) return entry.view

    let pending = this.inflight.get(key)
    if (!pending) {
      pending = this.fetchStatus(licenseId, deploymentId).finally(() => this.inflight.delete(key))
      this.inflight.set(key, pending)
    }
    try {
      const view = await pending
      this.cache.set(key, { view, fetchedAt: this.now() })
      return view
    } catch (err) {
      if (err instanceof StatusNotFoundError) {
        this.cache.delete(key)
        throw err
      }
      if (entry && age < this.opts.maxStaleMs) {
        this.opts.onDegraded?.({ licenseId, ageMs: age })
        return entry.view
      }
      throw new StatusUnavailableError()
    }
  }

  private async fetchStatus(licenseId: string, deploymentId: string): Promise<LicenseStatusView> {
    const path = `/internal/v1/licenses/${encodeURIComponent(licenseId)}/deployments/${encodeURIComponent(deploymentId)}/status`
    const assertion = await createServiceAssertion({
      serviceId: this.opts.serviceId,
      privateJwk: this.opts.serviceKey,
      audience: this.opts.issuer,
      method: 'GET',
      path,
    })
    const res = await (this.opts.fetch ?? fetch)(`${this.opts.baseUrl}${path}`, {
      headers: { Authorization: `TerenceService ${assertion}` },
      signal: AbortSignal.timeout(3000),
    })
    if (res.status === 404) throw new StatusNotFoundError()
    if (!res.ok) throw new Error(`status endpoint returned ${res.status}`)
    return (await res.json()) as LicenseStatusView
  }
}
