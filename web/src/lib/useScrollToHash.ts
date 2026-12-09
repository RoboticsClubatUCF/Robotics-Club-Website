import { useEffect } from 'react'

/**
 * Land on the section a URL's fragment names, once the page has drawn it.
 *
 * A link like `/#events` from another page is a full load, and the browser looks for the
 * fragment before React has mounted anything, finds nothing and stays at the top. So the
 * page does it itself on mount. Sections above the target still fill in from their own
 * fetches and push it down, so it stays pinned while the page grows, until the visitor
 * scrolls or a few seconds pass.
 */
export function useScrollToHash() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (!id) return
    const target = document.getElementById(id)
    if (!target) return

    // Optional because jsdom has no layout and no `scrollIntoView`.
    const pin = () => target.scrollIntoView?.({ behavior: 'instant', block: 'start' })
    pin()

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pin)
    observer?.observe(document.body)

    const interruptions = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const
    const timer = setTimeout(release, 3000)
    for (const event of interruptions) window.addEventListener(event, release, { passive: true })

    function release() {
      observer?.disconnect()
      clearTimeout(timer)
      for (const event of interruptions) window.removeEventListener(event, release)
    }

    return release
  }, [])
}
