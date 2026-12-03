import { useEffect, useEffectEvent, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { getJson, postJson } from '../../lib/api/api'
import type { ApiPrintCheckout, ApiPrintPayment } from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import { formatMoney } from '../../lib/dues/dues'
import { grams } from '../../lib/printing'
import { FormPanel, submitClass } from '../shared/formChrome'
import { PaymentDialog } from '../shared/PaymentDialog'

/**
 * Print fees owed after a print: a resin print past the allowance is billed when an officer
 * records its grams, and the member can't send another personal print until it's paid. Shows
 * nothing when nothing's owed.
 *
 * Also where a payment that left the site (a bank's check) comes back to, from here or the slicer:
 * Stripe adds `payment_intent` to the address, and this asks the server how it went.
 */
export function PrintFees({ onPaid }: { onPaid: () => void }) {
  const [fees, setFees] = useState<ApiPrintPayment[] | 'loading' | 'failed'>('loading')
  const [enabled, setEnabled] = useState(true)
  const [paying, setPaying] = useState<{ fee: ApiPrintPayment; checkout: ApiPrintCheckout } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const returned = new URLSearchParams(location.search).get('payment_intent')

  const load = async (signal?: AbortSignal) => {
    try {
      const result = await getJson<{ paymentsEnabled: boolean; payments: ApiPrintPayment[] }>(
        '/print/payments',
        signal,
      )
      setEnabled(result.paymentsEnabled)
      setFees(result.payments.filter((fee) => fee.status === 'DUE'))
    } catch (error) {
      if (signal?.aborted) return
      console.error(error)
      setFees('failed')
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
      const result = await postJson<Pick<ApiPrintPayment, 'status'>>('/print/payments/sync', { paymentIntentId })
      setMessage(
        result.status === 'PAID'
          ? { tone: 'success', text: 'Paid. A plate you paid for goes when you press REQUEST PRINT again.' }
          : { tone: 'error', text: `The payment hasn't gone through yet. Check back in a minute.` },
      )
    } catch (error) {
      setMessage({ tone: 'error', text: explainApiError(error) })
    }
    await load()
    onPaid()
  }

  const pay = async (fee: ApiPrintPayment) => {
    setBusy(true)
    setMessage(null)
    try {
      setPaying({ fee, checkout: await postJson<ApiPrintCheckout>(`/print/payments/${fee.id}/checkout`, {}) })
    } catch (error) {
      setMessage({ tone: 'error', text: explainApiError(error) })
      await load()
    } finally {
      setBusy(false)
    }
  }

  const owed = Array.isArray(fees) ? fees : []
  if (fees === 'loading' || (owed.length === 0 && !message && fees !== 'failed')) return null

  return (
    <FormPanel tone={owed.length > 0 ? 'accent' : 'plain'}>
      <p className="text-faint mb-2 font-mono text-[10px] font-medium tracking-[0.16em]">PRINT FEES</p>

      {fees === 'failed' && <p className="text-dim text-[13px]">Couldn't check for print fees.</p>}

      {owed.length > 0 && (
        <ul className="space-y-4">
          {owed.map((fee) => (
            <li key={fee.id}>
              <p className="mb-3 text-[13px] leading-[1.6] text-pretty">
                <span className="font-semibold">{formatMoney(fee.amountCents)}</span>
                <span className="text-dim">
                  {' '}
                  for {grams(fee.grams)} past your allowance on {fee.request?.fileName ?? 'a print'}. Pay
                  it to send another personal print.
                </span>
              </p>
              {enabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void pay(fee)
                  }}
                  className={submitClass}
                >
                  {busy ? 'STARTING…' : `PAY ${formatMoney(fee.amountCents)}`}
                </button>
              ) : (
                <p className="text-dim text-[13px]">Pay an officer.</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {message && (
        <p role="status" className={`mt-3 text-[13px] leading-[1.6] ${message.tone === 'success' ? 'text-success' : 'text-error'}`}>
          {message.text}
        </p>
      )}

      {paying && (
        <PaymentDialog
          title={`Pay ${formatMoney(paying.checkout.amountCents)}`}
          clientSecret={paying.checkout.clientSecret}
          amountCents={paying.checkout.amountCents}
          returnPath="/dashboard/print"
          onPaid={(paymentIntentId) => {
            setPaying(null)
            void check(paymentIntentId)
          }}
          onDismiss={() => {
            setPaying(null)
          }}
        >
          <p>
            For {grams(paying.fee.grams)} past your allowance on {paying.fee.request?.fileName ?? 'a print'}.
          </p>
        </PaymentDialog>
      )}
    </FormPanel>
  )
}
