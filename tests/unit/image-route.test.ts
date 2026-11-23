// ============================================
// Unit Tests — GET /api/img (catalog image resizer)
// ============================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import sharp from 'sharp'
import { GET, isAllowedSource } from '@/app/api/img/route'
import { createMockRequest } from '@/tests/helpers/mock-request'

const get = (qs: string) => GET(createMockRequest(`/api/img?${qs}`))
const SRC = encodeURIComponent('https://phimimg.com/uploads/movies/test-poster.jpg')

describe('isAllowedSource', () => {
  it('accepts catalog hosts and their subdomains only', () => {
    expect(isAllowedSource('https://phimimg.com/a.jpg')).not.toBeNull()
    expect(isAllowedSource('https://img.ophim.live/a.jpg')).not.toBeNull()
    expect(isAllowedSource('https://evilphimimg.com/a.jpg')).toBeNull()
    expect(isAllowedSource('https://phimimg.com.evil.io/a.jpg')).toBeNull()
    expect(isAllowedSource('file:///etc/passwd')).toBeNull()
    expect(isAllowedSource('not a url')).toBeNull()
  })
})

describe('GET /api/img', () => {
  const fetchMock = vi.fn()
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => vi.unstubAllGlobals())

  it('rejects other hosts and widths outside the list', async () => {
    expect((await get(`src=${encodeURIComponent('https://example.com/a.jpg')}&w=256`)).status).toBe(400)
    expect((await get(`src=${SRC}&w=300`)).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns a resized WebP with a long browser cache, and serves repeats from memory', async () => {
    const big = await sharp({ create: { width: 2000, height: 3000, channels: 3, background: '#336699' } }).jpeg().toBuffer()
    fetchMock.mockResolvedValue(new Response(new Uint8Array(big), { headers: { 'content-type': 'image/jpeg' } }))

    const res = await get(`src=${SRC}&w=256`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(res.headers.get('cache-control')).toContain('immutable')
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    expect(meta.width).toBe(256)
    expect(meta.format).toBe('webp')

    expect((await get(`src=${SRC}&w=256`)).status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not follow an upstream redirect to a host outside the allowlist (SSRF)', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }))
    const res = await get(`src=${encodeURIComponent('https://phimimg.com/redirecting.jpg')}&w=128`)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://phimimg.com/redirecting.jpg')
  })

  it('follows a redirect that stays on an allowed host', async () => {
    const img = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#000' } }).jpeg().toBuffer()
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: 'https://img.ophim.live/moved.jpg' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(img), { headers: { 'content-type': 'image/jpeg' } }))
    const res = await get(`src=${encodeURIComponent('https://phimimg.com/moved.jpg')}&w=128`)
    expect(res.status).toBe(200)
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://img.ophim.live/moved.jpg')
  })

  it('redirects to the original when the upstream fails', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 500 }))
    const res = await get(`src=${encodeURIComponent('https://phimimg.com/other.jpg')}&w=128`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://phimimg.com/other.jpg')
  })
})
