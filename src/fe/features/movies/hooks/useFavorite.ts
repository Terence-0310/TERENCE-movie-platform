'use client'

// Favourite state + toggle backed by /api/v1/favorites. Shared by the heart
// button on the watch/detail pages and the movie-card hover preview.

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useSession } from 'next-auth/react'
import { usePathname, useRouter } from 'next/navigation'

export function useFavorite(movieId: string | number | null | undefined, opts: { enabled?: boolean } = {}) {
  const enabled = opts.enabled ?? true
  const id = movieId != null ? String(movieId) : ''
  const [favorited, setFavorited] = useState(false)
  const [busy, setBusy] = useState(false)
  const { status } = useSession()
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (!enabled || !id || status !== 'authenticated') return
    let cancelled = false
    fetch(`/api/v1/favorites?movieId=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.success) setFavorited(!!d.favorited) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [id, status, enabled])

  const toggle = useCallback(async () => {
    if (busy || !id) return
    if (status === 'unauthenticated') {
      router.push(`/login?from=${encodeURIComponent(pathname || '/')}`)
      return
    }
    setBusy(true)
    const next = !favorited
    setFavorited(next) // optimistic
    try {
      const res = await fetch('/api/v1/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movieId: id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success) {
        setFavorited(!next)
        toast.error(data?.error || 'Không thể cập nhật yêu thích', { icon: null })
        return
      }
      setFavorited(!!data.favorited)
      toast.success(data.favorited ? 'Đã thêm vào yêu thích' : 'Đã bỏ khỏi yêu thích', { icon: null })
    } catch {
      setFavorited(!next)
      toast.error('Lỗi kết nối', { icon: null })
    } finally {
      setBusy(false)
    }
  }, [busy, id, status, favorited, router, pathname])

  return { favorited, busy, toggle }
}
