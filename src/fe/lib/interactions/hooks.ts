'use client'

// React bindings for the implicit-feedback tracker.

import { useEffect, useRef, type RefObject } from 'react'
import { flushInteractions, trackImpression, trackInteraction } from './tracker'
import { WatchSession } from './watch-session'

/**
 * Records an impression when at least half of the element has been on screen
 * for 1 s. No-op when `movieId` or `source` is missing.
 */
export function useImpression<T extends Element>(
  ref: RefObject<T | null>,
  movieId: string | null | undefined,
  source: string | null | undefined,
): void {
  useEffect(() => {
    const el = ref.current
    if (!el || !movieId || !source || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | null = null
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          timer ??= setTimeout(() => {
            trackImpression(movieId, source)
            observer.disconnect()
          }, 1000)
        } else if (timer) {
          clearTimeout(timer)
          timer = null
        }
      },
      { threshold: 0.5 },
    )
    observer.observe(el)
    return () => {
      if (timer) clearTimeout(timer)
      observer.disconnect()
    }
  }, [ref, movieId, source])
}

/**
 * Turns the <video> element's playback into play / complete / progress / skip
 * events (one WatchSession per episode). Only runs for signed-in users.
 */
export function useWatchInteractions(
  videoRef: RefObject<HTMLVideoElement | null>,
  movieId: string,
  episodeId: string | null,
  enabled: boolean,
): void {
  const sessionRef = useRef<WatchSession | null>(null)

  useEffect(() => {
    const v = videoRef.current
    if (!v || !enabled || !movieId) return
    const session = new WatchSession(movieId, episodeId)
    sessionRef.current = session

    const emit = (events: ReturnType<WatchSession['end']>) => {
      for (const e of events) trackInteraction(e)
    }
    const onTime = () => emit(session.tick(v.currentTime, v.duration))
    const onSeeked = () => session.seeked(v.currentTime)
    const onHidden = () => {
      if (document.visibilityState !== 'hidden') return
      emit(session.end())
      flushInteractions(true)
    }

    v.addEventListener('timeupdate', onTime)
    v.addEventListener('seeked', onSeeked)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      v.removeEventListener('timeupdate', onTime)
      v.removeEventListener('seeked', onSeeked)
      document.removeEventListener('visibilitychange', onHidden)
      emit(session.end())
      flushInteractions(true)
      sessionRef.current = null
    }
  }, [videoRef, movieId, episodeId, enabled])
}
