'use client'

// "Dành cho bạn" (F07) — same layout as the other home rows (MovieRow), with
// the reason under each card (mockup MK01) and "Không quan tâm" (UC07 5a).

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import type { Movie } from '@/types/movie'
import { MovieRow } from '@/src/fe/components/shared/MovieRow'
import { trackableMovieRef } from '@/src/fe/components/shared/MovieCard'
import { trackInteraction } from '@/src/fe/lib/interactions/tracker'
import { useAuth } from '@/src/fe/features/auth/contexts/auth-context'

const fetcher = (url: string) => fetch(url).then(res => res.json())

/** Implicit-feedback source for this row (UC07 bước 5). */
const SOURCE = 'for_you'

/** Card DTO from /api/v1/movies/recommendations. */
interface RecommendedDto {
  id: string
  slug: string
  title: string
  originalTitle: string | null
  contentType: string
  year: number | null
  quality: string | null
  thumbUrl: string | null
  posterUrl: string | null
  rating: number | null
  episodeCurrent: string | null
  episodeTotal: number | null
  categories: string[]
  reason?: string | null
  languages?: string[]
}

export function toRowMovie(m: RecommendedDto): Movie {
  return {
    id: m.id as unknown as number,
    slug: m.slug,
    customUrl: `/movie/${m.slug}`,
    title: m.title,
    originalTitle: m.originalTitle || m.title,
    overview: '',
    posterUrl: m.posterUrl || m.thumbUrl,
    // OPhim/KKPhim: thumb is the landscape still.
    backdropUrl: m.thumbUrl || m.posterUrl,
    releaseDate: '',
    year: m.year || 0,
    voteAverage: m.rating ? Math.round(m.rating * 10) / 10 : 0,
    voteCount: 0,
    popularity: 0,
    genreIds: [],
    genres: (m.categories ?? []).map((name, i) => ({ id: i, name, slug: '' })),
    runtime: null,
    runtimeFormatted: '',
    mediaType: m.contentType === 'series' || (m.episodeTotal ?? 0) > 1 ? 'tv' : 'movie',
    quality: m.quality,
    episodeLabel: m.episodeCurrent,
    languages: m.languages ?? [],
  }
}

export function RecommendedRow() {
  const { user } = useAuth()
  // Guests get popular movies from the same endpoint.
  const { data, isLoading } = useSWR<{ data?: RecommendedDto[] }>(
    '/api/v1/movies/recommendations?k=12',
    fetcher,
    { revalidateOnFocus: false },
  )
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())

  const items = useMemo(() => (data?.data ?? []).filter((m) => !dismissed.has(m.id)), [data, dismissed])
  const movies = useMemo(() => items.map(toRowMovie), [items])
  const notes = useMemo(() => Object.fromEntries(items.map((m) => [m.id, m.reason])), [items])

  if (!isLoading && movies.length === 0) return null

  // UC07 luồng 5a: "Không quan tâm" → negative feedback, hidden for 30 days.
  const dismiss = (movie: Movie) => {
    const ref = trackableMovieRef(movie)
    if (!ref) return
    trackInteraction({ movieId: ref, eventType: 'dismiss', source: SOURCE }, { immediate: true })
    setDismissed((prev) => new Set(prev).add(String(movie.id)))
    toast.success(`Đã ẩn "${movie.title}" khỏi gợi ý`, { icon: null })
  }

  return (
    <MovieRow
      title="Dành cho bạn"
      accent="cho bạn"
      movies={movies}
      loading={isLoading}
      notes={notes}
      trackSource={user ? SOURCE : undefined}
      onDismiss={user ? dismiss : undefined}
    />
  )
}
