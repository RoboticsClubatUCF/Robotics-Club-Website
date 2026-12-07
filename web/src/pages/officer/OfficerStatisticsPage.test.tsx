import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DashboardContext } from '../../components/dashboard/DashboardLayout'
import type { ApiStatistics, ApiStatsTerm, ApiTerm, UserRole } from '../../lib/api/api'
import { stubFetch, stubFetchNetworkError, stubFetchPending } from '../../test/stubFetch'
import { OfficerStatisticsPage } from './OfficerStatisticsPage'

const term: ApiTerm = {
  year: 2026,
  season: 'FALL',
  startsAt: '2026-08-24T04:00:00.000Z',
  endsAt: '2026-12-14T04:59:59.999Z',
  fromCalendar: true,
}

const context = (role: UserRole = 'OFFICER'): DashboardContext => ({
  user: {
    id: 'u1',
    fullName: 'Officer Test',
    email: null,
    slug: null,
    role,
    discordUsername: null,
    photoUrl: null,
    photoFocalX: 50,
    photoFocalY: 50,
    photoZoom: 1,
  },
  projects: { status: 'ready', data: [] },
  reloadProjects: () => Promise.resolve(),
  membership: {
    status: 'ready',
    data: {
      status: 'ACTIVE',
      hasAccess: true,
      duesRequired: false,
      paidThrough: term.endsAt,
      freeThrough: null,
      term,
      billable: term,
      freeActive: false,
      canActivate: false,
      surveyPending: false,
      surveyPromptDismissed: false,
      slicerTrained: true,
      printOperator: false,
    },
  },
  reloadMembership: () => Promise.resolve(),
})

type Part = Parameters<typeof OfficerStatisticsPage>[0]['part']

const renderPage = (part: Part, dashboard = context()) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={dashboard} />}>
          <Route path="/" element={<OfficerStatisticsPage part={part} />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )

/** A year of semesters, last fall to this one. */
const terms: ApiStatsTerm[] = [
  { year: 2025, season: 'FALL', from: '2025-08-03', to: '2025-12-07' },
  { year: 2026, season: 'SPRING', from: '2025-12-07', to: '2026-05-06' },
  { year: 2026, season: 'SUMMER', from: '2026-05-06', to: '2026-08-02' },
  { year: 2026, season: 'FALL', from: '2026-08-02', to: '2026-12-11' },
]

const zeroMoney = { dues: 0, printCredit: 0, sponsorCash: 0, sponsorInKind: 0, total: 0 }

