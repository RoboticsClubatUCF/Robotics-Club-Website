import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ApiMergePreview,
  ApiOrganizedProject,
  ApiOrganizer,
  ApiProjectHistory,
  ApiProjectSemester,
} from '../../lib/api/api'
import { bodyOf, stubFetchNetworkError, stubFetchPending, urlOf } from '../../test/stubFetch'
import { OrganizeProjects } from './OrganizeProjects'

const project = (
  id: string,
  title: string,
  extra: Partial<ApiOrganizedProject> = {},
): ApiOrganizedProject => ({
  id,
  slug: `${id}-slug`,
  title,
  status: 'IN_PROGRESS',
  hidden: false,
  pinned: false,
  semesters: [{ termYear: 2026, termSeason: 'FALL' }],
  ...extra,
})

const knightmare = project('k2', 'Knightmare')
const older = project('k1', 'Knightmare', {
  status: 'ARCHIVED',
  semesters: [{ termYear: 2024, termSeason: 'FALL' }],
})
const junk = project('j', 'Junk Droids', {
  semesters: [{ termYear: 2026, termSeason: 'SPRING' }],
})

const preview: ApiMergePreview = {
  title: 'Knightmare',
  slug: 'knightmare',
  keeps: { id: 'k2', term: 'Fall 2026' },
  semesters: [
    { termYear: 2026, termSeason: 'FALL', title: 'Knightmare' },
    { termYear: 2024, termSeason: 'FALL', title: 'Knightmare' },
  ],
  losesRole: ['Sam Ortiz'],
}

const semester = (extra: Partial<ApiProjectSemester> = {}): ApiProjectSemester => ({
  projectId: 'k2',
  termYear: 2026,
  termSeason: 'FALL',
  update: null,
  results: null,
  source: null,
  added: false,
  current: false,
  splits: false,
  people: [],
  ...extra,
})

const history: ApiProjectHistory = {
  id: 'k2',
  title: 'Knightmare',
  slug: 'k2-slug',
  semesters: [
    semester({
      current: true,
      people: [{ id: null, name: 'Rowan Chen', title: null, rank: 'PROJECT_LEAD', teamName: null, listed: true }],
    }),
    semester({
      projectId: 'k1',
      termYear: 2024,
      source: { id: 'k1', title: 'Knightmare Mk1', slug: 'k1-slug' },
      splits: true,
      people: [
        { id: 'p1', name: 'Sam Ortiz', title: 'Wiring', rank: 'MEMBER', teamName: null, listed: true },
        { id: null, name: 'Jo Park', title: null, rank: 'MEMBER', teamName: null, listed: false },
      ],
    }),
  ],
}

type Answer = { status?: number; body: unknown }
let list: ApiOrganizer
/** Answers for writes and detail reads, by "METHOD path". */
let answers: Record<string, Answer | ((body: unknown) => Answer)>
let sent: { call: string; body: unknown }[]

