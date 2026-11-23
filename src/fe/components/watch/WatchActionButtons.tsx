'use client'

import { FavoriteButton } from '@/src/fe/components/shared/FavoriteButton'
import { ShareButton } from '@/src/fe/components/shared/ShareButton'

interface Props {
  shareTitle: string
  /** DB id / slug / tmdbId of the movie — enables the favorite toggle. */
  movieId?: string | number
}

// Buttons in /watch/[id]. "Chia sẻ" uses the Web Share API with a clipboard
// fallback. "Yêu thích" toggles via /api/v1/favorites.
export function WatchActionButtons({ shareTitle, movieId }: Props) {
  return (
    <>
      {movieId != null && <FavoriteButton movieId={movieId} />}
      <ShareButton title={shareTitle} />
    </>
  )
}
