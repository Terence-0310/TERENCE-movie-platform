// Catalog card row (CARD_SELECT) → the `Movie` shape MovieRow/MovieCard render.
// Links go to the catalog detail page by slug.

import type { Movie } from '@/types/movie'

interface CatalogCard {
  id: string
  slug: string
  title: string
  originalTitle: string | null
  posterUrl: string | null
  thumbUrl: string | null
  year: number | null
  rating: number | null
  quality: string | null
  contentType: string
  episodeCurrent?: string | null
  episodeTotal?: number | null
  genres?: Array<{ genre: { name: string } }>
  languages?: string[]
}

export function catalogCardToMovie(m: CatalogCard): Movie {
  return {
    id: m.slug as unknown as number,
    slug: m.slug,
    customUrl: `/movie/${m.slug}`,
    title: m.title,
    originalTitle: m.originalTitle || m.title,
    overview: '',
    // OPhim/KKPhim: thumb is the landscape still, poster the portrait art.
    posterUrl: m.posterUrl || m.thumbUrl,
    backdropUrl: m.thumbUrl || m.posterUrl,
    releaseDate: '',
    year: m.year || 0,
    voteAverage: m.rating ? Math.round(m.rating * 10) / 10 : 0,
    voteCount: 0,
    popularity: 0,
    genreIds: [],
    genres: (m.genres ?? []).map((g, i) => ({ id: i, name: g.genre.name, slug: '' })),
    runtime: null,
    runtimeFormatted: '',
    mediaType: m.contentType === 'series' || (m.episodeTotal ?? 0) > 1 ? 'tv' : 'movie',
    quality: m.quality,
    episodeLabel: m.episodeCurrent ?? null,
    languages: m.languages ?? [],
  }
}
