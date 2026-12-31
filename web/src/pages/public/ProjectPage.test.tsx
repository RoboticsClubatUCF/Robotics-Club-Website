import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectPage } from './ProjectPage'
import type { ApiProjectDetail, ApiUser, UserRole } from '../../lib/api/api'
import { SessionProvider } from '../../lib/auth/auth'
import { urlOf } from '../../test/stubFetch'

const project = (over: Partial<ApiProjectDetail> = {}): ApiProjectDetail => ({
  id: 'p1',
  slug: 'project-storm',
  title: 'Project S.T.O.R.M.',
  summary: 'Research, design, build and test a Mars rover.',
  description: null,
  semesters: [{ termYear: 2035, termSeason: 'FALL' }],
  competition: 'UNIVERSITY ROVER CHALLENGE',
  status: 'IN_PROGRESS',
  coverUrl: null,
  coverFromGallery: false,
  coverFocalX: 50,
  coverFocalY: 50,
  coverZoom: 1,
  galleryHeading: null,
  resourcesHeading: null,
  teamHeading: null,
  startedAt: null,
  completedAt: null,
  members: [],
  images: [],
  links: [],
  documents: [],
  history: [],
  ...over,
})

const user = (role: UserRole): ApiUser =>
  ({ id: 'u1', fullName: 'Rowan Chen', role }) as ApiUser

const json = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )

/**
 * A `fetch` that answers each route, and remembers what was asked — the
 * signed-out test asserts on the *number* of calls, not just their answers.
 */
function stubRoutes(routes: Record<string, unknown>) {
  return vi.fn((input: string | URL | Request, _init?: RequestInit) => {
    const url = urlOf(input)
    const match = Object.keys(routes).find((path) => url.includes(path))
    if (!match) return Promise.reject(new Error(`no stub for ${url}`))
    return json(routes[match])
  })
}

