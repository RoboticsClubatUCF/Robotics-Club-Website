import { COOKIE_NOTICE_KEY } from '../../lib/cookieNotice'
import { STORAGE_KEY as THEME_KEY } from '../../lib/theme'

type Stored = { name: string; kind: string; why: string; kept: string }

/**
 * Everything this site keeps in a browser. Add a row here with anything new that is stored, and if
 * it isn't needed for the site to work, it needs consent first (see `lib/cookieNotice.ts`).
 *
 * The session name is the server's default `SESSION_COOKIE_NAME`; the slicer training key is only
 * ever read and deleted, by `lib/training/progress.ts`.
 */
const stored: Stored[] = [
  {
    name: 'rccf_session',
    kind: 'Cookie',
    why: 'Keeps you signed in. The browser can send it but no script can read it.',
    kept: 'Until you sign out, or up to 30 days',
  },
  {
    name: THEME_KEY,
    kind: 'Local storage',
    why: 'Remembers the light or dark theme.',
    kept: 'Until you clear site data',
  },
  {
    name: COOKIE_NOTICE_KEY,
    kind: 'Local storage',
    why: 'Remembers that you closed the cookie notice.',
    kept: 'Until you clear site data',
  },
  {
    name: 'rccf.slicer-training.*',
    kind: 'Local storage',
    why: 'Slicer training progress from an older version of the site.',
    kept: 'Copied to your account, then deleted, when you open the training',
  },
  {
    name: 'Stripe',
    kind: 'Cookies, from Stripe',
    why: 'Fraud prevention for card payments. Loaded once you open the dues or 3D printing page.',
    kept: 'Up to a year',
  },
]

/** `/cookies` — what the site stores in a browser, and why. */
export function CookiesPage() {
  return (
    <section className="px-page py-14 wide:py-20">
      <div className="max-w-[46rem]">
        <p className="text-primary mb-5 font-mono text-[13px] font-bold tracking-[0.2em]">
          / COOKIES
        </p>
        <h1 className="mb-6 text-[clamp(1.75rem,7.5vw,2.75rem)] leading-[1.05] font-bold tracking-[-0.03em] text-pretty">
          Cookies and storage
        </h1>
        <p className="text-dim mb-10 text-base leading-[1.7] text-pretty">
          We only store what the site needs to work. No analytics, no ads, no tracking.
        </p>

        <ul className="border-rule border-t">
          {stored.map((item) => (
            <li
              key={item.name}
              className="border-rule grid grid-cols-1 gap-x-8 gap-y-1.5 border-b py-5 wide:grid-cols-[13rem_1fr]"
            >
              <div>
                <p className="font-mono text-[13px] font-semibold break-words">{item.name}</p>
                <p className="text-faint mt-1 font-mono text-[10px] font-medium tracking-[0.14em] uppercase">
                  {item.kind}
                </p>
              </div>
              <div>
                <p className="text-base-content text-sm leading-[1.6]">{item.why}</p>
                <p className="text-dim mt-1 text-sm leading-[1.6]">{item.kept}</p>
              </div>
            </li>
          ))}
        </ul>

        <p className="text-dim mt-8 text-sm leading-[1.7] text-pretty">
          Stripe&rsquo;s cookies are covered by its{' '}
          <a
            href="https://stripe.com/legal/cookies-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-4 focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            cookie policy
          </a>
          . To remove everything else, sign out and clear this site&rsquo;s data in your browser.
        </p>
        {/* Officers and sponsors paste image addresses, so some pictures come straight from
            their hosts. Those hosts see the request; the site sets nothing through them. */}
        <p className="text-dim mt-4 text-sm leading-[1.7] text-pretty">
          Fonts are served from this site. Some photos and sponsor logos load from where they are
          hosted, such as Google Photos, and that host sees the request.
        </p>
      </div>
    </section>
  )
}
