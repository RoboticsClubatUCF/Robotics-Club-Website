import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { postJson } from '../../lib/api/api'
import type {
  ApiOrganizer,
  ApiProjectHistory,
  ApiProjectTerm,
  Season,
} from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { SEASON_LABEL, termName } from '../../lib/projects/semesters'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { quietButton } from '../dashboard/queueChrome'
import { Status } from '../shared/Status'
import { fieldClass, labelClass } from '../shared/formChrome'
import { SemesterEntry } from './SemesterEntry'

const SEASONS = Object.keys(SEASON_LABEL) as Season[]

/**
 * Every semester a project has run, for writing what happened and who was on it. Its lead has it
 * on the manage page and officers on ORGANIZE, where a semester can also be split out.
 */
export function SemesterList({
  projectId,
  officer,
  onSemesters,
  onSplit,
}: {
  projectId: string
  /** Officers can look an account up; a lead types the name. */
  officer: boolean
  /** The terms, after a write changed them. */
  onSemesters?: (semesters: ApiProjectTerm[]) => void
  /** Offers SPLIT OUT, and takes the officers' list it answers with. */
  onSplit?: (list: ApiOrganizer) => void
}) {
  const loaded = useApi<ApiProjectHistory>(`/projects/${projectId}/history`)
  const [written, setWritten] = useState<ApiProjectHistory | null>(null)
  const semesterList = useRef<HTMLUListElement>(null)

  const history = written ?? (loaded.status === 'ready' ? loaded.data : null)

  if (!history) {
    return loaded.status === 'error' ? (
      <p className="text-dim text-sm">
        We couldn&rsquo;t load its history just now. Try again in a moment.
      </p>
    ) : (
      <div aria-busy="true" className="bg-base-300 h-40 animate-pulse" />
    )
  }

  const update = (next: ApiProjectHistory) => {
    setWritten(next)
    onSemesters?.(next.semesters.map(({ termYear, termSeason }) => ({ termYear, termSeason })))
  }

  return (
    <div className="space-y-6">
      <ul
        ref={semesterList}
        tabIndex={-1}
        aria-label="Semesters"
        className="border-rule divide-rule divide-y border-y outline-none"
      >
        {history.semesters.map((semester) => (
          <SemesterEntry
            key={termName(semester)}
            semester={semester}
            projectTitle={history.title}
            officer={officer}
            onHistory={update}
            onRemoved={(next) => {
              // The button that did it has gone with the semester.
              semesterList.current?.focus()
              update(next)
            }}
            onSplit={
              onSplit &&
              ((list) => {
                semesterList.current?.focus()
                // The row and its semester are a project of their own again.
                const semesters = history.semesters.filter(
                  (other) => other.source?.id !== semester.source?.id,
                )
                setWritten({ ...history, semesters })
                onSplit(list)
              })
            }
          />
        ))}
      </ul>

      <AddSemester projectId={projectId} onHistory={update} />
    </div>
  )
}

/** For a semester from before the site, or one nobody filed. */
function AddSemester({
  projectId,
  onHistory,
}: {
  projectId: string
  onHistory: (history: ApiProjectHistory) => void
}) {
  const id = useId()
  const [season, setSeason] = useState<Season>('FALL')
  const [year, setYear] = useState('')
  const { message, busy, run } = useSectionStatus()

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    void run(async () => {
      onHistory(
        await postJson<ApiProjectHistory>(`/projects/${projectId}/semesters`, {
          termYear: Number(year),
          termSeason: season,
        }),
      )
      setYear('')
    })
  }

  return (
    <form aria-label="Add a semester" onSubmit={add}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <label htmlFor={`${id}-season`} className={labelClass}>
            SEMESTER
          </label>
          <select
            id={`${id}-season`}
            className="select border-rule bg-base-200 w-full text-sm"
            value={season}
            onChange={(event) => {
              setSeason(event.target.value as Season)
            }}
          >
            {SEASONS.map((value) => (
              <option key={value} value={value}>
                {SEASON_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="w-28">
          <label htmlFor={`${id}-year`} className={labelClass}>
            YEAR
          </label>
          <input
            id={`${id}-year`}
            className={fieldClass}
            type="number"
            inputMode="numeric"
            required
            min={2000}
            max={2100}
            value={year}
            onChange={(event) => {
              setYear(event.target.value)
            }}
          />
        </div>
        <button type="submit" aria-disabled={busy} className={`${quietButton} wide:h-10`}>
          {busy ? 'ADDING…' : 'ADD SEMESTER'}
        </button>
      </div>
      <Status message={message} />
    </form>
  )
}
