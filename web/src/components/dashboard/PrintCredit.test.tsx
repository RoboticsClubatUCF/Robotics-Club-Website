import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiPrintCredit } from '../../lib/api/api'
import { stubFetch } from '../../test/stubFetch'
import { PrintCredit } from './PrintCredit'

const credit = (over: Partial<ApiPrintCredit> = {}): ApiPrintCredit => ({
  balanceCents: 470,
  heldCents: 200,
  availableCents: 270,
  paymentsEnabled: true,
  minTopUpCents: 500,
  maxTopUpCents: 50_000,
  centsPerGram: 2,
  lines: [
    {
      id: 'c2',
      kind: 'CHARGE',
      amountCents: -30,
      refundedCents: 0,
      grams: 15,
      label: 'gear.3mf',
      receiptUrl: null,
      settledAt: '2026-11-02T12:00:00.000Z',
    },
    {
      id: 'c1',
      kind: 'TOP_UP',
      amountCents: 500,
      refundedCents: 0,
      grams: null,
      label: null,
      receiptUrl: null,
      settledAt: '2026-11-01T12:00:00.000Z',
    },
  ],
  ...over,
})

const renderCredit = () =>
  render(
    <MemoryRouter initialEntries={['/dashboard/print']}>
      <PrintCredit onChange={() => undefined} />
    </MemoryRouter>,
  )

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PrintCredit', () => {
  it('shows the balance, what is held, and the history', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/credit': credit() }))
    renderCredit()
    expect(await screen.findByText('$4.70')).toBeInTheDocument()
    expect(screen.getByText(/\$2 held for prints waiting, \$2\.70 free/)).toBeInTheDocument()
    expect(screen.getByText(/gear\.3mf, 15 g over/)).toBeInTheDocument()
    expect(screen.getByText('+$5')).toBeInTheDocument()
  })

  it('draws free and held credit as one bar, with the grams the free part buys', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/credit': credit() }))
    renderCredit()
    const bar = await screen.findByRole('meter', { name: 'Print credit free' })
    expect(bar).toHaveAttribute('aria-valuetext', '$2.70 free of $4.70')
    // 270 of 470 cents free, 200 held.
    expect((bar.firstElementChild as HTMLElement).style.width).toMatch(/^57\.4/)
    expect(screen.getByTestId('credit-held').style.width).toMatch(/^42\.5/)
    expect(screen.getByText('≈ 135 G PAST THE ALLOWANCE')).toBeInTheDocument()
  })

  it('draws an empty bar at zero and a red one below it', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/credit': credit({ balanceCents: -120, heldCents: 0, availableCents: -120 }) }))
    renderCredit()
    const bar = await screen.findByRole('meter', { name: 'Print credit free' })
    expect(bar).toHaveAttribute('aria-valuetext', '-$1.20, below zero')
    expect(bar).toHaveClass('bg-error')
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('0%')
    expect(screen.queryByText(/PAST THE ALLOWANCE/)).not.toBeInTheDocument()
  })

  it('takes nothing under the minimum', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/credit': credit() }))
    renderCredit()
    const field = await screen.findByLabelText('AMOUNT ($)')
    fireEvent.change(field, { target: { value: '4' } })
    expect(screen.getByRole('button', { name: 'ADD CREDIT' })).toBeDisabled()
    expect(screen.getByText('$5 to $500.')).toBeInTheDocument()
    fireEvent.change(field, { target: { value: '5' } })
    expect(screen.getByRole('button', { name: 'ADD CREDIT' })).toBeEnabled()
  })

  it('says a balance below zero holds the next print', async () => {
    vi.stubGlobal('fetch', stubFetch({ '/print/credit': credit({ balanceCents: -120, heldCents: 0, availableCents: -120 }) }))
    renderCredit()
    expect(await screen.findByText('Add credit to send another personal print.')).toBeInTheDocument()
  })

  it('draws nothing where the site takes no cards', async () => {
    const fetchStub = stubFetch({ '/print/credit': credit({ paymentsEnabled: false }) })
    vi.stubGlobal('fetch', fetchStub)
    const { container } = renderCredit()
    await vi.waitFor(() => {
      expect(fetchStub).toHaveBeenCalled()
    })
    await vi.waitFor(() => {
      expect(container).toBeEmptyDOMElement()
    })
  })

  it('says so when the credit could not be read', async () => {
    vi.stubGlobal('fetch', stubFetch({}))
    renderCredit()
    expect(await screen.findByText(`Couldn't load your print credit.`)).toBeInTheDocument()
  })
})
