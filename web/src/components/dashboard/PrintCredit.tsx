import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { getJson, postJson } from '../../lib/api/api'
import type { ApiCreditCheckout, ApiCreditLine, ApiPrintCredit } from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import { formatMoney } from '../../lib/dues/dues'
import { shortDate } from '../../lib/format/formats'
import { grams } from '../../lib/printing'
import { FormPanel, fieldClass, labelClass, secondaryClass } from '../shared/formChrome'
import { InfoTip } from '../shared/InfoTip'
import { PaymentDialog } from '../shared/PaymentDialog'

/** How many lines of history show before the rest are folded away. */
const RECENT = 4

/**
 * Print credit: money added ahead of time, which pays for the grams of personal prints past the
 * allowance when they're done. Adding it is its own payment here, never part of sending a print.
 *
 * Also where a payment that left the site (a bank's check) comes back to: Stripe adds
 * `payment_intent` to the address, and this asks the server how it went. Draws nothing where the
 * site takes no cards.
 */
export function PrintCredit({ onChange }: { onChange: () => void }) {
  const [credit, setCredit] = useState<ApiPrintCredit | 'loading' | 'failed'>('loading')
  const [amount, setAmount] = useState('10')
  const [paying, setPaying] = useState<ApiCreditCheckout | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const returned = new URLSearchParams(location.search).get('payment_intent')
  const amountId = useId()

  const load = async (signal?: AbortSignal) => {
    try {
      setCredit(await getJson<ApiPrintCredit>('/print/credit', signal))
    } catch (error) {
      if (signal?.aborted) return
      console.error(error)
      setCredit('failed')
    }
  }

  const firstLoad = useEffectEvent((signal: AbortSignal) => load(signal))
  useEffect(() => {
    const controller = new AbortController()
    void firstLoad(controller.signal)
    return () => {
      controller.abort()
    }
  }, [])

  // Back from a payment that left the site: check it once, then drop it from the address.
  const onReturn = useEffectEvent((paymentIntentId: string) => {
    void navigate(location.pathname, { replace: true })
    void check(paymentIntentId)
  })
  useEffect(() => {
    if (returned) onReturn(returned)
  }, [returned])

  const check = async (paymentIntentId: string) => {
    try {
      const result = await postJson<{ status: string }>('/print/credit/sync', { paymentIntentId })
      setMessage(
        result.status === 'SETTLED'
          ? { tone: 'success', text: 'Credit added.' }
          : { tone: 'error', text: `The payment hasn't gone through yet. Check back in a minute.` },
      )
    } catch (error) {
      setMessage({ tone: 'error', text: explainApiError(error) })
    }
    await load()
    onChange()
  }

  const add = async (amountCents: number) => {
    setBusy(true)
    setMessage(null)
    try {
      setPaying(await postJson<ApiCreditCheckout>('/print/credit/checkout', { amountCents }))
    } catch (error) {
      setMessage({ tone: 'error', text: explainApiError(error) })
    } finally {
      setBusy(false)
    }
  }

  if (credit === 'loading') {
    return <div aria-hidden className="skeleton h-[10.5rem] w-full rounded-[2px]" />
  }
  if (credit === 'failed') {
    return (
      <FormPanel tone="plain">
        <p className="text-dim text-[13px]">Couldn't load your print credit.</p>
      </FormPanel>
    )
  }
  if (!credit.paymentsEnabled) return null

  const cents = Math.round(Number(amount) * 100)
  const valid =
    amount.trim() !== '' &&
    Number.isFinite(cents) &&
    cents >= credit.minTopUpCents &&
    cents <= credit.maxTopUpCents
  const negative = credit.balanceCents < 0

  return (
    <FormPanel tone={negative ? 'accent' : 'plain'}>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-1">
          <p className="text-faint font-mono text-[10px] font-medium tracking-[0.16em]">PRINT CREDIT</p>
          <InfoTip label="How print credit works">
            Personal prints past your allowance take {String(credit.centsPerGram)}¢ a gram from this
            when they&rsquo;re done. You need enough free to cover a print before you send it.
          </InfoTip>
        </div>
        {credit.availableCents > 0 && (
          <p className="text-dim font-mono text-[10px] font-medium tracking-[0.16em]">
            ≈ {grams(credit.availableCents / credit.centsPerGram).toUpperCase()} PAST THE ALLOWANCE
          </p>
        )}
      </div>

      <p className={`text-2xl leading-none font-bold tracking-[-0.02em] tabular-nums ${negative ? 'text-error' : ''}`}>
        {formatMoney(credit.balanceCents)}
      </p>
      <CreditBar credit={credit} />
      {credit.heldCents > 0 && (
        <p className="text-dim mt-1 text-[13px] leading-[1.5]">
          {formatMoney(credit.heldCents)} held for prints waiting, {formatMoney(Math.max(0, credit.availableCents))}{' '}
          free.
        </p>
      )}
      {negative && (
        <p className="text-error mt-1 text-[13px] leading-[1.5]">
          Add credit to send another personal print.
        </p>
      )}

      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (valid) void add(cents)
        }}
      >
        <div className="w-32">
          <label htmlFor={amountId} className={labelClass}>
            AMOUNT ($)
          </label>
          <input
            id={amountId}
            type="number"
            inputMode="decimal"
            min={credit.minTopUpCents / 100}
            max={credit.maxTopUpCents / 100}
            step="0.01"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value)
            }}
            className={fieldClass}
          />
        </div>
        <button type="submit" disabled={busy || !valid} className={`${secondaryClass} disabled:opacity-60`}>
          {busy ? 'STARTING…' : 'ADD CREDIT'}
        </button>
      </form>
      {!valid && amount.trim() !== '' && (
        <p className="text-dim mt-2 text-[12px]">
          {formatMoney(credit.minTopUpCents)} to {formatMoney(credit.maxTopUpCents)}.
        </p>
      )}

      {message && (
        <p
          role="status"
          className={`mt-3 text-[13px] leading-[1.6] ${message.tone === 'success' ? 'text-success' : 'text-error'}`}
        >
          {message.text}
        </p>
      )}

      {credit.lines.length > 0 && <History lines={credit.lines} />}

      {paying && (
        <PaymentDialog
          title={`Add ${formatMoney(paying.amountCents)}`}
          clientSecret={paying.clientSecret}
          amountCents={paying.amountCents}
          returnPath="/dashboard/print"
          onPaid={(paymentIntentId) => {
            setPaying(null)
            void check(paymentIntentId)
          }}
          onDismiss={() => {
            setPaying(null)
          }}
        >
          <p>Print credit, for grams past your allowance.</p>
        </PaymentDialog>
      )}
    </FormPanel>
  )
}

