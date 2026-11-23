// ============================================
// License-server signing keys + JWKS (with rotation)
// ============================================
// LICENSE_SIGNING_KEYS holds a JSON array of PRIVATE Ed25519 JWKs, each with a
// unique `kid`. The FIRST key signs new tokens; every key is published in the
// JWKS so tokens signed by the previous key stay verifiable until they expire.
//
// Rotation: prepend a new key → deploy → wait > max token lifetime (15 min)
// → remove the old key. See docs/LICENSE_SYSTEM.md.

import { SignJWT, type CryptoKey } from 'jose'
import {
  generateEd25519KeyPair,
  importPrivateKey,
  parsePrivateJwk,
  toPublicJwk,
  type PrivateEd25519Jwk,
  type PublicEd25519Jwk,
} from '../../shared/keys'
import { ALG } from '../../shared/protocol'

export class SigningKeys {
  private constructor(
    private readonly current: { kid: string; key: CryptoKey },
    readonly jwks: { keys: Array<PublicEd25519Jwk & { alg: 'EdDSA'; use: 'sig' }> },
  ) {}

  static async fromJwks(privateJwks: PrivateEd25519Jwk[]): Promise<SigningKeys> {
    if (privateJwks.length === 0) throw new Error('At least one signing key is required')
    const kids = new Set<string>()
    for (const k of privateJwks) {
      if (!k.kid) throw new Error('Every signing key needs a kid')
      if (kids.has(k.kid)) throw new Error(`Duplicate signing key kid: ${k.kid}`)
      kids.add(k.kid)
    }
    const first = privateJwks[0]
    return new SigningKeys(
      { kid: first.kid!, key: await importPrivateKey(first) },
      { keys: privateJwks.map((k) => ({ ...toPublicJwk(k), alg: ALG, use: 'sig' as const })) },
    )
  }

  /** Parse LICENSE_SIGNING_KEYS (JSON array or base64url of it). */
  static async fromEnv(raw: string): Promise<SigningKeys> {
    let parsed: unknown
    try {
      const text = raw.trim()
      parsed = JSON.parse(text.startsWith('[') ? text : Buffer.from(text, 'base64url').toString('utf8'))
    } catch {
      throw new Error('LICENSE_SIGNING_KEYS must be a JSON array of private JWKs')
    }
    if (!Array.isArray(parsed)) throw new Error('LICENSE_SIGNING_KEYS must be a JSON array')
    return SigningKeys.fromJwks(parsed.map((k) => parsePrivateJwk(k)))
  }

  /** Throwaway key for tests / local demo. Refused in production by config.ts. */
  static async ephemeral(kid = `dev-${Date.now()}`): Promise<SigningKeys> {
    const { privateJwk } = await generateEd25519KeyPair(kid)
    return SigningKeys.fromJwks([privateJwk])
  }

  get currentKid() {
    return this.current.kid
  }

  sign(claims: Record<string, unknown>, opts: { typ: string; issuer: string; audience: string; subject: string; jti: string; ttlSec: number }) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: ALG, typ: opts.typ, kid: this.current.kid })
      .setIssuer(opts.issuer)
      .setAudience(opts.audience)
      .setSubject(opts.subject)
      .setJti(opts.jti)
      .setIssuedAt()
      .setNotBefore('0s')
      .setExpirationTime(`${opts.ttlSec}s`)
      .sign(this.current.key)
  }
}
