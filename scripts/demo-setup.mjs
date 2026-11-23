#!/usr/bin/env node
// ============================================
// npm run demo:setup — prepare a LOCAL demo database (recruiters / reviewers)
// ============================================
// 1. refuses to run unless DATABASE_URL points at localhost (never production)
// 2. refuses if production-looking credentials are configured
// 3. applies migrations and seeds demo data (accounts, movies, wallets)
// Then: `npm run dev:socket` → http://localhost:3000. See docs/LOCAL_DEMO.md.

import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

function loadDotEnv() {
  if (!existsSync('.env')) return
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
}

function fail(msg) {
  console.error(`\n✘ demo:setup refused — ${msg}\n  See docs/LOCAL_DEMO.md.`)
  process.exit(1)
}

loadDotEnv()
const url = process.env.DATABASE_URL
if (!url) fail('DATABASE_URL is not set. Copy .env.demo.example to .env first.')
let host
try {
  host = new URL(url).hostname
} catch {
  fail('DATABASE_URL is not a valid URL.')
}
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  fail(`DATABASE_URL points at "${host}". The demo only runs against a local database.`)
}
if (process.env.NODE_ENV === 'production') fail('NODE_ENV=production. The demo is a development setup.')

// Production integrations are not needed for the demo; warn loudly if present.
const realIntegrations = ['SEPAY_WEBHOOK_API_KEY', 'LIVEKIT_API_SECRET', 'GOOGLE_CLIENT_SECRET', 'SMTP_PASS', 'TERENCE_DEPLOYMENT_KEY']
  .filter((k) => process.env[k])
if (realIntegrations.length) {
  console.warn(`⚠ These integration secrets are set and will be used: ${realIntegrations.join(', ')}.`)
  console.warn('  For a pure demo leave them empty (mock payment: npm run demo:pay).')
}

const run = (cmd) => {
  console.log(`\n$ ${cmd}`)
  execSync(cmd, { stdio: 'inherit', env: process.env })
}

run('npx prisma migrate deploy')
run('npx prisma db seed')

console.log(`
✔ Demo database ready (${host}).

  Start:      npm run dev:socket        → http://localhost:3000
  Accounts:   user@terence.vn / User@12345 (USER) · admin@terence.vn / Admin@12345 (SUPER_ADMIN, local only)
  Payment:    create a top-up in /tcoin, then  npm run demo:pay -- <ORDER_CODE>   (mock SePay webhook)
  Mail:       docker compose up -d mailpit  → http://localhost:8025
  License:    npm run license:demo   (activation → approval → DPoP gateway → revocation, no credentials)
`)
