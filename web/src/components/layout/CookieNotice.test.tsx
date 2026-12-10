import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CookieNotice } from './CookieNotice'
import { COOKIE_NOTICE_KEY } from '../../lib/cookieNotice'

function renderNotice() {
  return render(
    <MemoryRouter>
      <CookieNotice />
    </MemoryRouter>,
  )
}

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('CookieNotice', () => {
  it('shows on a first visit, with a link to the details', () => {
    renderNotice()

    expect(screen.getByRole('region', { name: 'Cookie notice' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'DETAILS' })).toHaveAttribute('href', '/cookies')
  })

  // It discloses; there is nothing to accept or reject.
  it('offers no accept or reject choice', () => {
    renderNotice()

    expect(screen.queryByRole('button', { name: /accept|reject/i })).not.toBeInTheDocument()
  })

  it('goes away on OK and stays away on the next visit', () => {
    const first = renderNotice()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(screen.queryByRole('region', { name: 'Cookie notice' })).not.toBeInTheDocument()
    expect(localStorage.getItem(COOKIE_NOTICE_KEY)).toBe('dismissed')

    first.unmount()
    renderNotice()
    expect(screen.queryByRole('region', { name: 'Cookie notice' })).not.toBeInTheDocument()
  })

  it('hands focus to the page when it closes, rather than dropping it', () => {
    render(
      <MemoryRouter>
        <main id="main" tabIndex={-1} />
        <CookieNotice />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('still shows, and still closes, when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })

    renderNotice()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(screen.queryByRole('region', { name: 'Cookie notice' })).not.toBeInTheDocument()
  })
})
