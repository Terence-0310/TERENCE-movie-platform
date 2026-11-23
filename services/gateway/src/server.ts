// Gateway entrypoint:  npx tsx services/gateway/src/server.ts
// Env: see services/gateway/.env.example and docs/LICENSE_SYSTEM.md.

import { createServer } from 'node:http'
import { createRemoteJWKSet } from 'jose'
import pino from 'pino'
import { FixedWindowCounter } from '../../shared/rate-limiter'
import { MemoryReplayCache } from '../../shared/replay-cache'
import { createGatewayApp } from './app'
import { loadGatewayConfig } from './config'
import { SecurityEventReporter } from './events'
import { LicenseStatusClient } from './status-client'
import { createUpstreams } from './upstreams'

export async function startGateway(env: NodeJS.ProcessEnv = process.env) {
  const config = loadGatewayConfig(env)
  const logger = pino({
    name: 'gateway',
    level: env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'req.headers.dpop'],
  })

  const service = {
    baseUrl: config.licenseInternalUrl,
    issuer: config.licenseIssuer,
    serviceId: config.serviceId,
    serviceKey: config.serviceKey,
  }
  const status = new LicenseStatusClient({
    ...service,
    ttlMs: config.statusCacheTtlMs,
    maxStaleMs: config.statusMaxStaleMs,
    onDegraded: (info) => logger.warn(info, 'license server unreachable — using cached status within max-stale window'),
  })
  const events = new SecurityEventReporter(service)

  const router = createGatewayApp({
    authorizeDeps: {
      // Keys are cached; an unknown kid triggers a refetch (rotation). If the
      // JWKS cannot be fetched and the cache is cold, verification fails → deny.
      jwks: createRemoteJWKSet(new URL(config.jwksUrl), { cooldownDuration: 30_000, cacheMaxAge: 600_000 }),
      issuer: config.licenseIssuer,
      audience: config.audience,
      publicUrls: config.publicUrls,
      status,
      replay: new MemoryReplayCache(),
      counters: new FixedWindowCounter(),
    },
    upstreams: createUpstreams(config),
    logger,
    trustProxy: config.trustProxy,
    events,
  })

  const server = createServer(router.listener)
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000
  await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve))
  logger.info({ port: config.port, publicUrls: config.publicUrls, mode: config.upstreamMode }, 'gateway listening')

  return {
    server,
    close: async () => {
      events.stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

if (require.main === module) {
  startGateway().then(
    ({ close }) => {
      for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.on(sig, () => close().finally(() => process.exit(0)))
      }
    },
    (err) => {
      console.error(`[gateway] failed to start: ${(err as Error).message}`)
      process.exit(1)
    },
  )
}
