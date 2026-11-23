'use client'

// "Phần N ▾" — jumps to another season of the same series (each season is a
// separate catalog movie). Renders nothing for a single-season title.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, Layers } from 'lucide-react'

export interface SeasonOption {
  slug: string
  season: number
  current: boolean
}

interface Props {
  seasons: SeasonOption[]
  /** Where a season links to: the detail page or straight to the player. */
  target: 'movie' | 'watch'
}

export function SeasonSwitcher({ seasons, target }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  if (seasons.length < 2) return null
  const current = seasons.find((s) => s.current) ?? seasons[0]

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-sm font-bold text-white transition hover:bg-white/10"
      >
        <Layers className="h-4 w-4 text-primary" />
        Phần {current.season}
        <ChevronDown className={`h-4 w-4 text-white/60 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul role="listbox" className="absolute left-0 top-[calc(100%+6px)] z-30 min-w-[160px] overflow-hidden rounded-lg border border-white/10 bg-[#111a2e] py-1 shadow-xl">
          {seasons.map((s) => (
            <li key={s.slug} role="option" aria-selected={s.current}>
              <Link
                href={target === 'watch' ? `/watch/${s.slug}` : `/movie/${s.slug}`}
                onClick={() => setOpen(false)}
                className={`flex items-center justify-between gap-3 px-3.5 py-2 text-sm transition hover:bg-white/5 ${s.current ? 'font-bold text-primary' : 'text-white/80'}`}
              >
                Phần {s.season}
                {s.current && <Check className="h-4 w-4" />}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
