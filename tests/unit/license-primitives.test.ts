import { describe, expect, it } from 'vitest'
import { MemoryReplayCache } from '@/services/shared/replay-cache'
import { FixedWindowCounter } from '@/services/shared/rate-limiter'
import {
  ProtocolError,
  createServiceAssertion,
  normalizeHtu,
  verifyServiceAssertion,
} from '@/services/shared/jws'
import { generateEd25519KeyPair, parsePrivateJwk, parsePublicJwk } from '@/services/shared/keys'
import { loadConfig } from '@/services/license-server/src/config'
import { loadGatewayConfig } from '@/services/gateway/src/config'
import { sanitizeMetadata } from '@/services/license-server/src/service'
import { namespacedRoom } from '@/services/gateway/src/upstreams'

describe('keys', () => {
  it('a private key is never accepted where a public key is expected', async () => {
    const { privateJwk, publicJwk } = await generateEd25519KeyPair()
    expect(() => parsePublicJwk(privateJwk)).toThrow(/private key/)
    expect(parsePublicJwk(publicJwk)).toEqual(publicJwk)
    expect(() => parsePublicJwk({ kty: 'RSA', n: 'x', e: 'AQAB' })).toThrow()
  })

  it('accepts a private JWK as JSON or base64url(JSON)', async () => {
    const { privateJwk } = await generateEd25519KeyPair()
    const json = JSON.stringify(privateJwk)
    expect(parsePrivateJwk(json).d).toBe(privateJwk.d)
    expect(parsePrivateJwk(Buffer.from(json).toString('base64url')).d).toBe(privateJwk.d)
  })
})

describe('replay cache / counters', () => {
  it('each key is accepted once within its TTL', async () => {
    let t = 0
    const cache = new MemoryReplayCache(10, () => t)
    expect(await cache.checkAndStore('a', 100)).toBe(true)
    expect(await cache.checkAndStore('a', 100)).toBe(false)
    t = 150
    expect(await cache.checkAndStore('a', 100)).toBe(true)
  })

  it('fails closed when full of live entries', async () => {
    const cache = new MemoryReplayCache(2, () => 0)
    await cache.checkAndStore('a', 1000)
    await cache.checkAndStore('b', 1000)
    expect(await cache.checkAndStore('c', 1000)).toBe(false)
  })

  it('fixed window resets after the window', () => {
    let t = 0
    const c = new FixedWindowCounter(() => t)
    expect(c.consume('k', 1, 1000).allowed).toBe(true)
    expect(c.consume('k', 1, 1000).allowed).toBe(false)
    t = 1001
    expect(c.consume('k', 1, 1000).allowed).toBe(true)
  })
})

describe('DPoP htu normalisation', () => {
  it('ignores query and fragment, keeps scheme/host/path', () => {
    expect(normalizeHtu('https://api.example/v1/x?a=1#f')).toBe('https://api.example/v1/x')
  })
})

describe('service assertions', () => {
  it('are bound to method, path and body hash', async () => {
    const { privateJwk, publicJwk } = await generateEd25519KeyPair()
    const base = { serviceId: 'gateway', privateJwk, audience: 'https://lic', method: 'POST', path: '/x', body: '{"a":1}' }
    const jws = await createServiceAssertion(base)
    const verify = (over: Partial<{ method: string; path: string; body: string; audience: string }>) =>
      verifyServiceAssertion({ jws, key: publicJwk, serviceId: 'gateway', audience: 'https://lic', method: 'POST', path: '/x', body: '{"a":1}', ...over })
    await expect(verify({})).resolves.toMatchObject({ htm: 'POST', htp: '/x' })
    await expect(verify({ body: '{"a":2}' })).rejects.toBeInstanceOf(ProtocolError)
    await expect(verify({ path: '/y' })).rejects.toBeInstanceOf(ProtocolError)
    await expect(verify({ method: 'GET' })).rejects.toBeInstanceOf(ProtocolError)
    await expect(verify({ audience: 'https://other' })).rejects.toBeInstanceOf(ProtocolError)
  })
})

describe('audit metadata sanitising', () => {
  it('drops anything credential-like and non-primitive', () => {
    const out = sanitizeMetadata({ scope: ['a', 'b'], access_token: 'eyJ...', privateKey: 'x', nested: { a: 1 }, ok: 3 })
    expect(out).toEqual({ scope: 'a b', ok: 3 })
  })
})

describe('room namespacing', () => {
  it('prefixes every room with the deployment namespace', () => {
    expect(namespacedRoom('dep_0123456789abcdef0123456789abcdef', 'ROOM')).toBe('d0123456789abcdef__ROOM')
  })
})

describe('T03: switching env to production adds no privileges', () => {
  const base = { LICENSE_ISSUER: 'https://license.example', LICENSE_STORE: 'memory' }

  it('license server refuses the demo-only settings in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/memory is not allowed/)
    expect(() =>
      loadConfig({ ...base, NODE_ENV: 'production', LICENSE_STORE: 'postgres', LICENSE_DATABASE_URL: 'postgres://x' }),
    ).toThrow(/LICENSE_SIGNING_KEYS is required/)
  })

  it('admin MFA cannot be switched off in production', async () => {
    const dev = loadConfig({ ...base, LICENSE_REQUIRE_ADMIN_MFA: 'false' })
    expect(dev.requireAdminMfa).toBe(false)
    const signing = await generateEd25519KeyPair('k1')
    const gw = await generateEd25519KeyPair()
    const prod = loadConfig({
      NODE_ENV: 'production',
      LICENSE_ISSUER: 'https://license.example',
      LICENSE_DATABASE_URL: 'postgres://user@db/license',
      LICENSE_SIGNING_KEYS: JSON.stringify([signing.privateJwk]),
      LICENSE_TRUSTED_SERVICES: JSON.stringify([{ id: 'gateway', jwk: gw.publicJwk, roles: ['status:read'] }]),
      LICENSE_REQUIRE_ADMIN_MFA: 'false',
    })
    expect(prod.requireAdminMfa).toBe(true)
  })

  it('a trusted-service entry carrying a private key is refused', async () => {
    const gw = await generateEd25519KeyPair()
    expect(() =>
      loadConfig({ ...base, LICENSE_TRUSTED_SERVICES: JSON.stringify([{ id: 'gateway', jwk: gw.privateJwk, roles: ['status:read'] }]) }),
    ).toThrow(/private key/)
  })

  it('gateway refuses mock upstreams in production', async () => {
    const { privateJwk } = await generateEd25519KeyPair()
    const env = {
      GATEWAY_PUBLIC_URL: 'https://api.example',
      LICENSE_ISSUER: 'https://license.example',
      GATEWAY_SERVICE_KEY: JSON.stringify(privateJwk),
      GATEWAY_UPSTREAM_MODE: 'mock',
    }
    expect(loadGatewayConfig(env).upstreamMode).toBe('mock')
    expect(() => loadGatewayConfig({ ...env, NODE_ENV: 'production' })).toThrow(/mock is not allowed/)
  })

  it('production issuer must be https', () => {
    expect(() => loadConfig({ LICENSE_ISSUER: 'http://license.example', NODE_ENV: 'production' })).toThrow(/https/)
  })
})
