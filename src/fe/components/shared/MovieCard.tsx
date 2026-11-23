'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Star, Play } from 'lucide-react'
import type { Movie } from '@/types/movie'
import { trackInteraction } from '@/src/fe/lib/interactions/tracker'
import { useImpression } from '@/src/fe/lib/interactions/hooks'
import { MoviePreviewPopup } from './MoviePreviewPopup'
import { toPreviewInfo } from './movie-preview'
import { sizedImage } from '@/src/fe/lib/image-url'
import { shortEpisodeLabel, VERSION_LABELS, type VersionCode } from '@/src/fe/lib/card-badges'

/** Hover this long before the preview opens; leave grace before it closes. */
const OPEN_DELAY_MS = 450
const CLOSE_DELAY_MS = 120

/** The preview needs a real mouse and room for a 340 px card. */
function canPreview(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches
    && window.innerWidth >= 1024
}

// Some callers attach a customUrl to override the default route (e.g. easter eggs).
type MovieWithOptionalUrl = Movie & { customUrl?: string }

interface MovieCardProps {
  movie: Movie
  priority?: boolean
  showRank?: number
  /** Show landscape (16:9) instead of portrait (2:3) */
  landscape?: boolean
  /**
   * Implicit-feedback source (for_you, similar, home…). When set, the card
   * records an impression once it is on screen and a click when opened (F09).
   */
  trackSource?: string
  /** Adds "Không quan tâm" to the hover preview ("Dành cho bạn" row). */
  onDismiss?: () => void
  /** Short caption under a landscape card (e.g. the recommendation reason). */
  note?: string | null
}

/** Movie ref the interactions API can resolve (DB id or slug); null for TMDB-only titles. */
export function trackableMovieRef(movie: Movie): string | null {
  if (movie.isExternal) return null
  return movie.slug || (movie.id != null ? String(movie.id) : null)
}

