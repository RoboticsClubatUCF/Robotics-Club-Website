import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiPrintPayment } from '../../lib/api/api'
import { stubFetch } from '../../test/stubFetch'
import { PrintFees } from './PrintFees'

const owed: ApiPrintPayment = {
  id: 'p1',
  status: 'DUE',
  grams: 120,
  amountCents: 500,
  refundedCents: 0,
  receiptUrl: null,
  paidAt: null,
  createdAt: '2026-11-01T12:00:00.000Z',
  request: { id: 'r1', fileName: 'gear.stl' },
}

const renderFees = () =>
  render(
    <MemoryRouter initialEntries={['/dashboard/print']}>
      <PrintFees onPaid={() => undefined} />
    </MemoryRouter>,
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PrintFees', () => {
  it('shows nothing while loading or with nothing owed', async () => {
    const fetchStub = stubFetch({ '/print/payments': { paymentsEnabled: true, payments: [] } })
    vi.stubGlobal('fetch', fetchStub)
    const { container } = renderFees()
    expect(container).toBeEmptyDOMElement()
    await vi.waitFor(() => {
      expect(fetchStub).toHaveBeenCalled()
    })
    expect(container).toBeEmptyDOMElement()
  })

  it('offers to pay a fee billed after a print', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/payments': { paymentsEnabled: true, payments: [owed] } }))
    renderFees()
    expect(await screen.findByText(/120 g past your allowance on gear.stl/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'PAY $5' })).toBeEnabled()
  })

  it('points at an officer where cards are off', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/payments': { paymentsEnabled: false, payments: [owed] } }))
    renderFees()
    expect(await screen.findByText('Pay an officer.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says so when the fees could not be read', async () => {
    vi.stubGlobal('fetch', stubFetch({}))
    renderFees()
    expect(await screen.findByText(`Couldn't check for print fees.`)).toBeInTheDocument()
  })
})
