'use client'

// Heart toggle backed by /api/v1/favorites. Checks current state on mount and
// optimistically toggles on click. Used on the watch page and movie detail.

import { Heart } from 'lucide-react'
import { useFavorite } from '@/src/fe/features/movies/hooks/useFavorite'

interface Props {
  movieId: string | number
  /** Visual size variant. */
  className?: string
}

export function FavoriteButton({ movieId, className }: Props) {
  const { favorited, busy, toggle } = useFavorite(movieId)

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-label={favorited ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}
      title={favorited ? 'Bỏ khỏi yêu thích' : 'Thêm vào yêu thích'}
      className={
        className ??
        `rounded-lg p-2.5 border transition disabled:opacity-50 ${
          favorited
            ? 'bg-primary/15 text-primary border-primary/30'
            : 'bg-white/5 text-white/50 border-white/[0.06] hover:bg-white/10 hover:text-white'
        }`
      }
    >
      <Heart className={`h-4 w-4 ${favorited ? 'fill-primary' : ''}`} />
    </button>
  )
}
