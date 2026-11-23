// ============================================
// Unit Tests — client implicit-feedback tracker + WatchSession
// ============================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  trackInteraction,
  trackImpression,
  flushInteractions,
  __resetTrackerForTests,
  __peekBufferForTests,
  FLUSH_INTERVAL_MS,
  MAX_BATCH,
} from '@/src/fe/lib/interactions/tracker'
import { WatchSession } from '@/src/fe/lib/interactions/watch-session'

const fetchMock = vi.fn()

function sentBatches(): { events: Record<string, unknown>[] }[] {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
}

describe('interaction tracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock.mockReset().mockResolvedValue({ status: 201 })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('window', { addEventListener: vi.fn() })
    vi.stubGlobal('document', { addEventListener: vi.fn(), visibilityState: 'visible' })
    __resetTrackerForTests()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('buffers events and flushes them as one batch after the interval', () => {
    trackInteraction({ movieId: 'm1', eventType: 'click', source: 'for_you' })
    trackInteraction({ movieId: 'm2', eventType: 'click', source: 'home' })
    expect(fetchMock).not.toHaveBeenCalled()

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/interactions')
    expect(init.method).toBe('POST')
    expect(sentBatches()[0].events).toEqual([
      { movieId: 'm1', eventType: 'click', source: 'for_you' },
      { movieId: 'm2', eventType: 'click', source: 'home' },
    ])
  })

  it('sends immediately when asked (dismiss) and when the batch is full', () => {
    trackInteraction({ movieId: 'm1', eventType: 'dismiss', source: 'for_you' }, { immediate: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    for (let i = 0; i < MAX_BATCH; i++) trackInteraction({ movieId: `m${i}`, eventType: 'impression' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sentBatches()[1].events).toHaveLength(MAX_BATCH)
  })

  it('records an impression only once per movie and source', () => {
    trackImpression('m1', 'for_you')
    trackImpression('m1', 'for_you')
    trackImpression('m1', 'similar')
    expect(__peekBufferForTests()).toHaveLength(2)
  })

  it('clamps completion and rounds watch seconds', () => {
    trackInteraction({ movieId: 'm1', eventType: 'progress', completion: 1.2, watchSeconds: 12.6 })
    expect(__peekBufferForTests()[0]).toMatchObject({ completion: 1, watchSeconds: 13 })
  })

  it('stops tracking after the API answers 401 (guest)', async () => {
    fetchMock.mockResolvedValue({ status: 401 })
    trackInteraction({ movieId: 'm1', eventType: 'click' }, { immediate: true })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await Promise.resolve()

    trackInteraction({ movieId: 'm2', eventType: 'click' })
    flushInteractions()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(__peekBufferForTests()).toHaveLength(0)
  })

  it('uses keepalive when flushing on page hide', () => {
    trackInteraction({ movieId: 'm1', eventType: 'click' })
    flushInteractions(true)
    expect(fetchMock.mock.calls[0][1].keepalive).toBe(true)
  })
})

describe('WatchSession', () => {
  /** Plays from `from` to `to` seconds with 1 s ticks. */
  function play(s: WatchSession, from: number, to: number, duration: number) {
    const events = []
    for (let t = from; t <= to; t++) events.push(...s.tick(t, duration))
    return events
  }

  it('emits play once, then complete when 90% is reached', () => {
    const s = new WatchSession('m1', 'e1')
    const events = play(s, 0, 95, 100)
    expect(events.map((e) => e.eventType)).toEqual(['play', 'complete'])
    expect(events[1]).toMatchObject({ movieId: 'm1', episodeId: 'e1', completion: 0.9, source: 'player' })
    expect(s.end()).toEqual([]) // already completed → no extra progress event
  })

  it('emits one progress event at the end for a partial watch', () => {
    const s = new WatchSession('m1', null)
    play(s, 0, 60, 100)
    const end = s.end()
    expect(end).toHaveLength(1)
    expect(end[0]).toMatchObject({ eventType: 'progress', completion: 0.6, watchSeconds: 60 })
    expect(s.end()).toEqual([]) // idempotent
  })

  it('emits skip when < 10% was reached after ≥ 30 s of watching', () => {
    const s = new WatchSession('m1', null)
    play(s, 0, 40, 1000)
    expect(s.end()[0]).toMatchObject({ eventType: 'skip', watchSeconds: 40 })
  })

  it('emits nothing at the end for a very short look', () => {
    const s = new WatchSession('m1', null)
    play(s, 0, 10, 1000)
    expect(s.end()).toEqual([])
  })

  it('does not count a seek as watching time', () => {
    const s = new WatchSession('m1', null)
    play(s, 0, 5, 100)
    s.seeked(80)
    play(s, 80, 85, 100)
    expect(s.watchedSeconds()).toBe(10)
    expect(s.completion()).toBe(0.85)
  })

  it('ignores ticks without a valid duration', () => {
    const s = new WatchSession('m1', null)
    expect(s.tick(5, NaN)).toEqual([])
    expect(s.tick(5, 0)).toEqual([])
    expect(s.end()).toEqual([])
  })
})
