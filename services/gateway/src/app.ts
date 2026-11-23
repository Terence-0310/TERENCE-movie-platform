// ============================================
// Protected gateway HTTP API
// ============================================
//   GET  /health                    liveness (no auth)
//   GET  /v1/whoami                 any valid licensed call → identity echo
//   POST /v1/rtc/token              scope rtc:token
//   POST /v1/rtc/data               scope rtc:data
//   GET  /v1/catalog/tmdb/*         scope catalog:read
// Anything else → 404. Every denial is logged and reported to the license
// server's security-event log (best effort, never blocks the response).

import type { Logger } from 'pino'
import { HttpError, Router, objectBody, type RequestContext } from '../../shared/http'
import type { LicenseScope } from '../../shared/protocol'
import { authorize, GatewayError, type AuthorizeDeps } from './authorize'
import { createUpstreams, rtcDataSchema, rtcTokenSchema } from './upstreams'
import type { SecurityEventReporter } from './events'

export function createGatewayApp(deps: {
  authorizeDeps: AuthorizeDeps
  upstreams: ReturnType<typeof createUpstreams>
  logger: Logger
  trustProxy: boolean
  events?: SecurityEventReporter
}) {
  const { authorizeDeps, upstreams, logger, events } = deps

  const router = new Router({
    logger,
    trustProxy: deps.trustProxy,
    maxBodyBytes: 32 * 1024,
    mapError: (err) => {
      if (err instanceof GatewayError) {
        const headers: Record<string, string> = {}
        if (err.status === 401) headers['WWW-Authenticate'] = `DPoP error="${err.code}", algs="EdDSA"`
        if (err.status === 429) headers['Retry-After'] = '60'
        return new HttpError(err.status, err.code, err.message, headers)
      }
      return undefined
    },
  })

  /** Wrap a handler with authorization + denial reporting. */
  const guarded =
    (scope: LicenseScope | null, fn: (ctx: RequestContext, call: Awaited<ReturnType<typeof authorize>>) => Promise<{ status?: number; body: unknown }>) =>
    async (ctx: RequestContext) => {
      let call
      try {
        call = await authorize(ctx, scope, authorizeDeps)
      } catch (err) {
        if (err instanceof GatewayError) {
          logger.warn({ code: err.code, path: ctx.path, ip: ctx.ip, ...err.context }, 'gateway denied')
          events?.report({ code: err.code, status: err.status, path: ctx.path, ip: ctx.ip, ...err.context })
        }
        throw err
      }
      return fn(ctx, call)
    }

  const parse = <T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, ctx: RequestContext): T => {
    const r = schema.safeParse(objectBody(ctx))
    if (!r.success) throw new HttpError(400, 'invalid_request', 'Request body failed validation')
    return r.data
  }

  router.get('/health', () => ({ body: { status: 'ok' } }))

  router.get(
    '/v1/whoami',
    guarded(null, async (_ctx, call) => ({
      body: { deploymentId: call.deploymentId, licenseId: call.licenseId, scopes: call.scopes },
    })),
  )

  router.post(
    '/v1/rtc/token',
    guarded('rtc:token', async (ctx, call) => ({ body: await upstreams.rtcToken(call.deploymentId, parse(rtcTokenSchema, ctx)) })),
  )

  router.post(
    '/v1/rtc/data',
    guarded('rtc:data', async (ctx, call) => ({ body: await upstreams.rtcData(call.deploymentId, parse(rtcDataSchema, ctx)) })),
  )

  router.get(
    '/v1/catalog/tmdb/*',
    guarded('catalog:read', async (ctx) => upstreams.tmdb(ctx.params['*'], ctx.query)),
  )

  return router
}
