// ============================================
// Implicit-feedback tracker (F09) — client side
// ============================================
// Buffers interaction events and sends them to POST /api/v1/interactions in
// batches: every 15 s, when the buffer reaches 50 events, or when the tab is
// hidden / closed (fetch keepalive, so the last batch survives navigation).
// Guests get a 401 from the API; the tracker then switches itself off for
// the rest of the page session instead of retrying.
//
// Weights are NOT computed here — the server derives them from eventType and
// completion (interaction.weights.ts), so the client cannot inflate them.

export type TrackedEventType =
  | 'impression'
  | 'click'
  | 'play'
  | 'progress'
  | 'complete'
  | 'skip'
  | 'favorite'
  | 'dismiss'

export interface TrackedEvent {
  /** DB cuid or slug of the movie. */
  movieId: string
  episodeId?: string | null
  eventType: TrackedEventType
  watchSeconds?: number
  completion?: number
  /** Where the event happened: for_you, similar, home, search, player… */
  source?: string | null
}

export const FLUSH_INTERVAL_MS = 15_000
export const MAX_BATCH = 50
const ENDPOINT = '/api/v1/interactions'

/** One impression per (movie, source) per page session is enough signal. */
const seenImpressions = new Set<string>()

let buffer: TrackedEvent[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let disabled = false
let listenersAttached = false

function normalize(e: TrackedEvent): TrackedEvent {
  const out: TrackedEvent = { movieId: e.movieId, eventType: e.eventType }
  if (e.episodeId) out.episodeId = e.episodeId
  if (e.watchSeconds != null) out.watchSeconds = Math.max(0, Math.round(e.watchSeconds))
  if (e.completion != null) out.completion = Math.min(1, Math.max(0, Number(e.completion.toFixed(4))))
  if (e.source) out.source = e.source
  return out
}

function send(events: TrackedEvent[], keepalive: boolean): void {
  fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
    credentials: 'same-origin',
    keepalive,
  })
    .then((res) => {
      if (res.status === 401) {
        disabled = true
        buffer = []
      }
    })
    .catch(() => {
      // Fire-and-forget: losing a batch of implicit feedback is acceptable.
    })
}

/** Send everything buffered now. `keepalive` is used when the page is going away. */
export function flushInteractions(keepalive = false): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (disabled || buffer.length === 0) return
  while (buffer.length) send(buffer.splice(0, MAX_BATCH), keepalive)
}

function attachLifecycleListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return
  listenersAttached = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushInteractions(true)
  })
  window.addEventListener('pagehide', () => flushInteractions(true))
}

/** Queue an event. `immediate` flushes right away (e.g. "Không quan tâm"). */
export function trackInteraction(event: TrackedEvent, opts: { immediate?: boolean } = {}): void {
  if (disabled || typeof window === 'undefined' || !event.movieId) return
  attachLifecycleListeners()
  buffer.push(normalize(event))
  if (opts.immediate || buffer.length >= MAX_BATCH) {
    flushInteractions()
    return
  }
  if (!timer) timer = setTimeout(() => flushInteractions(), FLUSH_INTERVAL_MS)
}

/** Record an impression at most once per (movie, source) for this page session. */
export function trackImpression(movieId: string, source: string): void {
  const key = `${source}|${movieId}`
  if (seenImpressions.has(key)) return
  seenImpressions.add(key)
  trackInteraction({ movieId, eventType: 'impression', source })
}

/** Test hook — resets module state between tests. */
export function __resetTrackerForTests(): void {
  buffer = []
  disabled = false
  seenImpressions.clear()
  if (timer) clearTimeout(timer)
  timer = null
}

/** Test hook — current buffer contents. */
export function __peekBufferForTests(): TrackedEvent[] {
  return [...buffer]
}
