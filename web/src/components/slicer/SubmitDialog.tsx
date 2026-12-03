import { useId, useState } from 'react'
import { Link } from 'react-router'
import type { ApiMyProject, ApiPrintAllowance, ApiPrintQuote } from '../../lib/api/api'
import { formatMoney } from '../../lib/dues/dues'
import { grams as gramsText, roundGrams } from '../../lib/printing'
import { chargedGrams, duration } from '../../lib/slicer/estimate'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { labelClass } from '../shared/formChrome'

/**
 * Sending the sliced plate to the officers. The estimate is what a personal print will cost, so
 * it's set against what's left, plates already sent included, before anything is sent. Going over
 * is allowed when print credit covers the grams past the allowance (`quote`, from the server);
 * they come out of it when the print is done. Credit is added on the printing page, not here.
 */
export function SubmitDialog({
  grams,
  seconds,
  projects,
  allowance,
  quote = null,
  practice = false,
  busy,
  onSubmit,
  onDismiss,
}: {
  grams: number
  seconds: number | null
  projects: ApiMyProject[]
  allowance: ApiPrintAllowance | null
  /** What sending it as a personal print takes from credit. Null on the practice plate. */
  quote?: ApiPrintQuote | 'loading' | 'failed' | null
  /** The training's plate, which goes nowhere. */
  practice?: boolean
  busy: boolean
  onSubmit: (details: { projectId: string | null; notes: string }) => void
  onDismiss: () => void
}) {
  const id = useId()
  const [projectId, setProjectId] = useState('')
  const [notes, setNotes] = useState('')
  const charge = chargedGrams(grams)
  const personal = projectId === ''
  const over = personal && allowance ? roundGrams(charge - allowance.remainingGrams) : 0
  const priced = typeof quote === 'object' && quote !== null ? quote : null
  const short = personal && priced !== null && priced.paymentsEnabled && !priced.covered
  const blocked = personal && (quote === 'loading' || short)

  return (
    <ConfirmDialog
      title="Send this plate to the officers?"
      confirmLabel={busy ? 'SENDING…' : 'SEND IT'}
      dismissLabel="KEEP EDITING"
      tone="primary"
      busy={busy || blocked}
      onConfirm={() => {
        onSubmit({ projectId: projectId || null, notes })
      }}
      onDismiss={onDismiss}
    >
      {practice && (
        <p className="border-error/40 bg-error/5 text-error mb-4 border px-3 py-2 text-sm leading-[1.6]">
          Practice only. Nothing will actually be submitted or printed.
        </p>
      )}
      <p className="text-dim mb-4 text-sm leading-[1.6]">
        About {duration(seconds)} and {gramsText(charge)}. An officer downloads the sliced file and prints
        it; you can take it back to edit until they start.
      </p>

      <label htmlFor={`${id}-project`} className={labelClass}>
        WHAT IT IS FOR
      </label>
      <select
        id={`${id}-project`}
        value={projectId}
        onChange={(event) => {
          setProjectId(event.target.value)
        }}
        className="select border-rule bg-base-100 mb-1.5 w-full text-sm"
      >
        <option value="">Personal print</option>
        {/* This term's only: a project rerun each term keeps its title, so past terms repeat it. */}
        {projects.filter((membership) => membership.current).map((membership) => (
          <option key={membership.project.id} value={membership.project.id}>
            {membership.project.title}
          </option>
        ))}
      </select>
      <p className={`text-[12px] leading-[1.5] ${short || (personal && !priced && over > 0) ? 'text-error' : 'text-faint'} ${short ? 'mb-1.5' : 'mb-4'}`}>
        {!personal ? `Not counted against your allowance.` : priced ? creditLine(priced) : quote === 'loading' ? 'Checking your allowance…' : allowanceLine(allowance, charge, over)}
      </p>
      {short && (
        <Link
          to="/dashboard/print"
          className="text-primary mb-4 inline-block font-mono text-[11px] font-medium tracking-[0.14em] hover:underline"
        >
          ADD CREDIT →
        </Link>
      )}

      <label htmlFor={`${id}-notes`} className={labelClass}>
        SPECIAL REQUESTS
      </label>
      <textarea
        id={`${id}-notes`}
        rows={2}
        maxLength={1000}
        value={notes}
        onChange={(event) => {
          setNotes(event.target.value)
        }}
        placeholder="Black if there is any."
        className="textarea border-rule bg-base-100 mb-2 w-full text-sm"
      />
    </ConfirmDialog>
  )
}

/** The allowance line when the server's quote isn't to hand (practice, or the quote failed). */
function allowanceLine(allowance: ApiPrintAllowance | null, charge: number, over: number): string {
  if (!allowance) return `Comes out of your allowance for the semester.`
  if (over > 0) return `That's ${gramsText(over)} past what you have left, paid from your print credit.`
  return `Leaves ${gramsText(allowance.remainingGrams - charge)} of your allowance.`
}

function creditLine(quote: ApiPrintQuote): string {
  if (quote.paymentsEnabled && quote.balanceCents < 0) {
    return `Your print credit is ${formatMoney(quote.balanceCents)}. Add credit before you send another personal print.`
  }
  if (quote.overGrams <= 0) {
    return `Leaves ${gramsText(quote.limitGrams - quote.committedGrams - quote.grams)} of your allowance.`
  }
  const over = `That's ${gramsText(quote.overGrams)} past your allowance, counting prints already sent`
  if (!quote.paymentsEnabled) return `${over}. An officer decides whether to print it.`
  if (quote.covered) return `${over}: about ${formatMoney(quote.costCents)} from your print credit when it's done.`
  return `${over}: ${formatMoney(quote.costCents)} of print credit, and you have ${formatMoney(Math.max(0, quote.availableCents))} free.`
}
