// ============================================
// Unit Tests — image sizing, catalog card mapping, recommendation reasons
// ============================================

import { describe, it, expect } from 'vitest'
import { sizedImage } from '@/src/fe/lib/image-url'
import { catalogCardToMovie } from '@/src/be/modules/movies/card-to-movie'
import { buildModel, buildRatingMatrix, explainRecommendation, type MovieFeatures } from '@/src/be/modules/recommendations/hybrid'

describe('sizedImage', () => {
  it('picks a TMDB size of at least 2× the box width', () => {
    expect(sizedImage('https://image.tmdb.org/t/p/original/a.jpg', 200)).toBe('https://image.tmdb.org/t/p/w500/a.jpg')
    expect(sizedImage('https://image.tmdb.org/t/p/w1280/a.jpg', 114)).toBe('https://image.tmdb.org/t/p/w342/a.jpg')
    expect(sizedImage('https://image.tmdb.org/t/p/w500/a.jpg', 1000)).toBe('https://image.tmdb.org/t/p/original/a.jpg')
  })

  it('sends OPhim/KKPhim images through /api/img and leaves other hosts alone', () => {
    expect(sizedImage('https://phimimg.com/uploads/movies/x-poster.webp', 200))
      .toBe('/api/img?src=https%3A%2F%2Fphimimg.com%2Fuploads%2Fmovies%2Fx-poster.webp&w=512')
    expect(sizedImage('https://img.ophim.live/uploads/a.jpg', 16)).toBe('/api/img?src=https%3A%2F%2Fimg.ophim.live%2Fuploads%2Fa.jpg&w=64')
    expect(sizedImage('https://phimimg.com/a.jpg', 2000)).toContain('&w=1080')
    expect(sizedImage('https://example.com/a.jpg', 200)).toBe('https://example.com/a.jpg')
    expect(sizedImage('/placeholder.jpg', 200)).toBe('/placeholder.jpg')
    expect(sizedImage(null, 200)).toBe('/placeholder.jpg')
  })
})

describe('catalogCardToMovie', () => {
  it('maps a catalog card to a MovieRow movie linking to the slug', () => {
    const m = catalogCardToMovie({
      id: 'c1', slug: 'hoa-mau', title: 'Hoa Máu', originalTitle: 'Bloody Flower', posterUrl: '/p.jpg', thumbUrl: '/t.jpg',
      year: 2026, rating: 8.24, quality: 'FHD', contentType: 'series', episodeCurrent: 'Hoàn Tất (8/8)', episodeTotal: 8,
      genres: [{ genre: { name: 'Hình Sự' } }],
    })
    expect(m).toMatchObject({
      slug: 'hoa-mau', customUrl: '/movie/hoa-mau', posterUrl: '/p.jpg', backdropUrl: '/t.jpg', voteAverage: 8.2,
      mediaType: 'tv', episodeLabel: 'Hoàn Tất (8/8)', genres: [{ name: 'Hình Sự' }],
    })
  })
})

describe('explainRecommendation', () => {
  const mk = (id: string, genre: string): MovieFeatures => ({ id, genreIds: [genre], countryIds: [], directorIds: [], actorIds: [], tags: [], viewCount: 0, rating: null })
  const movies = [mk('a', 'drama'), mk('b', 'drama'), mk('c', 'horror'), mk('d', 'comedy')]
  const now = new Date()
  const rows = ['x', 'y'].flatMap((u) => [
    { userId: u, movieId: 'a', weight: 1.5, createdAt: now },
    { userId: u, movieId: 'c', weight: 1.5, createdAt: now },
  ])
  const model = buildModel(movies, buildRatingMatrix(rows, now), new Map())

  it('names the watched movie behind a CF suggestion', () => {
    expect(explainRecommendation(model, new Map([['a', 1.5]]), 'c', true)).toEqual({ kind: 'cf', movieId: 'a' })
  })

  it('falls back to the favourite genre when CF is not used', () => {
    expect(explainRecommendation(model, new Map([['a', 1.5]]), 'b', false)).toEqual({ kind: 'genre', genreId: 'drama' })
  })

  it('says "popular" when nothing personal applies', () => {
    expect(explainRecommendation(model, new Map(), 'd', true)).toEqual({ kind: 'popular' })
    expect(explainRecommendation(model, new Map([['a', 1.5]]), 'd', false)).toEqual({ kind: 'popular' })
  })
})
