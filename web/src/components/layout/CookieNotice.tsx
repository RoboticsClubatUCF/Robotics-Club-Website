import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { cookieNoticeDismissed, dismissCookieNotice } from '../../lib/cookieNotice'

/**
 * A one-time note that the site uses essential cookies only.
 *
 * Sticky at the foot of the layout column rather than `fixed`: it stays on screen while the page
 * scrolls, but it holds its own height in the flow, so at the bottom of a page it sits under the
 * footer instead of over it. Not a dialog; it takes no focus and blocks nothing. Below the nav's
 * z-index so the open phone menu draws over it.
 */
export function CookieNotice() {
  const [open, setOpen] = useState(() => !cookieNoticeDismissed())
  const ref = useRef<HTMLElement>(null)

  // Focus scrolling clears the bar, or a Tabbed-to button can land half under it on a phone.
  useEffect(() => {
    const bar = ref.current
    if (!open || !bar) return
    const root = document.documentElement
    const pad = () => {
      root.style.scrollPaddingBottom = `${bar.offsetHeight}px`
    }
    pad()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(pad) : null
    observer?.observe(bar)
    return () => {
      observer?.disconnect()
      root.style.scrollPaddingBottom = ''
    }
  }, [open])

  if (!open) return null

  return (
    <section
      ref={ref}
      aria-label="Cookie notice"
      className="border-rule bg-base-200 px-page sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t py-2.5"
    >
      <p className="text-dim text-sm leading-[1.5] text-pretty">
        Essential cookies only. No tracking.
      </p>
      <div className="flex items-center gap-2">
        <Link
          to="/cookies"
          className="text-dim hover:text-primary inline-flex min-h-11 items-center px-2 font-mono text-[11px] font-medium tracking-[0.14em] focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 wide:min-h-9"
        >
          DETAILS
        </Link>
        <button
          type="button"
          onClick={() => {
            dismissCookieNotice()
            setOpen(false)
            // The button is about to vanish; don't drop focus back to the top of the page.
            document.getElementById('main')?.focus({ preventScroll: true })
          }}
          className="btn btn-outline border-base-content/28 text-base-content hover:border-base-content hover:bg-base-content/6 hover:text-base-content h-11 min-h-11 px-5 font-mono text-[11px] font-semibold tracking-[0.14em] wide:h-9 wide:min-h-9"
        >
          OK
        </button>
      </div>
    </section>
  )
}
