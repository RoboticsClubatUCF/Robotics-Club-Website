import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiRejoin } from '../../lib/api/api'
import { stubFetchNetworkError, urlOf } from '../../test/stubFetch'
import { RejoinPanel } from './RejoinPanel'

const rejoin = (id: string, title: string, keepsRole = true): ApiRejoin => ({
  until: '2027-01-25T17:00:00.000Z',
  keepsRole,
  project: { id, slug: id, title },
})

let writes: string[] = []
const stub = (rejoins: ApiRejoin[], status = 200) => {
  writes = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      if (init?.method) writes.push(`${init.method} ${urlOf(input).split('/api')[1] ?? ''}`)
      const read = urlOf(input).includes('/me/rejoins')
      return Promise.resolve(
        new Response(JSON.stringify(read ? rejoins : { error: 'No.' }), {
          status: read ? 200 : status,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }),
  )
}
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RejoinPanel', () => {
  it('draws nothing for somebody with nothing to answer, or when it can’t be read', async () => {
    stub([])
    const first = render(<RejoinPanel reloadProjects={vi.fn()} />)
    await act(async () => {})
    expect(first.container).toBeEmptyDOMElement()

    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', stubFetchNetworkError())
    const second = render(<RejoinPanel reloadProjects={vi.fn()} />)
    await act(async () => {})
    expect(second.container).toBeEmptyDOMElement()
  })

  it('says by when, and what there is to lose', async () => {
    stub([rejoin('rover', 'Rover'), rejoin('blimp', 'Blimp', false)])
    render(<RejoinPanel reloadProjects={vi.fn()} />)

    expect(await screen.findByText(/Jan 25, 2027 to keep its Discord role/)).toBeInTheDocument()
    expect(screen.getByText(/Jan 25, 2027 to keep your place/)).toBeInTheDocument()
  })

  it('puts them back on and tells the dashboard', async () => {
    stub([rejoin('rover', 'Rover'), rejoin('blimp', 'Blimp')], 201)
    const reload = vi.fn(() => Promise.resolve())
    render(<RejoinPanel reloadProjects={reload} />)
    await screen.findByText('Still on Rover?')
    await press('Rejoin Rover')

    expect(writes).toEqual(['POST /projects/rover/join'])
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Still on Rover?')).toBeNull()
    expect(screen.getByText('Still on Blimp?')).toBeInTheDocument()
    expect(screen.getByText("You're back on Rover.")).toHaveFocus()
  })

  it('takes no for an answer', async () => {
    stub([rejoin('rover', 'Rover')])
    render(<RejoinPanel reloadProjects={vi.fn()} />)
    await screen.findByText('Still on Rover?')
    await press('Not on Rover this semester')

    expect(writes).toEqual(['DELETE /projects/rover/rejoin'])
    expect(screen.getByText("You're off Rover this semester.")).toBeInTheDocument()
  })

  it('keeps asking when the answer didn’t go through', async () => {
    stub([rejoin('rover', 'Rover')], 409)
    render(<RejoinPanel reloadProjects={vi.fn()} />)
    await screen.findByText('Still on Rover?')
    await press('Rejoin Rover')

    expect(screen.getByText('No.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rejoin Rover' })).toBeEnabled()
  })
})
