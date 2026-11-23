// ============================================
// Replay cache — "have we seen this jti before?"
// ============================================
// DPoP proofs and service assertions carry a unique `jti` and a short
// validity window. Remembering every jti until its window closes makes each
// signed request single-use.
//
// The in-memory implementation is correct for ONE process. Running several
// gateway instances needs a shared store (Redis SET NX PX); the interface is
// kept small so that is a drop-in change.

export interface ReplayCache {
  /** Returns true if `key` is new (and records it), false if it was already used. */
  checkAndStore(key: string, ttlMs: number): Promise<boolean>
}

export class MemoryReplayCache implements ReplayCache {
  private readonly entries = new Map<string, number>()

  constructor(
    private readonly maxEntries = 100_000,
    private readonly now: () => number = Date.now,
  ) {}

  async checkAndStore(key: string, ttlMs: number): Promise<boolean> {
    const now = this.now()
    const expiresAt = this.entries.get(key)
    if (expiresAt !== undefined && expiresAt > now) return false

    if (this.entries.size >= this.maxEntries) this.purge(now)
    // Still full after purging live entries → refuse rather than forget
    // (forgetting a jti would re-open a replay window). Fail closed.
    if (this.entries.size >= this.maxEntries) return false

    this.entries.set(key, now + ttlMs)
    return true
  }

  private purge(now: number) {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= now) this.entries.delete(key)
    }
  }

  get size() {
    return this.entries.size
  }
}
