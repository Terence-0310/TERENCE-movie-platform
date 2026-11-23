import { MovieCard } from '@/src/fe/components/shared/MovieCard'
import { SearchBar } from '@/src/fe/components/shared/SearchBar'
import Link from 'next/link'
import { Film, Search as SearchIcon } from 'lucide-react'
import type { PaginatedResult } from '@/types/movie'

interface CatalogViewProps {
  basePath: string
  title: string
  query: string
  genreId: number | null
  category: string
  country?: string
  page: number
  genres: { id: number; name: string }[]
  result: PaginatedResult<any>
  emptyStateText: {
    noSearch: string
    noSearchSub: string
    noData: string
    noDataSub: string
  }
}

export function CatalogView({
  basePath,
  title,
  query,
  genreId,
  category,
  country,
  page,
  genres,
  result,
  emptyStateText,
}: CatalogViewProps) {
  function buildPageUrl(p: number) {
    const sp = new URLSearchParams()
    if (query) sp.set('q', query)
    if (genreId) sp.set('genre', String(genreId))
    if (category) sp.set('category', category)
    if (country) sp.set('country', country)
    if (p > 1) sp.set('page', String(p))
    return `${basePath}?${sp.toString()}`
  }

  return (
    <main className="min-h-screen bg-background pb-24 md:pb-12">
      {/* Header area */}
      <div className="border-b border-white/[0.04] bg-card/30">
        <div className="mx-auto max-w-7xl px-5 py-8 md:px-8 lg:px-10">
          <SearchBar defaultValue={query} />

          {/* Genre chips — phones: one swipeable row instead of ~20 wrapped chips filling the first screen. */}
          {genres.length > 0 && (
            <div className="scrollbar-hide -mx-5 mt-4 flex snap-x gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:gap-1.5 md:overflow-visible md:px-0 md:pb-0">
              <Link
                href={basePath}
                className={`inline-flex min-h-9 shrink-0 snap-start items-center whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider transition animate-chip-in md:min-h-0 md:max-w-full md:truncate md:px-3.5 md:py-1.5 md:text-[11px] ${
                  !genreId && !category
                    ? 'bg-primary text-white shadow-md shadow-primary/20'
                    : 'bg-white/[0.04] text-white/50 border border-white/[0.06] hover:bg-white/[0.08] hover:text-white/70'
                }`}
                style={{ '--i': 0 } as React.CSSProperties}
              >
                Tất cả
              </Link>
              {genres.map((g, i) => (
                <Link
                  key={g.id}
                  href={`${basePath}?genre=${g.id}`}
                  className={`inline-flex min-h-9 shrink-0 snap-start items-center whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold transition animate-chip-in md:min-h-0 md:max-w-full md:truncate md:px-3.5 md:py-1.5 md:text-[11px] ${
                    genreId === g.id
                      ? 'bg-primary text-white shadow-md shadow-primary/20'
                      : 'bg-white/[0.04] text-white/50 border border-white/[0.06] hover:bg-white/[0.08] hover:text-white/70'
                  }`}
                  title={g.name}
                  style={{ '--i': i + 1 } as React.CSSProperties}
                >
                  {g.name}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Results */}
      <div className="mx-auto max-w-7xl px-5 py-8 md:px-8 lg:px-10">
        {/* Title + count */}
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-xl font-bold text-white md:text-2xl animate-slide-in-left">{title}</h1>
          {result.totalResults > 0 && (
            <span className="rounded-lg bg-white/5 px-3 py-1 text-xs font-medium text-muted-foreground border border-white/5">
              {result.totalResults.toLocaleString()} {basePath === '/movies' ? 'phim' : 'phim bộ'}
            </span>
          )}
        </div>

        {/* Grid */}
        {result.items.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {result.items.map((m, i) => (
              <div key={m.customUrl || `${m.mediaType}-${m.id}-${i}`} className="animate-card-reveal relative hover:z-[60]" style={{ '--i': i } as React.CSSProperties}>
                <MovieCard movie={m} />
              </div>
            ))}
          </div>
        ) : (
          /* Empty state */
          <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
            <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-card border border-white/5">
              {query ? (
                <SearchIcon className="h-7 w-7 text-muted-foreground" />
              ) : (
                <Film className="h-7 w-7 text-muted-foreground" />
              )}
            </div>
            <h2 className="text-lg font-semibold text-white/80">
              {query ? emptyStateText.noSearch : emptyStateText.noData}
            </h2>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
              {query
                ? emptyStateText.noSearchSub
                : emptyStateText.noDataSub}
            </p>
            <Link
              href={basePath}
              className="mt-5 rounded-lg bg-primary/10 px-5 py-2 text-sm font-medium text-primary transition hover:bg-primary/20"
            >
              {`Xem tất cả ${basePath === '/movies' ? 'phim lẻ' : 'phim bộ'}`}
            </Link>
          </div>
        )}

        {/* Pagination */}
        {result.totalPages > 1 && (
          <div className="mt-10 flex items-center justify-center gap-2">
            {page > 1 && (
              <Link
                href={buildPageUrl(page - 1)}
                className="rounded-lg bg-white/5 px-4 py-2.5 text-sm font-medium text-white/80 border border-white/[0.06] transition hover:bg-white/10"
              >
                ← Trước
              </Link>
            )}

            {/* Page numbers */}
            <div className="hidden items-center gap-1 md:flex">
              {Array.from({ length: Math.min(5, result.totalPages) }, (_, i) => {
                const p = page <= 3 ? i + 1 : page + i - 2
                if (p < 1 || p > result.totalPages) return null
                return (
                  <Link
                    key={p}
                    href={buildPageUrl(p)}
                    className={`flex h-9 w-9 items-center justify-center rounded-lg text-sm font-medium transition ${
                      p === page
                        ? 'bg-primary text-white shadow-md shadow-primary/20'
                        : 'bg-white/5 text-white/60 border border-white/[0.06] hover:bg-white/10'
                    }`}
                  >
                    {p}
                  </Link>
                )
              })}
            </div>

            <span className="text-xs text-muted-foreground md:hidden">
              {page} / {Math.min(result.totalPages, 500)}
            </span>

            {page < result.totalPages && page < 500 && (
              <Link
                 href={buildPageUrl(page + 1)}
                className="rounded-lg bg-white/5 px-4 py-2.5 text-sm font-medium text-white/80 border border-white/[0.06] transition hover:bg-white/10"
              >
                Sau →
              </Link>
            )}
          </div>
        )}
      </div>
    </main>
  )
}
