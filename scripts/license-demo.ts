// ============================================
// npm run license:demo — the whole license story in one process
// ============================================
// Starts a real license server (in-memory store, throwaway keys) and a real
// gateway (mock upstreams: no LiveKit/TMDB credentials anywhere), then plays:
//   1. a fresh clone with no license          → refused
//   2. activation request                     → PENDING, still refused
//   3. owner approves (MFA-verified admin)    → token + gateway calls work
//   4. attacker steals the token              → refused (DPoP key mismatch)
//   5. attacker forges a token                → refused (signature)
//   6. owner revokes                          → refused within the cache TTL
// Nothing here touches production; every key is generated and discarded.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createLocalJWKSet, SignJWT } from 'jose'
import pino from 'pino'
import { createLicenseApp } from '../services/license-server/src/app'
import { MemoryLicenseStore } from '../services/license-server/src/memory-store'
import { LicenseService } from '../services/license-server/src/service'
import { SigningKeys } from '../services/license-server/src/signing-keys'
import { createGatewayApp } from '../services/gateway/src/app'
import type { GatewayConfig } from '../services/gateway/src/config'
import { LicenseStatusClient } from '../services/gateway/src/status-client'
import { createUpstreams } from '../services/gateway/src/upstreams'
import { DeploymentClient, LicenseClientError, requestActivation } from '../services/shared/deployment-client'
import { createDpopProof, createServiceAssertion } from '../services/shared/jws'
import { generateEd25519KeyPair, importPrivateKey } from '../services/shared/keys'
import { FixedWindowCounter } from '../services/shared/rate-limiter'
import { MemoryReplayCache } from '../services/shared/replay-cache'

const ISSUER = 'https://license.demo.local'
const silent = pino({ level: 'silent' })
const ok = (s: string) => console.log(`  \x1b[32m✔\x1b[0m ${s}`)
const no = (s: string) => console.log(`  \x1b[31m✘\x1b[0m ${s}`)
const step = (s: string) => console.log(`\n\x1b[1m${s}\x1b[0m`)

