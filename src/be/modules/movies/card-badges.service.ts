// ============================================
// Card badge annotation (versions + episode progress) — server side
// ============================================
// One grouped query per page: which servers (= Vietsub / Thuyết Minh /
// Lồng Tiếng) each movie has episodes on.

import { prisma } from '@/src/be/shared/db/prisma'
import { versionsFromServers, type VersionCode } from '@/src/fe/lib/card-badges'
import type { Movie } from '@/types/movie'

/** Catalog movie id → versions available. */
export async function loadMovieVersions(movieIds: string[]): Promise<Map<string, VersionCode[]>> {
  const out = new Map<string, VersionCode[]>()
  if (movieIds.length === 0) return out
  const rows = await prisma.episode.groupBy({
    by: ['movieId', 'serverName'],
    where: { movieId: { in: movieIds }, isActive: true },
  })
  const names = new Map<string, Array<string | null>>()
  for (const r of rows) {
    if (!names.has(r.movieId)) names.set(r.movieId, [])
    names.get(r.movieId)!.push(r.serverName)
  }
  for (const [id, list] of names) out.set(id, versionsFromServers(list))
  return out
}

/**
 * TMDB-mapped cards (home rows) → add the catalog's versions and episode
 * progress for titles we actually host (matched by tmdbId). Never throws.
 */
export async function annotateCardBadges<T extends Movie>(items: T[]): Promise<T[]> {
  const tmdbIds = [...new Set(items.filter((m) => !m.isExternal && typeof m.id === 'number').map((m) => m.id as number))]
  if (tmdbIds.length === 0) return items
  try {
    const catalog = await prisma.movie.findMany({
      where: { tmdbId: { in: tmdbIds }, deletedAt: null, isPublished: true },
      select: { id: true, tmdbId: true, episodeCurrent: true },
    })
    if (catalog.length === 0) return items
    const versions = await loadMovieVersions(catalog.map((c) => c.id))
    const byTmdb = new Map(catalog.map((c) => [c.tmdbId!, c]))
    return items.map((m) => {
      const c = typeof m.id === 'number' ? byTmdb.get(m.id) : undefined
      if (!c) return m
      return { ...m, languages: versions.get(c.id) ?? [], episodeLabel: m.episodeLabel ?? c.episodeCurrent ?? null }
    })
  } catch {
    return items
  }
}
