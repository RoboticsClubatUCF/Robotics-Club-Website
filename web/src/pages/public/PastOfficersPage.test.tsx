import {
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PastOfficersPage } from './PastOfficersPage'
import { SessionProvider } from '../../lib/auth/auth'
import type { ApiPastOfficer, ApiPastOfficerRow } from '../../lib/api/api'
import {
  bodyOf,
  stubFetchNetworkError,
  stubFetchPending,
  urlOf,
} from '../../test/stubFetch'

const person = (
  term: string,
  position: string,
  fullName: string,
  photoUrl: string | null = null,
): ApiPastOfficer => ({
  id: `${term}-${fullName}`,
  term,
  position,
  fullName,
  photoUrl,
  profileUrl: null,
})

/** As the route sends it: newest term first, officers' order inside. */
const list: ApiPastOfficer[] = [
  person('2024–2025', 'President', 'Priya Raman'),
  person('2024–2025', 'Treasurer', 'Elena Vasquez'),
  person('2023–2024', 'President', 'Grace Okonkwo'),
  person('2022–2023', 'President', 'Ryan Delacroix'),
  person('2022–2023', 'Captain', 'Mei-Lin Zhao'),
]

const asRow = (row: ApiPastOfficer): ApiPastOfficerRow => ({
  id: row.id,
  term: row.term,
  position: row.position,
  fullName: row.fullName,
  photoUrl: row.photoUrl,
  user: null,
})

const officer = {
  id: 'u1',
  fullName: 'Rowan Test',
  email: 'rowan@ucf.edu',
  slug: null,
  role: 'OFFICER',
  discordUsername: null,
}

type Answer = (url: string, init?: RequestInit) => unknown

/**
 * One fetch for the page, the session and the editing routes. `edit` answers every call to
 * `/officer/past-officers`, so a case can check what was sent and send back a new list.
 */
function render({
  rows = list,
  older = 0,
  everything = rows,
  user = null as unknown,
  edit,
}: {
  rows?: ApiPastOfficer[]
  older?: number
  everything?: ApiPastOfficer[]
  user?: unknown
  edit?: Answer
} = {}) {
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = urlOf(input)
    const body = url.includes('/auth/me')
      ? { user }
      : url.includes('/officer/past-officers')
        ? (edit?.(url, init) ?? { officers: everything.map(asRow), seats: ['President'] })
        : url.includes('all=1')
          ? { officers: everything, older: 0 }
          : { officers: rows, older }
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
  })
  vi.stubGlobal('fetch', fetch)

  renderBare(<PastOfficersPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter>
        <SessionProvider>{children}</SessionProvider>
      </MemoryRouter>
    ),
  })
  return fetch
}

