/**
 * Whether this browser has closed the cookie notice.
 *
 * The site sets only cookies it needs to work, so the notice discloses and gates nothing; there
 * is no accept or reject to remember. If a tracker is ever added it needs real consent instead:
 * load nothing until the visitor accepts, offer reject as plainly, and keep a footer link to
 * change the choice.
 *
 * Storage is wrapped for the same reason as the theme's: a browser blocking site data throws on
 * access. Then the notice shows on every visit, which beats a white screen.
 */
export const COOKIE_NOTICE_KEY = 'rccf-cookie-notice'

export function cookieNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(COOKIE_NOTICE_KEY) === 'dismissed'
  } catch {
    return false
  }
}

export function dismissCookieNotice(): void {
  try {
    localStorage.setItem(COOKIE_NOTICE_KEY, 'dismissed')
  } catch {
    // Nowhere to remember it; it comes back next visit.
  }
}