const stats = (over: Partial<ApiStatistics> = {}): ApiStatistics => ({
  generatedAt: '2026-12-07T12:00:00.000Z',
  terms,
  members: {
    since: '2025-08-20T12:00:00.000Z',
    now: { inGoodStanding: 27, accounts: 689 },
    terms: [
      { signups: 105, members: 3, paid: 3, granted: 0, returning: null, new: null },
      { signups: 74, members: 2, paid: 2, granted: 0, returning: 1, new: 1 },
      { signups: 19, members: null, paid: null, granted: null, returning: null, new: null },
      { signups: 25, members: 4, paid: 3, granted: 1, returning: 2, new: 2 },
    ],
  },
  lab: {
    since: '2026-12-01T18:00:00.000Z',
    open: false,
    allTimeHours: 12.5,
    terms: [0, 1, 2, 3].map((i) => ({
      hours: i === 3 ? 12.5 : 0,
      sessions: i === 3 ? 4 : 0,
      days: i === 3 ? 3 : 0,
      averageHours: i === 3 ? 3.1 : null,
      closedByCurfew: i === 3 ? 1 : 0,
    })),
  },
  money: {
    allTime: { dues: 7_500, printCredit: 1_000, sponsorCash: 250_000, sponsorInKind: 12_050, total: 258_500 },
    terms: [
      zeroMoney,
      zeroMoney,
      zeroMoney,
      { dues: 7_500, printCredit: 1_000, sponsorCash: 250_000, sponsorInKind: 12_050, total: 258_500 },
    ],
    sponsors: [{ id: 's1', name: 'Northgate Manufacturing', cash: 250_000, inKind: 12_050 }],
  },
  printing: {
    terms: [0, 1, 2, 3].map(() => ({
      submitted: 0, members: 0, done: 0, rejected: 0, grams: 0, printHours: 0, medianTurnaroundHours: null, trained: 0,
    })),
  },
  equipment: {
    overdueNow: 0,
    mostBorrowed: [],
    terms: [0, 1, 2, 3].map(() => ({ requested: 0, checkedOut: 0, borrowers: 0, returned: 0, returnedLate: 0 })),
  },
  activity: {
    terms: [0, 1, 2, 3].map(() => ({ projects: 0, projectSeats: 0, clubEvents: 0, projectEvents: 0, contactMessages: 0 })),
  },
  ...over,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the statistics desk', () => {
  it('shows a skeleton while it loads', () => {
    vi.stubGlobal('fetch', stubFetchPending())
    const { container } = renderPage('members')
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
  })

  it('says so when the server cannot be reached, and tries again', async () => {
    vi.stubGlobal('fetch', stubFetchNetworkError())
    renderPage('members')
    expect(await screen.findByText("Couldn't reach the server.")).toBeInTheDocument()

    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    fireEvent.click(screen.getByRole('button', { name: 'TRY AGAIN' }))
    expect(await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })).toBeVisible()
  })

  it('shows a dash, and no comparison, for a semester before records began', async () => {
    const money = stats().money
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/officer/statistics': stats({
          money: {
            ...money,
            terms: [
              { dues: null, printCredit: null, sponsorCash: null, sponsorInKind: null, total: null },
              ...money.terms.slice(1),
            ],
          },
        }),
      }),
    )
    renderPage('money')

    const figures = await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })
    expect(within(figures).queryByText(/Fall 2025/)).toBeNull()
    const fall2025 = screen.getByRole('rowheader', { name: 'Fall 2025' }).closest('tr')!
    expect(within(fall2025).getAllByText('—')).toHaveLength(5)
  })

  it('refuses a member', () => {
    renderPage('members', context('MEMBER'))
    expect(screen.getByText(/board business/i)).toBeInTheDocument()
  })

  it('shows this semester against the same one last year, and every semester newest first', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('members')

    const figures = await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })
    expect(within(figures).getByText('Fall 2025: 105')).toBeVisible()
    expect(within(figures).getByText('27 in good standing today, of 689 accounts.')).toBeVisible()

    // Hidden tabs are out of the accessibility tree, so this is the one on screen.
    const table = screen.getByRole('region', { name: 'BY SEMESTER' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'Fall 2026 so far',
      'Summer 2026',
      'Spring 2026',
      'Fall 2025',
    ])
    // Summer isn't charged for, so its dues read as not applying rather than zero.
    expect(within(rows[1]!).getAllByText('—')).toHaveLength(4)
  })

  it('says lab hours have not started yet rather than showing zeros', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/officer/statistics': stats({ lab: { ...stats().lab, since: null, allTimeHours: 0 } }),
      }),
    )
    renderPage('lab')
    expect(await screen.findByText(/no lab hours yet/i)).toBeVisible()
  })

  it('totals money in dollars and keeps in-kind apart', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('money')

    const figures = await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })
    expect(within(figures).getByText('$2,585')).toBeVisible()
    expect(within(figures).getByText('$120.50')).toBeVisible()
    expect(screen.getByRole('rowheader', { name: 'Northgate Manufacturing' })).toBeVisible()
    expect(screen.getByRole('link', { name: /record a contribution/i })).toHaveAttribute(
      'href',
      '/dashboard/officer/sponsors/contributions',
    )
  })
})
