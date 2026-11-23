// ============================================
// Fixed-window counters for rate limits and quotas
// ============================================
// Single-process, in-memory (same limitation as the app's own limiter, see
// src/be/shared/rate-limit.ts). Good enough for one gateway instance; a
// multi-instance deployment should move these counters to Redis (INCR + PEXPIRE).

export interface WindowResult {
  allowed: boolean
  remaining: number
  resetAt: number
}

export class FixedWindowCounter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>()
  private lastSweep = 0

  constructor(private readonly now: () => number = Date.now) {}

  consume(key: string, limit: number, windowMs: number): WindowResult {
    const now = this.now()
    this.sweep(now)
    let entry = this.windows.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs }
      this.windows.set(key, entry)
    }
    if (entry.count >= limit) {
      return { allowed: false, remaining: 0, resetAt: entry.resetAt }
    }
    entry.count += 1
    return { allowed: true, remaining: limit - entry.count, resetAt: entry.resetAt }
  }

  private sweep(now: number) {
    if (now - this.lastSweep < 60_000) return
    this.lastSweep = now
    for (const [key, entry] of this.windows) {
      if (entry.resetAt <= now) this.windows.delete(key)
    }
  }
}
