'use client'

// Renders nothing — records play / progress / complete / skip (F09) for the
// <video> behind `videoRef`. Rendered next to the player so it mounts in the
// same commit as the <video> element.

import type { RefObject } from 'react'
import { useWatchInteractions } from '@/src/fe/lib/interactions/hooks'

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>
  movieId: string
  episodeId: string | null
}

export function WatchInteractionTracker({ videoRef, movieId, episodeId }: Props) {
  useWatchInteractions(videoRef, movieId, episodeId, true)
  return null
}
