#!/usr/bin/env node
// ============================================
// T16 — no secrets / server-only code in the browser bundle
// ============================================
// Run after `next build`:  npm run license:check-bundle
// Scans .next/static (everything a browser can download) for:
//   1. the VALUES of server-side secret env vars present at build time
//      (CI builds with canary values so a leak is detectable)
//   2. private-key material (PEM blocks, JWKs with a "d" member)
//   3. markers of server-only license code (signed-request types)
// Exits 1 on any finding. Never prints the secret values themselves.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('.next/static')
const SECRET_ENV = [
  'TERENCE_DEPLOYMENT_KEY', 'TERENCE_LICENSE_ADMIN_KEY', 'LICENSE_SIGNING_KEYS', 'GATEWAY_SERVICE_KEY',
  'MFA_ENCRYPTION_KEY', 'NEXTAUTH_SECRET', 'LIVEKIT_API_SECRET', 'SEPAY_WEBHOOK_API_KEY', 'SEPAY_WEBHOOK_SECRET',
  'TMDB_API_KEY', 'TMDB_READ_ACCESS_TOKEN', 'GOOGLE_CLIENT_SECRET', 'SMTP_PASS', 'CRON_SECRET',
  'AWS_SECRET_ACCESS_KEY', 'ELASTICSEARCH_API_KEY', 'GEMINI_API_KEY', 'DATABASE_URL', 'REDIS_URL',
]
const PATTERNS = [
  ['PEM private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Ed25519 private JWK', /"crv"\s*:\s*"Ed25519"[^}]{0,200}"d"\s*:\s*"[A-Za-z0-9_-]{43}"|"d"\s*:\s*"[A-Za-z0-9_-]{43}"[^}]{0,200}"crv"\s*:\s*"Ed25519"/],
  ['license service-assertion code', /terence-service\+jwt|terence-token-request\+jwt/],
]

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (/\.(js|css|json|html|txt|map)$/.test(name)) yield p
  }
}

let scanned = 0
const findings = []
const secrets = SECRET_ENV.map((k) => [k, process.env[k]]).filter(([, v]) => v && v.length >= 12)

try {
  statSync(ROOT)
} catch {
  console.error('No .next/static — run `npm run build` first.')
  process.exit(2)
}

for (const file of files(ROOT)) {
  const text = readFileSync(file, 'utf8')
  scanned++
  for (const [name, value] of secrets) {
    if (text.includes(value)) findings.push(`${path.relative('.', file)}: value of ${name}`)
  }
  for (const [label, re] of PATTERNS) {
    if (re.test(text)) findings.push(`${path.relative('.', file)}: ${label}`)
  }
}

console.log(`Scanned ${scanned} client files; checked ${secrets.length} secret env values + ${PATTERNS.length} patterns.`)
if (findings.length) {
  console.error('FOUND in the client bundle:\n  ' + findings.join('\n  '))
  process.exit(1)
}
console.log('OK — no secrets, private keys or server-only license code in the client bundle.')
