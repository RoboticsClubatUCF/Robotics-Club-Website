import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { deleteJson, postJson, putJson } from '../../lib/api/api'
import type {
  ApiOrganizer,
  ApiProjectHistory,
  ApiProjectSemester,
  ApiSemesterPerson,
} from '../../lib/api/api'
import { termName } from '../../lib/projects/semesters'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { loudButton, quietButton } from '../dashboard/queueChrome'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { Status } from '../shared/Status'
import { inlineActionClass, labelClass } from '../shared/formChrome'
import { AddPerson } from './AddPerson'

/** A semester's notes as they're being typed. */
interface Draft {
  update: string
  results: string
}

/** Rosters longer than this start folded. */
const SHOWN = 12

/** One semester: what happened, how it did, who was on it. */
export function SemesterEntry({
  semester,
  projectTitle,
  officer,
  onHistory,
  onRemoved,
  onSplit,
}: {
  semester: ApiProjectSemester
  /** Where a semester came from is only worth saying when it was called something else. */
  projectTitle: string
  officer: boolean
  onHistory: (history: ApiProjectHistory) => void
  /** The history without this semester. */
  onRemoved: (history: ApiProjectHistory) => void
  onSplit?: ((list: ApiOrganizer) => void) | undefined
}) {
  const name = termName(semester)
  const path = `/projects/${semester.projectId}/semesters/${String(semester.termYear)}/${semester.termSeason}`
  const [editing, setEditing] = useState(false)
  // Kept here rather than in the form, so closing it to look something up doesn't lose it.
  const [draft, setDraft] = useState<Draft | null>(null)
  const [adding, setAdding] = useState(false)
  const [all, setAll] = useState(false)
  const [removing, setRemoving] = useState<ApiSemesterPerson | 'semester' | null>(null)
  const { message, busy, run } = useSectionStatus()
  const peopleHeading = useRef<HTMLParagraphElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)

  // Closing a form takes the focus with it, so it goes back to what opened it.
  const doneEditing = () => {
    setEditing(false)
    setDraft(null)
    editButton.current?.focus()
  }

  const remove = () => {
    if (busy || removing === null) return
    void run(async () => {
      if (removing === 'semester') {
        onRemoved(await deleteJson<ApiProjectHistory>(path))
      } else {
        const history = await deleteJson<ApiProjectHistory>(`${path}/people/${removing.id ?? ''}`)
        peopleHeading.current?.focus()
        onHistory(history)
      }
    }).then(() => {
      // A refusal closes it too, and is said under the semester.
      setRemoving(null)
    })
  }

  const { source, people } = semester
  const shown = all ? people : people.slice(0, SHOWN)

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
        <h3 className="text-sm font-semibold">
          {name}{' '}
          {source && source.title !== projectTitle && (
            <span className="text-faint ml-1 text-[12px] font-normal">from {source.title}</span>
          )}
        </h3>
        <div className="flex flex-wrap gap-x-5">
          <button
            ref={editButton}
            type="button"
            aria-label={`Edit ${name}`}
            aria-expanded={editing}
            className={inlineActionClass}
            onClick={() => {
              setEditing(!editing)
            }}
          >
            EDIT
          </button>
          {!semester.current && (
            <button
              ref={addButton}
              type="button"
              aria-label={`Add somebody to ${name}`}
              aria-expanded={adding}
              className={inlineActionClass}
              onClick={() => {
                setAdding(!adding)
              }}
            >
              ADD PERSON
            </button>
          )}
          {onSplit && source && semester.splits && (
            <button
              type="button"
              aria-disabled={busy}
              aria-label={`Split ${name} out as its own project`}
              className={inlineActionClass}
              onClick={() => {
                if (busy) return
                void run(async () => {
                  onSplit(
                    await postJson<ApiOrganizer>(`/officer/organize/${source.id}/split`, {}),
                  )
                })
              }}
            >
              SPLIT OUT
            </button>
          )}
          {semester.added && (
            <button
              type="button"
              aria-label={`Remove ${name}`}
              className={`${inlineActionClass} hover:text-error`}
              onClick={() => {
                setRemoving('semester')
              }}
            >
              REMOVE
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <Words
          name={name}
          draft={draft ?? { update: semester.update ?? '', results: semester.results ?? '' }}
          onDraft={setDraft}
          path={path}
          onSaved={(history) => {
            doneEditing()
            onHistory(history)
          }}
          onCancel={doneEditing}
        />
      ) : (
        <div className="text-dim mt-1.5 space-y-1.5 text-[13px] leading-[1.6] whitespace-pre-line">
          {semester.update && <p>{semester.update}</p>}
          {semester.results && (
            <p>
              <span className="text-base-content">Results:</span> {semester.results}
            </p>
          )}
        </div>
      )}

      {adding && (
        <AddPerson
          path={`${path}/people`}
          officer={officer}
          name={name}
          onHistory={onHistory}
          onClose={() => {
            setAdding(false)
            addButton.current?.focus()
          }}
        />
      )}

      <p ref={peopleHeading} tabIndex={-1} className="text-faint mt-2.5 text-[12px] outline-none">
        {people.length === 0
          ? 'Nobody recorded'
          : people.length === 1
            ? '1 person'
            : `${String(people.length)} people`}
      </p>
      {people.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {shown.map((person, index) => (
            <li
              // The roster has no ids to send, and two people can share a name.
              key={person.id ?? `roster-${String(index)}`}
              className="flex max-w-full items-baseline gap-2"
            >
              <span className="wrap-anywhere">
                {person.name}
                <PersonNote person={person} />
              </span>
              {person.id !== null && (
                <button
                  type="button"
                  aria-label={`Remove ${person.name} from ${name}`}
                  className={`${inlineActionClass} hover:text-error`}
                  onClick={() => {
                    setRemoving(person)
                  }}
                >
                  REMOVE
                </button>
              )}
            </li>
          ))}
          {people.length > SHOWN && (
            <li>
              <button
                type="button"
                aria-expanded={all}
                aria-label={`${all ? 'Show fewer people' : `Show all ${String(people.length)} people`} on ${name}`}
                className={inlineActionClass}
                onClick={() => {
                  setAll(!all)
                }}
              >
                {all ? 'SHOW FEWER' : `SHOW ALL ${String(people.length)}`}
              </button>
            </li>
          )}
        </ul>
      )}

      <Status message={message} />

      {removing && (
        <ConfirmDialog
          title={removing === 'semester' ? `Remove ${name}?` : `Remove ${removing.name}?`}
          confirmLabel={busy ? 'REMOVING…' : 'REMOVE'}
          busy={busy}
          onDismiss={() => {
            setRemoving(null)
          }}
          onConfirm={remove}
        >
          <p>
            {removing === 'semester'
              ? 'Its notes and everybody added to it go too.'
              : `They come off ${name}.`}
          </p>
        </ConfirmDialog>
      )}
    </li>
  )
}

