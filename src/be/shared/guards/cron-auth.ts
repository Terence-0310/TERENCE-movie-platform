// ============================================
// Cron guard — shared by /api/cron/*
// ============================================
// Requires `Authorization: Bearer <CRON_SECRET>`, compared in constant time.
// Without CRON_SECRET the endpoints are open only outside production (local
// dev); in production they fail closed (lib/env.ts also refuses to boot).

import { timingSafeEqual } from 'crypto'

export function isCronAuthorized(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return process.env.NODE_ENV !== 'production'
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(authHeader ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
