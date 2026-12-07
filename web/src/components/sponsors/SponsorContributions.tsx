import { useId, useState } from 'react'
import { deleteJson, postJson } from '../../lib/api/api'
import type { ApiManagedSponsor, ApiSponsorContribution } from '../../lib/api/api'
import { longDate } from '../../lib/format/formats'
import { centsFromDollars, dollars, today } from '../../lib/statistics'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { InfoTip } from '../shared/InfoTip'
import { Status } from '../shared/Status'
import { fieldClass, labelClass } from '../shared/formChrome'

const panelLabel = 'text-faint font-mono text-[10px] font-medium tracking-[0.16em]'

const button =
  'btn btn-outline h-auto min-h-0 border-base-content/28 px-4 py-2 text-[11px] font-semibold tracking-[0.08em] text-base-content hover:border-base-content hover:bg-base-content/6 hover:text-base-content disabled:opacity-40 max-wide:min-h-11'

const removeButton =
  'text-faint hover:text-error grid min-h-8 min-w-8 cursor-pointer place-items-center font-mono text-[12px] transition-colors duration-200 disabled:opacity-50 focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 max-wide:min-h-11 max-wide:min-w-11'

/**
 * Money and goods received from sponsors, which the statistics desk totals. Entries are
 * corrected by removing and re-adding: they're a ledger, and an amount edited in place would
 * leave no sign that it changed.
 */