export function MovieCard({ movie, priority = false, showRank, landscape = false, trackSource, onDismiss, note }: MovieCardProps) {
  const rawImageUrl = landscape
    ? (movie.backdropUrl || movie.posterUrl || '/placeholder.jpg')
    : (movie.posterUrl || '/placeholder.jpg')

  // 0 = resized for the card, 1 = original URL, 2 = placeholder.
  const [imgStage, setImgStage] = useState(0)
  const imageUrl = imgStage === 0 ? sizedImage(rawImageUrl, landscape ? 280 : 200)
    : imgStage === 1 ? rawImageUrl
      : '/placeholder.jpg'

  const aspectClass = landscape ? 'aspect-video' : 'aspect-[2/3]'
  const versions = (movie.languages ?? []).filter((v): v is VersionCode => v in VERSION_LABELS)
  const episodeShort = movie.mediaType === 'tv' ? shortEpisodeLabel(movie.episodeLabel) : null

  // Clicking the card opens the detail page; only the popup's play button
  // jumps straight into the player.
  const customUrl = (movie as MovieWithOptionalUrl).customUrl
  const href = customUrl || (movie.mediaType === 'tv' ? `/tv/${movie.id}` : `/movie/${movie.id}`)
  const watchHref = customUrl && !customUrl.startsWith('/movie/')
    ? customUrl
    : `/watch/${movie.slug || movie.id}`
  const cardRef = useRef<HTMLAnchorElement>(null)
  const trackRef = trackSource ? trackableMovieRef(movie) : null
  useImpression(cardRef, trackRef, trackSource)
  const trackClick = () => {
    if (trackRef && trackSource) trackInteraction({ movieId: trackRef, eventType: 'click', source: trackSource })
  }

  // ── Hover preview (portal, desktop only) ──
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimers = () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    openTimer.current = closeTimer.current = null
  }
  const scheduleOpen = () => {
    if (!canPreview()) return
    clearTimers()
    openTimer.current = setTimeout(() => {
      const el = cardRef.current?.querySelector('[data-card-media]') ?? cardRef.current
      if (el) setAnchor(el.getBoundingClientRect())
    }, OPEN_DELAY_MS)
  }
  const scheduleClose = useCallback(() => {
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = null
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setAnchor(null), CLOSE_DELAY_MS)
  }, [])
  const keepOpen = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }

  // Close on scroll/resize (the popup is fixed-positioned) and on unmount.
  useEffect(() => {
    if (!anchor) return
    const close = () => setAnchor(null)
    window.addEventListener('scroll', close, { passive: true, capture: true })
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, { capture: true })
      window.removeEventListener('resize', close)
    }
  }, [anchor])
  useEffect(() => () => clearTimers(), [])

  return (
    <>
    <Link
      ref={cardRef}
      href={href}
      onClick={trackClick}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      className={`group relative block flex-shrink-0 focus-ring hover:z-50 ${landscape ? 'rounded-xl' : 'rounded-[2.5rem] md:rounded-[3rem]'}`}>
      {/* Image wrapper — the hover preview (portal) centres on [data-card-media]. */}
      <div className="relative w-full">
      <div data-card-media className={`relative ${aspectClass} w-full overflow-hidden ${landscape ? 'rounded-xl border border-white/[0.06] bg-card transition-all duration-300 group-hover:border-primary/20' : 'rounded-[2.5rem] md:rounded-[3rem] border border-white/5 bg-card transition-all duration-300 group-hover:-translate-y-2 group-hover:border-[2.5px] group-hover:border-primary group-hover:shadow-[0_0_25px_rgba(45,212,191,0.6)]'}`}>
        {/* Image */}
        <Image
          src={imageUrl}
          alt={movie.title}
          fill
          className="object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          sizes={landscape
            ? '(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 33vw'
            : '(max-width: 640px) 45vw, (max-width: 1024px) 25vw, 15vw'
          }
          priority={priority}
          unoptimized={true}
          onError={() => setImgStage((st) => Math.min(2, st + 1))}
        />

        {/* Hover gradient or Vignette */}
        <div className={`absolute inset-0 bg-gradient-to-t ${landscape ? 'from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100' : 'from-black/90 via-black/10 to-transparent opacity-80 group-hover:opacity-100'} transition-opacity duration-300`} />

        {/* Source badge — top-left. Trailer (TMDB-only, no source yet) vs
            quality tag (owned/watchable title). The Trailer badge shows in both
            portrait and landscape so "Phim tương tự" rows mark unwatchable
            (trailer-only) titles instead of looking like real movies. */}
        {movie.isExternal && !showRank && (
          <div className="absolute left-2 top-2 z-10 rounded-lg bg-amber-500/90 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-black backdrop-blur-sm">
            Trailer
          </div>
        )}
        {!landscape && !movie.isExternal && (movie.quality || versions.length > 0 || episodeShort) && (
          <div className="absolute left-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1">
            {movie.quality && (
              <span className="rounded-lg bg-primary/90 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-teal-950 backdrop-blur-sm">
                {movie.quality}
              </span>
            )}
            <CardChips episode={episodeShort} versions={versions} />
          </div>
        )}

        {/* Rating badge — top-right */}
        {!landscape && movie.voteAverage > 0 && (
          <div className="absolute right-2 top-2 flex items-center gap-1 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-bold text-primary backdrop-blur-sm border border-primary/20">
            <Star className="h-3 w-3 fill-primary text-primary" />
            {movie.voteAverage}
          </div>
        )}

        {/* Landscape: Episode/status badges — bottom-left */}
        {landscape && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center gap-1.5">
            {movie.voteAverage > 0 && (
              <span className="rounded bg-white/20 backdrop-blur-sm px-2 py-0.5 text-[11px] font-bold text-white flex items-center gap-1">
                <Star className="h-3 w-3 fill-primary text-primary" />
                {movie.voteAverage}
              </span>
            )}
            <CardChips episode={episodeShort} versions={versions} />
          </div>
        )}

        {/* Rank number inside card (landscape) — top-left so it doesn't
            collide with the rating badge at bottom-left */}
        {showRank && landscape && (
          <div className="absolute left-1 top-1 flex h-11 w-11 items-center justify-center pointer-events-none">
            <span
              className="text-[44px] font-black italic leading-none text-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
              style={{ WebkitTextStroke: '1.5px rgba(45,212,191,0.85)' }}
            >
              {showRank}
            </span>
          </div>
        )}

        {/* Play button on hover */}
        <div className="absolute inset-0 flex flex-col items-center justify-end p-3 opacity-0 transition-all duration-300 group-hover:opacity-100">
          <div className="mb-auto mt-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary shadow-[0_0_20px_rgba(45,212,191,0.4)] transition-transform duration-300 group-hover:scale-110 scale-75">
            <Play className="h-5 w-5 text-teal-950 fill-teal-950 ml-0.5" />
          </div>
          {!landscape && (
            <div className="mt-3 w-full text-center">
              <p className="text-[11px] font-medium text-white/60">
                {movie.year > 0 ? movie.year : ''}
                {movie.runtimeFormatted ? ` · ${movie.runtimeFormatted}` : ''}
              </p>
            </div>
          )}
        </div>

        {/* Sync PhimHay: Title inside card for portrait without Rank */}
        {!landscape && !showRank && (
          <div className="absolute inset-x-0 bottom-6 p-4 flex flex-col justify-end items-center text-center z-10 pointer-events-none">
            <h3 className="text-sm md:text-base font-black text-white/95 uppercase tracking-wide drop-shadow-md leading-tight transition-colors line-clamp-3">
              {movie.title}
            </h3>
          </div>
        )}
      </div>
      </div>
      {/* /Image wrapper */}

      {/* Rophim style Top Rank numbers and Title BELOW the card (Portrait with Rank) */}
      {!landscape && showRank && (
        <div className="mt-3 flex items-start gap-3 px-1 md:px-2">
          <div className="font-black italic text-primary text-[36px] min-w-[28px] leading-[0.85] tracking-tighter drop-shadow-md">
            {showRank}
          </div>
          <div className="flex flex-col gap-0.5 overflow-hidden pt-1">
            <h3 className="text-[12px] font-bold text-white/95 line-clamp-1 group-hover:text-primary transition-colors">
              {movie.title}
            </h3>
            {movie.originalTitle && movie.originalTitle !== movie.title && (
              <p className="text-[11px] text-white/50 line-clamp-1">{movie.originalTitle}</p>
            )}
            <p className="text-[11px] text-white/70 mt-1">
              {movie.mediaType === 'tv' ? 'Phần 1 • Tập 1' : 'Tập FULL'}
            </p>
          </div>
        </div>
      )}

      {/* Title below card (Only for Landscape now) */}
      {landscape && (
        <div className="mt-2.5 px-0.5">
          <h3 className="line-clamp-1 text-[13px] font-bold text-white/90 transition-colors group-hover:text-primary">
            {movie.title}
          </h3>
          {note ? (
            <p className="mt-0.5 line-clamp-1 text-[11px] font-medium text-primary/90">{note}</p>
          ) : movie.originalTitle && movie.originalTitle !== movie.title ? (
            <p className="mt-0.5 text-[11px] text-white/40 line-clamp-1">{movie.originalTitle}</p>
          ) : (
            movie.year > 0 && (
              <p className="mt-0.5 text-[11px] text-muted-foreground">{movie.year}</p>
            )
          )}
        </div>
      )}

    </Link>
    {anchor && (
      <MoviePreviewPopup
        info={toPreviewInfo(movie)}
        anchor={anchor}
        watchHref={watchHref}
        detailHref={href}
        favoriteRef={trackableMovieRef(movie)}
        onWatch={trackClick}
        onDetail={trackClick}
        onDismiss={onDismiss ? () => { setAnchor(null); onDismiss() } : undefined}
        onMouseEnter={keepOpen}
        onMouseLeave={scheduleClose}
      />
    )}
    </>
  )
}

