import { useEffect, useId, useRef, useState } from 'react'
import { postJson } from '../../lib/api/api'
import type { ApiMergePreview, ApiOrganizer } from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import { termName } from '../../lib/projects/semesters'
import { finishAddress, typeAddress } from '../../lib/projects/webAddress'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { fieldClass, labelClass } from '../shared/formChrome'

/** How many names to print before counting the rest. */
const NAMES = 6

/** What a merge would make, and the name and address it goes by. */
export function MergeDialog({
  ids,
  onMerged,
  onDismiss,
}: {
  ids: string[]
  onMerged: (list: ApiOrganizer, title: string) => void
  onDismiss: () => void
}) {
  const id = useId()
  const [preview, setPreview] = useState<ApiMergePreview | null>(null)
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const address = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    postJson<ApiMergePreview>('/officer/organize/preview', { ids }, controller.signal)
      .then((answer) => {
        setPreview(answer)
        setTitle(answer.title)
        setSlug(answer.slug)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(explainApiError(cause))
      })
    return () => {
      controller.abort()
    }
  }, [ids])

  const merge = () => {
    setBusy(true)
    setError('')
    postJson<ApiOrganizer>('/officer/organize/merge', {
      ids,
      title,
      slug: finishAddress(slug),
    })
      .then((list) => {
        onMerged(list, title.trim())
      })
      .catch((cause: unknown) => {
        setError(explainApiError(cause))
        setBusy(false)
        // MERGE was disabled for the request, which dropped the focus. An address somebody else
        // has is the refusal that can be fixed from here.
        address.current?.focus()
      })
  }

  const extra = (preview?.losesRole.length ?? 0) - NAMES

  return (
    <ConfirmDialog
      title={`Merge ${String(ids.length)} projects into one?`}
      confirmLabel={busy ? 'MERGING…' : 'MERGE'}
      tone="primary"
      focusTitle
      busy={busy || preview === null || title.trim() === '' || finishAddress(slug) === ''}
      onConfirm={merge}
      onDismiss={onDismiss}
    >
      {!preview && !error && (
        <div aria-busy="true" className="bg-base-300 h-48 animate-pulse" />
      )}

      {preview && (
        <>
          <p>
            {preview.keeps.term} stays as it is, with its roster, meeting times and pictures. The
            others become its history.
          </p>

          <ul aria-label="Semesters" className="border-rule divide-rule divide-y border-y text-[13px]">
            {preview.semesters.map((semester) => (
              <li
                key={termName(semester)}
                className="flex items-baseline justify-between gap-4 py-1.5"
              >
                <span className="text-base-content shrink-0">{termName(semester)}</span>
                <span className="truncate">{semester.title}</span>
              </li>
            ))}
          </ul>

          <div className="pt-2">
            <label htmlFor={`${id}-title`} className={labelClass}>
              NAME
            </label>
            <input
              id={`${id}-title`}
              className={fieldClass}
              value={title}
              maxLength={160}
              onChange={(event) => {
                setTitle(event.target.value)
              }}
            />
          </div>
          <div className="pt-1">
            <label htmlFor={`${id}-slug`} className={labelClass}>
              WEB ADDRESS
            </label>
            <div className="flex items-center gap-2">
              <span className="text-faint shrink-0 text-[13px]">/projects/</span>
              <input
                ref={address}
                id={`${id}-slug`}
                className={fieldClass}
                value={slug}
                maxLength={60}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => {
                  setSlug(typeAddress(event.target.value))
                }}
              />
            </div>
          </div>

          {preview.losesRole.length > 0 && (
            <p className="pt-1">
              <span className="text-base-content">
                {preview.losesRole.length === 1
                  ? '1 person'
                  : `${String(preview.losesRole.length)} people`}{' '}
                would lose a Discord role
              </span>{' '}
              unless they rejoin, for only being on an older semester:{' '}
              {preview.losesRole.slice(0, NAMES).join(', ')}
              {extra > 0 && ` and ${String(extra)} more`}.
            </p>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
    </ConfirmDialog>
  )
}
