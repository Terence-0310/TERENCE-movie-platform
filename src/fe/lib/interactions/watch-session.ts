// ============================================
// WatchSession — turns player ticks into implicit-feedback events
// ============================================
// One session = one episode on one page view. Emitted events:
//   play      — first time playback actually advances
//   complete  — once, the moment the furthest position reaches 90 %
//   progress  — at the end of the session if 10 % ≤ completion < 90 %
//   skip      — at the end of the session if completion < 10 % but the user
//               watched ≥ 30 s (table 5.2: "Bỏ qua")
// Only one end-of-session event is produced, so pausing ten times does not
// add the "watched most of it" weight ten times.

import type { TrackedEvent } from './tracker'

export const COMPLETE_RATIO = 0.9
export const PROGRESS_MIN_RATIO = 0.1
export const SKIP_MIN_WATCH_SECONDS = 30
/** Larger jumps between two ticks are seeks, not watching time. */
const MAX_TICK_SECONDS = 5

export class WatchSession {
  private lastTime: number | null = null
  private watched = 0
  private furthest = 0
  private duration = 0
  private played = false
  private completed = false
  private ended = false

  constructor(
    private readonly movieId: string,
    private readonly episodeId: string | null,
    private readonly source: string = 'player',
  ) {}

  /** Feed every `timeupdate`. Returns events to send right now. */
  tick(currentTime: number, duration: number): TrackedEvent[] {
    if (this.ended || !Number.isFinite(duration) || duration <= 0 || currentTime < 0) return []
    this.duration = duration
    const out: TrackedEvent[] = []

    if (this.lastTime != null) {
      const delta = currentTime - this.lastTime
      if (delta > 0 && delta <= MAX_TICK_SECONDS) {
        this.watched += delta
        if (!this.played) {
          this.played = true
          out.push(this.event('play'))
        }
      }
    }
    this.lastTime = currentTime
    this.furthest = Math.max(this.furthest, Math.min(currentTime, duration))

    if (!this.completed && this.completion() >= COMPLETE_RATIO) {
      this.completed = true
      out.push(this.event('complete'))
    }
    return out
  }

  /** Call on seek so the jump is not counted as watching time. */
  seeked(currentTime: number): void {
    this.lastTime = currentTime
  }

  /** Close the session (episode change, unmount, tab hidden). */
  end(): TrackedEvent[] {
    if (this.ended) return []
    this.ended = true
    if (!this.played || this.completed) return []
    const c = this.completion()
    if (c >= PROGRESS_MIN_RATIO) return [this.event('progress')]
    if (this.watched >= SKIP_MIN_WATCH_SECONDS) return [this.event('skip')]
    return []
  }

  completion(): number {
    return this.duration > 0 ? Math.min(1, this.furthest / this.duration) : 0
  }

  watchedSeconds(): number {
    return Math.round(this.watched)
  }

  private event(eventType: TrackedEvent['eventType']): TrackedEvent {
    return {
      movieId: this.movieId,
      episodeId: this.episodeId,
      eventType,
      watchSeconds: this.watchedSeconds(),
      completion: this.completion(),
      source: this.source,
    }
  }
}
