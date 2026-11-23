'use client'

// "Trailer" button that plays the YouTube embed in a dialog instead of a
// large 16:9 block in the middle of the detail page. The iframe only mounts
// while the dialog is open, so nothing loads until the user asks for it.

import { useState } from 'react'
import { Film, X } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/src/fe/components/ui/dialog'

interface Props {
  embedUrl: string
  title: string
  className?: string
  label?: string
}

function withAutoplay(url: string): string {
  return url + (url.includes('?') ? '&' : '?') + 'autoplay=1&rel=0'
}

export function TrailerButton({ embedUrl, title, className, label = 'Trailer' }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? 'inline-flex items-center gap-2 rounded-xl bg-white/5 px-6 py-3.5 text-sm font-semibold text-white/80 border border-white/10 transition hover:bg-white/10 hover:text-white'}
      >
        <Film className="h-4 w-4" />
        {label}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="w-[min(960px,calc(100vw-2rem))] max-w-none border-white/10 bg-black p-0 sm:max-w-none">
          <DialogTitle className="sr-only">Trailer {title}</DialogTitle>
          <div className="relative aspect-video w-full overflow-hidden rounded-lg">
            {open && (
              <iframe
                src={withAutoplay(embedUrl)}
                title={`Trailer ${title}`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full"
              />
            )}
          </div>
          <DialogClose className="absolute -top-11 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20" aria-label="Đóng trailer">
            <X className="h-5 w-5" />
          </DialogClose>
        </DialogContent>
      </Dialog>
    </>
  )
}
