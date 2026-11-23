// ============================================
// Minimal JSON HTTP router on node:http
// ============================================
// The license server and gateway are small, security-focused services; a
// framework would add surface without adding much. This router does just:
// method + path matching with :params, a bounded JSON body, uniform error
// responses, request ids and safe default headers.

import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Logger } from 'pino'

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export interface RequestContext {
  req: IncomingMessage
  method: string
  path: string
  /** Raw query string including the leading '?', or '' (signed by service assertions). */
  search: string
  query: URLSearchParams
  params: Record<string, string>
  /** Raw body text ('' when empty). Kept for signature/body-hash checks. */
  rawBody: string
  /** Parsed JSON body, or undefined when the body is empty. */
  body: unknown
  ip: string
  requestId: string
  header(name: string): string | undefined
}

export interface HandlerResult {
  status?: number
  body?: unknown
  headers?: Record<string, string>
}

export type Handler = (ctx: RequestContext) => Promise<HandlerResult> | HandlerResult

interface Route {
  method: string
  segments: string[]
  /** A trailing `*` segment captures the rest of the path as params['*']. */
  wildcard: boolean
  handler: Handler
}

export interface RouterOptions {
  logger: Logger
  /** Trust X-Forwarded-For (only behind a proxy you control). */
  trustProxy?: boolean
  maxBodyBytes?: number
  /** Map unknown errors (e.g. ProtocolError) to an HttpError. */
  mapError?: (err: unknown) => HttpError | undefined
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
}

export class Router {
  private readonly routes: Route[] = []

  constructor(private readonly options: RouterOptions) {}

  add(method: string, pattern: string, handler: Handler): this {
    const segments = pattern.split('/').filter(Boolean)
    const wildcard = segments[segments.length - 1] === '*'
    if (wildcard) segments.pop()
    this.routes.push({ method: method.toUpperCase(), segments, wildcard, handler })
    return this
  }

  get = (p: string, h: Handler) => this.add('GET', p, h)
  post = (p: string, h: Handler) => this.add('POST', p, h)
  patch = (p: string, h: Handler) => this.add('PATCH', p, h)

  private match(method: string, path: string) {
    const parts = path.split('/').filter(Boolean)
    let pathMatched = false
    for (const route of this.routes) {
      if (route.wildcard ? parts.length < route.segments.length : parts.length !== route.segments.length) continue
      const params: Record<string, string> = {}
      let ok = true
      for (let i = 0; i < route.segments.length; i++) {
        const seg = route.segments[i]
        if (seg.startsWith(':')) {
          try {
            params[seg.slice(1)] = decodeURIComponent(parts[i])
          } catch {
            ok = false
            break
          }
        } else if (seg !== parts[i]) {
          ok = false
          break
        }
      }
      if (!ok) continue
      if (route.wildcard) params['*'] = parts.slice(route.segments.length).join('/')
      pathMatched = true
      if (route.method === method) return { route, params }
    }
    return pathMatched ? 'method-not-allowed' : undefined
  }

  /** node:http request listener. */
  listener = async (req: IncomingMessage, res: ServerResponse) => {
    const requestId = randomUUID()
    const started = Date.now()
    const method = (req.method || 'GET').toUpperCase()
    let status = 500
    let url: URL
    try {
      url = new URL(req.url || '/', 'http://internal')
    } catch {
      return send(res, 400, { error: 'invalid_request', message: 'Bad URL', requestId }, {})
    }

    const ip = clientIp(req, this.options.trustProxy)
    const log = this.options.logger.child({ requestId, method, path: url.pathname })

    try {
      const matched = this.match(method, url.pathname)
      if (!matched) throw new HttpError(404, 'not_found', 'Route not found')
      if (matched === 'method-not-allowed') throw new HttpError(405, 'method_not_allowed', 'Method not allowed')

      const rawBody = await readBody(req, this.options.maxBodyBytes ?? 64 * 1024)
      let body: unknown
      if (rawBody.length > 0) {
        const type = (req.headers['content-type'] || '').toLowerCase()
        if (!type.startsWith('application/json')) {
          throw new HttpError(415, 'unsupported_media_type', 'Body must be application/json')
        }
        try {
          body = JSON.parse(rawBody)
        } catch {
          throw new HttpError(400, 'invalid_json', 'Body is not valid JSON')
        }
      }

      const ctx: RequestContext = {
        req,
        method,
        path: url.pathname,
        search: url.search,
        query: url.searchParams,
        params: matched.params,
        rawBody,
        body,
        ip,
        requestId,
        header: (name) => {
          const v = req.headers[name.toLowerCase()]
          return Array.isArray(v) ? v[0] : v
        },
      }
      const result = await matched.route.handler(ctx)
      status = result.status ?? 200
      send(res, status, result.body ?? {}, { 'X-Request-Id': requestId, ...(result.headers ?? {}) })
    } catch (err) {
      const httpErr = err instanceof HttpError ? err : this.options.mapError?.(err)
      if (httpErr) {
        status = httpErr.status
        send(res, status, { error: httpErr.code, message: httpErr.message, requestId }, {
          'X-Request-Id': requestId,
          ...httpErr.headers,
        })
      } else {
        status = 500
        log.error({ err: err instanceof Error ? err.message : String(err) }, 'Unhandled error')
        send(res, 500, { error: 'internal_error', message: 'Internal server error', requestId }, {
          'X-Request-Id': requestId,
        })
      }
    } finally {
      log.info({ status, ms: Date.now() - started }, 'request')
    }
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string>) {
  if (res.headersSent) return
  const text = JSON.stringify(body)
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'Content-Length': Buffer.byteLength(text) })
  res.end(text)
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > limit) {
      reject(new HttpError(413, 'payload_too_large', 'Request body too large'))
      req.resume()
      return
    }
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(413, 'payload_too_large', 'Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function clientIp(req: IncomingMessage, trustProxy?: boolean): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for']
    const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim()
    if (first) return first
  }
  return req.socket.remoteAddress || 'unknown'
}

/** Read a JSON object body or fail with 400. */
export function objectBody(ctx: RequestContext): Record<string, unknown> {
  if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) {
    throw new HttpError(400, 'invalid_request', 'JSON object body required')
  }
  return ctx.body as Record<string, unknown>
}
