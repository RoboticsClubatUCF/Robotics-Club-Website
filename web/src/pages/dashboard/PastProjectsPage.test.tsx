import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiPastSeat } from '../../lib/api/api'
import { stubFetch, stubFetchNetworkError, stubFetchPending } from '../../test/stubFetch'
import { PastProjectsPage } from './PastProjectsPage'

const seat = (over: Partial<ApiPastSeat> = {}): ApiPastSeat => ({
  termYear: 2034,
  termSeason: 'FALL',
  rank: 'MEMBER',
  title: null,
  teamName: null,
  project: { slug: 'rover', title: 'Rover' },
  ...over,
})

const show = (seats: ApiPastSeat[]) => {
  vi.stubGlobal('fetch', stubFetch({ '/me/history': seats }))
  return renderPage()
}
const renderPage = () =>
  render(
    <MemoryRouter>
      <PastProjectsPage />
    </MemoryRouter>,
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PastProjectsPage', () => {
  /** One build over two semesters is two entries, and the semester is what separates them. */
  it('lists a project under each semester somebody was on it, as they were then', async () => {
    show([
      seat({ rank: 'TEAM_LEAD', teamName: 'Drive' }),
      seat({ project: { slug: 'blimp', title: 'Blimp' } }),
      seat({ termYear: 2034, termSeason: 'SPRING', title: 'Wiring' }),
    ])

    const headings = await screen.findAllByRole('heading', { level: 2 })
    expect(headings.map((heading) => heading.textContent)).toEqual(['FALL 2034', 'SPRING 2034'])

    const fall = within(headings[0]!.parentElement!)
    expect(fall.getByRole('link', { name: 'Rover' })).toHaveAttribute('href', '/projects/rover')
    expect(fall.getByRole('link', { name: 'Blimp' })).toBeInTheDocument()
    expect(fall.getByText('Team lead · Drive')).toBeInTheDocument()
    expect(within(headings[1]!.parentElement!).getByText('Wiring')).toBeInTheDocument()
  })

  it('says so when there is nothing yet', async () => {
    show([])
    expect(await screen.findByText(/nothing here yet/i)).toBeInTheDocument()
  })

  it('holds its place while loading', () => {
    vi.stubGlobal('fetch', stubFetchPending())
    const { container } = renderPage()
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('says so when it can’t be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', stubFetchNetworkError())
    renderPage()
    expect(await screen.findByText(/couldn’t load your projects/i)).toBeInTheDocument()
  })
})
