// ============================================
// Signed requests, DPoP proofs and service assertions
// ============================================
// All three are compact JWS (EdDSA). What differs is how the verifier finds
// the public key and which claims bind the signature to a context:
//
//   Activation request  — key embedded in the header (first contact; the
//                          registered key IS the one that signed the request).
//   Token/status request — key looked up from the registered deployment.
//   DPoP proof (RFC 9449) — key embedded; must match the token's cnf.jkt.
//                          Binds method + URL + access-token hash.
//   Service assertion   — key looked up from the trusted-services list.
//                          Binds method + path + body hash.

import { SignJWT, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose'
import { randomUUID } from 'node:crypto'
import {
  importPrivateKey,
  importPublicKey,
  jwkThumbprint,
  parsePublicJwk,
  sha256B64url,
  toPublicJwk,
  type PrivateEd25519Jwk,
  type PublicEd25519Jwk,
} from './keys'
import { ALG, JWT_TYPES, LIMITS } from './protocol'
import type { ReplayCache } from './replay-cache'

/** A protocol-level rejection. `code` is stable and safe to return to callers. */
export class ProtocolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 401,
  ) {
    super(message)
    this.name = 'ProtocolError'
  }
}

const nowSec = () => Math.floor(Date.now() / 1000)

function assertFreshIat(iat: unknown, now: number, skew: number) {
  if (typeof iat !== 'number' || !Number.isFinite(iat)) {
    throw new ProtocolError('invalid_request', 'Missing iat')
  }
  if (Math.abs(now - iat) > skew) {
    throw new ProtocolError('stale_request', 'Request timestamp outside the allowed window')
  }
}

function assertJti(jti: unknown): string {
  if (typeof jti !== 'string' || jti.length < 16 || jti.length > 128) {
    throw new ProtocolError('invalid_request', 'Missing or malformed jti')
  }
  return jti
}

/** Wrap jose errors so callers never see library internals. */
async function verifyWith<T extends JWTPayload>(
  jws: string,
  key: Parameters<typeof jwtVerify>[1],
  typ: string,
  extra: { audience?: string; issuer?: string } = {},
): Promise<T> {
  try {
    const { payload } = await jwtVerify(jws, key as never, {
      algorithms: [ALG],
      typ,
      audience: extra.audience,
      issuer: extra.issuer,
      clockTolerance: LIMITS.clockSkew,
    })
    return payload as T
  } catch (err) {
    if (err instanceof ProtocolError) throw err
    throw new ProtocolError('invalid_signature', 'Signature or claims verification failed')
  }
}

function embeddedJwk(jws: string, expectedTyp: string): PublicEd25519Jwk {
  let header
  try {
    header = decodeProtectedHeader(jws)
  } catch {
    throw new ProtocolError('invalid_request', 'Malformed JWS')
  }
  if (header.alg !== ALG) throw new ProtocolError('invalid_request', 'Unsupported alg')
  if (header.typ !== expectedTyp) throw new ProtocolError('invalid_request', 'Unexpected typ')
  try {
    return parsePublicJwk(header.jwk)
  } catch {
    throw new ProtocolError('invalid_request', 'Missing or invalid embedded JWK')
  }
}

export function readKid(jws: string): string | undefined {
  try {
    const kid = decodeProtectedHeader(jws).kid
    return typeof kid === 'string' && kid.length <= 128 ? kid : undefined
  } catch {
    return undefined
  }
}

// ─────────────────────────────────────────────────────────────
// Deployment-signed requests (activation / token / status)
// ─────────────────────────────────────────────────────────────

export async function signDeploymentRequest(args: {
  privateJwk: PrivateEd25519Jwk
  typ: string
  payload: Record<string, unknown>
  /** deploymentId for token/status requests; omitted for activation (key is embedded). */
  kid?: string
  embedJwk?: boolean
}): Promise<string> {
  const header: Record<string, unknown> = { alg: ALG, typ: args.typ }
  if (args.kid) header.kid = args.kid
  if (args.embedJwk) header.jwk = toPublicJwk(args.privateJwk)
  return new SignJWT(args.payload)
    .setProtectedHeader(header as never)
    .setIssuedAt()
    .setJti(randomUUID())
    .sign(await importPrivateKey(args.privateJwk))
}

/** Verify an activation request: signed by the key it carries. */
export async function verifyActivationRequest<T extends JWTPayload>(
  jws: string,
  audience: string,
): Promise<{ payload: T; publicJwk: PublicEd25519Jwk; jkt: string }> {
  const publicJwk = embeddedJwk(jws, JWT_TYPES.activationRequest)
  const payload = await verifyWith<T>(jws, await importPublicKey(publicJwk), JWT_TYPES.activationRequest, { audience })
  assertFreshIat(payload.iat, nowSec(), LIMITS.clockSkew * 5)
  assertJti(payload.jti)
  return { payload, publicJwk, jkt: await jwkThumbprint(publicJwk) }
}

/** Verify a token/status request against the deployment's REGISTERED key. */
export async function verifyRegisteredRequest<T extends JWTPayload>(
  jws: string,
  registeredKey: PublicEd25519Jwk,
  typ: string,
  audience: string,
): Promise<T> {
  const payload = await verifyWith<T>(jws, await importPublicKey(registeredKey), typ, { audience })
  assertFreshIat(payload.iat, nowSec(), LIMITS.clockSkew)
  assertJti(payload.jti)
  return payload
}