export function SponsorContributions({
  sponsors,
  contributions,
  onChange,
}: {
  sponsors: ApiManagedSponsor[]
  contributions: ApiSponsorContribution[]
  onChange: (next: ApiSponsorContribution[]) => void
}) {
  const id = useId()
  const { message, busy, run } = useSectionStatus()
  const [sponsorId, setSponsorId] = useState('')
  const [amount, setAmount] = useState('')
  // Checked on blur, so "250." on the way to "250.50" isn't called wrong mid-word.
  const [amountTouched, setAmountTouched] = useState(false)
  const [receivedOn, setReceivedOn] = useState(today)
  const [inKind, setInKind] = useState(false)
  const [note, setNote] = useState('')
  const [doomed, setDoomed] = useState<ApiSponsorContribution | null>(null)

  const names = new Map(sponsors.map((s) => [s.id, s.name]))
  const cents = centsFromDollars(amount)
  const amountWrong = amountTouched && amount.trim() !== '' && cents === null

  const add = () =>
    run(async () => {
      const added = await postJson<ApiSponsorContribution>('/officer/sponsors/contributions', {
        sponsorId,
        amountCents: cents,
        inKind,
        receivedOn,
        note: note.trim() || null,
      })
      onChange(
        [added, ...contributions].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)),
      )
      setAmount('')
      setAmountTouched(false)
      setNote('')
      setInKind(false)
    })

  const remove = (row: ApiSponsorContribution) =>
    run(async () => {
      await deleteJson(`/officer/sponsors/contributions/${row.id}`)
      onChange(contributions.filter((one) => one.id !== row.id))
      setDoomed(null)
    })

  return (
    <section className="max-w-[56rem]">
      <div className="grid gap-3">
        <p className={panelLabel}>/ RECORD A CONTRIBUTION</p>

        {sponsors.length === 0 ? (
          <p className="text-dim text-[13px]">Add the sponsor to the list first.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1 basis-52">
                <label className={labelClass} htmlFor={`${id}-sponsor`}>
                  SPONSOR
                </label>
                <select
                  id={`${id}-sponsor`}
                  value={sponsorId}
                  disabled={busy}
                  onChange={(event) => {
                    setSponsorId(event.target.value)
                  }}
                  className="select border-rule bg-base-200 w-full text-sm"
                >
                  <option value="">Choose…</option>
                  {sponsors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.active ? s.name : `${s.name} (hidden)`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0 flex-1 basis-32">
                <label className={labelClass} htmlFor={`${id}-amount`}>
                  AMOUNT ($)
                </label>
                <input
                  id={`${id}-amount`}
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  disabled={busy}
                  aria-invalid={amountWrong}
                  aria-describedby={amountWrong ? `${id}-amount-wrong` : undefined}
                  onChange={(event) => {
                    setAmount(event.target.value)
                  }}
                  onBlur={() => {
                    setAmountTouched(true)
                  }}
                  className={fieldClass}
                />
                {amountWrong && (
                  <p id={`${id}-amount-wrong`} className="text-error mt-1.5 text-[12px]">
                    Enter dollars, like 500 or 250.50.
                  </p>
                )}
              </div>

              <div className="min-w-0 flex-1 basis-40">
                <label className={labelClass} htmlFor={`${id}-date`}>
                  RECEIVED
                </label>
                <input
                  id={`${id}-date`}
                  type="date"
                  value={receivedOn}
                  max={today()}
                  disabled={busy}
                  onChange={(event) => {
                    setReceivedOn(event.target.value)
                  }}
                  className={fieldClass}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-[3] basis-60">
                <label className={labelClass} htmlFor={`${id}-note`}>
                  NOTE (OPTIONAL)
                </label>
                <input
                  id={`${id}-note`}
                  type="text"
                  value={note}
                  maxLength={200}
                  disabled={busy}
                  placeholder="Check number or items given"
                  onChange={(event) => {
                    setNote(event.target.value)
                  }}
                  className={fieldClass}
                />
              </div>
              {/* The tip sits beside the label rather than in it, so it isn't part of the
                  checkbox's name and pressing it doesn't tick the box. */}
              <div className="flex min-h-10 items-center gap-1.5 max-wide:min-h-11">
                <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={inKind}
                    disabled={busy}
                    onChange={(event) => {
                      setInKind(event.target.checked)
                    }}
                  />
                  In kind
                </label>
                <InfoTip label="About in-kind gifts">
                  Parts, tools or services. Enter their estimated value. They're counted apart
                  from cash.
                </InfoTip>
              </div>
            </div>

            <div>
              <button
                type="button"
                aria-label="Add the contribution"
                disabled={busy || sponsorId === '' || cents === null || receivedOn === ''}
                onClick={() => void add()}
                className={button}
              >
                ADD
              </button>
            </div>
          </>
        )}
        <Status message={message} />
      </div>

      <p className={`${panelLabel} mt-8 mb-3`}>/ RECORDED</p>
      {contributions.length === 0 ? (
        <p className="text-dim text-[13px]">Nothing recorded yet.</p>
      ) : (
        // Rows rather than a table, so the amount and the remove button stay on screen at
        // phone width without scrolling sideways.
        <ul className="border-rule divide-rule divide-y border text-[13px]">
          {contributions.map((row) => {
            const name = names.get(row.sponsorId) ?? '—'
            return (
              <li key={row.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap justify-between gap-x-4">
                    <span className="font-medium wrap-break-word">{name}</span>
                    <span className="tabular-nums whitespace-nowrap">
                      {dollars(row.amountCents)}
                      {row.inKind && <span className="text-faint"> in kind</span>}
                    </span>
                  </p>
                  <p className="text-faint mt-1 text-[12px] wrap-break-word">
                    {longDate(`${row.receivedOn}T12:00:00`)}
                    {row.note && <span className="text-dim"> · {row.note}</span>}
                    {row.recordedBy && <> · Recorded by {row.recordedBy.fullName}</>}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${dollars(row.amountCents)} from ${name}`}
                  disabled={busy}
                  onClick={() => {
                    setDoomed(row)
                  }}
                  className={removeButton}
                >
                  ✕
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {doomed && (
        <ConfirmDialog
          title={`Remove ${dollars(doomed.amountCents)} from ${names.get(doomed.sponsorId) ?? 'this sponsor'}?`}
          confirmLabel="REMOVE"
          busy={busy}
          onConfirm={() => void remove(doomed)}
          onDismiss={() => {
            setDoomed(null)
          }}
        >
          <p className="text-dim text-sm leading-[1.7] text-pretty">
            It comes off the statistics totals. Record it again if it was entered wrong.
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}
