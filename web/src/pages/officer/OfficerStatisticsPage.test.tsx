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

/** Tuesdays from 6 to 8 pm, every week for two weeks, and one Saturday hour once. */
const week = {
  from: '2026-11-23T05:00:00.000Z',
  to: '2026-12-07T05:00:00.000Z',
  hours: [0, 1, 2, 3, 4, 5, 6].map((day) =>
    Array.from({ length: 24 }, (_, h) => (day === 1 && (h === 18 || h === 19) ? 2 : day === 5 && h === 12 ? 1 : 0)),
  ),
  slots: [0, 1, 2, 3, 4, 5, 6].map(() => Array.from({ length: 24 }, () => 2)),
}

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
    retention: [
      { members: 3, keptNext: 1, keptYear: 2, new: null, newKeptNext: null },
      { members: 2, keptNext: 2, keptYear: null, new: 1, newKeptNext: 1 },
      { members: null, keptNext: null, keptYear: null, new: null, newKeptNext: null },
      { members: 4, keptNext: null, keptYear: null, new: 2, newKeptNext: null },
    ],
    active: {
      since: '2026-12-01T18:00:00.000Z',
      terms: [0, 1, 2, 3].map((i) => ({
        signedIn: i === 3 ? 9 : null,
        printed: i === 3 ? 3 : 0,
        borrowed: i === 3 ? 1 : 0,
        onProject: i === 3 ? 5 : 0,
        active: i === 3 ? 11 : null,
        idle: i === 3 ? 1 : null,
      })),
    },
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
    week: { current: week, last: null, allTime: week },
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
    terms: [0, 1, 2, 3].map((i) => ({
      submitted: 0, members: 0, done: i === 3 ? 6 : 0, rejected: i === 3 ? 2 : 0, stopped: i === 3 ? 1 : 0,
      grams: 0, printHours: 0, medianTurnaroundHours: null, trained: 0,
    })),
    recentRejections: [
      {
        id: 'p1',
        fileName: 'bracket.stl',
        settledAt: '2026-12-05T15:00:00.000Z',
        stopped: true,
        note: 'Came off the bed.',
        project: 'Rover',
      },
      { id: 'p2', fileName: 'gear.stl', settledAt: '2026-12-04T15:00:00.000Z', stopped: false, note: null, project: null },
    ],
  },
  equipment: {
    overdueNow: 0,
    mostBorrowed: [],
    terms: [0, 1, 2, 3].map(() => ({ requested: 0, checkedOut: 0, borrowers: 0, returned: 0, returnedLate: 0 })),
  },
  activity: {
    terms: [0, 1, 2, 3].map(() => ({ projects: 0, projectSeats: 0, clubEvents: 0, projectEvents: 0, contactMessages: 0 })),
    projects: [
      { id: 'a', slug: 'arm', title: 'Arm', status: 'IN_PROGRESS', leads: 1, members: 6, meetings: 9, events: 1, prints: 4 },
      { id: 'b', slug: 'buoy', title: 'Buoy', status: 'CONCEPT', leads: 0, members: 0, meetings: 0, events: 0, prints: 0 },
    ],
  },
  survey: {
    terms: [1, 3],
    questions: [
      {
        id: 'q1',
        prompt: 'What are you studying?',
        multi: false,
        options: [
          { id: 'o1', label: 'Mechanical engineering' },
          { id: 'o2', label: 'Computer science' },
        ],
        terms: [
          { answered: 2, counts: [1, 1] },
          { answered: 4, counts: [3, 1] },
        ],
        everyone: { answered: 10, counts: [6, 4] },
      },
    ],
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

describe('the new figures', () => {
  it('follows members into the next semester and counts who was active', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('members')

    const figures = await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })
    expect(within(figures).getByText('11')).toBeVisible()

    const retention = screen.getByRole('region', { name: /RETENTION/ })
    const spring = within(retention).getByRole('rowheader', { name: 'Spring 2026' }).closest('tr')!
    expect(within(spring).getByText('2 · 100%')).toBeVisible()
    expect(within(spring).getByText('1 · 100%')).toBeVisible()

    const active = screen.getByRole('region', { name: /ACTIVE MEMBERS/ })
    const fall = within(active).getByRole('rowheader', { name: 'Fall 2026 so far' }).closest('tr')!
    expect(within(fall).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      '11', '9', '3', '1', '5', '1',
    ])
  })

  it('shades the lab week and says when it is most often open', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('lab')

    const grid = await screen.findByRole('region', { name: /WHEN IT.S OPEN/ })
    expect(within(grid).getByText('Tuesday 6 pm: open 100% of weeks')).toBeInTheDocument()
    expect(within(grid).getByText('Saturday 12 pm: open 50% of weeks')).toBeInTheDocument()
    // Rows run from the first hour anybody opened to the last.
    expect(within(grid).getAllByRole('rowheader').map((row) => row.textContent)).toEqual(
      ['12 pm', '1 pm', '2 pm', '3 pm', '4 pm', '5 pm', '6 pm', '7 pm'],
    )
    expect(within(grid).getByText(/Most often open: Tue 6 pm \(100%\), Tue 7 pm \(100%\), Sat 12 pm \(50%\)/)).toBeVisible()
    // Last semester has no log, so there's nothing to pick it with.
    expect(within(grid).queryByRole('button', { name: 'LAST SEMESTER' })).toBeNull()
    fireEvent.click(within(grid).getByRole('button', { name: 'ALL TIME' }))
    expect(within(grid).getByRole('button', { name: 'ALL TIME' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows how many prints were rejected, and why', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('printing')

    const figures = await screen.findByRole('region', { name: 'FALL 2026 SO FAR' })
    expect(within(figures).getByText('25%')).toBeVisible()
    const latest = screen.getByRole('region', { name: 'LATEST REJECTIONS' })
    expect(within(latest).getByText('Came off the bed.')).toBeVisible()
    expect(within(latest).getByText(/STOPPED/)).toBeVisible()
    expect(within(latest).getByText('No reason given.')).toBeVisible()
    expect(screen.getByRole('link', { name: /filament by day/i })).toHaveAttribute(
      'href',
      '/dashboard/officer/statistics/filament',
    )
  })

  it("flags this semester's projects that need a look, first", async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('activity')

    const table = await screen.findByRole('region', { name: /THIS SEMESTER.S PROJECTS/ })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(within(rows[0]!).getByRole('link', { name: 'Buoy' })).toHaveAttribute(
      'href',
      '/dashboard/projects/buoy/manage',
    )
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('BuoyNo lead · No members · Nothing held')
    expect(within(rows[1]!).getByRole('rowheader')).toHaveTextContent(/^Arm$/)
  })

  it('breaks the survey down by semester and for everyone', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats() }))
    renderPage('survey')

    const question = await screen.findByRole('region', { name: 'What are you studying?' })
    expect(within(question).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Answer', 'Spring 2026', 'Fall 2026 so far', 'Everyone',
    ])
    const mech = within(question).getByRole('rowheader', { name: 'Mechanical engineering' }).closest('tr')!
    expect(within(mech).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['50%', '75%', '60%'])
    expect(screen.getByRole('link', { name: /every answer/i })).toHaveAttribute('href', '/dashboard/officer/survey')
  })

  it('says when nobody has answered a question rather than drawing dashes', async () => {
    const survey = stats().survey
    const q = survey.questions[0]!
    vi.stubGlobal(
      'fetch',
      stubFetch({
        '/officer/statistics': stats({
          survey: {
            ...survey,
            questions: [
              {
                ...q,
                terms: q.terms.map(() => ({ answered: 0, counts: [0, 0] })),
                everyone: { answered: 0, counts: [0, 0] },
              },
            ],
          },
        }),
      }),
    )
    renderPage('survey')
    const question = await screen.findByRole('region', { name: 'What are you studying?' })
    expect(within(question).getByText('Nobody has answered this yet.')).toBeVisible()
    expect(within(question).queryByRole('table')).toBeNull()
  })

  it('says when the survey has no choice questions', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/officer/statistics': stats({ survey: { terms: [], questions: [] } }) }))
    renderPage('survey')
    expect(await screen.findByText('No choice questions on the survey.')).toBeVisible()
  })

  it("keeps FILAMENT to its own read, without the desk's loading or failure", async () => {
    vi.stubGlobal('fetch', stubFetchNetworkError())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderPage('filament')

    expect(await screen.findByText(/couldn't load the filament usage/i)).toBeVisible()
    expect(screen.queryByText("Couldn't load the statistics.")).toBeNull()
  })
})
