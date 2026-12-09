import { useEffect, useId, useRef, useState } from 'react'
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
  adding,
  onSaved,
  onAdd,
}: {
  term: string
  editing: boolean
  /** Whether the add form under this heading is open. */
  adding: boolean
  /** `to` is the name typed; the page finds it on the list, merged or not. */
  onSaved: (list: ApiPastOfficerList, to: string) => void
  onAdd: () => void
}) {
  const id = useId()
  const [renaming, setRenaming] = useState(false)
  const [value, setValue] = useState(term)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const renameButton = useRef<HTMLButtonElement>(null)
  /** Set on CANCEL, so focus goes back to RENAME once it's drawn again. */
  const refocus = useRef(false)

  useEffect(() => {
    if (!renaming && refocus.current) {
      refocus.current = false
      renameButton.current?.focus()
    }
  }, [renaming])

  const cancel = () => {
    refocus.current = true
    setRenaming(false)
    setValue(term)
    setError('')
  }

  if (!editing) return <h2 className={`${headingClass} mb-4`}>{term}</h2>

  if (renaming) {
    return (
      <form
        className="mb-4 flex flex-wrap items-center gap-3"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            cancel()
          }
        }}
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
              onSaved(list, value)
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
          onClick={cancel}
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
        ref={renameButton}
        type="button"
        className={inlineActionClass}
        data-focus={`rename:${term}`}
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
        data-focus={`add:${term}`}
        aria-label={`Add somebody to ${term}`}
        aria-expanded={adding}
        onClick={onAdd}
      >
        + ADD
      </button>
    </div>
  )
}