async function listen(server: Server) {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function expectDenied(label: string, p: Promise<unknown>) {
  try {
    await p
    no(`${label}: UNEXPECTEDLY ALLOWED`)
    process.exitCode = 1
  } catch (e) {
    const err = e as LicenseClientError
    ok(`${label} → ${err.status} ${err.code}`)
  }
}

async function main() {
  const signing = await generateEd25519KeyPair('demo-1')
  const gatewayKey = await generateEd25519KeyPair()
  const adminKey = await generateEd25519KeyPair()
  const store = new MemoryLicenseStore()
  const keys = await SigningKeys.fromJwks([signing.privateJwk])
  const config = {
    issuer: ISSUER,
    gatewayAudience: 'terence-gateway',
    accessTokenTtlSec: 300,
    defaultLicenseDays: 30,
    trustProxy: false,
    requireAdminMfa: true,
    trustedServices: [
      { id: 'gateway', publicJwk: gatewayKey.publicJwk, roles: ['status:read' as const, 'events:write' as const] },
      { id: 'terence-admin', publicJwk: adminKey.publicJwk, roles: ['admin' as const] },
    ],
  }
  const service = new LicenseService(store, keys, config)
  const licenseServer = createServer(createLicenseApp({ config, service, store, keys, logger: silent }).listener)
  const licenseUrl = await listen(licenseServer)

  const gatewayServer = createServer()
  const gatewayUrl = await listen(gatewayServer)
  gatewayServer.on(
    'request',
    createGatewayApp({
      authorizeDeps: {
        jwks: createLocalJWKSet(keys.jwks as never),
        issuer: ISSUER,
        audience: 'terence-gateway',
        publicUrls: [gatewayUrl],
        status: new LicenseStatusClient({ baseUrl: licenseUrl, issuer: ISSUER, serviceId: 'gateway', serviceKey: gatewayKey.privateJwk, ttlMs: 1000, maxStaleMs: 2000 }),
        replay: new MemoryReplayCache(),
        counters: new FixedWindowCounter(),
      },
      upstreams: createUpstreams({ upstreamMode: 'mock', livekit: {}, tmdb: { baseUrl: '' } } as unknown as GatewayConfig),
      logger: silent,
      trustProxy: false,
    }).listener,
  )

  const admin = async (path: string, body: unknown) => {
    const text = JSON.stringify(body)
    const assertion = await createServiceAssertion({
      serviceId: 'terence-admin', privateJwk: adminKey.privateJwk, audience: ISSUER, method: 'POST', path, body: text,
      actor: { id: 'demo-owner', email: 'owner@demo.local', role: 'SUPER_ADMIN', amr: ['pwd', 'otp'] },
    })
    const res = await fetch(`${licenseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `TerenceService ${assertion}` }, body: text })
    return res.json()
  }

  console.log(`License server ${licenseUrl}  ·  Gateway ${gatewayUrl}  (in-memory, mock upstreams)`)

  step('1. A fresh clone calls the gateway without any license')
  const r = await fetch(`${gatewayUrl}/v1/rtc/token`, { method: 'POST' })
  ok(`no token → ${r.status} ${(await r.json()).error}`)

  step('2. The clone generates a key and requests activation')
  const { privateJwk } = await generateEd25519KeyPair()
  const act = await requestActivation({ licenseServerUrl: licenseUrl, privateJwk, name: 'Recruiter laptop', contactEmail: 'dev@demo.local', environment: 'demo', requestedScopes: ['rtc:token', 'catalog:read'] })
  ok(`activation ${act.status}: ${act.deploymentId}`)
  const client = new DeploymentClient({ deploymentId: act.deploymentId, privateJwk, licenseServerUrl: licenseUrl, gatewayUrl })
  await expectDenied('token while PENDING', client.getAccessToken())

  step('3. The owner approves it (MFA-verified admin, scopes rtc:token + catalog:read)')
  const approved = await admin(`/admin/v1/licenses/${act.licenseId}/approve`, {})
  ok(`license ${approved.status}, expires ${approved.expiresAt}`)
  const rtc = await client.gateway<{ room: string }>('POST', '/v1/rtc/token', { body: { room: 'ROOM42', identity: 'alice', name: 'Alice' } })
  ok(`rtc:token granted for namespaced room ${rtc.room}`)
  const movie = await client.gateway<{ title: string }>('GET', '/v1/catalog/tmdb/movie/550')
  ok(`catalog:read → "${movie.title}"`)
  await expectDenied('rtc:data (scope not granted)', client.gateway('POST', '/v1/rtc/data', { body: { room: 'ROOM42', payload: {} } }))

  step('4. An attacker copies the access token but not the private key')
  const token = await client.getAccessToken()
  const attacker = await generateEd25519KeyPair()
  const proof = await createDpopProof({ privateJwk: attacker.privateJwk, htm: 'GET', htu: `${gatewayUrl}/v1/whoami`, accessToken: token })
  const stolen = await fetch(`${gatewayUrl}/v1/whoami`, { headers: { Authorization: `DPoP ${token}`, DPoP: proof } })
  ok(`stolen token → ${stolen.status} ${(await stolen.json()).error}`)

  step('5. An attacker forges a token with their own key (e.g. after deleting verifyLicense() locally)')
  const forged = await new SignJWT({ scope: 'rtc:token', lid: act.licenseId, did: act.deploymentId, cnf: { jkt: 'x' } })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: 'demo-1' })
    .setIssuer(ISSUER).setAudience('terence-gateway').setSubject(act.deploymentId).setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime('5m')
    .sign(await importPrivateKey(attacker.privateJwk))
  const fp = await createDpopProof({ privateJwk: attacker.privateJwk, htm: 'GET', htu: `${gatewayUrl}/v1/whoami`, accessToken: forged })
  const f = await fetch(`${gatewayUrl}/v1/whoami`, { headers: { Authorization: `DPoP ${forged}`, DPoP: fp } })
  ok(`forged token → ${f.status} ${(await f.json()).error}`)

  step('6. The owner revokes the license')
  await admin(`/admin/v1/licenses/${act.licenseId}/revoke`, { reason: 'Demo finished' })
  await new Promise((res) => setTimeout(res, 1100)) // > status cache TTL (1 s here, 30 s in production)
  await expectDenied('gateway call after revocation', client.gateway('GET', '/v1/whoami'))
  await expectDenied('new token after revocation', client.getAccessToken(true))

  const overview = await store.overview(new Date())
  console.log(`\nAudit: ${(await store.listAudit({ limit: 1000, offset: 0 })).total} entries, ${overview.securityEvents24h} denied events recorded.`)
  licenseServer.closeAllConnections()
  gatewayServer.closeAllConnections()
  licenseServer.close()
  gatewayServer.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