/**
 * The balance as a bar: free credit in gold, what queued prints hold in a fainter gold after it.
 * Empty at zero; all red below zero, since nothing is free until it's topped up. Like the
 * allowance bar, it's the numbers beside it again, for the glance.
 */
function CreditBar({ credit }: { credit: ApiPrintCredit }) {
  const { balanceCents, heldCents } = credit
  const free = Math.max(0, credit.availableCents)
  const share = (cents: number) => (balanceCents > 0 ? Math.min(100, (cents / balanceCents) * 100) : 0)

  return (
    <div
      role="meter"
      aria-label="Print credit free"
      aria-valuenow={free}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, balanceCents)}
      aria-valuetext={
        balanceCents < 0
          ? `${formatMoney(balanceCents)}, below zero`
          : `${formatMoney(free)} free of ${formatMoney(balanceCents)}`
      }
      className={`mt-3 flex h-1.5 w-full overflow-hidden rounded-[2px] ${balanceCents < 0 ? 'bg-error' : 'bg-base-300'}`}
    >
      <div className="bg-primary h-full" style={{ width: `${String(share(free))}%` }} />
      {heldCents > 0 && (
        <div
          data-testid="credit-held"
          className="bg-primary/35 h-full"
          style={{ width: `${String(share(Math.min(heldCents, balanceCents)))}%` }}
        />
      )}
    </div>
  )
}

function History({ lines }: { lines: ApiCreditLine[] }) {
  const recent = lines.slice(0, RECENT)
  const older = lines.slice(RECENT)
  return (
    <div className="border-rule mt-5 border-t pt-3">
      <ul className="space-y-1.5">
        {recent.map((line) => (
          <Line key={line.id} line={line} />
        ))}
      </ul>
      {older.length > 0 && (
        <details className="mt-2">
          <summary className="text-faint hover:text-primary cursor-pointer font-mono text-[10px] font-medium tracking-[0.14em]">
            {older.length} MORE
          </summary>
          <ul className="mt-1.5 space-y-1.5">
            {older.map((line) => (
              <Line key={line.id} line={line} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function Line({ line }: { line: ApiCreditLine }) {
  const net = line.amountCents - line.refundedCents
  const what =
    line.kind === 'TOP_UP'
      ? line.refundedCents > 0
        ? 'Added, refunded'
        : 'Added'
      : `${line.label ?? 'A print'}${line.grams === null ? '' : `, ${grams(line.grams)} over`}`
  return (
    <li className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="text-dim min-w-0 truncate">
        {line.settledAt && <span className="text-faint mr-2 font-mono text-[11px]">{shortDate(line.settledAt)}</span>}
        {what}
      </span>
      <span className={`shrink-0 font-mono ${net < 0 ? 'text-dim' : 'text-success'}`}>
        {net > 0 ? '+' : net < 0 ? '−' : ''}
        {formatMoney(Math.abs(net))}
      </span>
    </li>
  )
}
