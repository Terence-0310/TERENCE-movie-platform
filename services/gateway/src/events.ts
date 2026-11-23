// Best-effort forwarding of gateway denials to the license server's audit log
// (shown as "Security events" in the dashboard). Batched, bounded, and never
// on the request path: losing events under load is acceptable, blocking is not.

import { createServiceAssertion } from '../../shared/jws'
import type { PrivateEd25519Jwk } from '../../shared/keys'

export interface SecurityEvent {
  code: string
  status: number
  path: string
  ip: string
  licenseId?: string
  deploymentId?: string
}

export class SecurityEventReporter {
  private queue: SecurityEvent[] = []
  private timer: NodeJS.Timeout

  constructor(
    private readonly opts: {
      baseUrl: string
      issuer: string
      serviceId: string
      serviceKey: PrivateEd25519Jwk
      fetch?: typeof fetch
      intervalMs?: number
    },
  ) {
    this.timer = setInterval(() => void this.flush(), opts.intervalMs ?? 5000)
    this.timer.unref()
  }

  report(event: SecurityEvent) {
    if (this.queue.length < 500) this.queue.push(event)
  }

  async flush() {
    if (this.queue.length === 0) return
    const batch = this.queue.splice(0, 50)
    const path = '/internal/v1/security-events'
    const body = JSON.stringify({ events: batch })
    try {
      const assertion = await createServiceAssertion({
        serviceId: this.opts.serviceId,
        privateJwk: this.opts.serviceKey,
        audience: this.opts.issuer,
        method: 'POST',
        path,
        body,
      })
      await (this.opts.fetch ?? fetch)(`${this.opts.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `TerenceService ${assertion}` },
        body,
        signal: AbortSignal.timeout(3000),
      })
    } catch {
      // Dropped on purpose (see header comment).
    }
  }

  stop() {
    clearInterval(this.timer)
  }
}
