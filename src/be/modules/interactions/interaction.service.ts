// ============================================
// Interaction Service — implicit feedback ingestion (F09)
// ============================================
// Batch-writes UserInteraction rows. Movie refs may be a DB cuid, a slug or a
// TMDB numeric id (cards built from TMDB data carry that id);
// events for unknown movies, or with an episode that does not belong to the
// movie, are dropped instead of failing the whole batch (the client sends
// these fire-and-forget).

import { prisma } from '@/src/be/shared/db/prisma'
import { computeWeight } from './interaction.weights'
import type { InteractionEventInput } from './interaction.schema'

export interface RecordResult {
  accepted: number
  rejected: number
}

export async function recordInteractions(
  userId: string,
  events: InteractionEventInput[],
): Promise<RecordResult> {
  const refs = [...new Set(events.map((e) => e.movieId))]
  const tmdbIds = refs.filter((r) => /^\d{1,9}$/.test(r)).map(Number)
  const movies = await prisma.movie.findMany({
    where: {
      OR: [
        { id: { in: refs } },
        { slug: { in: refs } },
        ...(tmdbIds.length ? [{ tmdbId: { in: tmdbIds } }] : []),
      ],
      deletedAt: null,
    },
    select: { id: true, slug: true, tmdbId: true },
  })
  const movieIdByRef = new Map<string, string>()
  for (const m of movies) {
    movieIdByRef.set(m.id, m.id)
    if (m.slug) movieIdByRef.set(m.slug, m.id)
    if (m.tmdbId != null && !movieIdByRef.has(String(m.tmdbId))) movieIdByRef.set(String(m.tmdbId), m.id)
  }

  const episodeIds = [...new Set(events.map((e) => e.episodeId).filter((id): id is string => !!id))]
  const episodes = episodeIds.length
    ? await prisma.episode.findMany({
        where: { id: { in: episodeIds } },
        select: { id: true, movieId: true },
      })
    : []
  const movieIdByEpisode = new Map(episodes.map((e) => [e.id, e.movieId]))

  const rows = []
  for (const e of events) {
    const movieId = movieIdByRef.get(e.movieId)
    if (!movieId) continue
    const episodeId = e.episodeId ?? null
    if (episodeId && movieIdByEpisode.get(episodeId) !== movieId) continue

    const completion = e.completion ?? 0
    const watchSeconds = e.watchSeconds ?? 0
    rows.push({
      userId,
      movieId,
      episodeId,
      eventType: e.eventType,
      watchSeconds,
      completion,
      weight: computeWeight(e.eventType, completion, watchSeconds),
      source: e.source ?? null,
    })
  }

  if (rows.length) await prisma.userInteraction.createMany({ data: rows })
  return { accepted: rows.length, rejected: events.length - rows.length }
}

/** "Không quan tâm" hides a movie from recommendations for this long (UC07 5a). */
export const DISMISS_HIDE_DAYS = 30

/** Movies the user dismissed within the last DISMISS_HIDE_DAYS days. */
export async function getDismissedMovieIds(userId: string, now: Date = new Date()): Promise<Set<string>> {
  const since = new Date(now.getTime() - DISMISS_HIDE_DAYS * 24 * 60 * 60 * 1000)
  const rows = await prisma.userInteraction.findMany({
    where: { userId, eventType: 'dismiss', createdAt: { gte: since } },
    select: { movieId: true },
    distinct: ['movieId'],
  })
  return new Set(rows.map((r) => r.movieId))
}

/**
 * Server-side events (e.g. adding a favorite) — never throws, so a feedback
 * write can not break the user action that produced it.
 */
export async function recordServerInteraction(
  userId: string,
  movieId: string,
  eventType: 'favorite',
  source: string | null = null,
): Promise<void> {
  try {
    await prisma.userInteraction.create({
      data: { userId, movieId, eventType, weight: computeWeight(eventType), source },
    })
  } catch {
    // Implicit feedback is best-effort.
  }
}