/** "PĐ / TM / LT" version chips and episode progress, e.g. [8/8] [PĐ] [TM]. */
function CardChips({ episode, versions }: { episode: string | null; versions: VersionCode[] }) {
  if (!episode && versions.length === 0) return null
  return (
    <>
      {episode && (
        <span className="rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">{episode}</span>
      )}
      {versions.map((v) => (
        <span
          key={v}
          title={VERSION_LABELS[v]}
          className={`rounded px-1.5 py-0.5 text-[10px] font-bold backdrop-blur-sm ${
            v === 'PĐ' ? 'bg-slate-700/90 text-white' : v === 'TM' ? 'bg-emerald-600/90 text-white' : 'bg-sky-600/90 text-white'
          }`}
        >
          {v}
        </span>
      ))}
    </>
  )
}

export function MovieCardSkeleton({ landscape = false }: { landscape?: boolean }) {
  return (
    <div className="flex-shrink-0">
      <div className={`${landscape ? 'aspect-video rounded-xl' : 'aspect-[2/3] rounded-[2.5rem] md:rounded-[3rem]'} w-full skeleton`} />
      {landscape && (
        <div className="mt-2.5 px-0.5 space-y-1.5">
          <div className="h-3.5 w-4/5 rounded skeleton" />
          <div className="h-3 w-2/5 rounded skeleton" />
        </div>
      )}
    </div>
  )
}
