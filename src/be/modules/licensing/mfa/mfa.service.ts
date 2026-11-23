// ============================================
// License-admin MFA: TOTP enrolment, verification and step-up cookie
// ============================================
// Flow:  SUPER_ADMIN opens /dashboard/licenses
//        → (first time) enrol: secret shown once, confirmed with a first code
//        → enter a current code → short-lived step-up cookie (10 min)
//        → license API calls are signed with actor.amr = ['pwd','otp']
// The license server itself refuses admin calls without 'otp' in amr.
//
// Storage: the TOTP secret is AES-256-GCM encrypted with MFA_ENCRYPTION_KEY.
// Replay: each accepted time step is recorded; the same code cannot be used twice.
// Binding: the step-up cookie is HMAC-signed and bound to the user id AND the
// current session cookie, so it dies with logout and cannot be moved to
// another session.

import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/src/be/shared/db/prisma'
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp'

export const STEP_UP_COOKIE = 'terence_license_mfa'
export const STEP_UP_TTL_SEC = 10 * 60
const SESSION_COOKIES = ['__Secure-next-auth.session-token', 'next-auth.session-token', 'terence_session']

export class MfaError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'MfaError'
  }
}

function deriveKey(label: string): Buffer {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new MfaError(503, 'mfa_not_configured', 'NEXTAUTH_SECRET is not set')
  return Buffer.from(hkdfSync('sha256', secret, 'terence-license-mfa', label, 32))
}

function encryptionKey(): Buffer {
  const raw = process.env.MFA_ENCRYPTION_KEY
  if (raw) {
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
    if (key.length !== 32) throw new MfaError(503, 'mfa_not_configured', 'MFA_ENCRYPTION_KEY must be 32 bytes (hex or base64)')
    return key
  }
  // A dedicated key is mandatory in production; dev/demo derive one from NEXTAUTH_SECRET.
  if (process.env.NODE_ENV === 'production') {
    throw new MfaError(503, 'mfa_not_configured', 'MFA_ENCRYPTION_KEY is required in production')
  }
  return deriveKey('secret-encryption')
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, ct] = stored.split('.')
  if (v !== 'v1' || !iv || !tag || !ct) throw new MfaError(500, 'mfa_corrupt', 'Stored MFA secret is unreadable')
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8')
}

// ── factor lifecycle ──

export async function getMfaStatus(userId: string) {
  const factor = await prisma.adminMfaFactor.findUnique({ where: { userId }, select: { confirmedAt: true } })
  return { enrolled: !!factor?.confirmedAt, pendingEnrollment: !!factor && !factor.confirmedAt }
}

/** Start (or restart) enrolment. Refused once a factor is confirmed — reset is an offline, audited operation. */
export async function beginEnrollment(user: { id: string; email: string }) {
  const existing = await prisma.adminMfaFactor.findUnique({ where: { userId: user.id }, select: { confirmedAt: true } })
  if (existing?.confirmedAt) throw new MfaError(409, 'already_enrolled', 'MFA is already enrolled for this account')
  const secret = generateTotpSecret()
  const secretEncrypted = encryptSecret(secret)
  await prisma.adminMfaFactor.upsert({
    where: { userId: user.id },
    create: { userId: user.id, secretEncrypted },
    update: { secretEncrypted, confirmedAt: null, lastUsedStep: null },
  })
  // Shown ONCE to the admin; never logged or returned again.
  return { secret, otpauthUri: otpauthUri(secret, user.email) }
}

/** Verify a code (also confirms a pending enrolment). Each code is single-use. */
export async function verifyCode(userId: string, code: string, nowMs = Date.now()): Promise<boolean> {
  const factor = await prisma.adminMfaFactor.findUnique({ where: { userId } })
  if (!factor) throw new MfaError(400, 'not_enrolled', 'MFA is not enrolled')
  const step = verifyTotp(decryptSecret(factor.secretEncrypted), code.trim(), nowMs)
  if (step === null) return false
  // Conditional update = atomic replay guard: only one request can move lastUsedStep forward to `step`.
  const { count } = await prisma.adminMfaFactor.updateMany({
    where: { userId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
    data: { lastUsedStep: step, ...(factor.confirmedAt ? {} : { confirmedAt: new Date(nowMs) }) },
  })
  return count === 1
}

// ── step-up cookie ──

type CookieReader = { get(name: string): { value: string } | undefined }

function sessionFingerprint(cookies: CookieReader): string | null {
  for (const name of SESSION_COOKIES) {
    const value = cookies.get(name)?.value
    if (value) return createHash('sha256').update(value).digest('base64url').slice(0, 22)
  }
  return null
}

function sign(payload: string) {
  return createHmac('sha256', deriveKey('step-up-cookie')).update(payload).digest('base64url')
}

export function issueStepUp(userId: string, cookies: CookieReader, nowMs = Date.now()): string {
  const sid = sessionFingerprint(cookies)
  if (!sid) throw new MfaError(401, 'no_session', 'No session to bind the MFA step-up to')
  const payload = Buffer.from(JSON.stringify({ u: userId, s: sid, e: Math.floor(nowMs / 1000) + STEP_UP_TTL_SEC })).toString('base64url')
  return `${payload}.${sign(payload)}`
}

export function hasValidStepUp(userId: string, cookies: CookieReader, nowMs = Date.now()): boolean {
  const raw = cookies.get(STEP_UP_COOKIE)?.value
  if (!raw) return false
  const [payload, mac] = raw.split('.')
  if (!payload || !mac) return false
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(mac)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: string; s?: string; e?: number }
    return data.u === userId && data.s === sessionFingerprint(cookies) && typeof data.e === 'number' && data.e * 1000 > nowMs
  } catch {
    return false
  }
}

export const stepUpCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/admin/licenses',
  maxAge: STEP_UP_TTL_SEC,
}