// ─────────────────────────────────────────────────────────────
// DPoP (RFC 9449) — proof of possession for every gateway call
// ─────────────────────────────────────────────────────────────

/** RFC 9449 §4.3: compare scheme + authority + path; ignore query and fragment. */
export function normalizeHtu(url: string): string {
  const u = new URL(url)
  return `${u.protocol}//${u.host}${u.pathname}`
}

export async function createDpopProof(args: {
  privateJwk: PrivateEd25519Jwk
  htm: string
  htu: string
  accessToken: string
}): Promise<string> {
  return new SignJWT({
    htm: args.htm.toUpperCase(),
    htu: normalizeHtu(args.htu),
    ath: sha256B64url(args.accessToken),
  })
    .setProtectedHeader({ alg: ALG, typ: JWT_TYPES.dpop, jwk: toPublicJwk(args.privateJwk) } as never)
    .setIssuedAt()
    .setJti(randomUUID())
    .sign(await importPrivateKey(args.privateJwk))
}

export async function verifyDpopProof(args: {
  proof: string
  htm: string
  htu: string
  accessToken: string
  expectedJkt: string
  replay: ReplayCache
}): Promise<{ jti: string }> {
  const jwk = embeddedJwk(args.proof, JWT_TYPES.dpop)
  if ((await jwkThumbprint(jwk)) !== args.expectedJkt) {
    // The proof was signed by a different key than the one the token is bound to:
    // a stolen token without its private key is useless.
    throw new ProtocolError('dpop_key_mismatch', 'DPoP key does not match the token binding')
  }
  const payload = await verifyWith<JWTPayload & { htm?: string; htu?: string; ath?: string }>(
    args.proof,
    await importPublicKey(jwk),
    JWT_TYPES.dpop,
  )
  assertFreshIat(payload.iat, nowSec(), LIMITS.clockSkew)
  const jti = assertJti(payload.jti)
  if (payload.htm !== args.htm.toUpperCase()) throw new ProtocolError('dpop_mismatch', 'DPoP htm mismatch')
  if (typeof payload.htu !== 'string' || payload.htu !== normalizeHtu(args.htu)) {
    throw new ProtocolError('dpop_mismatch', 'DPoP htu mismatch')
  }
  if (payload.ath !== sha256B64url(args.accessToken)) {
    throw new ProtocolError('dpop_mismatch', 'DPoP ath does not match the access token')
  }
  const fresh = await args.replay.checkAndStore(`dpop:${args.expectedJkt}:${jti}`, LIMITS.clockSkew * 2 * 1000)
  if (!fresh) throw new ProtocolError('dpop_replay', 'DPoP proof was already used')
  return { jti }
}

// ─────────────────────────────────────────────────────────────
// Service assertions (gateway / admin backend → license server)
// ─────────────────────────────────────────────────────────────

export interface ServiceActor {
  /** Admin user id in the TERENCE user database. */
  id: string
  email?: string
  role?: string
  /** Authentication methods: ['pwd','otp'] once the admin passed MFA. */
  amr: string[]
}

export interface ServiceAssertionClaims extends JWTPayload {
  htm: string
  htp: string
  bh: string
  act?: ServiceActor
}

export async function createServiceAssertion(args: {
  serviceId: string
  privateJwk: PrivateEd25519Jwk
  audience: string
  method: string
  path: string
  body?: string
  actor?: ServiceActor
  ttlSec?: number
}): Promise<string> {
  const ttl = Math.min(args.ttlSec ?? 60, LIMITS.serviceAssertionMaxTtl)
  const claims: Record<string, unknown> = {
    htm: args.method.toUpperCase(),
    htp: args.path,
    bh: sha256B64url(args.body ?? ''),
  }
  if (args.actor) claims.act = args.actor
  return new SignJWT(claims)
    .setProtectedHeader({ alg: ALG, typ: JWT_TYPES.serviceAssertion, kid: args.serviceId })
    .setIssuer(args.serviceId)
    .setAudience(args.audience)
    .setIssuedAt()
    .setExpirationTime(`${ttl}s`)
    .setJti(randomUUID())
    .sign(await importPrivateKey(args.privateJwk))
}

export async function verifyServiceAssertion(args: {
  jws: string
  key: PublicEd25519Jwk
  serviceId: string
  audience: string
  method: string
  path: string
  body: string
}): Promise<ServiceAssertionClaims> {
  const claims = await verifyWith<ServiceAssertionClaims>(
    args.jws,
    await importPublicKey(args.key),
    JWT_TYPES.serviceAssertion,
    { audience: args.audience, issuer: args.serviceId },
  )
  assertJti(claims.jti)
  if (typeof claims.exp !== 'number' || typeof claims.iat !== 'number') {
    throw new ProtocolError('invalid_request', 'Assertion must carry iat and exp')
  }
  if (claims.exp - claims.iat > LIMITS.serviceAssertionMaxTtl) {
    throw new ProtocolError('invalid_request', 'Assertion lifetime too long')
  }
  if (claims.htm !== args.method.toUpperCase() || claims.htp !== args.path) {
    throw new ProtocolError('assertion_mismatch', 'Assertion is bound to a different request')
  }
  if (claims.bh !== sha256B64url(args.body)) {
    throw new ProtocolError('assertion_mismatch', 'Request body does not match the signed hash')
  }
  return claims
}
