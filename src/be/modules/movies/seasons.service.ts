// ============================================
// Seasons — each "Phần N" of a series is its own catalog movie
// ============================================
// Titles follow "<base> (Phần N)…" (e.g. "Thế Giới Viễn Tây (Phần 3)"); the
// first season is sometimes just "<base>". Siblings are found by base title.

import { prisma } from '@/src/be/shared/db/prisma'

export interface SeasonLink {
  slug: string
  title: string
  season: number
  current: boolean
}

const SEASON_RE = /^(.*?)\s*\(\s*Phần\s*(\d+)\s*\)/i

/** "X (Phần 3) (Tên phụ)" → { base: "X", season: 3 }; "X" → { base: "X", season: null }. */
export function parseSeason(title: string): { base: string; season: number | null } {
  const m = title.match(SEASON_RE)
  return m ? { base: m[1].trim(), season: Number(m[2]) } : { base: title.trim(), season: null }
}

/** Other seasons of the same series, sorted; empty when there is only one. */
export async function getSeasonLinks(movie: { id: string; title: string }): Promise<SeasonLink[]> {
  const { base } = parseSeason(movie.title)
  if (base.length < 2) return []
  try {
    const rows = await prisma.movie.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        status: 'published',
        isPublished: true,
        OR: [{ title: base }, { title: { startsWith: `${base} (Phần` } }],
      },
      select: { id: true, slug: true, title: true },
      take: 30,
    })
    const links = rows
      .map((r) => {
        const p = parseSeason(r.title)
        return p.base === base ? { slug: r.slug, title: r.title, season: p.season ?? 1, current: r.id === movie.id } : null
      })
      .filter((x): x is SeasonLink => !!x)
      .sort((a, b) => a.season - b.season)
    // Two rows claiming the same season number → keep the first.
    const unique = links.filter((l, i) => links.findIndex((o) => o.season === l.season) === i || l.current)
    return unique.length > 1 ? unique : []
  } catch {
    return []
  }
}
