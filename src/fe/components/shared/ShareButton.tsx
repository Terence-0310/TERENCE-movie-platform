'use client'

// "Chia sẻ" — Web Share API (phones) with a copy-link fallback (desktop).

import { Share2 } from 'lucide-react'
import { toast } from 'sonner'

interface Props {
  title: string
  /** Defaults to the current page URL. */
  url?: string
  className?: string
  /** Text next to the icon; omit for an icon-only button. */
  label?: string
}

export async function shareLink(title: string, url?: string): Promise<void> {
  if (typeof window === 'undefined') return
  const link = url ?? window.location.href
  const nav = window.navigator
  try {
    if (nav && 'share' in nav && typeof nav.share === 'function') {
      await nav.share({ title, url: link })
      return
    }
    if (nav?.clipboard) {
      await nav.clipboard.writeText(link)
      toast.success('Đã sao chép liên kết.', { icon: null })
      return
    }
    toast.error('Trình duyệt không hỗ trợ chia sẻ.', { icon: null })
  } catch {
    // User cancelled the share sheet — silent.
  }
}

export function ShareButton({ title, url, className, label }: Props) {
  return (
    <button
      type="button"
      onClick={() => shareLink(title, url)}
      aria-label="Chia sẻ phim"
      title="Chia sẻ"
      className={className ?? 'rounded-lg bg-white/5 p-2.5 text-white/50 border border-white/[0.06] transition hover:bg-white/10 hover:text-white'}
    >
      <Share2 className="h-4 w-4" />
      {label}
    </button>
  )
}
