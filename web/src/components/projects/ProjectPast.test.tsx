import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { ApiProjectDetail, ApiProjectPast } from '../../lib/api/api'
import { ProjectPast } from './ProjectPast'

const past = (over: Partial<ApiProjectPast> = {}): ApiProjectPast => ({
  termYear: 2026,
  termSeason: 'SPRING',
  current: false,
  update: null,
  results: null,
  people: [],
  writeUp: null,
  cover: null,
  links: [],
  documents: [],
  ...over,
})
const person = (name: string, over = {}) => ({
  name,
  title: null,
  rank: 'MEMBER' as const,
  teamName: null,
  ...over,
})
const show = (history: ApiProjectPast[]) =>
  render(
    <MemoryRouter>
      <ProjectPast project={{ slug: 'rover', history } as ApiProjectDetail} />
    </MemoryRouter>,
  )

describe('ProjectPast', () => {
  it('says what happened, how it did and who was on it', () => {
    show([
      past({
        update: 'Rebuilt the arm.',
        results: 'Third at URC.',
        writeUp: 'What the page said **then**.',
        people: [
          person('Rowan Chen', { rank: 'PROJECT_LEAD' }),
          person('Sam Ortiz', { rank: 'TEAM_LEAD', teamName: 'Drive' }),
          person('Jo Park', { title: 'Wiring' }),
        ],
        links: [{ id: 'l1', label: 'CAD', url: 'https://example.com/cad' }],
      }),
    ])

    expect(screen.getByRole('heading', { name: 'Spring 2026' })).toBeInTheDocument()
    expect(screen.getByText('Rebuilt the arm.')).toBeInTheDocument()
    expect(screen.getByText('Third at URC.')).toBeInTheDocument()
    expect(screen.getByText('then')).toBeInTheDocument()
    expect(screen.getByText('3 people')).toBeInTheDocument()
    const names = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(names).toEqual(
      expect.arrayContaining([
        'Rowan Chen (project lead)',
        'Sam Ortiz (team lead, Drive)',
        'Jo Park (Wiring)',
      ]),
    )
    expect(screen.getByRole('link', { name: /CAD/ })).toHaveAttribute('href', 'https://example.com/cad')
  })

  /** The team above is this semester's, so it only joins the list once there's something to say. */
  it('leaves out the semester it’s on until something is written', () => {
    const { container, rerender } = show([past({ current: true })])
    expect(container).toBeEmptyDOMElement()

    rerender(
      <MemoryRouter>
        <ProjectPast
          project={{ slug: 'rover', history: [past({ current: true, update: 'New frame.' })] } as ApiProjectDetail}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText('New frame.')).toBeInTheDocument()
  })

  it('folds a long roster', () => {
    show([past({ people: Array.from({ length: 71 }, (_, n) => person(`Person ${String(n + 1)}`)) })])
    const semester = within(screen.getByRole('heading', { name: 'Spring 2026' }).closest('li')!)
    expect(semester.getAllByRole('listitem')).toHaveLength(12)

    fireEvent.click(screen.getByRole('button', { name: 'Show all 71 people on Spring 2026' }))
    expect(semester.getAllByRole('listitem')).toHaveLength(71)
  })

  it('says so for a semester nobody wrote down', () => {
    show([past()])
    expect(screen.getByText('Nothing recorded for this semester.')).toBeInTheDocument()
  })
})
