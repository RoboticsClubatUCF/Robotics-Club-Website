import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { patchJson, postJson } from '../../lib/api/api'
import type {
  ApiOrganizedProject,
  ApiOrganizer,
  ApiProjectHistory,
  ApiProjectTerm,
  Season,
} from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { SEASON_LABEL, termName } from '../../lib/projects/semesters'
import { finishAddress, typeAddress } from '../../lib/projects/webAddress'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { quietButton } from '../dashboard/queueChrome'
import { Status } from '../shared/Status'
import { fieldClass, labelClass } from '../shared/formChrome'
import { SemesterEntry } from './SemesterEntry'

const SEASONS = Object.keys(SEASON_LABEL) as Season[]

/** One project's name and address, and every semester it has run. */
export function ProjectHistory({
  project,
  onList,
  onSemesters,
}: {
  project: ApiOrganizedProject
  onList: (list: ApiOrganizer) => void
  onSemesters: (semesters: ApiProjectTerm[]) => void
}) {
  const loaded = useApi<ApiProjectHistory>(`/officer/organize/${project.id}`)
  const [written, setWritten] = useState<ApiProjectHistory | null>(null)
  const semesterList = useRef<HTMLUListElement>(null)

  const history = written ?? (loaded.status === 'ready' ? loaded.data : null)

  if (!history) {
    return loaded.status === 'error' ? (
      <p className="text-dim mt-4 text-sm">
        We couldn&rsquo;t load its history just now. Try again in a moment.
      </p>
    ) : (
      <div aria-busy="true" className="bg-base-300 mt-4 h-40 animate-pulse" />
    )
  }

  const update = (next: ApiProjectHistory) => {
    setWritten(next)
    onSemesters(next.semesters.map(({ termYear, termSeason }) => ({ termYear, termSeason })))
  }

  return (
    <div className="border-rule bg-base-200 mt-4 space-y-6 border p-5">
      <NameAndAddress project={project} onList={onList} />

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
            onHistory={update}
            onRemoved={(next) => {
              // The button that did it has gone with the semester.
              semesterList.current?.focus()
              update(next)
            }}
            onSplit={(list) => {
              semesterList.current?.focus()
              // The row and its semester are a project of their own again.
              const semesters = history.semesters.filter(
                (other) => other.source?.id !== semester.source?.id,
              )
              setWritten({ ...history, semesters })
              onList(list)
            }}
          />
        ))}
      </ul>

      <AddSemester projectId={project.id} onHistory={update} />
    </div>
  )
}

/** The name and address the project takes when the new pages go live. */
function NameAndAddress({
  project,
  onList,
}: {
  project: ApiOrganizedProject
  onList: (list: ApiOrganizer) => void
}) {
  const id = useId()
  const address = project.newSlug ?? project.slug
  const [title, setTitle] = useState(project.title)
  const [slug, setSlug] = useState(address)
  const [saved, setSaved] = useState(false)
  const { message, busy, run } = useSectionStatus()

  // A save tidies both, and splitting a row out can take the address back. Either way the boxes
  // follow, or SAVE would offer the old one.
  const [from, setFrom] = useState({ title: project.title, address })
  if (from.title !== project.title || from.address !== address) {
    setFrom({ title: project.title, address })
    setTitle(project.title)
    setSlug(address)
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setSaved(false)
    void run(async () => {
      const list = await patchJson<ApiOrganizer>(`/officer/organize/${project.id}`, {
        title,
        slug: finishAddress(slug),
      })
      setTitle(title.trim())
      setSlug(finishAddress(slug))
      setSaved(true)
      onList(list)
    })
  }

  return (
    <form
      aria-label={`Name and address of ${project.title}`}
      onSubmit={save}
      className="grid grid-cols-1 items-end gap-4 wide:grid-cols-[1fr_1fr_auto]"
    >
      <div>
        <label htmlFor={`${id}-title`} className={labelClass}>
          NAME
        </label>
        <input
          id={`${id}-title`}
          className={fieldClass}
          value={title}
          required
          maxLength={160}
          onChange={(event) => {
            setTitle(event.target.value)
            setSaved(false)
          }}
        />
      </div>
      <div>
        <label htmlFor={`${id}-slug`} className={labelClass}>
          WEB ADDRESS
        </label>
        <input
          id={`${id}-slug`}
          className={fieldClass}
          value={slug}
          required
          maxLength={60}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => {
            setSlug(typeAddress(event.target.value))
            setSaved(false)
          }}
        />
      </div>
      <button type="submit" aria-disabled={busy} className={`${quietButton} wide:h-10`}>
        {busy ? 'SAVING…' : 'SAVE'}
      </button>
      {(message || saved) && (
        <div className="wide:col-span-3">
          <Status message={message || 'Saved.'} tone={message ? 'error' : 'ok'} />
        </div>
      )}
    </form>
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
        await postJson<ApiProjectHistory>(`/officer/organize/${projectId}/semesters`, {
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
