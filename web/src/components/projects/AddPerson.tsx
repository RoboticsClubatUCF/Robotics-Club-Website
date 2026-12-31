import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { postJson } from '../../lib/api/api'
import type { ApiOfficerMember, ApiProjectHistory, ProjectMemberRank } from '../../lib/api/api'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { loudButton, quietButton } from '../dashboard/queueChrome'
import { MemberSearch } from '../shared/MemberSearch'
import { Status } from '../shared/Status'
import { fieldClass, labelClass } from '../shared/formChrome'

/** Putting somebody on a past semester. It stays open, since a roster is usually several people. */
export function AddPerson({
  path,
  officer,
  name,
  onHistory,
  onClose,
}: {
  path: string
  /** Looking an account up is officers'. A lead types the name. */
  officer: boolean
  /** The semester, for the form's label. */
  name: string
  onHistory: (history: ApiProjectHistory) => void
  onClose: () => void
}) {
  const id = useId()
  const [fullName, setFullName] = useState('')
  const [account, setAccount] = useState<ApiOfficerMember | null>(null)
  const [rank, setRank] = useState<ProjectMemberRank>('MEMBER')
  const [title, setTitle] = useState('')
  const { message, busy, run } = useSectionStatus()
  const nameField = useRef<HTMLInputElement>(null)

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    void run(async () => {
      const history = await postJson<ApiProjectHistory>(path, {
        name: fullName,
        userId: account?.id ?? null,
        rank,
        title: title || null,
      })
      setFullName('')
      setAccount(null)
      setRank('MEMBER')
      setTitle('')
      onHistory(history)
      nameField.current?.focus()
    })
  }

  return (
    <form
      aria-label={`Add somebody to ${name}`}
      onSubmit={add}
      className="border-rule mt-3 grid grid-cols-1 gap-4 border p-4 wide:grid-cols-2"
    >
      <div>
        <label htmlFor={`${id}-name`} className={labelClass}>
          NAME
        </label>
        <input
          ref={nameField}
          id={`${id}-name`}
          className={fieldClass}
          value={fullName}
          required
          maxLength={120}
          autoFocus
          onChange={(event) => {
            setFullName(event.target.value)
          }}
        />
      </div>
      {officer && (
        <div>
          {/* The search drops its label once somebody is picked. */}
          {account !== null && <span className={labelClass}>ACCOUNT</span>}
          <MemberSearch
            label="ACCOUNT (OPTIONAL)"
            picked={account}
            disabled={busy}
            onPick={(member) => {
              setAccount(member)
              if (member && fullName.trim() === '') setFullName(member.fullName)
            }}
          />
        </div>
      )}
      <div>
        <label htmlFor={`${id}-rank`} className={labelClass}>
          ROLE
        </label>
        <select
          id={`${id}-rank`}
          className="select border-rule bg-base-200 w-full text-sm"
          value={rank}
          onChange={(event) => {
            setRank(event.target.value as ProjectMemberRank)
          }}
        >
          <option value="MEMBER">Member</option>
          <option value="TEAM_LEAD">Team lead</option>
          <option value="PROJECT_LEAD">Project lead</option>
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-title`} className={labelClass}>
          TITLE (OPTIONAL)
        </label>
        <input
          id={`${id}-title`}
          className={fieldClass}
          value={title}
          maxLength={80}
          onChange={(event) => {
            setTitle(event.target.value)
          }}
        />
      </div>
      <div className="flex gap-2.5 wide:col-span-2">
        <button type="submit" aria-disabled={busy} className={loudButton}>
          {busy ? 'ADDING…' : 'ADD'}
        </button>
        <button type="button" disabled={busy} className={quietButton} onClick={onClose}>
          DONE
        </button>
      </div>
      {message && (
        <div className="wide:col-span-2">
          <Status message={message} />
        </div>
      )}
    </form>
  )
}