beforeEach(() => {
  list = { projects: [knightmare, older, junk], suggestions: [['k2', 'k1']] }
  answers = {
    'POST /preview': { body: preview },
    'GET /k2/history': { body: history },
  }
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      // Writes to the list are under `/officer/organize`, and a project's semesters under
      // `/projects`.
      const path = urlOf(input).split(/\/officer\/organize|\/projects/)[1] ?? ''
      const call = `${init?.method ?? 'GET'} ${path}`
      sent.push({ call, body: bodyOf(init) })
      const found = call === 'GET ' ? { body: list } : answers[call]
      if (!found) return Promise.reject(new Error(`no stub for ${call}`))
      const { status = 200, body } = typeof found === 'function' ? found(bodyOf(init)) : found
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const press = async (name: string | RegExp, scope: { getByRole: typeof screen.getByRole } = screen) => {
  await act(async () => {
    fireEvent.click(scope.getByRole('button', { name }))
  })
}
const open = async () => {
  render(<OrganizeProjects />)
  await screen.findByRole('region', { name: 'Every project' })
}
const rows = () =>
  within(screen.getByRole('region', { name: 'Every project' }))
    .getAllByRole('combobox', { name: /^Status of/ })
    .map((select) => select.getAttribute('aria-label')?.replace('Status of ', '').split(',')[0])
const bodies = (call: string) => sent.filter((one) => one.call === call).map((one) => one.body)

describe('reading the list', () => {
  it('holds its place while loading', () => {
    vi.stubGlobal('fetch', stubFetchPending())
    const { container } = render(<OrganizeProjects />)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('says so when the server can’t be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', stubFetchNetworkError())
    render(<OrganizeProjects />)
    expect(await screen.findByText(/couldn’t load the projects/)).toBeInTheDocument()
  })

  it('says so when there are none', async () => {
    list = { projects: [], suggestions: [] }
    await open()
    expect(screen.getByText('There are no projects yet.')).toBeInTheDocument()
    expect(screen.queryByText('SUGGESTED MERGES')).toBeNull()
  })
})

it('reads a suggestion’s run in order, whichever row comes first', async () => {
  list.suggestions = [['k1', 'k2']]
  await open()
  expect(screen.getByText('2 semesters · Fall 2024 – Fall 2026')).toBeInTheDocument()
})

describe('deciding', () => {
  it('archives a project, and keeps the row in view', async () => {
    answers['PATCH /j'] = {
      body: { ...list, projects: [knightmare, older, { ...junk, status: 'ARCHIVED' }] },
    }
    await open()
    await press('IN PROGRESS (2)')
    expect(rows()).toEqual(['Knightmare', 'Junk Droids'])

    const status = screen.getByRole('combobox', { name: 'Status of Junk Droids, Spring 2026' })
    await act(async () => {
      fireEvent.change(status, { target: { value: 'ARCHIVED' } })
    })

    expect(bodies('PATCH /j')).toEqual([{ status: 'ARCHIVED' }])
    expect(status).toHaveValue('ARCHIVED')
    expect(rows()).toEqual(['Knightmare', 'Junk Droids'])
    expect(screen.getByRole('button', { name: 'IN PROGRESS (1)' })).toBeInTheDocument()
  })

  it('hides a project and offers it back', async () => {
    answers['PATCH /j'] = {
      body: { ...list, projects: [knightmare, older, { ...junk, hidden: true }] },
    }
    await open()
    await press('Hide Junk Droids, Spring 2026')

    expect(bodies('PATCH /j')).toEqual([{ hidden: true }])
    expect(screen.getByRole('button', { name: 'Show Junk Droids, Spring 2026' })).toBeInTheDocument()
    expect(screen.getByText(/Spring 2026 · Hidden/)).toBeInTheDocument()
  })

  it('leaves the row alone and says why when the server refuses', async () => {
    answers['PATCH /j'] = { status: 404, body: { error: 'No such project' } }
    await open()
    await press('Pin Junk Droids, Spring 2026')

    expect(screen.getByRole('status')).toHaveTextContent('No such project')
    expect(screen.getByRole('button', { name: 'Pin Junk Droids, Spring 2026' })).toBeEnabled()
  })
})

describe('merging', () => {
  const merged = {
    projects: [
      { ...knightmare, semesters: [...knightmare.semesters, ...older.semesters] },
      junk,
    ],
    suggestions: [],
  }

  it('reviews a suggestion, then merges it under the name and address picked', async () => {
    answers['POST /merge'] = { body: merged }
    await open()
    await press('Review merging Knightmare')

    const dialog = within(screen.getByRole('dialog', { name: 'Merge 2 projects into one?' }))
    expect(dialog.getByText(/Fall 2026 stays as it is/)).toBeInTheDocument()
    expect(dialog.getByText(/Sam Ortiz/)).toHaveTextContent('1 person would lose a Discord role')
    fireEvent.change(dialog.getByLabelText('WEB ADDRESS'), { target: { value: 'knight' } })
    await press('MERGE', dialog)

    expect(bodies('POST /merge')).toEqual([
      { ids: ['k2', 'k1'], title: 'Knightmare', slug: 'knight' },
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('SUGGESTED MERGES')).toBeNull()
    expect(rows()).toEqual(['Knightmare', 'Junk Droids'])
    expect(screen.getByText('2 semesters · Fall 2024 – Fall 2026')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveFocus()
  })

  it('starts an open history over once its project is merged', async () => {
    const renamed = { ...merged.projects[0]!, title: 'Night Mare' }
    answers['POST /merge'] = { body: { ...merged, projects: [renamed, junk] } }
    await open()
    await press('History of Knightmare, Fall 2026')
    await press('Review merging Knightmare')
    await press('MERGE', within(screen.getByRole('dialog')))

    expect(sent.filter((one) => one.call === 'GET /k2/history')).toHaveLength(2)
    expect(screen.getByLabelText('NAME')).toHaveValue('Night Mare')
  })

  it('types an address the server will take', async () => {
    answers['POST /merge'] = { body: merged }
    await open()
    await press('Review merging Knightmare')
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('WEB ADDRESS'), { target: { value: 'Night Mare!' } })
    expect(dialog.getByLabelText('WEB ADDRESS')).toHaveValue('night-mare-')
    await press('MERGE', dialog)

    expect(bodies('POST /merge')).toEqual([
      { ids: ['k2', 'k1'], title: 'Knightmare', slug: 'night-mare' },
    ])
  })

  it('merges ticked rows, once there are two', async () => {
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Junk Droids, Spring 2026' }))
    expect(screen.getByRole('button', { name: 'MERGE' })).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Knightmare, Fall 2026' }))
    await press('MERGE')

    expect(bodies('POST /preview')).toEqual([{ ids: ['j', 'k2'] }])
  })

  it('won’t merge rows the server says don’t fit', async () => {
    const error = "Two of these have a Fall 2026 semester, so they can't be one project."
    answers['POST /preview'] = { status: 409, body: { error } }
    await open()
    await press('Review merging Knightmare')

    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('alert')).toHaveTextContent(error)
    expect(dialog.getByRole('button', { name: 'MERGE' })).toBeDisabled()
  })

  it('keeps what was typed when the merge fails', async () => {
    answers['POST /merge'] = { status: 409, body: { error: 'Another project has that address.' } }
    await open()
    await press('Review merging Knightmare')
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('NAME'), { target: { value: 'Night Mare' } })
    await press('MERGE', dialog)

    expect(dialog.getByRole('alert')).toHaveTextContent('Another project has that address.')
    expect(dialog.getByLabelText('NAME')).toHaveValue('Night Mare')
    expect(dialog.getByRole('button', { name: 'MERGE' })).toBeEnabled()
  })
})

describe('a project’s history', () => {
  const openHistory = async () => {
    await open()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'History of Knightmare, Fall 2026' }))
    })
    await screen.findByRole('heading', { name: /Fall 2024/ })
  }

  it('shows each semester, where it came from and who was on it', async () => {
    await openHistory()

    expect(screen.getByRole('heading', { name: 'Fall 2024 from Knightmare Mk1' })).toBeInTheDocument()
    expect(screen.getByText('Rowan Chen')).toHaveTextContent('Rowan Chen (project lead)')
    expect(screen.getByText('Sam Ortiz')).toHaveTextContent('Sam Ortiz (Wiring)')
    expect(screen.getByText('Jo Park')).toHaveTextContent('(not listed publicly)')
    // Only somebody an officer added can come off here.
    expect(screen.getByRole('button', { name: 'Remove Sam Ortiz from Fall 2024' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove Rowan Chen/ })).toBeNull()
    // The one that's running is whoever has joined, so nobody is typed onto it.
    expect(screen.queryByRole('button', { name: 'Add somebody to Fall 2026' })).toBeNull()
    // A semester that came with the project splits out; it isn't removed.
    expect(screen.queryByRole('button', { name: 'Remove Fall 2024' })).toBeNull()
  })

  it('says so when it can’t be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answers['GET /k2/history'] = { status: 500, body: { error: 'Broken' } }
    await open()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'History of Knightmare, Fall 2026' }))
    })
    expect(await screen.findByText(/couldn’t load its history/)).toBeInTheDocument()
  })

  it('writes what happened, on the row that holds the semester', async () => {
    const words = { update: 'New arm.', results: 'Third.' }
    answers['PUT /k1/semesters/2024/FALL'] = (body) => ({
      body: {
        ...history,
        semesters: [history.semesters[0], { ...history.semesters[1], ...(body as object) }],
      },
    })
    await openHistory()
    await press('Edit Fall 2024')
    fireEvent.change(screen.getByLabelText('WHAT HAPPENED'), { target: { value: words.update } })
    fireEvent.change(screen.getByLabelText('COMPETITION RESULTS'), {
      target: { value: words.results },
    })
    await press('SAVE', within(screen.getByRole('form', { name: 'Edit Fall 2024' })))

    expect(bodies('PUT /k1/semesters/2024/FALL')).toEqual([words])
    expect(screen.getByText('New arm.')).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Edit Fall 2024' })).toBeNull()
    // Back on the button that opened the form, which has gone.
    expect(screen.getByRole('button', { name: 'Edit Fall 2024' })).toHaveFocus()
  })

  it('keeps half-written notes while something else is open', async () => {
    await openHistory()
    await press('Edit Fall 2024')
    fireEvent.change(screen.getByLabelText('WHAT HAPPENED'), { target: { value: 'Half a' } })
    await press('Add somebody to Fall 2024')
    await press('Edit Fall 2024')
    expect(screen.queryByLabelText('WHAT HAPPENED')).toBeNull()
    await press('History of Knightmare, Fall 2026')
    await press('History of Knightmare, Fall 2026')
    await press('Edit Fall 2024')
    expect(screen.getByLabelText('WHAT HAPPENED')).toHaveValue('Half a')

    // CANCEL is the one that throws it away.
    await press('CANCEL')
    await press('Edit Fall 2024')
    expect(screen.getByLabelText('WHAT HAPPENED')).toHaveValue('')
  })

  it('asks before taking somebody off', async () => {
    answers['DELETE /k1/semesters/2024/FALL/people/p1'] = {
      body: { ...history, semesters: [history.semesters[0], { ...history.semesters[1], people: [] }] },
    }
    await openHistory()
    await press('Remove Sam Ortiz from Fall 2024')
    expect(bodies('DELETE /k1/semesters/2024/FALL/people/p1')).toHaveLength(0)
    await press('REMOVE', within(screen.getByRole('dialog', { name: 'Remove Sam Ortiz?' })))

    expect(bodies('DELETE /k1/semesters/2024/FALL/people/p1')).toHaveLength(1)
    expect(screen.queryByText('Sam Ortiz')).toBeNull()
    expect(screen.getByText('Nobody recorded')).toHaveFocus()
  })

  it('gives the address box back what the row has after a split', async () => {
    list.projects[0] = { ...knightmare, slug: 'k1-slug' }
    answers['POST /k1/split'] = { body: { ...list, projects: [knightmare, older, junk] } }
    await openHistory()
    expect(screen.getByLabelText('WEB ADDRESS')).toHaveValue('k1-slug')
    await press('Split Fall 2024 out as its own project')
    expect(screen.getByLabelText('WEB ADDRESS')).toHaveValue('k2-slug')
  })

  it('adds somebody by name and stays open for the next', async () => {
    answers['POST /k1/semesters/2024/FALL/people'] = { status: 201, body: history }
    await openHistory()
    await press('Add somebody to Fall 2024')
    const form = within(screen.getByRole('form', { name: 'Add somebody to Fall 2024' }))
    fireEvent.change(form.getByLabelText('NAME'), { target: { value: 'Ana Ruiz' } })
    fireEvent.change(form.getByLabelText('ROLE'), { target: { value: 'TEAM_LEAD' } })
    await press('ADD', form)

    expect(bodies('POST /k1/semesters/2024/FALL/people')).toEqual([
      { name: 'Ana Ruiz', userId: null, rank: 'TEAM_LEAD', title: null },
    ])
    expect(form.getByLabelText('NAME')).toHaveValue('')
    expect(form.getByLabelText('NAME')).toHaveFocus()
  })

  it('adds a semester and counts it in the row', async () => {
    answers['POST /k2/semesters'] = {
      status: 201,
      body: {
        ...history,
        semesters: [
          ...history.semesters,
          semester({ termYear: 2023, termSeason: 'SPRING', added: true }),
        ],
      },
    }
    await openHistory()
    const form = within(screen.getByRole('form', { name: 'Add a semester' }))
    fireEvent.change(form.getByLabelText('SEMESTER'), { target: { value: 'SPRING' } })
    fireEvent.change(form.getByLabelText('YEAR'), { target: { value: '2023' } })
    await press('ADD SEMESTER', form)

    expect(bodies('POST /k2/semesters')).toEqual([{ termYear: 2023, termSeason: 'SPRING' }])
    expect(screen.getByText('3 semesters · Spring 2023 – Fall 2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Spring 2023' })).toBeInTheDocument()
  })

  it('splits a semester out as its own project', async () => {
    answers['POST /k1/split'] = { body: list }
    await openHistory()
    await press('Split Fall 2024 out as its own project')

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: /Fall 2024/ })).toBeNull()
    })
    expect(rows()).toEqual(['Knightmare', 'Knightmare', 'Junk Droids'])
    expect(screen.getByRole('list', { name: 'Semesters' })).toHaveFocus()
  })
})