const RANK: Record<ApiSemesterPerson['rank'], string | null> = {
  PROJECT_LEAD: 'project lead',
  TEAM_LEAD: 'team lead',
  MEMBER: null,
}

function PersonNote({ person }: { person: ApiSemesterPerson }) {
  const note = [
    RANK[person.rank],
    person.title,
    person.teamName,
    person.listed ? null : 'not listed publicly',
  ]
    .filter(Boolean)
    .join(', ')

  return note ? <span className="text-faint"> ({note})</span> : null
}

/** What happened that semester, and how it did. */
function Words({
  name,
  draft,
  onDraft,
  path,
  onSaved,
  onCancel,
}: {
  /** The semester, for the form's label. */
  name: string
  draft: Draft
  onDraft: (draft: Draft) => void
  path: string
  onSaved: (history: ApiProjectHistory) => void
  onCancel: () => void
}) {
  const id = useId()
  const { message, busy, run } = useSectionStatus()

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    void run(async () => {
      onSaved(await putJson<ApiProjectHistory>(path, draft))
    })
  }

  return (
    <form aria-label={`Edit ${name}`} onSubmit={save} className="mt-3 space-y-4">
      <div>
        <label htmlFor={`${id}-update`} className={labelClass}>
          WHAT HAPPENED
        </label>
        <textarea
          id={`${id}-update`}
          className="textarea border-rule bg-base-200 min-h-24 w-full text-sm"
          value={draft.update}
          maxLength={5000}
          autoFocus
          onChange={(event) => {
            onDraft({ ...draft, update: event.target.value })
          }}
        />
      </div>
      <div>
        <label htmlFor={`${id}-results`} className={labelClass}>
          COMPETITION RESULTS
        </label>
        <textarea
          id={`${id}-results`}
          className="textarea border-rule bg-base-200 min-h-16 w-full text-sm"
          value={draft.results}
          maxLength={2000}
          onChange={(event) => {
            onDraft({ ...draft, results: event.target.value })
          }}
        />
      </div>
      <div className="flex gap-2.5">
        <button type="submit" aria-disabled={busy} className={loudButton}>
          {busy ? 'SAVING…' : 'SAVE'}
        </button>
        <button type="button" disabled={busy} className={quietButton} onClick={onCancel}>
          CANCEL
        </button>
      </div>
      <Status message={message} />
    </form>
  )
}
