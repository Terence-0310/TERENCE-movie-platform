// License server entrypoint:  npx tsx services/license-server/src/server.ts
// Env: see services/license-server/.env.example and docs/LICENSE_SYSTEM.md.

import { createServer } from 'node:http'
import pino from 'pino'
import { createLicenseApp } from './app'
import { loadConfig } from './config'
import { MemoryLicenseStore } from './memory-store'
import { migrate } from './migrate'
import { PgLicenseStore } from './pg-store'
import { LicenseService } from './service'
import { SigningKeys } from './signing-keys'
import type { LicenseStore } from './store'

export async function startLicenseServer(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env)
  const logger = pino({
    name: 'license-server',
    level: env.LOG_LEVEL ?? 'info',
    // Never log credentials even if a future log line includes headers.
    redact: ['req.headers.authorization', 'assertion', 'request', 'access_token'],
  })

  let store: LicenseStore
  if (config.store === 'postgres') {
    const pg = new PgLicenseStore({ connectionString: config.databaseUrl })
    if (env.LICENSE_AUTO_MIGRATE !== 'false') {
      const applied = await migrate(pg.pool)
      if (applied.length) logger.info({ applied }, 'migrations applied')
    }
    store = pg
  } else {
    logger.warn('LICENSE_STORE=memory — state is lost on restart (demo/tests only)')
    store = new MemoryLicenseStore()
  }

  let keys: SigningKeys
  if (config.signingKeys) {
    keys = await SigningKeys.fromEnv(config.signingKeys)
  } else {
    // Only reachable outside production (config.ts refuses it there).
    logger.warn('No LICENSE_SIGNING_KEYS — using an EPHEMERAL key; tokens die with this process')
    keys = await SigningKeys.ephemeral()
  }

  const service = new LicenseService(store, keys, config)
  const router = createLicenseApp({ config, service, store, keys, logger })
  const server = createServer(router.listener)
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000

  const sweep = setInterval(() => {
    service.expireDue().catch((err) => logger.error({ err: (err as Error).message }, 'expiry sweep failed'))
    store.purgeExpired(new Date()).catch(() => undefined)
  }, 60_000)
  sweep.unref()

  await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve))
  logger.info({ port: config.port, issuer: config.issuer, kid: keys.currentKid, store: config.store }, 'license server listening')

  const close = async () => {
    clearInterval(sweep)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await store.close()
  }
  return { server, close, service, store, keys }
}

if (require.main === module) {
  startLicenseServer().then(
    ({ close }) => {
      for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.on(sig, () => close().finally(() => process.exit(0)))
      }
    },
    (err) => {
      console.error(`[license-server] failed to start: ${(err as Error).message}`)
      process.exit(1)
    },
  )
}
