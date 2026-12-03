import { useId, useRef, type ReactNode } from 'react'
import { useDialogFocus } from '../../lib/useDialogFocus'
import { PaymentForm } from '../dues/PaymentForm'

/**
 * Stripe's card form in an overlay, for print credit. `ConfirmDialog`'s shell; the backdrop doesn't
 * close it, so a stray click doesn't throw away a card half typed.
 */
export function PaymentDialog({
  title,
  children,
  clientSecret,
  amountCents,
  returnPath,
  onPaid,
  onDismiss,
}: {
  title: string
  /** What the fee is for. */
  children: ReactNode
  clientSecret: string
  amountCents: number
  returnPath: string
  onPaid: (paymentIntentId: string) => void
  onDismiss: () => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const titleId = useId()

  useDialogFocus(panelRef, titleRef, onDismiss)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 wide:items-center">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="border-rule bg-base-200 max-h-full w-full max-w-[28rem] overflow-y-auto border p-6 shadow-2xl"
      >
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          className="mb-3 text-lg leading-snug font-bold text-pretty outline-none"
        >
          {title}
        </h2>
        <div className="text-dim mb-5 space-y-2 text-sm leading-[1.7] text-pretty">{children}</div>
        <PaymentForm
          clientSecret={clientSecret}
          amountCents={amountCents}
          returnPath={returnPath}
          cancelLabel="NOT NOW"
          onPaid={onPaid}
          onCancel={onDismiss}
        />
      </div>
    </div>
  )
}
