import { useId, useState } from 'react'
import { patchJson } from '../../lib/api/api'
import type {
  ApiOrganizedProject,
  ApiOrganizer,
  ApiProjectTerm,
} from '../../lib/api/api'
import { rangeOf, spanOf } from '../../lib/projects/semesters'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { Status } from '../shared/Status'
import { inlineActionClass } from '../shared/formChrome'
import { ProjectHistory } from './ProjectHistory'

/** One project: its status, whether the public sees it, and its history under a press. */
export function OrganizeRow({
  project,
  selected,
  onSelect,
  historyKey,
  onList,
  onSemesters,
}: {
  project: ApiOrganizedProject
  selected: boolean
  onSelect: (on: boolean) => void
  /** Changes when a merge made the open history out of date. */
  historyKey: number
  /** The whole list, from a write that answers with it. */
  onList: (list: ApiOrganizer) => void
  /** This project's semesters, after its history changed them. */
  onSemesters: (semesters: ApiProjectTerm[]) => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  // Once opened it stays mounted, so closing it doesn't throw away something half written.
  const [opened, setOpened] = useState(false)
  const { message, busy, run } = useSectionStatus()

  // Ignored while busy rather than disabled: disabling the control in use drops its focus.
  const decide = (change: { archived?: boolean; hidden?: boolean; pinned?: boolean }) => {
    if (busy) return
    void run(async () => {
      onList(await patchJson<ApiOrganizer>(`/officer/organize/${project.id}`, change))
    })
  }

  // Rows of one build share a title until they're merged, so the controls say which one.
  const name = `${project.title}, ${rangeOf(project.semesters)}`

  const undecided = project.archived === null

  return (
    <li className="py-3">
      <div className="grid grid-cols-1 gap-x-5 gap-y-2.5 wide:grid-cols-[minmax(0,1fr)_auto] wide:items-center">
        <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 wide:min-h-0">
          <input
            type="checkbox"
            className="checkbox checkbox-sm checkbox-primary shrink-0"
            checked={selected}
            aria-label={`Select ${name}`}
            onChange={(event) => {
              onSelect(event.target.checked)
            }}
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium wrap-anywhere">{project.title}</span>
            <span className="text-faint block text-[12px]">
              {spanOf(project.semesters)}
              {project.pinned && ' · Pinned'}
              {project.hidden && ' · Hidden'}
            </span>
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <select
            aria-label={`Status of ${name}`}
            value={undecided ? '' : project.archived ? 'archived' : 'running'}
            aria-disabled={busy}
            className={`select bg-base-200 h-11 w-full text-[13px] wide:h-9 wide:w-44 ${
              undecided ? 'border-primary text-primary' : 'border-rule'
            }`}
            onChange={(event) => {
              decide({ archived: event.target.value === 'archived' })
            }}
          >
            {undecided && (
              <option value="" disabled>
                Needs a decision
              </option>
            )}
            <option value="running">In progress</option>
            <option value="archived">Archived</option>
          </select>

          <button
            type="button"
            aria-disabled={busy}
            aria-label={`${project.pinned ? 'Unpin' : 'Pin'} ${name}`}
            className={`${inlineActionClass} text-left wide:w-12`}
            onClick={() => {
              decide({ pinned: !project.pinned })
            }}
          >
            {project.pinned ? 'UNPIN' : 'PIN'}
          </button>
          <button
            type="button"
            aria-disabled={busy}
            aria-label={`${project.hidden ? 'Show' : 'Hide'} ${name}`}
            className={`${inlineActionClass} text-left wide:w-10`}
            onClick={() => {
              decide({ hidden: !project.hidden })
            }}
          >
            {project.hidden ? 'SHOW' : 'HIDE'}
          </button>
          <button
            type="button"
            aria-label={`History of ${name}`}
            aria-expanded={open}
            aria-controls={`${id}-history`}
            className={inlineActionClass}
            onClick={() => {
              setOpen(!open)
              setOpened(true)
            }}
          >
            HISTORY <span aria-hidden>{open ? '▴' : '▾'}</span>
          </button>
        </div>
      </div>

      <Status message={message} />

      <div id={`${id}-history`} hidden={!open}>
        {opened && (
          <ProjectHistory
            key={historyKey}
            project={project}
            onList={onList}
            onSemesters={onSemesters}
          />
        )}
      </div>
    </li>
  )
}