const renderPage = () =>
  render(
    <SessionProvider>
      <MemoryRouter initialEntries={['/projects/project-storm']}>
        <Routes>
          <Route path="/projects/:slug" element={<ProjectPage />} />
        </Routes>
      </MemoryRouter>
    </SessionProvider>,
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ProjectPage', () => {
  it('renders the project once it lands', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project(),
      }),
    )

    renderPage()

    expect(await screen.findByText('Project S.T.O.R.M.')).toBeInTheDocument()
    expect(screen.getByText(/UNIVERSITY ROVER CHALLENGE/)).toBeInTheDocument()
  })

  /**
   * The contract behind `SignedInBody`, and the reason it exists.
   *
   * `useApi` has no dedupe, so a hook at the top of the page body would be a request every
   * anonymous visitor pays for — on the one page deliberately reachable signed out. Two calls: the
   * session, and the project. Nothing else.
   *
   * If this fails, look for a `useApi` that moved above the signed-in check.
   */
  it('asks for nothing but the session and the project when signed out', async () => {
    const fetchMock = stubRoutes({
      '/auth/me': { user: null },
      '/projects/project-storm': project(),
    })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()
    await screen.findByText('Project S.T.O.R.M.')

    // Settle anything the render queued before counting.
    await waitFor(() => {
      expect(screen.getByText(/SIGN IN TO JOIN/)).toBeInTheDocument()
    })

    const asked = fetchMock.mock.calls.map(([input]) => urlOf(input))
    expect(asked.filter((url) => url.includes('/dues/status'))).toHaveLength(0)
    expect(asked.filter((url) => url.includes('/me/projects'))).toHaveLength(0)
    expect(asked).toHaveLength(2)
  })

  it('moves an old address to the one the project has now', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project(),
        '/projects/storm-fall-2024': project(),
      }),
    )
    const At = () => <p>{useLocation().pathname}</p>

    render(
      <SessionProvider>
        <MemoryRouter initialEntries={['/projects/storm-fall-2024']}>
          <At />
          <Routes>
            <Route path="/projects/:slug" element={<ProjectPage />} />
          </Routes>
        </MemoryRouter>
      </SessionProvider>,
    )

    expect(await screen.findByText('Project S.T.O.R.M.')).toBeInTheDocument()
    expect(screen.getByText('/projects/project-storm')).toBeInTheDocument()
  })

  /** Hidden is a 404 to the public, so somebody signed in asks again as themselves. */
  describe('a hidden project', () => {
    const hidden = (signedIn: boolean) => {
      const fetch = vi.fn((input: string | URL | Request, _init?: RequestInit) => {
        const url = urlOf(input)
        if (url.includes('/auth/me')) return json({ user: signedIn ? user('MEMBER') : null })
        if (url.includes('/me/projects/project-storm')) return json(project())
        if (url.includes('/me/projects')) return json([])
        if (url.includes('/dues/status')) return json({ membership: { hasAccess: true } })
        return Promise.resolve(new Response('{"error":"No such project"}', { status: 404 }))
      })
      vi.stubGlobal('fetch', fetch)
      return fetch
    }

    it('opens for its crew', async () => {
      hidden(true)
      renderPage()
      expect(await screen.findByText('Project S.T.O.R.M.')).toBeInTheDocument()
    })

    it('isn’t there for anybody else', async () => {
      const fetch = hidden(false)
      renderPage()
      expect(await screen.findByText('There is no project here.')).toBeInTheDocument()
      expect(fetch.mock.calls.some(([input]) => urlOf(input).includes('/me/projects'))).toBe(false)
    })
  })

  it('offers no edit button to a signed-in plain member', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('MEMBER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [
          { rank: 'MEMBER', role: null, team: null, project: { id: 'p1' } },
        ],
      }),
    )

    renderPage()
    await screen.findByText('Project S.T.O.R.M.')

    expect(screen.queryByRole('button', { name: 'EDIT PAGE' })).toBeNull()
  })

  it('offers the edit button to the project lead', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('MEMBER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [
          { rank: 'PROJECT_LEAD', role: null, team: null, project: { id: 'p1' } },
        ],
      }),
    )

    renderPage()

    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /** An officer edits any project, with no membership row on it at all. */
  it('offers the edit button to an officer who is not on the project', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('OFFICER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [],
      }),
    )

    renderPage()

    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /**
   * Not silence — a lead who has edited before would look for the button, fail
   * to find it, and conclude the site was broken. And not a blanked page:
   * this is public, and somebody else's unpaid dues are no reason to hide it.
   */
  it('tells a lapsed lead why the button is gone, and leaves the page readable', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('MEMBER') },
        '/projects/project-storm': project(),
        // `paidThrough` spelled out, not left off: it is what tells a lapsed
        // member from a newcomer, and a missing key reads as neither.
        '/dues/status': {
          membership: {
            hasAccess: false,
            canActivate: false,
            surveyPending: false,
            surveyPromptDismissed: false,
            slicerTrained: true,
            printOperator: false,
            paidThrough: '2025-12-14T00:00:00.000Z',
          },
        },
        '/me/projects': [
          { rank: 'PROJECT_LEAD', role: null, team: null, project: { id: 'p1' } },
        ],
      }),
    )

    renderPage()

    expect(await screen.findByText(/DUES LAPSED/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'EDIT PAGE' })).toBeNull()
    expect(screen.getByText('Project S.T.O.R.M.')).toBeInTheDocument()
    expect(
      screen.getByText('Research, design, build and test a Mars rover.'),
    ).toBeInTheDocument()
  })

  /**
   * The same lock, a different reason, and it must not say "dues lapsed".
   *
   * Inside a free window nothing has lapsed and nothing is owed — the fix is one press and no
   * card. This banner hardcoded the lapsed wording and a PAY MY DUES link, which was correct while
   * "no cover" only ever meant money was owed.
   */
  it('tells a lead inside a free window to claim, not to pay', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('MEMBER') },
        '/projects/project-storm': project(),
        '/dues/status': {
          membership: {
            hasAccess: false,
            canActivate: true,
            surveyPending: false,
            surveyPromptDismissed: false,
            slicerTrained: true,
            printOperator: false,
            paidThrough: null,
          },
        },
        '/me/projects': [
          { rank: 'PROJECT_LEAD', role: null, team: null, project: { id: 'p1' } },
        ],
      }),
    )

    renderPage()

    expect(await screen.findByText(/FREE RIGHT NOW/)).toBeInTheDocument()
    expect(screen.queryByText(/DUES LAPSED/)).toBeNull()
    expect(screen.getByRole('link', { name: /CLAIM MY MEMBERSHIP/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /PAY MY DUES/ })).toBeNull()
    // And the page is still readable, exactly as when dues have lapsed.
    expect(screen.getByText('Project S.T.O.R.M.')).toBeInTheDocument()
  })

  /** ADMIN is exempt from the dues lock, here as everywhere. */
  it('keeps the button for an admin whose dues have lapsed', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('ADMIN') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: false } },
        '/me/projects': [],
      }),
    )

    renderPage()

    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /**
   * One way out, not two. This slot used to hold a DONE EDITING while the editor held a second
   * one, on the argument that the exit belongs where the entrance was. That was worth its weight
   * while the page saved as you touched it; now that it saves once at the bottom, the exit belongs
   * with the button it's the alternative to.
   */
  it('takes the edit button away, and leaves the exit to the editor', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('OFFICER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [],
      }),
    )

    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'EDIT PAGE' }))

    expect(screen.queryByRole('button', { name: 'EDIT PAGE' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'DONE EDITING' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'DONE EDITING' }))

    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /**
   * Everything waits for SAVE now — the pictures and the documents as well as the
   * prose — so leaving with something unsaved throws away more than it used to,
   * and doing it in silence would read as the site having eaten the work.
   */
  it('asks before discarding unsaved work', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('OFFICER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [],
      }),
    )

    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'EDIT PAGE' }))

    fireEvent.change(screen.getByLabelText('DESCRIPTION'), {
      target: { value: 'Half a sentence' },
    })
    expect(screen.getByText(/Unsaved changes/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'DONE EDITING' }))
    expect(screen.getByText('Leave without saving?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'KEEP EDITING' }))
    expect(screen.getByLabelText('DESCRIPTION')).toHaveValue('Half a sentence')

    fireEvent.click(screen.getByRole('button', { name: 'DONE EDITING' }))
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD THEM' }))

    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /** No dialog when there is nothing to lose. */
  it('leaves straight away when nothing is unsaved', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: user('OFFICER') },
        '/projects/project-storm': project(),
        '/dues/status': { membership: { hasAccess: true } },
        '/me/projects': [],
      }),
    )

    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'EDIT PAGE' }))
    fireEvent.click(screen.getByRole('button', { name: 'DONE EDITING' }))

    expect(screen.queryByText('Leave without saving?')).toBeNull()
    expect(await screen.findByRole('button', { name: 'EDIT PAGE' })).toBeInTheDocument()
  })

  /**
   * The roster says who runs the build, and stops saying what they do in the club.
   *
   * It printed `User.title` beside the name — the club-wide title, meant for `/members` — so
   * an officer's "Lab Manager" turned up on a rover page meaning nothing there. And
   * it printed no rank at all: `rank` sorted the lead to the top and said nothing about why.
   */
  it('names the lead and the team lead, and not a club title', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project({
          members: [
            {
              title: null,
              rank: 'PROJECT_LEAD' as const,
              team: null,
              user: { slug: null, fullName: 'Grace Hopper', photoUrl: null },
            },
            {
              title: null,
              rank: 'TEAM_LEAD' as const,
              team: { name: 'Chassis' },
              user: { slug: null, fullName: 'Ada Lovelace', photoUrl: null },
            },
            {
              title: 'Software Lead',
              rank: 'MEMBER' as const,
              team: null,
              user: { slug: null, fullName: 'Rowan Chen', photoUrl: null },
            },
          ],
        }),
      }),
    )

    renderPage()

    expect(await screen.findByText('PROJECT LEAD')).toBeInTheDocument()
    expect(screen.getByText('TEAM LEAD — Chassis')).toBeInTheDocument()
    // A plain member keeps whatever they were called on this project.
    expect(screen.getByText('Software Lead')).toBeInTheDocument()
    expect(screen.getByText('Rowan Chen')).toBeInTheDocument()
  })

  /** A project may rename its own sections, and the `/ ` and the capitals are
      the page's. Blank means the standing word. */
  it('takes its section headings from the project', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project({
          teamHeading: 'WHO IS ON IT',
          resourcesHeading: 'FILES',
          links: [{ id: 'l1', label: 'Design doc', url: 'https://notion.so/d' }],
        }),
      }),
    )

    renderPage()

    expect(await screen.findByText('/ WHO IS ON IT')).toBeInTheDocument()
    expect(screen.getByText('/ FILES')).toBeInTheDocument()
    expect(screen.queryByText('/ THE TEAM')).toBeNull()
  })

  it('lists the resource links, host and all', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project({
          links: [{ id: 'l1', label: 'Design doc', url: 'https://www.notion.so/doc' }],
        }),
      }),
    )

    renderPage()

    expect(await screen.findByText('Design doc')).toBeInTheDocument()
    // The host, not the whole URL, and without the `www.`
    expect(screen.getByText(/notion\.so ↗/)).toBeInTheDocument()
    // Nothing published, so no documentation row — the list must not grow an
    // entry that leads to an empty page.
    expect(screen.queryByText('DOCUMENTATION')).toBeNull()
  })

  /**
   * `repoUrl` was a column of its own that printed as a fixed SOURCE CODE row here and drew a
   * fixed box in the editor, so this section could never be empty on a site where most of what
   * the club builds has no repository. It's an ordinary link now.
   */
  it('draws no resources section when there is nothing to link', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project({ links: [], documents: [] }),
      }),
    )

    renderPage()
    await screen.findByText('Project S.T.O.R.M.')

    expect(screen.queryByText('/ RESOURCES')).toBeNull()
    expect(screen.queryByText('SOURCE CODE')).toBeNull()
  })

  it('leads the resources with documentation, in-app, once there is any', async () => {
    vi.stubGlobal(
      'fetch',
      stubRoutes({
        '/auth/me': { user: null },
        '/projects/project-storm': project({
          documents: [
            {
              id: 'd1',
              title: 'Design review',
              description: null,
              authorName: 'Ada Lovelace',
              authors: [{ id: 'credit-ada', name: 'Ada Lovelace' }],
              fileId: 'f1',
              fileName: 'design-review.pdf',
              fileSize: 240_000,
              uploadedAt: '2035-09-01T00:00:00.000Z',
              updatedAt: '2035-09-01T00:00:00.000Z',
            },
          ],
        }),
      }),
    )

    renderPage()

    const row = await screen.findByText('DOCUMENTATION')
    // A `<Link>`, not an outbound anchor: this is the one row that stays on the
    // site, and it says so with a `›` and a count rather than a host and a `↗`.
    expect(row.closest('a')).toHaveAttribute('href', '/projects/project-storm/docs')
    expect(row.closest('a')).not.toHaveAttribute('target')
    expect(screen.getByText('1 DOCUMENT ›')).toBeInTheDocument()
  })

  it('explains that a new join is awaiting public approval while retaining the current roster', async () => {
    const roster = (...names: string[]) =>
      project({
        members: names.map((fullName) => ({
          title: null,
          rank: 'MEMBER' as const,
          team: null,
          user: { slug: null, fullName, photoUrl: null },
        })),
      })

    const fetchMock = vi.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = urlOf(input)

      if (url.includes('/auth/me')) return json({ user: user('MEMBER') })
      if (url.includes('/dues/status'))
        return json({
          membership: {
            hasAccess: true,
            surveyPending: false,
            surveyPromptDismissed: false,
          },
        })
      if (url.includes('/me/projects')) return json([])
      if (url.includes('/join')) {
        return json({ projectId: 'p1', rank: 'MEMBER', publiclyListed: false })
      }
      if (url.includes('/projects/project-storm')) {
        return json(roster('Ada Okafor'))
      }

      return Promise.reject(new Error(`no stub for ${url}`))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'JOIN THIS PROJECT' }))

    expect(
      await screen.findByText(/Your public website listing is awaiting approval/),
    ).toBeInTheDocument()
    expect(screen.queryByText('Rowan Chen')).toBeNull()
    expect(screen.getByText('Ada Okafor')).toBeInTheDocument()

    const reread = fetchMock.mock.calls.filter(([input]) =>
      urlOf(input).includes('/projects/project-storm'),
    )
    expect(reread).toHaveLength(2)
    // `reload`, not `no-store`: the stale entry has to be *replaced*, or the
    // next visit to this page inside the minute serves the pre-join roster.
    expect(reread[1]?.[1]).toMatchObject({ cache: 'reload' })
  })

  it.each([null, '2025-01-01T00:00:00.000Z'])(
    'lets accounts without current dues join (%s)',
    async (paidThrough) => {
      const fetchMock = stubRoutes({
        '/auth/me': { user: user('GUEST') },
        '/projects/project-storm': project(),
        '/dues/status': {
          membership: { hasAccess: false, canActivate: false, paidThrough },
        },
        '/me/projects': [],
        '/join': { projectId: 'p1', rank: 'MEMBER', publiclyListed: false },
      })
      vi.stubGlobal('fetch', fetchMock)
      renderPage()
      fireEvent.click(await screen.findByRole('button', { name: 'JOIN THIS PROJECT' }))
      expect(
        await screen.findByRole('button', { name: 'LEAVE THIS PROJECT' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /PAY MY DUES/ })).toBeNull()
      expect(
        screen.getByText(/Your public website listing is awaiting approval/),
      ).toBeInTheDocument()
    },
  )

  it('does not wait for the dues service before offering to join', async () => {
    const routes = stubRoutes({
      '/auth/me': { user: user('GUEST') },
      '/projects/project-storm': project(),
      '/me/projects': [],
    })
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      urlOf(input).includes('/dues/status') ? new Promise(() => {}) : routes(input, init),
    )
    renderPage()
    expect(await screen.findByRole('button', { name: 'JOIN THIS PROJECT' })).toBeEnabled()
  })

  /**
   * The way back out has to be there straight away.
   *
   * `rank` used to come only from `/me/projects`, which `useApi` can't refetch, so the snapshot
   * behind it was always from before the join — and the LEAVE link stayed missing until somebody
   * reloaded. The join's own response carries the rank; this asserts it's what gets used.
   */
  it('offers the way back out straight after joining, with no refresh', async () => {
    const fetchMock = vi.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = urlOf(input)

      if (url.includes('/auth/me')) return json({ user: user('MEMBER') })
      if (url.includes('/dues/status'))
        return json({
          membership: {
            hasAccess: true,
            surveyPending: false,
            surveyPromptDismissed: false,
          },
        })
      // Empty, and it stays empty: the panel must not be waiting on this.
      if (url.includes('/me/projects')) return json([])
      if (url.includes('/join')) return json({ projectId: 'p1', rank: 'MEMBER' })
      if (url.includes('/projects/project-storm')) return json(project())

      return Promise.reject(new Error(`no stub for ${url}`))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'JOIN THIS PROJECT' }))

    expect(
      await screen.findByRole('button', { name: 'LEAVE THIS PROJECT' }),
    ).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([i]) => urlOf(i).includes('/me/projects')),
    ).toHaveLength(1)
  })

  /** And the same in reverse: off the project is off the roster. */
  it('re-reads the roster after leaving', async () => {
    let left = false

    const fetchMock = vi.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = urlOf(input)

      if (url.includes('/auth/me')) return json({ user: user('MEMBER') })
      if (url.includes('/dues/status'))
        return json({
          membership: {
            hasAccess: true,
            surveyPending: false,
            surveyPromptDismissed: false,
          },
        })
      if (url.includes('/me/projects'))
        return json([{ rank: 'MEMBER', role: null, team: null, project: { id: 'p1' } }])
      if (url.includes('/members/me')) {
        left = true
        return json({ ok: true })
      }
      if (url.includes('/projects/project-storm')) {
        return json(
          project({
            members: (left ? ['Ada Okafor'] : ['Ada Okafor', 'Rowan Chen']).map(
              (fullName) => ({
                title: null,
                rank: 'MEMBER' as const,
                team: null,
                user: { slug: null, fullName, photoUrl: null },
              }),
            ),
          }),
        )
      }

      return Promise.reject(new Error(`no stub for ${url}`))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'LEAVE THIS PROJECT' }))
    fireEvent.click(await screen.findByRole('button', { name: 'LEAVE THE PROJECT' }))

    await waitFor(() => {
      expect(screen.queryByText('Rowan Chen')).toBeNull()
    })
    expect(screen.getByText('Ada Okafor')).toBeInTheDocument()
  })

  it('says so when there is no project at the address', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, _init?: RequestInit) =>
        urlOf(input).includes('/auth/me')
          ? json({ user: null })
          : Promise.resolve(
              new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }),
            ),
      ),
    )

    renderPage()

    expect(await screen.findByText('There is no project here.')).toBeInTheDocument()
  })
})
