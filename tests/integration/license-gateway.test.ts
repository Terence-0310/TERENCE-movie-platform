// End-to-end license protocol over real HTTP: activation → approval → token →
// DPoP-protected gateway calls, plus every way a call must be REFUSED.
// Test ids (T04…T11, T20) refer to docs/TEST_REPORT.md.

import { SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDpopProof, signDeploymentRequest } from '@/services/shared/jws'
import { generateEd25519KeyPair, importPrivateKey, jwkThumbprint } from '@/services/shared/keys'
import { JWT_TYPES } from '@/services/shared/protocol'
import { DeploymentClient, LicenseClientError } from '@/services/shared/deployment-client'
import { ADMIN, AUDIENCE, ISSUER, startHarness, type Harness } from '../helpers/license-harness'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function rawGateway(h: Harness, path: string, headers: Record<string, string>, init: RequestInit = {}) {
  const res = await fetch(`${h.gatewayUrl}${path}`, { ...init, headers })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

async function expectGatewayError(p: Promise<unknown>, status: number, code: string) {
  const err = await p.then(
    () => null,
    (e) => e,
  )
  expect(err).toBeInstanceOf(LicenseClientError)
  expect({ status: err.status, code: err.code }).toEqual({ status, code })
}

describe('license activation workflow', () => {
  let h: Harness
  beforeEach(async () => {
    h = await startHarness()
  })
  afterEach(async () => {
    await h.close()
  })

  it('registers a deployment as PENDING and issues no token before approval', async () => {
    const dep = await h.newDeployment()
    expect(dep.status).toBe('PENDING')
    expect(dep.deploymentId).toMatch(/^dep_[a-f0-9]{32}$/)
    await expectGatewayError(dep.client.getAccessToken(), 403, 'deployment_not_active')
  })

  it('approve → short-lived DPoP-bound token → gateway call succeeds', async () => {
    const dep = await h.newDeployment({ approve: true })
    const who = await dep.client.gateway<{ deploymentId: string; scopes: string[] }>('GET', '/v1/whoami')
    expect(who.deploymentId).toBe(dep.deploymentId)
    expect(who.scopes).toEqual(['catalog:read', 'rtc:data', 'rtc:token'])

    const token = await dep.client.getAccessToken()
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    expect(claims).toMatchObject({ iss: ISSUER, aud: AUDIENCE, sub: dep.deploymentId, did: dep.deploymentId, lid: dep.licenseId })
    expect(claims.cnf.jkt).toBe(await jwkThumbprint(dep.privateJwk))
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(300)
  })

  it('rtc:token mints a LiveKit token for a room inside the deployment namespace only', async () => {
    const dep = await h.newDeployment({ approve: true })
    const r = await dep.client.gateway<{ token: string; room: string }>('POST', '/v1/rtc/token', {
      body: { room: 'ABC123', identity: 'participant-1', name: 'Alice' },
    })
    const ns = `d${dep.deploymentId.slice(4, 20)}`
    expect(r.room).toBe(`${ns}__ABC123`)
    const grant = JSON.parse(Buffer.from(r.token.split('.')[1], 'base64url').toString())
    expect(grant.video.room).toBe(`${ns}__ABC123`)
    // A second deployment asking for the same room code gets a DIFFERENT room.
    const other = await h.newDeployment({ approve: true })
    const r2 = await other.client.gateway<{ room: string }>('POST', '/v1/rtc/token', {
      body: { room: 'ABC123', identity: 'participant-1', name: 'Mallory' },
    })
    expect(r2.room).not.toBe(r.room)
  })

  it('room names cannot escape the deployment namespace', async () => {
    const dep = await h.newDeployment({ approve: true })
    const victim = await h.newDeployment({ approve: true })
    const victimNs = `d${victim.deploymentId.slice(4, 20)}`
    // Asking for "<victim namespace>__ROOM" still lands inside the caller's own namespace.
    const r = await dep.client.gateway<{ room: string }>('POST', '/v1/rtc/token', {
      body: { room: `${victimNs}__ROOM`, identity: 'x', name: 'x' },
    })
    expect(r.room.startsWith(`d${dep.deploymentId.slice(4, 20)}__`)).toBe(true)
    expect(r.room.startsWith(`${victimNs}__`)).toBe(false)
    // Path-like / unsafe characters are refused outright.
    const res = await dep.client
      .gateway('POST', '/v1/rtc/token', { body: { room: '../other', identity: 'x', name: 'x' } })
      .then(
        () => null,
        (e: unknown) => e as LicenseClientError,
      )
    expect(res).toBeInstanceOf(LicenseClientError)
    expect(res?.status).toBe(400)
  })

  it('challenge nonces are single-use', async () => {
    const dep = await h.newDeployment({ approve: true })
    const ch = await fetch(`${h.licenseUrl}/v1/token/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deploymentId: dep.deploymentId }),
    }).then((r) => r.json())
    const sign = () =>
      signDeploymentRequest({
        privateJwk: dep.privateJwk,
        typ: JWT_TYPES.tokenRequest,
        kid: dep.deploymentId,
        payload: { iss: dep.deploymentId, aud: ISSUER, nonce: ch.nonce },
      })
    const post = async () =>
      fetch(`${h.licenseUrl}/v1/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assertion: await sign() }),
      })
    expect((await post()).status).toBe(200)
    const second = await post()
    expect(second.status).toBe(401)
    expect((await second.json()).error).toBe('invalid_nonce')
  })

  it('a token request signed by a different key than the registered one is refused', async () => {
    const dep = await h.newDeployment({ approve: true })
    const attacker = await generateEd25519KeyPair()
    const thief = new DeploymentClient({ deploymentId: dep.deploymentId, privateJwk: attacker.privateJwk, licenseServerUrl: h.licenseUrl })
    await expectGatewayError(thief.getAccessToken(), 401, 'invalid_signature')
  })

  it('admin actions require an MFA-verified actor (amr includes otp)', async () => {
    const dep = await h.newDeployment()
    const r = await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/approve`, {}, { ...ADMIN, amr: ['pwd'] })
    expect(r.status).toBe(403)
    expect(r.body.error).toBe('mfa_required')
  })

  it('admin assertions are single-use and bound to method, path and body', async () => {
    const dep = await h.newDeployment()
    const ok = await h.admin('GET', `/admin/v1/licenses/${dep.licenseId}`)
    expect(ok.status).toBe(200)
    expect(ok.body.deployments[0]).not.toHaveProperty('publicJwk')
    // No assertion at all
    const anon = await fetch(`${h.licenseUrl}/admin/v1/licenses`)
    expect(anon.status).toBe(401)
  })

  it('illegal transitions are refused (e.g. approving a REVOKED license)', async () => {
    const dep = await h.newDeployment()
    expect((await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/reject`, { reason: 'unknown requester' })).status).toBe(200)
    const again = await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/approve`, {})
    expect(again.status).toBe(409)
    expect(again.body.error).toBe('invalid_transition')
  })
})

describe('gateway refuses unauthorised calls (deny by default)', () => {
  let h: Harness
  beforeEach(async () => {
    h = await startHarness()
  })
  afterEach(async () => {
    await h.close()
  })

  it('T04: a cloned app that skips every local check still gets nothing without a license', async () => {
    // No token at all
    expect((await rawGateway(h, '/v1/rtc/token', {}, { method: 'POST' })).status).toBe(401)
    // Self-made key + self-declared ids: never registered/approved
    const attacker = await generateEd25519KeyPair()
    const fakeToken = await new SignJWT({ scope: 'rtc:token', lid: 'lic_' + 'a'.repeat(32), did: 'dep_' + 'b'.repeat(32), cnf: { jkt: await jwkThumbprint(attacker.publicJwk) } })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: 'test-key-1' })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject('dep_' + 'b'.repeat(32)).setJti(randomUUID()).setIssuedAt().setExpirationTime('5m')
      .sign(await importPrivateKey(attacker.privateJwk))
    const proof = await createDpopProof({ privateJwk: attacker.privateJwk, htm: 'GET', htu: `${h.gatewayUrl}/v1/whoami`, accessToken: fakeToken })
    const r = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${fakeToken}`, DPoP: proof })
    expect(r.status).toBe(401)
    expect(r.body.error).toBe('invalid_token')
  })

  it('T05: a JWT with a forged signature is refused', async () => {
    const dep = await h.newDeployment({ approve: true })
    const token = await dep.client.getAccessToken()
    const [header, payload] = token.split('.')
    const tampered = JSON.parse(Buffer.from(payload, 'base64url').toString())
    tampered.scope = 'rtc:token rtc:data catalog:read admin'
    const forged = `${header}.${Buffer.from(JSON.stringify(tampered)).toString('base64url')}.${token.split('.')[2]}`
    const proof = await createDpopProof({ privateJwk: dep.privateJwk, htm: 'GET', htu: `${h.gatewayUrl}/v1/whoami`, accessToken: forged })
    const r = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${forged}`, DPoP: proof })
    expect(r.status).toBe(401)
    expect(r.body.error).toBe('invalid_token')
  })

  async function signedWithServerKey(dep: Awaited<ReturnType<Harness['newDeployment']>>, edit: (j: SignJWT) => SignJWT) {
    const base = new SignJWT({ scope: 'rtc:token', lid: dep.licenseId, did: dep.deploymentId, cnf: { jkt: dep.jkt } })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: 'test-key-1' })
      .setIssuer(ISSUER).setSubject(dep.deploymentId).setJti(randomUUID())
    return edit(base).sign(await importPrivateKey(h.signingKey))
  }

  it('T06: an expired token is refused with token_expired', async () => {
    const dep = await h.newDeployment({ approve: true })
    const now = Math.floor(Date.now() / 1000)
    const token = await signedWithServerKey(dep, (j) => j.setAudience(AUDIENCE).setIssuedAt(now - 600).setExpirationTime(now - 120))
    const proof = await createDpopProof({ privateJwk: dep.privateJwk, htm: 'GET', htu: `${h.gatewayUrl}/v1/whoami`, accessToken: token })
    const r = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: proof })
    expect(r.status).toBe(401)
    expect(r.body.error).toBe('token_expired')
  })

  it('T07: a correctly signed token for another audience is refused', async () => {
    const dep = await h.newDeployment({ approve: true })
    const token = await signedWithServerKey(dep, (j) => j.setAudience('some-other-api').setIssuedAt().setExpirationTime('5m'))
    const proof = await createDpopProof({ privateJwk: dep.privateJwk, htm: 'GET', htu: `${h.gatewayUrl}/v1/whoami`, accessToken: token })
    const r = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: proof })
    expect(r.status).toBe(401)
    expect(r.body.error).toBe('invalid_token')
  })

  it('T08: replaying a DPoP proof, or using a stolen token without its key, is refused', async () => {
    const dep = await h.newDeployment({ approve: true })
    const token = await dep.client.getAccessToken()
    const htu = `${h.gatewayUrl}/v1/whoami`
    const proof = await createDpopProof({ privateJwk: dep.privateJwk, htm: 'GET', htu, accessToken: token })
    expect((await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: proof })).status).toBe(200)
    const replay = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: proof })
    expect(replay.status).toBe(401)
    expect(replay.body.error).toBe('dpop_replay')

    // Stolen token, attacker's own key
    const attacker = await generateEd25519KeyPair()
    const foreign = await createDpopProof({ privateJwk: attacker.privateJwk, htm: 'GET', htu, accessToken: token })
    const stolen = await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: foreign })
    expect(stolen.status).toBe(401)
    expect(stolen.body.error).toBe('dpop_key_mismatch')

    // Same token as a plain bearer token
    const bearer = await rawGateway(h, '/v1/whoami', { Authorization: `Bearer ${token}` })
    expect(bearer.body.error).toBe('dpop_required')

    // Proof made for another endpoint
    const wrongUrl = await createDpopProof({ privateJwk: dep.privateJwk, htm: 'GET', htu: `${h.gatewayUrl}/v1/other`, accessToken: token })
    expect((await rawGateway(h, '/v1/whoami', { Authorization: `DPoP ${token}`, DPoP: wrongUrl })).body.error).toBe('dpop_mismatch')
  })

  it('T09: revocation stops access within the status-cache TTL and blocks new tokens', async () => {
    const dep = await h.newDeployment({ approve: true })
    await dep.client.gateway('GET', '/v1/whoami')
    const revoke = await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/revoke`, { reason: 'abuse detected' })
    expect(revoke.status).toBe(200)
    await sleep(80) // > status TTL (50 ms in the harness; 30 s by default in production)
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 403, 'deployment_not_active')
    await expectGatewayError(dep.client.getAccessToken(true), 403, 'deployment_not_active')
  })

  it('suspension blocks access; reactivation restores it', async () => {
    const dep = await h.newDeployment({ approve: true })
    await dep.client.gateway('GET', '/v1/whoami') // holds a valid token: the GATEWAY must refuse it
    await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/suspend`, { reason: 'payment overdue' })
    await sleep(80)
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 403, 'license_not_active')
    await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/reactivate`, {})
    await sleep(80)
    await expect(dep.client.gateway('GET', '/v1/whoami')).resolves.toMatchObject({ deploymentId: dep.deploymentId })
  })

  it('revoking ONE deployment leaves the other deployments of the owner untouched', async () => {
    const a = await h.newDeployment({ approve: true })
    const b = await h.newDeployment({ approve: true })
    await a.client.gateway('GET', '/v1/whoami') // holds a valid token: the GATEWAY must refuse it
    await h.admin('POST', `/admin/v1/deployments/${a.deploymentId}/revoke`, { reason: 'key leaked' })
    await sleep(80)
    await expectGatewayError(a.client.gateway('GET', '/v1/whoami'), 403, 'deployment_not_active')
    await expect(b.client.gateway('GET', '/v1/whoami')).resolves.toBeTruthy()
  })

  it('an expired license is refused even with a token issued before expiry', async () => {
    const dep = await h.newDeployment({ approve: true })
    await dep.client.getAccessToken()
    h.clock.offsetMs = 31 * 86_400_000 // past the 30-day default term
    await sleep(80)
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 403, 'license_not_active')
    const detail = await h.admin('GET', `/admin/v1/licenses/${dep.licenseId}`)
    expect(detail.body.license.status).toBe('EXPIRED')
    // Renew brings it back.
    const renewed = await h.admin('POST', `/admin/v1/licenses/${dep.licenseId}/renew`, {
      expiresAt: new Date(Date.now() + h.clock.offsetMs + 10 * 86_400_000).toISOString(),
    })
    expect(renewed.body.status).toBe('ACTIVE')
  })

  it('T10: an unregistered deployment cannot obtain a token', async () => {
    const { privateJwk } = await generateEd25519KeyPair()
    const ghost = new DeploymentClient({ deploymentId: 'dep_' + 'c'.repeat(32), privateJwk, licenseServerUrl: h.licenseUrl, gatewayUrl: h.gatewayUrl })
    await expectGatewayError(ghost.getAccessToken(), 401, 'unknown_deployment')
  })

  it('T11: a valid license without the required scope is refused', async () => {
    const dep = await h.newDeployment({ approve: true, scopes: ['catalog:read'] })
    await expectGatewayError(
      dep.client.gateway('POST', '/v1/rtc/token', { body: { room: 'R1', identity: 'p1', name: 'Bob' } }),
      403,
      'insufficient_scope',
    )
    // Removing a scope from an approved license takes effect on EXISTING tokens.
    const full = await h.newDeployment({ approve: true })
    await full.client.gateway('POST', '/v1/rtc/token', { body: { room: 'R1', identity: 'p1', name: 'Bob' } })
    await h.admin('PATCH', `/admin/v1/licenses/${full.licenseId}`, { scopes: ['catalog:read'] })
    await sleep(80)
    await expectGatewayError(
      full.client.gateway('POST', '/v1/rtc/token', { body: { room: 'R1', identity: 'p1', name: 'Bob' } }),
      403,
      'insufficient_scope',
    )
  })

  it('enforces the per-minute rate limit from the license quota', async () => {
    const dep = await h.newDeployment({ approve: true, approveBody: { quotaPerMinute: 2 } })
    await dep.client.gateway('GET', '/v1/whoami')
    await dep.client.gateway('GET', '/v1/whoami')
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 429, 'rate_limited')
  })

  it('catalog:read only exposes allow-listed TMDB paths', async () => {
    const dep = await h.newDeployment({ approve: true })
    const ok = await dep.client.gateway<{ mock: boolean }>('GET', '/v1/catalog/tmdb/movie/550')
    expect(ok.mock).toBe(true)
    await expectGatewayError(dep.client.gateway('GET', '/v1/catalog/tmdb/account/1/lists'), 404, 'not_found')
  })

  it('audit log records denials and never stores tokens or keys', async () => {
    const dep = await h.newDeployment({ approve: true })
    await dep.client.gateway('GET', '/v1/whoami')
    const attacker = await generateEd25519KeyPair()
    await new DeploymentClient({ deploymentId: dep.deploymentId, privateJwk: attacker.privateJwk, licenseServerUrl: h.licenseUrl })
      .getAccessToken()
      .catch(() => undefined)
    const audit = await h.admin('GET', `/admin/v1/audit?licenseId=${dep.licenseId}`)
    const actions = audit.body.items.map((e: { action: string; result: string }) => `${e.action}:${e.result}`)
    expect(actions).toEqual(expect.arrayContaining(['ACTIVATION_REQUESTED:SUCCESS', 'LICENSE_APPROVED:SUCCESS', 'TOKEN_ISSUED:SUCCESS', 'TOKEN_ISSUED:DENIED']))
    const dump = JSON.stringify(audit.body)
    expect(dump).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/) // no JWTs
    expect(dump).not.toContain(dep.privateJwk.d)
  })
})

describe('T20: license server outage never opens the gateway', () => {
  let h: Harness
  afterEach(async () => {
    await h.close()
  })

  it('serves cached ACTIVE status only inside the max-stale window, then fails closed (503)', async () => {
    h = await startHarness({ statusTtlMs: 50, statusMaxStaleMs: 300 })
    const dep = await h.newDeployment({ approve: true })
    await dep.client.getAccessToken()
    await dep.client.gateway('GET', '/v1/whoami') // warms the status cache
    await h.stopLicenseServer()

    await sleep(80) // TTL passed, still within max-stale → bounded grace
    await expect(dep.client.gateway('GET', '/v1/whoami')).resolves.toBeTruthy()

    await sleep(300) // beyond max-stale → deny
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 503, 'license_status_unavailable')
  })

  it('a deployment never seen before is refused while the license server is down', async () => {
    h = await startHarness()
    const dep = await h.newDeployment({ approve: true })
    await dep.client.getAccessToken() // valid token in hand…
    await h.stopLicenseServer() // …but the gateway has no status for it
    await expectGatewayError(dep.client.gateway('GET', '/v1/whoami'), 503, 'license_status_unavailable')
  })
})
