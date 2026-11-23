// ============================================
// License CLI — operator tooling
// ============================================
//   npm run license -- keygen      [--out .license/deployment-key.json]
//   npm run license -- request     --server URL --name NAME --email EMAIL [--env demo] [--domain d] [--scopes "rtc:token catalog:read"]
//   npm run license -- status      --server URL
//   npm run license -- signing-key [--kid k2026-11] [--prepend existing.json]   (license-server owner)
//   npm run license -- service-key --id gateway --roles status:read,events:write (gateway / admin BFF)
//
// Private keys are written to files with mode 0600 and NEVER printed unless
// --print-private is passed explicitly. .license/ is git-ignored.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DeploymentClient, requestActivation } from '../services/shared/deployment-client'
import { generateEd25519KeyPair, jwkThumbprint, parsePrivateJwk, toPublicJwk } from '../services/shared/keys'
import { DEPLOYMENT_ENVIRONMENTS, type DeploymentEnvironment } from '../services/shared/protocol'

const DIR = '.license'
const KEY_FILE = path.join(DIR, 'deployment-key.json')
const STATE_FILE = path.join(DIR, 'deployment.json')

function args() {
  const out: Record<string, string> = {}
  const argv = process.argv.slice(3)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[a.slice(2)] = next
      i++
    } else out[a.slice(2)] = 'true'
  }
  return out
}

function writeSecret(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  if (existsSync(file)) throw new Error(`${file} already exists — refusing to overwrite a key`)
  writeFileSync(file, content, { mode: 0o600 })
}

function readKey(file = KEY_FILE) {
  if (!existsSync(file)) throw new Error(`${file} not found — run "npm run license -- keygen" first`)
  return parsePrivateJwk(readFileSync(file, 'utf8'))
}

async function main() {
  const cmd = process.argv[2]
  const a = args()

  switch (cmd) {
    case 'keygen': {
      const out = a.out ?? KEY_FILE
      const { privateJwk, publicJwk } = await generateEd25519KeyPair()
      writeSecret(out, JSON.stringify(privateJwk))
      console.log(`Private key written to ${out} (mode 600, git-ignored). Keep it secret.`)
      console.log('Public JWK  :', JSON.stringify(publicJwk))
      console.log('Thumbprint  :', await jwkThumbprint(publicJwk))
      console.log(`Env value   : TERENCE_DEPLOYMENT_KEY=$(base64url of ${out}) — see docs/ACTIVATION_FLOW.md`)
      if (a['print-private'] === 'true') console.log('TERENCE_DEPLOYMENT_KEY=' + Buffer.from(JSON.stringify(privateJwk)).toString('base64url'))
      return
    }

    case 'request': {
      if (!a.server || !a.name || !a.email) throw new Error('--server, --name and --email are required')
      const environment = (a.env ?? 'development') as DeploymentEnvironment
      if (!DEPLOYMENT_ENVIRONMENTS.includes(environment)) throw new Error(`--env must be one of ${DEPLOYMENT_ENVIRONMENTS.join(', ')}`)
      const result = await requestActivation({
        licenseServerUrl: a.server,
        privateJwk: readKey(a.key),
        name: a.name,
        contactEmail: a.email,
        environment,
        domain: a.domain,
        requestedScopes: (a.scopes ?? 'rtc:token rtc:data catalog:read').split(/[\s,]+/).filter(Boolean),
      })
      mkdirSync(DIR, { recursive: true })
      writeFileSync(STATE_FILE, JSON.stringify({ server: a.server, ...result }, null, 2))
      console.log('Activation requested — status', result.status)
      console.log('  deploymentId:', result.deploymentId)
      console.log('  licenseId   :', result.licenseId)
      console.log('Ask the owner to approve it, then set TERENCE_DEPLOYMENT_ID and check with "npm run license -- status".')
      return
    }

    case 'status': {
      const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {}
      const server = a.server ?? state.server
      const deploymentId = a.deployment ?? state.deploymentId
      if (!server || !deploymentId) throw new Error('--server and --deployment are required (or run "request" first)')
      const client = new DeploymentClient({ deploymentId, privateJwk: readKey(a.key), licenseServerUrl: server })
      console.log(JSON.stringify(await client.status(), null, 2))
      return
    }

    case 'signing-key': {
      const kid = a.kid ?? `k${new Date().toISOString().slice(0, 7)}-${Date.now().toString(36)}`
      const { privateJwk } = await generateEd25519KeyPair(kid)
      const existing = a.prepend ? (JSON.parse(readFileSync(a.prepend, 'utf8')) as unknown[]) : []
      const out = a.out ?? path.join(DIR, `signing-keys-${kid}.json`)
      writeSecret(out, JSON.stringify([privateJwk, ...existing]))
      console.log(`LICENSE_SIGNING_KEYS file written to ${out} (new signer kid=${kid}${existing.length ? `, ${existing.length} previous key(s) kept for verification` : ''}).`)
      console.log('Rotation: deploy this file, wait > 15 min (max token lifetime), then drop the old key.')
      return
    }

    case 'service-key': {
      if (!a.id || !a.roles) throw new Error('--id and --roles are required')
      const { privateJwk, publicJwk } = await generateEd25519KeyPair()
      const out = a.out ?? path.join(DIR, `service-${a.id}.json`)
      writeSecret(out, JSON.stringify(privateJwk))
      console.log(`Private key for service "${a.id}" written to ${out}.`)
      console.log('Add this entry to LICENSE_TRUSTED_SERVICES on the license server:')
      console.log(JSON.stringify({ id: a.id, jwk: toPublicJwk(publicJwk), roles: a.roles.split(',') }))
      return
    }

    default:
      console.log('Usage: npm run license -- <keygen|request|status|signing-key|service-key> [options]  (see scripts/license-cli.ts)')
      process.exitCode = cmd ? 1 : 0
  }
}

main().catch((err) => {
  console.error(`license: ${(err as Error).message}`)
  process.exit(1)
})
