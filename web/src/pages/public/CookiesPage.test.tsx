import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CookiesPage } from './CookiesPage'
import { COOKIE_NOTICE_KEY } from '../../lib/cookieNotice'
import { STORAGE_KEY as THEME_KEY } from '../../lib/theme'

/** The list has to name the keys the code actually writes, or it is wrong the day one is renamed. */
describe('CookiesPage', () => {
  it('lists every key the site stores', () => {
    render(<CookiesPage />)

    for (const name of ['rccf_session', THEME_KEY, COOKIE_NOTICE_KEY, 'Stripe']) {
      expect(screen.getByText(name), name).toBeInTheDocument()
    }
  })

  it('opens Stripe’s policy in its own tab, safely', () => {
    render(<CookiesPage />)

    const link = screen.getByRole('link', { name: 'cookie policy' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })
})
