// ============================================
// Protected upstream capabilities
// ============================================
// The gateway exposes CAPABILITIES, not raw credentials:
//   rtc:token    → a LiveKit token for ONE room inside the caller's namespace
//   rtc:data     → a data message into a room inside the caller's namespace
//   catalog:read → read-only TMDB metadata on an allow-listed set of paths
//
// Resource ownership: room names are prefixed with a namespace derived from
// the deployment id, so one licensed deployment can never mint a token for,
// or message, another deployment's rooms.

import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'
import { z } from 'zod'
import type { GatewayConfig } from './config'
import { GatewayError } from './authorize'

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

export const rtcTokenSchema = z.object({
  room: z.string().regex(SAFE_ID),
  identity: z.string().regex(SAFE_ID),
  name: z.string().trim().min(1).max(64),
  ttlSeconds: z.number().int().min(60).max(14_400).default(14_400),
  canPublish: z.boolean().default(true),
})

export const rtcDataSchema = z.object({
  room: z.string().regex(SAFE_ID),
  payload: z.record(z.string(), z.unknown()),
  destinationIdentities: z.array(z.string().regex(SAFE_ID)).max(50).optional(),
  topic: z.string().regex(SAFE_ID).default('wp-sync'),
})

/** `dep_<32 hex>` → `d<first 16 hex>`; stable and collision-resistant enough per owner. */
export function roomNamespace(deploymentId: string): string {
  const hex = deploymentId.replace(/^dep_/, '').replace(/[^a-f0-9]/g, '')
  return `d${hex.slice(0, 16)}`
}

export function namespacedRoom(deploymentId: string, room: string): string {
  return `${roomNamespace(deploymentId)}__${room}`
}

/** Keys accepted by LiveKit's `livekit-server --dev` (public, documented dev defaults). */
const DEV_LIVEKIT = { apiKey: 'devkey', apiSecret: 'secret' }

export function createUpstreams(config: GatewayConfig, fetchImpl: typeof fetch = fetch) {
  const livekit = config.upstreamMode === 'mock' ? DEV_LIVEKIT : config.livekit

  function requireLivekit() {
    if (!livekit.apiKey || !livekit.apiSecret) {
      throw new GatewayError(503, 'upstream_not_configured', 'RTC upstream is not configured on the gateway')
    }
    return { apiKey: livekit.apiKey, apiSecret: livekit.apiSecret }
  }

  return {
    async rtcToken(deploymentId: string, input: z.infer<typeof rtcTokenSchema>) {
      const { apiKey, apiSecret } = requireLivekit()
      const room = namespacedRoom(deploymentId, input.room)
      const at = new AccessToken(apiKey, apiSecret, { identity: input.identity, name: input.name, ttl: input.ttlSeconds })
      at.addGrant({
        roomJoin: true,
        room,
        canPublish: input.canPublish,
        canSubscribe: true,
        canPublishData: true,
      })
      return { token: await at.toJwt(), room, expiresIn: input.ttlSeconds }
    },

    async rtcData(deploymentId: string, input: z.infer<typeof rtcDataSchema>) {
      const room = namespacedRoom(deploymentId, input.room)
      const data = new TextEncoder().encode(JSON.stringify(input.payload))
      if (data.byteLength > 16 * 1024) throw new GatewayError(413, 'payload_too_large', 'RTC data payload exceeds 16 KB')
      if (config.upstreamMode === 'mock') return { delivered: false, mock: true, room }
      const { apiKey, apiSecret } = requireLivekit()
      if (!config.livekit.httpUrl) throw new GatewayError(503, 'upstream_not_configured', 'LIVEKIT_HTTP_URL is not set')
      const svc = new RoomServiceClient(config.livekit.httpUrl, apiKey, apiSecret)
      await svc.sendData(room, data, 0, { destinationIdentities: input.destinationIdentities, topic: input.topic })
      return { delivered: true, room }
    },

    async tmdb(path: string, query: URLSearchParams) {
      if (!TMDB_PATH.test(path)) throw new GatewayError(404, 'not_found', 'Catalog path is not exposed')
      const params = new URLSearchParams()
      let n = 0
      for (const [k, v] of query) {
        if (k === 'api_key' || !/^[a-z_]{1,32}$/.test(k) || v.length > 200) continue
        if (++n > 20) break
        params.set(k, v)
      }
      if (config.upstreamMode === 'mock') return { status: 200, body: mockTmdb(path, params) }

      const { apiKey, readAccessToken, baseUrl } = config.tmdb
      if (!apiKey && !readAccessToken) throw new GatewayError(503, 'upstream_not_configured', 'Catalog upstream is not configured')
      if (apiKey) params.set('api_key', apiKey)
      const res = await fetchImpl(`${baseUrl}/${path}?${params}`, {
        headers: {
          Accept: 'application/json',
          ...(readAccessToken ? { Authorization: `Bearer ${readAccessToken}` } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      }).catch(() => {
        throw new GatewayError(502, 'upstream_error', 'Catalog upstream unreachable')
      })
      const text = await res.text()
      if (text.length > 2 * 1024 * 1024) throw new GatewayError(502, 'upstream_error', 'Upstream response too large')
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        throw new GatewayError(502, 'upstream_error', 'Upstream returned non-JSON')
      }
      // Pass through 2xx and 404 (callers handle "not found"); hide other upstream details.
      if (res.ok || res.status === 404) return { status: res.status, body }
      throw new GatewayError(502, 'upstream_error', `Catalog upstream returned ${res.status}`)
    },
  }
}

const TMDB_PATH =
  /^(movie|tv|person|search|trending|discover|genre|collection|configuration|find)(\/[A-Za-z0-9_-]{1,64}){0,5}$/

function mockTmdb(path: string, params: URLSearchParams) {
  const id = Number(path.split('/')[1]) || 1
  if (/^(movie|tv)\/\d+$/.test(path)) {
    return {
      id,
      title: `Demo title #${id}`,
      name: `Demo title #${id}`,
      overview: 'Mock metadata served by the gateway in demo mode (no TMDB credentials involved).',
      poster_path: null,
      backdrop_path: null,
      vote_average: 7.5,
      genres: [{ id: 18, name: 'Drama' }],
      mock: true,
    }
  }
  return {
    page: Number(params.get('page')) || 1,
    results: [1, 2, 3].map((i) => ({ id: i, title: `Demo title #${i}`, name: `Demo title #${i}`, poster_path: null })),
    total_pages: 1,
    total_results: 3,
    mock: true,
  }
}
