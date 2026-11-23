import { randomBytes } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, hotp, verifyTotp } from '@/src/be/modules/licensing/mfa/totp'
import { decryptSecret, encryptSecret, hasValidStepUp, issueStepUp, STEP_UP_COOKIE } from '@/src/be/modules/licensing/mfa/mfa.service'

beforeAll(() => {
  // Generated per run so no secret-looking literal lives in the repo (same as tests/db/setup.ts).
  process.env.NEXTAUTH_SECRET = randomBytes(32).toString('hex')
})

const jar = (entries: Record<string, string>) => ({ get: (n: string) => (n in entries ? { value: entries[n] } : undefined) })

describe('TOTP (RFC 6238 / RFC 4226 test vectors)', () => {
  const secret = Buffer.from('12345678901234567890')

  it('matches the RFC 6238 SHA-1 vectors (last 6 digits)', () => {
    expect(hotp(secret, Math.floor(59 / 30))).toBe('287082')
    expect(hotp(secret, Math.floor(1111111109 / 30))).toBe('081804')
    expect(hotp(secret, Math.floor(1234567890 / 30))).toBe('005924')
  })

  it('base32 round-trips', () => {
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true)
    expect(base32Encode(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  })

  it('verifyTotp accepts ±1 step and returns the matched step', () => {
    const b32 = base32Encode(secret)
    const t = 1111111109_000
    expect(verifyTotp(b32, '081804', t)).toBe(Math.floor(1111111109 / 30))
    expect(verifyTotp(b32, '081804', t + 30_000)).toBe(Math.floor(1111111109 / 30))
    expect(verifyTotp(b32, '081804', t + 90_000)).toBeNull()
    expect(verifyTotp(b32, 'abc123', t)).toBeNull()
  })
})

describe('MFA secret encryption', () => {
  it('round-trips and is not stored in clear', () => {
    const enc = encryptSecret('JBSWY3DPEHPK3PXP')
    expect(enc).not.toContain('JBSWY3DPEHPK3PXP')
    expect(decryptSecret(enc)).toBe('JBSWY3DPEHPK3PXP')
  })

  it('detects tampering (GCM auth tag)', () => {
    const enc = encryptSecret('JBSWY3DPEHPK3PXP').split('.')
    enc[3] = Buffer.from('tampered!').toString('base64url')
    expect(() => decryptSecret(enc.join('.'))).toThrow()
  })
})

describe('step-up cookie', () => {
  const session = { 'next-auth.session-token': 'session-A' }

  it('is valid for the same user + session only, and expires', () => {
    const now = Date.now()
    const value = issueStepUp('user-1', jar(session), now)
    expect(hasValidStepUp('user-1', jar({ ...session, [STEP_UP_COOKIE]: value }), now)).toBe(true)
    expect(hasValidStepUp('user-2', jar({ ...session, [STEP_UP_COOKIE]: value }), now)).toBe(false)
    expect(hasValidStepUp('user-1', jar({ 'next-auth.session-token': 'session-B', [STEP_UP_COOKIE]: value }), now)).toBe(false)
    expect(hasValidStepUp('user-1', jar({ ...session, [STEP_UP_COOKIE]: value }), now + 11 * 60_000)).toBe(false)
  })

  it('cannot be forged by editing the payload', () => {
    const value = issueStepUp('user-1', jar(session))
    const [payload, mac] = value.split('.')
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString())
    data.u = 'attacker'
    const forged = `${Buffer.from(JSON.stringify(data)).toString('base64url')}.${mac}`
    expect(hasValidStepUp('attacker', jar({ ...session, [STEP_UP_COOKIE]: forged }))).toBe(false)
  })

  it('requires a session to bind to', () => {
    expect(() => issueStepUp('user-1', jar({}))).toThrow(/session/)
  })
})
