import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiManagedSponsor, ApiSponsorContribution } from '../../lib/api/api'
import { stubFetch } from '../../test/stubFetch'
import { SponsorContributions } from './SponsorContributions'

const sponsor: ApiManagedSponsor = {
  id: 's1',
  name: 'Northgate Manufacturing',
  tier: 'PROCESSOR_PATRON',
  logoUrl: null,
  websiteUrl: null,
  blurb: null,
  active: true,
  createdAt: '2035-09-01T00:00:00.000Z',
}

const contribution = (over: Partial<ApiSponsorContribution> = {}): ApiSponsorContribution => ({
  id: 'c1',
  sponsorId: 's1',
  amountCents: 250_000,
  inKind: false,
  receivedOn: '2026-09-14',
  note: 'Fall cheque',
  createdAt: '2026-09-14T15:00:00.000Z',
  recordedBy: { fullName: 'Officer Test' },
  ...over,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sponsor contributions', () => {
  it('says when nothing is recorded, and asks for a sponsor first when there are none', () => {
    render(<SponsorContributions sponsors={[]} contributions={[]} onChange={vi.fn()} />)
    expect(screen.getByText('Nothing recorded yet.')).toBeInTheDocument()
    expect(screen.getByText('Add the sponsor to the list first.')).toBeInTheDocument()
  })

  it('lists what was recorded, with who recorded it', () => {
    render(
      <SponsorContributions
        sponsors={[sponsor]}
        contributions={[contribution(), contribution({ id: 'c2', amountCents: 12_050, inKind: true, note: null })]}
        onChange={vi.fn()}
      />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]!).getByText('$2,500')).toBeInTheDocument()
    expect(within(rows[0]!).getByText(/Recorded by Officer Test/)).toBeInTheDocument()
    expect(within(rows[1]!).getByText('in kind')).toBeInTheDocument()
  })

  it('refuses an amount that is not dollars, and keeps ADD off until the form is whole', () => {
    render(<SponsorContributions sponsors={[sponsor]} contributions={[]} onChange={vi.fn()} />)
    const add = screen.getByRole('button', { name: 'Add the contribution' })
    expect(add).toBeDisabled()

    fireEvent.change(screen.getByLabelText('SPONSOR'), { target: { value: 's1' } })
    const amount = screen.getByLabelText('AMOUNT ($)')
    fireEvent.change(amount, { target: { value: '250.' } })
    // Not called wrong while still typing.
    expect(screen.queryByText(/enter dollars/i)).toBeNull()
    fireEvent.change(amount, { target: { value: 'lots' } })
    fireEvent.blur(amount)
    expect(screen.getByText(/enter dollars/i)).toBeInTheDocument()
    expect(amount).toHaveAccessibleDescription(/enter dollars/i)
    expect(add).toBeDisabled()

    fireEvent.change(screen.getByLabelText('AMOUNT ($)'), { target: { value: '$1,250.50' } })
    expect(add).toBeEnabled()
  })

  it('posts the amount in cents and adds the answer to the list', async () => {
    const fetch = stubFetch({ '/officer/sponsors/contributions': contribution({ id: 'new', amountCents: 125_050 }) })
    vi.stubGlobal('fetch', fetch)
    const onChange = vi.fn()
    render(<SponsorContributions sponsors={[sponsor]} contributions={[]} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('SPONSOR'), { target: { value: 's1' } })
    fireEvent.change(screen.getByLabelText('AMOUNT ($)'), { target: { value: '1250.50' } })
    fireEvent.change(screen.getByLabelText('RECEIVED'), { target: { value: '2026-09-14' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'In kind' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add the contribution' }))

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled()
    })
    const body = JSON.parse(fetch.mock.calls[0]![1]!.body as string) as Record<string, unknown>
    expect(body).toEqual({
      sponsorId: 's1',
      amountCents: 125_050,
      inKind: true,
      receivedOn: '2026-09-14',
      note: null,
    })
    expect(onChange.mock.calls[0]![0][0].id).toBe('new')
  })

  it('confirms before removing an entry', async () => {
    const fetch = stubFetch({ '/officer/sponsors/contributions/c1': { deleted: true } })
    vi.stubGlobal('fetch', fetch)
    const onChange = vi.fn()
    render(<SponsorContributions sponsors={[sponsor]} contributions={[contribution()]} onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Remove $2,500 from Northgate Manufacturing' }))
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'REMOVE' }))

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith([])
    })
    expect(fetch.mock.calls[0]![1]!.method).toBe('DELETE')
  })
})
