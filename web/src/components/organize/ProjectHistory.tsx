import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { patchJson } from '../../lib/api/api'
import type { ApiOrganizedProject, ApiOrganizer, ApiProjectTerm } from '../../lib/api/api'
import { finishAddress, typeAddress } from '../../lib/projects/webAddress'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { quietButton } from '../dashboard/queueChrome'
import { SemesterList } from '../projects/SemesterList'
import { Status } from '../shared/Status'
import { fieldClass, labelClass } from '../shared/formChrome'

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
  return (
    <div className="border-rule bg-base-200 mt-4 space-y-6 border p-5">
      <NameAndAddress project={project} onList={onList} />
      <SemesterList
        projectId={project.id}
        officer
        onSemesters={onSemesters}
        onSplit={onList}
      />
    </div>
  )
}

/** What it's called, and where its page is. An address it leaves goes on finding it. */
function NameAndAddress({
  project,
  onList,
}: {
  project: ApiOrganizedProject
  onList: (list: ApiOrganizer) => void
}) {
  const id = useId()
  const address = project.slug
  const [title, setTitle] = useState(project.title)
  const [slug, setSlug] = useState(address)
  const [saved, setSaved] = useState(false)
  const { message, busy, run } = useSectionStatus()

  // A save tidies both, and a merge can change them from outside. Either way the boxes
  // follow, or SAVE would offer the old ones.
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
