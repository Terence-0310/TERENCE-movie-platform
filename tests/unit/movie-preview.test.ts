// ============================================
// Unit Tests — movie card → hover preview data
// ============================================

import { describe, it, expect } from 'vitest'
import { toPreviewInfo } from '@/src/fe/components/shared/movie-preview'
import type { Movie } from '@/types/movie'

describe('toPreviewInfo', () => {
  it('reads a catalog card DTO (rating, categories, contentType, episodeCurrent)', () => {
    const info = toPreviewInfo({
      id: 'c1', slug: 'van-gioi-doc-ton', title: 'Vạn Giới Độc Tôn', originalTitle: 'Ten Thousand Worlds',
      contentType: 'series', year: 2021, quality: 'FHD', rating: 8.24, thumbUrl: '/t.jpg', posterUrl: '/p.jpg',
      episodeCurrent: 'Tập 12', categories: ['Hoạt Hình', 'Cổ Trang', 'Hoạt Hình'],
    } as never)
    expect(info).toMatchObject({
      title: 'Vạn Giới Độc Tôn', originalTitle: 'Ten Thousand Worlds', backdrop: '/t.jpg', rating: 8.2,
      year: 2021, isSeries: true, quality: 'FHD', episodeLabel: 'Tập 12', genres: ['Hoạt Hình', 'Cổ Trang'], isTrailer: false,
    })
  })

  it('reads a TMDB movie (voteAverage, genres, backdrop, runtime, cast)', () => {
    const info = toPreviewInfo({
      id: 1, title: 'Dune', originalTitle: 'Dune', voteAverage: 7.8, year: 2021, mediaType: 'movie',
      backdropUrl: '/b.jpg', posterUrl: '/p.jpg', runtimeFormatted: '2h 35m',
      genres: [{ id: 1, name: 'Khoa học', slug: 'kh' }], director: 'D. Villeneuve',
      castNames: ['A', 'B', 'C', 'D', 'E'], isExternal: true, quality: 'HD',
    } as unknown as Movie)
    expect(info).toMatchObject({
      originalTitle: null, backdrop: '/b.jpg', rating: 7.8, isSeries: false, runtime: '2h 35m',
      genres: ['Khoa học'], director: 'D. Villeneuve', cast: ['A', 'B', 'C', 'D'], isTrailer: true, quality: null,
    })
  })

  it('treats multi-episode titles as series and falls back to the placeholder image', () => {
    const info = toPreviewInfo({ title: 'X', contentType: 'anime', episodeTotal: 24 } as never)
    expect(info.isSeries).toBe(true)
    expect(info.backdrop).toBe('/placeholder.jpg')
    expect(info.rating).toBe(0)
    expect(info.year).toBeNull()
  })
})
