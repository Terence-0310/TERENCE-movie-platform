'use client'

// ============================================
// WatchToolbar — "Tự chuyển tập", "Chế độ rạp", "Báo lỗi" (watch page)
// ============================================
// - Auto-next: remembered per browser (AUTO_NEXT_KEY); HLSPlayer reads it
//   before starting its 5 s "Tập tiếp theo" countdown.
// - Cinema mode: dims the whole page except the player ([data-player-shell]).
//   Esc, a click on the dimmed area or the button turns it off.
// - Report: POST /api/v1/movies/[slug]/report (anonymous allowed).

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Flag, MonitorPlay, SkipForward, X } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/src/fe/components/ui/dialog'

export const AUTO_NEXT_KEY = 'terence:auto-next'

/** Auto-next is on unless the viewer turned it off. */
export function isAutoNextEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_NEXT_KEY) !== '0'
  } catch {
    return true
  }
}

export const REPORT_REASONS = [
  'Không xem được / lỗi tải phim',
  'Sai phim hoặc sai tập',
  'Phụ đề lỗi hoặc lệch thời gian',
  'Âm thanh lỗi hoặc không khớp hình',
  'Chất lượng hình ảnh kém',
  'Khác',
] as const

interface Props {
  /** Catalog slug — reporting needs a catalog movie. */
  movieSlug: string | null
  episodeSlug?: string | null
  /** Show the auto-next switch (series only). */
  isSeries: boolean
}

const btn = 'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-medium transition'
const idle = 'bg-white/5 text-white/70 border-white/[0.06] hover:bg-white/10 hover:text-white'
const on = 'bg-primary/15 text-primary border-primary/30'

export function WatchToolbar({ movieSlug, episodeSlug, isSeries }: Props) {
  const [autoNext, setAutoNext] = useState(true)
  const [cinema, setCinema] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)

  useEffect(() => { setAutoNext(isAutoNextEnabled()) }, [])

  const toggleAutoNext = () => {
    const next = !autoNext
    setAutoNext(next)
    try { localStorage.setItem(AUTO_NEXT_KEY, next ? '1' : '0') } catch { /* ignore */ }
    toast.success(next ? 'Đã bật tự chuyển tập' : 'Đã tắt tự chuyển tập', { icon: null })
  }

  const exitCinema = useCallback(() => setCinema(false), [])
  useEffect(() => {
    document.body.classList.toggle('cinema-mode', cinema)
    if (!cinema) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') exitCinema() }
    document.addEventListener('keydown', esc)
    document.querySelector('[data-player-shell]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return () => {
      document.removeEventListener('keydown', esc)
      document.body.classList.remove('cinema-mode')
    }
  }, [cinema, exitCinema])

  return (
    <>
      {isSeries && (
        <button type="button" onClick={toggleAutoNext} aria-pressed={autoNext} className={`${btn} ${autoNext ? on : idle}`} title="Tự động chuyển sang tập tiếp theo khi hết tập">
          <SkipForward className="h-3.5 w-3.5" />
          Tự chuyển tập
          <span className={`rounded px-1 text-[10px] font-bold ${autoNext ? 'bg-primary text-teal-950' : 'bg-white/15 text-white/70'}`}>{autoNext ? 'BẬT' : 'TẮT'}</span>
        </button>
      )}
      <button type="button" onClick={() => setCinema((c) => !c)} aria-pressed={cinema} className={`${btn} ${cinema ? on : idle}`} title="Làm tối mọi thứ trừ khung phim">
        <MonitorPlay className="h-3.5 w-3.5" />
        Chế độ rạp
      </button>
      {movieSlug && (
        <button type="button" onClick={() => setReportOpen(true)} className={`${btn} ${idle}`} title="Báo lỗi phim">
          <Flag className="h-3.5 w-3.5" />
          Báo lỗi
        </button>
      )}

      {cinema && createPortal(
        <>
          <div className="cinema-backdrop fixed inset-0 z-[60] bg-black/90" onClick={exitCinema} aria-hidden />
          <button
            type="button"
            onClick={exitCinema}
            className="fixed right-5 top-5 z-[62] inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/20"
          >
            <X className="h-4 w-4" /> Thoát chế độ rạp
          </button>
        </>,
        document.body,
      )}

      {movieSlug && (
        <ReportDialog open={reportOpen} onOpenChange={setReportOpen} movieSlug={movieSlug} episodeSlug={episodeSlug ?? null} />
      )}
    </>
  )
}

function ReportDialog({ open, onOpenChange, movieSlug, episodeSlug }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  movieSlug: string
  episodeSlug: string | null
}) {
  const [reason, setReason] = useState<string>(REPORT_REASONS[0])
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/movies/${encodeURIComponent(movieSlug)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, details: details.trim() || undefined, episodeSlug: episodeSlug || undefined }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Không gửi được báo lỗi')
      toast.success(data.message || 'Đã gửi báo lỗi. Cảm ơn bạn!', { icon: null })
      onOpenChange(false)
      setDetails('')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Không gửi được báo lỗi', { icon: null })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md border-white/10 bg-[#111a2e] text-white">
        <DialogTitle className="flex items-center gap-2 text-lg font-bold">
          <Flag className="h-5 w-5 text-primary" /> Báo lỗi phim
        </DialogTitle>
        <fieldset className="mt-2 space-y-2">
          <legend className="mb-1 text-sm text-white/60">Bạn gặp vấn đề gì{episodeSlug ? ' ở tập này' : ''}?</legend>
          {REPORT_REASONS.map((r) => (
            <label key={r} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition ${reason === r ? 'border-primary/50 bg-primary/10' : 'border-white/10 hover:bg-white/5'}`}>
              <input type="radio" name="report-reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[#2DD4BF]" />
              {r}
            </label>
          ))}
        </fieldset>
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value.slice(0, 500))}
          placeholder="Mô tả thêm (không bắt buộc)"
          rows={3}
          className="mt-3 w-full resize-none rounded-lg border border-white/10 bg-black/30 p-3 text-sm text-white placeholder:text-white/30 focus:border-primary/50 focus:outline-none"
        />
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => onOpenChange(false)} className="rounded-lg px-4 py-2 text-sm text-white/70 hover:bg-white/5">Hủy</button>
          <button type="button" onClick={submit} disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-teal-950 transition hover:bg-[#1fbda9] disabled:opacity-60">
            {busy ? 'Đang gửi…' : 'Gửi báo lỗi'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
