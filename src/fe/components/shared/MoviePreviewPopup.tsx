'use client'

// ============================================
// MoviePreviewPopup — hover preview of a movie card (desktop only)
// ============================================
// Rendered in a portal with position: fixed so the horizontal carousels
// (overflow-x: auto, which also clips vertically) can no longer cut it off.
// Centred on the card, clamped inside the viewport, closed on scroll.

import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Image from 'next/image'
import Link from 'next/link'
import { EyeOff, Heart, Info, Play, Star } from 'lucide-react'
import { useFavorite } from '@/src/fe/features/movies/hooks/useFavorite'
import type { MoviePreviewInfo } from './movie-preview'
import { sizedImage } from '@/src/fe/lib/image-url'

const VIEWPORT_MARGIN = 12

interface Props {
  info: MoviePreviewInfo
  anchor: DOMRect
  watchHref: string
  detailHref: string
  /** Movie ref for the favourites API; null hides "Thích" (TMDB-only titles). */
  favoriteRef: string | null
  onWatch?: () => void
  onDetail?: () => void
  /** Shown as "Không quan tâm" (for the "Dành cho bạn" row). */
  onDismiss?: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
}

export function MoviePreviewPopup({
  info, anchor, watchHref, detailHref, favoriteRef, onWatch, onDetail, onDismiss, onMouseEnter, onMouseLeave,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [shown, setShown] = useState(false)
  const [imgFallback, setImgFallback] = useState(false)
  const { favorited, busy, toggle } = useFavorite(favoriteRef, { enabled: !!favoriteRef })

  const width = Math.round(Math.min(420, Math.max(360, anchor.width * 1.55)))

  // Measure, then centre on the card and clamp inside the viewport.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const h = el.offsetHeight
    const vw = window.innerWidth, vh = window.innerHeight
    const left = Math.min(Math.max(VIEWPORT_MARGIN, anchor.left + anchor.width / 2 - width / 2), vw - width - VIEWPORT_MARGIN)
    const top = Math.min(Math.max(VIEWPORT_MARGIN, anchor.top + anchor.height / 2 - h / 2), vh - h - VIEWPORT_MARGIN)
    setPos({ left, top })
    const raf = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(raf)
  }, [anchor, width])

  const meta: Array<{ label: string; tone?: 'accent' | 'warn' }> = []
  if (info.year) meta.push({ label: String(info.year) })
  meta.push({ label: info.isSeries ? 'Phim bộ' : 'Phim lẻ' })
  if (info.quality) meta.push({ label: info.quality, tone: 'accent' })
  if (info.episodeLabel) meta.push({ label: info.episodeLabel })
  if (info.runtime) meta.push({ label: info.runtime })
  for (const v of info.versions) meta.push({ label: v })
  if (info.isTrailer) meta.push({ label: 'Trailer', tone: 'warn' })

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`Xem nhanh: ${info.title}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ width, left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
      className={`fixed z-[200] overflow-hidden rounded-xl border border-white/10 bg-[#111a2e] shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-[opacity,transform] duration-200 ease-out ${
        shown ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
      }`}
    >
      {/* Backdrop */}
      <Link href={detailHref} onClick={onDetail} className="relative block aspect-video w-full bg-zinc-900" tabIndex={-1}>
        <Image
          src={imgFallback ? info.backdrop : sizedImage(info.backdrop, 420)}
          alt=""
          fill
          sizes="420px"
          className="object-cover"
          unoptimized
          onError={() => setImgFallback(true)}
        />
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#111a2e] to-transparent" />
        {onDismiss && (
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDismiss() }}
            title="Không quan tâm"
            aria-label="Không quan tâm"
            className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/80 backdrop-blur-sm transition hover:bg-black/80 hover:text-white"
          >
            <EyeOff className="h-4 w-4" />
          </button>
        )}
      </Link>

      <div className="space-y-3 px-5 pb-5 pt-1">
        <div>
          <h3 className="line-clamp-1 text-[17px] font-bold leading-tight text-white">{info.title}</h3>
          {info.originalTitle && (
            <p className="mt-0.5 line-clamp-1 text-[13px] font-medium text-primary">{info.originalTitle}</p>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <Link
            href={watchHref}
            onClick={onWatch}
            className="flex h-10 min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-primary text-sm font-bold text-teal-950 transition hover:bg-[#1fbda9]"
          >
            <Play className="h-4 w-4 shrink-0 fill-current" /> {info.isTrailer ? 'Xem trailer' : 'Xem ngay'}
          </Link>
          {favoriteRef && (
            <button
              type="button"
              onClick={toggle}
              disabled={busy}
              aria-pressed={favorited}
              className={`flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-semibold transition disabled:opacity-60 ${
                favorited ? 'border-primary/50 bg-primary/15 text-primary' : 'border-white/20 text-white hover:border-white/50 hover:bg-white/5'
              }`}
            >
              <Heart className={`h-4 w-4 ${favorited ? 'fill-primary' : ''}`} /> Thích
            </button>
          )}
          <Link
            href={detailHref}
            onClick={onDetail}
            className="flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/20 px-3 text-sm font-semibold text-white transition hover:border-white/50 hover:bg-white/5"
          >
            <Info className="h-4 w-4" /> Chi tiết
          </Link>
        </div>

        {/* Badges */}
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
          {info.rating > 0 && (
            <span className="flex items-center gap-1 rounded border border-primary/60 px-1.5 py-0.5 text-primary">
              <Star className="h-3 w-3 fill-primary" /> {info.rating.toFixed(1)}
            </span>
          )}
          {meta.map((m) => (
            <span
              key={m.label}
              className={`rounded px-1.5 py-0.5 ${
                m.tone === 'accent' ? 'bg-primary/15 text-primary'
                  : m.tone === 'warn' ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-white/10 text-white/85'
              }`}
            >
              {m.label}
            </span>
          ))}
        </div>

        {info.genres.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-white/70">
            {info.genres.slice(0, 4).map((g, i) => (
              <span key={g} className="flex items-center gap-2">
                {i > 0 && <span className="h-1 w-1 rounded-full bg-white/35" aria-hidden />}
                {g}
              </span>
            ))}
          </p>
        )}

        {(info.director || info.cast.length > 0) && (
          <div className="space-y-0.5 text-[12px] leading-snug text-white/55">
            {info.director && <p className="line-clamp-1"><span className="text-white/40">Đạo diễn: </span>{info.director}</p>}
            {info.cast.length > 0 && <p className="line-clamp-1"><span className="text-white/40">Diễn viên: </span>{info.cast.join(', ')}</p>}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
