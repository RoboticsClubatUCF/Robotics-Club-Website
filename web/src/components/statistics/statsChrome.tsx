import { useId, type ReactNode } from 'react'
import type { ApiStatsTerm } from '../../lib/api/api'
import { rowsToShow, termName } from '../../lib/statistics'
import { InfoTip } from '../shared/InfoTip'

/**
 * The two shapes every statistics tab is built from: figures for the semester we're in, and a
 * table of the same figures for every semester before it. The figures are the table's last row,
 * so nothing under the semester's name counts anything the table doesn't. Facts about today or
 * all time go in `note`, under the figures.
 */

export const sectionLabel =
  'text-faint mb-3 flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.16em]'

export interface Figure {
  label: string
  value: string
  /** The same figure a year earlier, already worded ("Fall 2025: 105"), or null if unknown. */
  before?: string | null
}

/** The current semester's headline figures. */
export function Figures({
  title,
  figures,
  note,
}: {
  title: string
  figures: Figure[]
  note?: ReactNode
}) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="mb-8">
      <h2 id={id} className={sectionLabel}>
        {title}
      </h2>
      {/* Wrapping rather than a grid, so a short last row stretches instead of leaving an
          empty cell. 9.5rem pairs them on a 360px phone. */}
      <dl className="border-rule flex flex-wrap border-t border-l">
        {figures.map((figure) => (
          <div
            key={figure.label}
            className="border-rule bg-base-200 min-w-0 flex-1 basis-[9.5rem] border-r border-b p-4"
          >
            <dt className="text-faint font-mono text-[10px] font-medium tracking-[0.14em]">
              {figure.label}
            </dt>
            <dd className="mt-2 text-[1.6rem] leading-none font-bold tabular-nums">
              {figure.value}
            </dd>
            {figure.before && (
              <dd className="text-faint mt-2 text-[12px] tabular-nums">{figure.before}</dd>
            )}
          </div>
        ))}
      </dl>
      {note && <p className="text-dim mt-3 text-[13px] tabular-nums">{note}</p>}
    </section>
  )
}

export interface Column<T> {
  label: string
  value: (row: T) => string
}

/**
 * Every semester with something in it, newest first, the running one marked "so far". The
 * semester column stays put when a wide table scrolls sideways on a phone.
 */
export function TermTable<T>({
  caption,
  helpLabel,
  help,
  terms,
  rows,
  columns,
  empty,
}: {
  caption: string
  /** The InfoTip's name, saying which figures it's about. */
  helpLabel?: string
  help?: ReactNode
  terms: ApiStatsTerm[]
  rows: T[]
  columns: Column<T>[]
  empty: (row: T) => boolean
}) {
  const id = useId()
  const shown = rowsToShow(rows, empty)
  const last = rows.length - 1
  const pinned = 'bg-base-100 sticky left-0 z-[1]'

  return (
    <section aria-labelledby={id} className="mb-8 max-w-[64rem]">
      <h2 id={id} className={sectionLabel}>
        {caption}
        {help && <InfoTip label={helpLabel ?? `About ${caption.toLowerCase()}`}>{help}</InfoTip>}
      </h2>
      <div className="border-rule overflow-x-auto border">
        <table className="table-sm table w-full text-[13px]">
          <thead>
            <tr>
              <th scope="col" className={pinned}>
                Semester
              </th>
              {columns.map((column) => (
                <th key={column.label} scope="col" className="text-right">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={`${terms[i]!.year}-${terms[i]!.season}`}>
                <th scope="row" className={`${pinned} font-medium whitespace-nowrap`}>
                  {termName(terms[i]!, i === last)}
                </th>
                {columns.map((column) => (
                  <td key={column.label} className="text-right whitespace-nowrap tabular-nums">
                    {column.value(rows[i]!)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
