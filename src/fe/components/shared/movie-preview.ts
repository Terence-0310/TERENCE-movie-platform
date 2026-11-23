// ============================================
// Card data → hover-preview data
// ============================================
// Movie cards receive two shapes: TMDB-mapped `Movie` objects (voteAverage,
// genres[], backdropUrl…) and the catalog card DTO from our API (rating,
// categories[], thumbUrl, contentType, episodeCurrent…). The preview reads
// both through this one function.

import type { Movie } from '@/types/movie'
import { VERSION_LABELS, type VersionCode } from '@/src/fe/lib/card-badges'

export interface MoviePreviewInfo {
  title: string
  /** Only when it differs from the title. */
  originalTitle: string | null
  backdrop: string
  rating: number
  year: number | null
  isSeries: boolean
  quality: string | null
  episodeLabel: string | null
  runtime: string | null
  genres: string[]
  director: string | null
  cast: string[]
  isTrailer: boolean
  /** Versions we host, as labels: "Vietsub", "Thuyết minh", "Lồng tiếng". */
  versions: string[]
}

type AnyCard = Partial<Movie> & {
  rating?: number | null
  categories?: string[]
  thumbUrl?: string | null
  contentType?: string
  episodeCurrent?: string | null
  episodeTotal?: number | null
}

const SERIES_TYPES = new Set(['series', 'tv', 'tvshows'])

export function toPreviewInfo(movie: Movie | AnyCard): MoviePreviewInfo {
  const m = movie as AnyCard
  const rawRating = typeof m.voteAverage === 'number' && m.voteAverage > 0 ? m.voteAverage : (m.rating ?? 0)
  const genres = m.genres?.length ? m.genres.map((g) => g.name) : (m.categories ?? [])
  const isSeries = m.mediaType === 'tv'
    || (!!m.contentType && SERIES_TYPES.has(m.contentType))
    || (m.episodeTotal ?? 0) > 1
  const backdrop = m.backdropUrl || m.thumbUrl || m.posterUrl || '/placeholder.jpg'
  const original = m.originalTitle && m.originalTitle !== m.title ? m.originalTitle : null
  const episode = m.episodeLabel || m.episodeCurrent || null

  return {
    title: m.title ?? '',
    originalTitle: original,
    backdrop: backdrop === '/placeholder.jpg' && m.posterUrl ? m.posterUrl : backdrop,
    rating: Math.round(Number(rawRating || 0) * 10) / 10,
    year: m.year && m.year > 0 ? m.year : null,
    isSeries,
    quality: !m.isExternal && m.quality ? m.quality : null,
    episodeLabel: episode,
    runtime: m.runtimeFormatted || null,
    genres: [...new Set(genres.filter(Boolean))],
    director: m.director ?? null,
    cast: m.castNames?.slice(0, 4) ?? [],
    isTrailer: !!m.isExternal,
    versions: (m.languages ?? [])
      .filter((v): v is VersionCode => v in VERSION_LABELS)
      .map((v) => (v === 'PĐ' ? 'Vietsub' : VERSION_LABELS[v])),
  }
}
