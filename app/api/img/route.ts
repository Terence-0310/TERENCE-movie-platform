// ============================================
// GET /api/img?src=<url>&w=<width> — resize catalog images (OPhim/KKPhim)
// ============================================
// The catalog posters are served at original size (2000×3000, up to 1.4 MB);
// a 200 px card needs ~20 KB. Next's own optimiser stays disabled
// (next.config.mjs) so it can't be used as an open proxy and TMDB images —
// already resized by TMDB's CDN — are left alone.
//
// Only allow-listed hosts and a fixed set of widths are accepted. Results are
// kept in a small in-memory LRU and sent with a 30-day browser cache. Any
// failure (sharp missing, upstream error, non-image) falls back to a 302 to
// the original URL, so the worst case is the old behaviour.

import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'

export const ALLOWED_HOST_SUFFIXES = ['phimimg.com', 'ophim.live', 'phimapi.com', 'ophim1.com', 'ophim17.cc', 'ophim18.cc', 'kkphim.com']
export const ALLOWED_WIDTHS = [64, 128, 256, 384, 512, 640, 828, 1080] as const

const MAX_SOURCE_BYTES = 10 * 1024 * 1024
const CACHE_MAX_ENTRIES = 400
const CACHE_MAX_BYTES = 40 * 1024 * 1024
const BROWSER_CACHE = 'public, max-age=2592000, immutable'

const cache = new Map<string, Buffer>()
let cacheBytes = 0
const inflight = new Map<string, Promise<Buffer>>()

function remember(key: string, buf: Buffer) {
  cache.set(key, buf)
  cacheBytes += buf.length
  for (const [k, v] of cache) {
    if (cache.size <= CACHE_MAX_ENTRIES && cacheBytes <= CACHE_MAX_BYTES) break
    cache.delete(k)
    cacheBytes -= v.length
  }
}

export function isAllowedSource(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const host = u.hostname.toLowerCase()
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`)) ? u : null
  } catch {
    return null
  }
}

// Follow redirects by hand so every hop is re-checked against the allowlist —
// an allowed CDN must not be able to bounce the server to an internal address.
async function fetchAllowed(src: URL): Promise<Response> {
  let url = src
  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'manual' })
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!location) return res
    const next = isAllowedSource(new URL(location, url).href)
    if (!next) throw new Error('redirect host not allowed')
    url = next
  }
  throw new Error('too many redirects')
}

async function resize(src: URL, width: number): Promise<Buffer> {
  const res = await fetchAllowed(src)
  if (!res.ok) throw new Error(`upstream ${res.status}`)
  if (!(res.headers.get('content-type') ?? '').startsWith('image/')) throw new Error('not an image')
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > MAX_SOURCE_BYTES) throw new Error('too large')
  const input = Buffer.from(await res.arrayBuffer())
  if (input.length > MAX_SOURCE_BYTES) throw new Error('too large')
  const { default: sharp } = await import('sharp')
  return sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 72 })
    .toBuffer()
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const raw = sp.get('src') ?? ''
  const width = Number(sp.get('w'))
  const src = isAllowedSource(raw)
  if (!src) return NextResponse.json({ error: 'src not allowed' }, { status: 400 })
  if (!(ALLOWED_WIDTHS as readonly number[]).includes(width)) {
    return NextResponse.json({ error: `w must be one of ${ALLOWED_WIDTHS.join(', ')}` }, { status: 400 })
  }

  const key = `${src.href}|${width}`
  try {
    let buf = cache.get(key)
    if (!buf) {
      let job = inflight.get(key)
      if (!job) {
        job = resize(src, width).finally(() => inflight.delete(key))
        inflight.set(key, job)
      }
      buf = await job
      remember(key, buf)
    }
    return new NextResponse(new Uint8Array(buf), {
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': BROWSER_CACHE, 'Content-Length': String(buf.length) },
    })
  } catch {
    return NextResponse.redirect(src.href, { status: 302 })
  }
}
