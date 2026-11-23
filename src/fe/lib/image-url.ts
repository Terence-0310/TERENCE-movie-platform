// ============================================
// Display-size image URLs for cards, previews, rankings and the hero strip
// ============================================
// Next's image optimiser is disabled (next.config.mjs: unoptimized). The
// catalog images from OPhim/KKPhim (phimimg.com…) are served at original size
// — posters are 2000×3000 and up to 1.4 MB, most of the home page weight. So:
//   - TMDB URLs: switch the size segment (TMDB resizes on its CDN)
//   - OPhim/KKPhim URLs: our own /api/img route (allow-listed hosts, WebP)
//   - anything else: unchanged
// Callers keep the original URL as a fallback if the resized one fails.
// NEXT_PUBLIC_IMAGE_RESIZER=off turns the /api/img rewrite off.

const TMDB_SIZES = [92, 154, 185, 342, 500, 780, 1280] as const
/** Must match ALLOWED_WIDTHS in app/api/img/route.ts. */
const RESIZE_WIDTHS = [64, 128, 256, 384, 512, 640, 828, 1080] as const
const CATALOG_HOSTS = /(^|\.)(phimimg\.com|ophim\.live|phimapi\.com|ophim1\.com|ophim17\.cc|ophim18\.cc|kkphim\.com)$/i
const RESIZER = process.env.NEXT_PUBLIC_IMAGE_RESIZER ?? 'on'

function pick<T extends number>(sizes: readonly T[], px: number): T | null {
  return sizes.find((s) => s >= px) ?? null
}

/** URL of `src` scaled for a box `width` CSS px wide (2× for sharp screens). */
export function sizedImage(src: string | null | undefined, width: number): string {
  if (!src) return '/placeholder.jpg'
  if (!/^https?:\/\//i.test(src)) return src // local asset or already rewritten
  const px = Math.round(width * 2)

  const tmdb = src.match(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)(original|w\d+)(\/.+)$/)
  if (tmdb) {
    const s = pick(TMDB_SIZES, px)
    return `${tmdb[1]}${s ? `w${s}` : 'original'}${tmdb[3]}`
  }

  if (RESIZER === 'off') return src
  let host = ''
  try { host = new URL(src).hostname } catch { return src }
  if (!CATALOG_HOSTS.test(host)) return src
  const w = pick(RESIZE_WIDTHS, px) ?? RESIZE_WIDTHS[RESIZE_WIDTHS.length - 1]
  return `/api/img?src=${encodeURIComponent(src)}&w=${w}`
}