/** The captions in one term's block: the nearest ancestor of its heading holding a list. */
const captionsUnder = (term: string) => {
  let block = screen.getByRole('heading', { name: term }).parentElement!
  while (!block.querySelector('ul')) block = block.parentElement!
  return within(block)
    .getAllByRole('listitem')
    .map((card) => card.querySelector('figcaption')!.textContent)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PastOfficersPage', () => {
  it('groups people under their term, in the order the server sent', async () => {
    render()
    await screen.findByText('Priya Raman')

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['2024–2025', '2023–2024', '2022–2023'])
    expect(captionsUnder('2022–2023')).toEqual([
      'PresidentRyan Delacroix',
      'CaptainMei-Lin Zhao',
    ])
  })

  it('draws a headshot where there is one and holds the space where there is not', async () => {
    render({
      rows: [
        person('2024–2025', 'President', 'Priya Raman', 'https://example.com/priya.jpg'),
        person('2024–2025', 'Treasurer', 'Elena Vasquez'),
      ],
    })
    await screen.findByText('Priya Raman')

    expect(document.querySelector('img')).toHaveAttribute(
      'src',
      'https://example.com/priya.jpg',
    )
    expect(screen.getAllByText('[ PHOTO ]')).toHaveLength(1)
  })

  it('searches names and filters by position and term together', async () => {
    render()
    await screen.findByText('Priya Raman')

    fireEvent.click(screen.getByRole('button', { name: 'CAPTAIN' }))
    expect(screen.getByText('Mei-Lin Zhao')).toBeInTheDocument()
    expect(screen.queryByText('Priya Raman')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'CAPTAIN' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'ALL' })[0]!)
    fireEvent.click(screen.getByRole('button', { name: '2023–2024' }))
    expect(screen.getByText('Grace Okonkwo')).toBeInTheDocument()
    expect(screen.queryByText('Priya Raman')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nobody' } })
    expect(screen.getByText('NO MATCHES')).toBeInTheDocument()
  })

  it('offers the earlier terms when the window left some out', async () => {
    const fetch = render({ rows: list.slice(0, 3), older: 2, everything: list })
    await screen.findByText('Priya Raman')
    expect(screen.queryByText('Mei-Lin Zhao')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'SHOW EVERY YEAR' }))

    expect(await screen.findByText('Mei-Lin Zhao')).toBeInTheDocument()
    expect(fetch.mock.calls.some(([input]) => urlOf(input).includes('all=1'))).toBe(true)
  })

  it('says so when the list is empty', async () => {
    render({ rows: [] })
    expect(
      await screen.findByText(/No past officers have been recorded/),
    ).toBeInTheDocument()
  })

  it('says so when the list could not load', async () => {
    vi.stubGlobal('fetch', stubFetchNetworkError())
    renderBare(
      <MemoryRouter>
        <SessionProvider>
          <PastOfficersPage />
        </SessionProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByText(/Couldn.t load past officers/)).toBeInTheDocument()
  })

  it('holds the space while loading', () => {
    vi.stubGlobal('fetch', stubFetchPending())
    renderBare(
      <MemoryRouter>
        <SessionProvider>
          <PastOfficersPage />
        </SessionProvider>
      </MemoryRouter>,
    )
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
  })

  it('offers editing to officers only', async () => {
    render({ user: { ...officer, role: 'MEMBER' } })
    await screen.findByText('Priya Raman')
    expect(screen.queryByRole('button', { name: 'EDIT LIST' })).not.toBeInTheDocument()
  })

  describe('while an officer edits', () => {
    const startEditing = async (edit?: Answer) => {
      const fetch = render({ user: officer, edit })
      fireEvent.click(await screen.findByRole('button', { name: 'EDIT LIST' }))
      await screen.findByRole('button', { name: 'Edit Priya Raman' })
      return fetch
    }

    it('adds somebody and draws the list the server answers with', async () => {
      const added = [...list, person('2021–2022', 'President', 'Nia Brooks')]
      const fetch = await startEditing((_url, init) =>
        init?.method === 'POST' ? { officers: added.map(asRow), seats: [] } : undefined,
      )

      fireEvent.click(screen.getByRole('button', { name: 'ADD A PAST OFFICER' }))
      const form = screen.getByRole('form', { name: 'Add a past officer' })
      fireEvent.change(within(form).getByLabelText('TERM'), {
        target: { value: '2021–2022' },
      })
      fireEvent.change(within(form).getByLabelText('POSITION'), {
        target: { value: 'President' },
      })
      fireEvent.change(within(form).getByLabelText('NAME'), {
        target: { value: 'Nia Brooks' },
      })
      fireEvent.click(within(form).getByRole('button', { name: 'ADD' }))

      expect(await screen.findByText('Nia Brooks')).toBeInTheDocument()
      const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST')
      expect(bodyOf(post?.[1])).toEqual({
        term: '2021–2022',
        position: 'President',
        fullName: 'Nia Brooks',
        userId: null,
      })
      // Reopened on the saved row, so a photo can go on.
      expect(screen.getByRole('form', { name: 'Edit Nia Brooks' })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Upload the photo of Nia Brooks' }),
      ).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent('Added Nia Brooks.')
      expect(
        screen.queryByRole('button', { name: 'ADD A PAST OFFICER' }),
      ).not.toBeInTheDocument()
    })

    it('moves somebody, and cannot move the first one up', async () => {
      const fetch = await startEditing((_url, init) =>
        init?.method === 'POST' ? { officers: list.map(asRow), seats: [] } : undefined,
      )

      expect(screen.getByRole('button', { name: 'Move Priya Raman up' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Move Priya Raman down' }))

      await waitFor(() => {
        const call = fetch.mock.calls.find(([input]) => urlOf(input).endsWith('/move'))
        expect(bodyOf(call?.[1])).toEqual({ direction: 'down' })
      })
      // Focus stays on the arrow pressed, and the new place is read out.
      await waitFor(() => {
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: 'Move Priya Raman down' }),
        )
      })
      expect(screen.getByRole('status')).toHaveTextContent('Priya Raman is now 1 of 2.')
    })

    it('shows a failed move under its own term', async () => {
      await startEditing()
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(
            new Response(JSON.stringify({ error: 'No such past officer' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        ),
      )

      fireEvent.click(screen.getByRole('button', { name: 'Move Ryan Delacroix down' }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('No such past officer')
      let block = screen.getByRole('heading', { name: '2022–2023' }).parentElement!
      while (!block.querySelector('ul')) block = block.parentElement!
      expect(block).toContainElement(alert)
    })

    it('can only reorder the whole list, not a filtered one', async () => {
      await startEditing()
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ryan' } })

      expect(
        screen.getByRole('button', { name: 'Move Ryan Delacroix down' }),
      ).toBeDisabled()
      expect(
        screen.getByText('Clear the search and filters to reorder.'),
      ).toBeInTheDocument()
    })

    it('closes a form on Escape and puts focus back on its EDIT', async () => {
      await startEditing()

      fireEvent.click(screen.getByRole('button', { name: 'Edit Grace Okonkwo' }))
      const form = screen.getByRole('form', { name: 'Edit Grace Okonkwo' })
      expect(document.activeElement).toBe(within(form).getByLabelText('TERM'))

      fireEvent.keyDown(within(form).getByLabelText('NAME'), { key: 'Escape' })

      expect(screen.queryByRole('form')).not.toBeInTheDocument()
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Edit Grace Okonkwo' }),
      )
    })

    it('renames a term, keeping its chip pressed and focus on its RENAME', async () => {
      const renamed = list.map((row) =>
        row.term === '2023–2024' ? { ...row, term: 'Fall 2023' } : row,
      )
      const fetch = await startEditing((_url, init) =>
        init?.method === 'PATCH'
          ? { officers: renamed.map(asRow), seats: [] }
          : undefined,
      )

      fireEvent.click(screen.getByRole('button', { name: '2023–2024' }))
      fireEvent.click(screen.getByRole('button', { name: 'Rename 2023–2024' }))
      fireEvent.change(screen.getByLabelText('Rename 2023–2024'), {
        target: { value: 'Fall 2023' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'SAVE' }))

      await waitFor(() => {
        const call = fetch.mock.calls.find(([input]) => urlOf(input).endsWith('/terms'))
        expect(bodyOf(call?.[1])).toEqual({ from: '2023–2024', to: 'Fall 2023' })
      })
      expect(await screen.findByText('Grace Okonkwo')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'FALL 2023' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await waitFor(() => {
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: 'Rename Fall 2023' }),
        )
      })
    })

    it('confirms before deleting, then focuses the next person', async () => {
      const fetch = await startEditing((_url, init) =>
        init?.method === 'DELETE'
          ? { officers: list.slice(1).map(asRow), seats: [] }
          : undefined,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Edit Priya Raman' }))
      fireEvent.click(screen.getByRole('button', { name: 'DELETE' }))
      expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)

      fireEvent.click(screen.getByRole('button', { name: 'REMOVE' }))
      await waitFor(() => {
        expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
      })
      await waitFor(() => {
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: 'Edit Elena Vasquez' }),
        )
      })
    })

    it('shows the server refusal in the form', async () => {
      await startEditing()
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(
            new Response(JSON.stringify({ error: 'Name the position.' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        ),
      )

      fireEvent.click(screen.getByRole('button', { name: 'Edit Priya Raman' }))
      fireEvent.click(screen.getByRole('button', { name: 'SAVE' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Name the position.')
    })
  })
})
