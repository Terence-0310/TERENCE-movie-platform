// ============================================
// Unit Tests — card chips (versions, episodes), seasons, auto-next setting
// ============================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createMockPrisma, type MockPrisma } from '@/tests/helpers/mock-prisma'

let mockPrisma: MockPrisma
vi.mock('@/src/be/shared/db/prisma', () => ({ get prisma() { return mockPrisma } }))

import { shortEpisodeLabel, versionOfServer, versionsFromServers } from '@/src/fe/lib/card-badges'
import { annotateCardBadges, loadMovieVersions } from '@/src/be/modules/movies/card-badges.service'
import { getSeasonLinks, parseSeason } from '@/src/be/modules/movies/seasons.service'
import { AUTO_NEXT_KEY, isAutoNextEnabled, REPORT_REASONS } from '@/src/fe/components/watch/WatchToolbar'
import type { Movie } from '@/types/movie'

beforeEach(() => { mockPrisma = createMockPrisma() })

describe('versions and episode labels', () => {
  it('maps server names to PĐ / TM / LT, ignoring generic servers', () => {
    expect(versionOfServer('Vietsub')).toBe('PĐ')
    expect(versionOfServer('Vietsub #2')).toBe('PĐ')
    expect(versionOfServer('Thuyết Minh')).toBe('TM')
    expect(versionOfServer('LỒNG TIẾNG')).toBe('LT')
    expect(versionOfServer('Server #1')).toBeNull()
    expect(versionOfServer(null)).toBeNull()
    expect(versionsFromServers(['Lồng Tiếng', 'Server HLS', 'Vietsub', 'Vietsub #2'])).toEqual(['PĐ', 'LT'])
  })

  it('shortens episode progress', () => {
    expect(shortEpisodeLabel('Hoàn Tất (12/12)')).toBe('12/12')
    expect(shortEpisodeLabel('5 / 16')).toBe('5/16')
    expect(shortEpisodeLabel('Tập 8')).toBe('Tập 8')
    expect(shortEpisodeLabel('Full')).toBe('Full')
    expect(shortEpisodeLabel('Đang cập nhật rất dài')).toBeNull()
    expect(shortEpisodeLabel(null)).toBeNull()
  })
})

describe('card badge annotation', () => {
  it('groups episode servers per movie', async () => {
    mockPrisma.episode.groupBy.mockResolvedValue([
      { movieId: 'a', serverName: 'Vietsub' }, { movieId: 'a', serverName: 'Thuyết Minh' }, { movieId: 'b', serverName: 'Server #1' },
    ])
    const v = await loadMovieVersions(['a', 'b'])
    expect(v.get('a')).toEqual(['PĐ', 'TM'])
    expect(v.get('b')).toEqual([])
  })

  it('adds versions and episode progress to TMDB cards we host, by tmdbId', async () => {
    mockPrisma.movie.findMany.mockResolvedValue([{ id: 'cat1', tmdbId: 101, episodeCurrent: 'Hoàn Tất (8/8)' }])
    mockPrisma.episode.groupBy.mockResolvedValue([{ movieId: 'cat1', serverName: 'Lồng Tiếng' }])
    const items = [{ id: 101, title: 'A' }, { id: 202, title: 'B' }, { id: 303, title: 'C', isExternal: true }] as Movie[]
    const out = await annotateCardBadges(items)
    expect(out[0]).toMatchObject({ languages: ['LT'], episodeLabel: 'Hoàn Tất (8/8)' })
    expect(out[1].languages).toBeUndefined()
    expect(mockPrisma.movie.findMany.mock.calls[0][0].where.tmdbId).toEqual({ in: [101, 202] })
  })

  it('returns the cards unchanged when the lookup fails', async () => {
    mockPrisma.movie.findMany.mockRejectedValue(new Error('db down'))
    const items = [{ id: 1, title: 'A' }] as Movie[]
    expect(await annotateCardBadges(items)).toBe(items)
  })
})

describe('seasons', () => {
  it('parses "(Phần N)" titles', () => {
    expect(parseSeason('Thế Giới Viễn Tây (Phần 3)')).toEqual({ base: 'Thế Giới Viễn Tây', season: 3 })
    expect(parseSeason('Thanh Gươm Diệt Quỷ (Phần 5) (Đại Trụ Đặc Huấn)')).toEqual({ base: 'Thanh Gươm Diệt Quỷ', season: 5 })
    expect(parseSeason('Hoa Máu')).toEqual({ base: 'Hoa Máu', season: null })
  })

  it('lists sibling seasons in order and marks the current one', async () => {
    mockPrisma.movie.findMany.mockResolvedValue([
      { id: '4', slug: 'tgvt-4', title: 'Thế Giới Viễn Tây (Phần 4)' },
      { id: '1', slug: 'tgvt-1', title: 'Thế Giới Viễn Tây (Phần 1)' },
      { id: '3', slug: 'tgvt-3', title: 'Thế Giới Viễn Tây (Phần 3)' },
      { id: 'x', slug: 'other', title: 'Thế Giới Viễn Tây Khác (Phần 1)' },
    ])
    const links = await getSeasonLinks({ id: '3', title: 'Thế Giới Viễn Tây (Phần 3)' })
    expect(links.map((l) => [l.season, l.current])).toEqual([[1, false], [3, true], [4, false]])
  })

  it('returns nothing for a single season', async () => {
    mockPrisma.movie.findMany.mockResolvedValue([{ id: '1', slug: 'hm', title: 'Hoa Máu' }])
    expect(await getSeasonLinks({ id: '1', title: 'Hoa Máu' })).toEqual([])
  })
})

describe('watch toolbar settings', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('auto-next is on by default and can be turned off', () => {
    expect(isAutoNextEnabled()).toBe(true)
    store.set(AUTO_NEXT_KEY, '0')
    expect(isAutoNextEnabled()).toBe(false)
  })

  it('has readable report reasons', () => {
    expect(REPORT_REASONS.length).toBeGreaterThanOrEqual(5)
    expect(REPORT_REASONS).toContain('Khác')
  })
})

describe('episode tile label', () => {
  it('keeps short names and shortens full-title names to "Tập N"', async () => {
    const { episodeTileLabel } = await import('@/app/movie/[id]/_components/DbMovieDetail')
    expect(episodeTileLabel('Tập 5', 5)).toBe('Tập 5')
    expect(episodeTileLabel('Full', 1)).toBe('Full')
    expect(episodeTileLabel('Thế Giới Viễn Tây (Phần 3) - Westworld - 2020 - FHD - Vietsub - Tập 07', 7)).toBe('Tập 7')
    expect(episodeTileLabel('Một cái tên tập rất dài không có số', 3)).toBe('Tập 3')
    expect(episodeTileLabel(null, 2)).toBe('Tập 2')
  })
})
