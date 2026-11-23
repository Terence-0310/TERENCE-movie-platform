// ============================================
// Ed25519 key helpers (deployments, services, license signing keys)
// ============================================
// Every principal in the license system (a TERENCE deployment, the gateway,
// the admin backend, the license server itself) is identified by an Ed25519
// key pair. Only the PUBLIC half is ever registered or published; the private
// half stays with its owner (env var / secret file), never in this repo.

import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  importJWK,
  type CryptoKey,
  type JWK,
} from 'jose'
import { createHash } from 'node:crypto'

export interface PublicEd25519Jwk {
  kty: 'OKP'
  crv: 'Ed25519'
  x: string
  kid?: string
}

export interface PrivateEd25519Jwk extends PublicEd25519Jwk {
  d: string
}

const B64URL = /^[A-Za-z0-9_-]+$/

export class KeyFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KeyFormatError'
  }
}

/** Strictly parse a PUBLIC Ed25519 JWK. Rejects anything carrying a private part. */
export function parsePublicJwk(input: unknown): PublicEd25519Jwk {
  if (!input || typeof input !== 'object') throw new KeyFormatError('JWK must be an object')
  const jwk = input as Record<string, unknown>
  if ('d' in jwk) throw new KeyFormatError('A private key was supplied where a public key is expected')
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') throw new KeyFormatError('Only OKP/Ed25519 keys are accepted')
  // An Ed25519 public key is 32 bytes = 43 base64url characters.
  if (typeof jwk.x !== 'string' || jwk.x.length !== 43 || !B64URL.test(jwk.x)) {
    throw new KeyFormatError('Invalid Ed25519 public key (x)')
  }
  const out: PublicEd25519Jwk = { kty: 'OKP', crv: 'Ed25519', x: jwk.x }
  if (typeof jwk.kid === 'string' && jwk.kid.length > 0 && jwk.kid.length <= 128) out.kid = jwk.kid
  return out
}

/** Strictly parse a PRIVATE Ed25519 JWK (JSON object, JSON string, or base64url(JSON)). */
export function parsePrivateJwk(input: unknown): PrivateEd25519Jwk {
  let value = input
  if (typeof value === 'string') {
    const text = value.trim()
    try {
      value = JSON.parse(text.startsWith('{') ? text : Buffer.from(text, 'base64url').toString('utf8'))
    } catch {
      throw new KeyFormatError('Private key is neither JSON nor base64url(JSON)')
    }
  }
  if (!value || typeof value !== 'object') throw new KeyFormatError('Private JWK must be an object')
  const jwk = value as Record<string, unknown>
  if (typeof jwk.d !== 'string' || jwk.d.length !== 43 || !B64URL.test(jwk.d)) {
    throw new KeyFormatError('Invalid Ed25519 private key (d)')
  }
  const { d, ...pub } = jwk
  return { ...parsePublicJwk(pub), d: d as string }
}

export function toPublicJwk(jwk: PrivateEd25519Jwk | PublicEd25519Jwk): PublicEd25519Jwk {
  const out: PublicEd25519Jwk = { kty: 'OKP', crv: 'Ed25519', x: jwk.x }
  if (jwk.kid) out.kid = jwk.kid
  return out
}

export async function generateEd25519KeyPair(kid?: string): Promise<{
  privateJwk: PrivateEd25519Jwk
  publicJwk: PublicEd25519Jwk
}> {
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
  const jwk = (await exportJWK(privateKey)) as JWK
  const privateJwk = parsePrivateJwk(kid ? { ...jwk, kid } : jwk)
  return { privateJwk, publicJwk: toPublicJwk(privateJwk) }
}

/** RFC 7638 SHA-256 thumbprint. Used as `cnf.jkt` to bind tokens to a key. */
export function jwkThumbprint(jwk: PublicEd25519Jwk | PrivateEd25519Jwk): Promise<string> {
  return calculateJwkThumbprint({ kty: 'OKP', crv: 'Ed25519', x: jwk.x }, 'sha256')
}

export async function importPrivateKey(jwk: PrivateEd25519Jwk): Promise<CryptoKey> {
  return (await importJWK({ kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d }, 'EdDSA')) as CryptoKey
}

export async function importPublicKey(jwk: PublicEd25519Jwk): Promise<CryptoKey> {
  return (await importJWK({ kty: 'OKP', crv: 'Ed25519', x: jwk.x }, 'EdDSA')) as CryptoKey
}

/** base64url(SHA-256(text)) — used for DPoP `ath` and request-body hashes. */
export function sha256B64url(text: string | Uint8Array): string {
  return createHash('sha256').update(text).digest('base64url')
}

/** Short human-readable fingerprint for dashboards (never shows key material). */
export function shortFingerprint(jkt: string): string {
  return `${jkt.slice(0, 8)}…${jkt.slice(-6)}`
}
