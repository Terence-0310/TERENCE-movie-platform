// Unit Tests — cron guard (/api/cron/*)
import { describe, it, expect, afterEach, vi } from 'vitest'
import { isCronAuthorized } from '@/src/be/shared/guards/cron-auth'

describe('isCronAuthorized', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('accepts only the exact Bearer secret', () => {
    vi.stubEnv('CRON_SECRET', 'a'.repeat(40))
    expect(isCronAuthorized(`Bearer ${'a'.repeat(40)}`)).toBe(true)
    expect(isCronAuthorized(`Bearer ${'a'.repeat(39)}b`)).toBe(false)
    expect(isCronAuthorized('a'.repeat(40))).toBe(false)
    expect(isCronAuthorized(null)).toBe(false)
  })

  it('fails closed in production when CRON_SECRET is unset', () => {
    vi.stubEnv('CRON_SECRET', '')
    vi.stubEnv('NODE_ENV', 'production')
    expect(isCronAuthorized(null)).toBe(false)
    expect(isCronAuthorized('Bearer ')).toBe(false)
  })

  it('stays open for local development when CRON_SECRET is unset', () => {
    vi.stubEnv('CRON_SECRET', '')
    vi.stubEnv('NODE_ENV', 'development')
    expect(isCronAuthorized(null)).toBe(true)
  })
})
