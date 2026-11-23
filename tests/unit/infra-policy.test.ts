// T15 + secret hygiene, checked on the committed infrastructure files:
//   • production data stores (PostgreSQL, Redis, Elasticsearch, license DB) publish no port
//   • license services bind only to 127.0.0.1 (reachable through the host nginx)
//   • the license DB network has no Internet route
//   • the public nginx vhost does not expose /admin or /internal
//   • images never receive env files or key directories

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Minimal block reader for docker-compose: services are 2-space-indented keys under `services:`. */
function serviceBlocks(file: string): Record<string, string> {
  const text = readFileSync(file, 'utf8')
  const start = text.indexOf('\nservices:')
  const body = text.slice(start + 1).split(/\n(?=[a-z][a-z_-]*:)/)[0]
  const blocks: Record<string, string> = {}
  let current = ''
  for (const line of body.split('\n').slice(1)) {
    const m = /^ {2}([a-z][a-z0-9_-]*):\s*$/.exec(line)
    if (m) {
      current = m[1]
      blocks[current] = ''
    } else if (current) blocks[current] += line + '\n'
  }
  return blocks
}

const portsOf = (block: string) => {
  const m = /\n {4}ports:\s*(\[[^\]]*\]|(?:\n {6}- .*)+)/.exec('\n' + block)
  return m ? m[1] : null
}

describe('T15: production data stores are not reachable from the Internet', () => {
  it('docker-compose.prod.yml publishes no port for db / redis / elasticsearch / app', () => {
    const s = serviceBlocks('docker-compose.prod.yml')
    for (const name of ['db', 'redis', 'elasticsearch', 'app']) {
      expect(s[name], `${name} service exists`).toBeDefined()
      expect(portsOf(s[name]), `${name} must not publish ports`).toBeNull()
    }
    expect(s.db).toMatch(/networks: \[backend\]/)
    // Positive control: the parser does see published ports (the reverse proxy has them).
    expect(portsOf(s.caddy)).toMatch(/"80:80"/)
  })

  it('license stack: DB unpublished on an internal network, services on 127.0.0.1 only', () => {
    const file = 'deploy/license/docker-compose.license.yml'
    const s = serviceBlocks(file)
    expect(portsOf(s['license-db'])).toBeNull()
    expect(s['license-db']).toMatch(/networks: \[license_private\]/)
    expect(readFileSync(file, 'utf8')).toMatch(/license_private: \{ internal: true \}/)
    for (const name of ['license-server', 'gateway']) {
      const ports = portsOf(s[name]) ?? ''
      for (const mapping of ports.match(/"[^"]+"/g) ?? []) expect(mapping, `${name} ${mapping}`).toMatch(/^"127\.0\.0\.1:/)
    }
    // Gateway never joins the DB network.
    expect(s.gateway).not.toMatch(/license_private/)
  })

  it('public nginx vhost hides the admin and internal APIs', () => {
    const conf = readFileSync('deploy/license/nginx-license.conf', 'utf8')
    expect(conf).toMatch(/location \/admin\/\s+\{ return 404; \}/)
    expect(conf).toMatch(/location \/internal\/ \{ return 404; \}/)
  })
})

describe('secret hygiene of build inputs', () => {
  it('every Docker build context excludes env files and license keys', () => {
    for (const f of ['.dockerignore', 'Dockerfile.prod.dockerignore', 'Dockerfile.render.dockerignore']) {
      const text = readFileSync(f, 'utf8')
      expect(text, f).toMatch(/^\.license\/$/m)
      expect(text, f).toMatch(/^\.env/m)
    }
    expect(readFileSync('Dockerfile.license.dockerignore', 'utf8')).toMatch(/^\*$/m) // allow-list
  })

  it('git ignores env files, key directories and license secrets', () => {
    const gi = readFileSync('.gitignore', 'utf8')
    for (const pattern of ['.env', '.env.*', '/.license/', '/deploy/license/secrets/', '*.pem', '*.key']) {
      expect(gi.split(/\r?\n/)).toContain(pattern)
    }
  })

  it('templates contain no values for secret variables', () => {
    const secretKeys = /^(TERENCE_DEPLOYMENT_KEY|TERENCE_LICENSE_ADMIN_KEY|MFA_ENCRYPTION_KEY|LIVEKIT_API_SECRET|LICENSE_DB_PASSWORD|NEXTAUTH_SECRET|SEPAY_WEBHOOK_API_KEY|TMDB_API_KEY)=(.*)$/
    for (const f of ['.env.example', 'deploy/license/env.license.example']) {
      for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = secretKeys.exec(line)
        if (m) expect(m[2].trim(), `${f}: ${m[1]}`).toMatch(/^(|<.*>|change-me.*|your-.*)$/)
      }
    }
  })
})
