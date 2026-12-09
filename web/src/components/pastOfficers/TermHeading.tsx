import { useId, useState } from 'react'
import { fieldClass, inlineActionClass } from '../shared/formChrome'
import { patchJson } from '../../lib/api/api'
import type { ApiPastOfficerList } from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'

const headingClass = 'text-faint font-mono text-[13px] font-bold tracking-[0.2em]'

/**
 * A term's heading on `/officers`. While the list is being edited it can be renamed, which
 * renames it on everyone under it, and a person can be added under it.
 */
export function TermHeading({
  term,
  editing,
  onSaved,
  onAdd,
}: {
  term: string
  editing: boolean
  onSaved: (list: ApiPastOfficerList) => void
  onAdd: () => void
}) {
  const id = useId()
  const [renaming, setRenaming] = useState(false)
  const [value, setValue] = useState(term)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!editing) return <h2 className={`${headingClass} mb-4`}>{term}</h2>

  if (renaming) {
    return (
      <form
        className="mb-4 flex flex-wrap items-center gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          setBusy(true)
          setError('')
          patchJson<ApiPastOfficerList>('/officer/past-officers/terms', {
            from: term,
            to: value,
          })
            .then((list) => {
              setRenaming(false)
              onSaved(list)
            })
            .catch((cause: unknown) => {
              setError(explainApiError(cause))
            })
            .finally(() => {
              setBusy(false)
            })
        }}
      >
        <label htmlFor={`${id}-term`} className="sr-only">
          Rename {term}
        </label>
        <input
          id={`${id}-term`}
          className={`${fieldClass} max-w-[16rem]`}
          value={value}
          required
          maxLength={60}
          autoFocus
          onChange={(event) => {
            setValue(event.target.value)
          }}
        />
        <button type="submit" className={inlineActionClass} disabled={busy}>
          {busy ? 'SAVING…' : 'SAVE'}
        </button>
        <button
          type="button"
          className={inlineActionClass}
          disabled={busy}
          onClick={() => {
            setRenaming(false)
            setValue(term)
            setError('')
          }}
        >
          CANCEL
        </button>
        {error && (
          <p role="alert" className="w-full text-sm text-error">
            {error}
          </p>
        )}
      </form>
    )
  }

  return (
    <div className="mb-4 flex flex-wrap items-baseline gap-x-5 gap-y-1">
      <h2 className={headingClass}>{term}</h2>
      <button
        type="button"
        className={inlineActionClass}
        aria-label={`Rename ${term}`}
        onClick={() => {
          setValue(term)
          setRenaming(true)
        }}
      >
        RENAME
      </button>
      <button
        type="button"
        className={inlineActionClass}
        aria-label={`Add somebody to ${term}`}
        onClick={onAdd}
      >
        + ADD
      </button>
    </div>
  )
}
