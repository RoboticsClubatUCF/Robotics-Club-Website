import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { MemberSearch } from '../shared/MemberSearch'
import { fieldClass, labelClass } from '../shared/formChrome'
import { deleteJson, patchJson, postForm, postJson } from '../../lib/api/api'
import type { ApiPastOfficerList, ApiPastOfficerRow } from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import { ACCEPTED_IMAGE_TYPES, downscaleImage } from '../../lib/media/downscaleImage'
import { imageSrc } from '../../lib/media/storedFiles'

type Account = {
  id: string
  fullName: string
  email: string | null
  discordUsername: string | null
}

/** SAVE, CANCEL and DELETE share a height, 44px for a thumb. */
const formButton = 'btn h-11 min-h-11 px-6 text-[13px] font-semibold'

const smallButton =
  'border-rule text-faint hover:text-primary hover:border-primary min-h-11 cursor-pointer border px-4 font-mono text-[10px] font-medium tracking-[0.14em] transition-colors duration-200 disabled:cursor-default disabled:opacity-50 wide:min-h-9 focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2'

/** What a write did, so the page can say so and put focus somewhere sensible. */
export type FormOutcome = 'added' | 'saved' | 'deleted' | 'photo'

/**
 * Adding or editing one person on the past officers list. `row` null is a new person; the
 * page reopens the form on the saved row so a photo can go on, since the upload is filed
 * against the row.
 */
export function PastOfficerForm({
  row,
  defaultTerm,
  terms,
  positions,
  onSaved,
  onCancel,
}: {
  row: ApiPastOfficerRow | null
  /** Where a new person goes unless changed: the term the officer pressed ADD under. */
  defaultTerm: string
  terms: string[]
  positions: string[]
  onSaved: (list: ApiPastOfficerList, outcome: FormOutcome) => void
  onCancel: () => void
}) {
  const id = useId()
  const [term, setTerm] = useState(row?.term ?? defaultTerm)
  const [position, setPosition] = useState(row?.position ?? '')
  const [fullName, setFullName] = useState(row?.fullName ?? '')
  const [account, setAccount] = useState<Account | null>(
    row?.user ? { ...row.user, email: null, discordUsername: null } : null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [uploading, setUploading] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const firstField = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoButton = useRef<HTMLButtonElement>(null)

  // Opened by a press somewhere else on the page, often above or below it on a phone.
  useEffect(() => {
    firstField.current?.focus({ preventScroll: true })
    formRef.current?.scrollIntoView?.({ block: 'start' })
  }, [])

  const run = (request: Promise<ApiPastOfficerList>, outcome: FormOutcome) => {
    setBusy(true)
    setError('')
    request
      .then((list) => {
        onSaved(list, outcome)
      })
      .catch((cause: unknown) => {
        setError(explainApiError(cause))
      })
      .finally(() => {
        setBusy(false)
        setUploading(false)
      })
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    const body = { term, position, fullName, userId: account?.id ?? null }
    run(
      row === null
        ? postJson<ApiPastOfficerList>('/officer/past-officers', body)
        : patchJson<ApiPastOfficerList>(`/officer/past-officers/${row.id}`, body),
      row === null ? 'added' : 'saved',
    )
  }

  const upload = (file: File) => {
    if (row === null) return
    setUploading(true)
    run(
      downscaleImage(file).then(({ file: small }) => {
        const form = new FormData()
        form.append('file', small)
        return postForm<ApiPastOfficerList>(
          `/officer/past-officers/${row.id}/photo`,
          form,
        )
      }),
      'photo',
    )
  }

  return (
    <form
      ref={formRef}
      onSubmit={save}
      onKeyDown={(event) => {
        // The delete dialog handles its own Escape.
        if (event.key === 'Escape' && !confirmingDelete && !busy) {
          event.preventDefault()
          onCancel()
        }
      }}
      className="mb-4 grid scroll-mt-24 grid-cols-1 gap-4 border border-rule bg-base-200 p-5 wide:grid-cols-2"
      aria-label={row === null ? 'Add a past officer' : `Edit ${row.fullName}`}
    >
      <div>
        <label htmlFor={`${id}-term`} className={labelClass}>
          TERM
        </label>
        <input
          ref={firstField}
          id={`${id}-term`}
          className={fieldClass}
          list={`${id}-terms`}
          value={term}
          required
          maxLength={60}
          placeholder="2024–2025"
          onChange={(event) => {
            setTerm(event.target.value)
          }}
        />
        <datalist id={`${id}-terms`}>
          {terms.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      </div>

      <div>
        <label htmlFor={`${id}-position`} className={labelClass}>
          POSITION
        </label>
        <input
          id={`${id}-position`}
          className={fieldClass}
          list={`${id}-positions`}
          value={position}
          required
          maxLength={80}
          onChange={(event) => {
            setPosition(event.target.value)
          }}
        />
        <datalist id={`${id}-positions`}>
          {positions.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      </div>

      <div>
        <label htmlFor={`${id}-name`} className={labelClass}>
          NAME
        </label>
        <input
          id={`${id}-name`}
          className={fieldClass}
          value={fullName}
          required
          maxLength={120}
          onChange={(event) => {
            setFullName(event.target.value)
          }}
        />
      </div>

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

      {row !== null && (
        <div className="wide:col-span-2">
          <span className={labelClass}>PHOTO</span>
          <div className="flex flex-wrap items-center gap-3">
            {row.photoUrl !== null && (
              <img
                src={imageSrc(row.photoUrl)}
                alt=""
                className="size-16 border border-rule object-cover object-top"
              />
            )}
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED_IMAGE_TYPES}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                // Cleared first, so choosing the same file again still fires.
                event.target.value = ''
                if (file) upload(file)
              }}
            />
            <button
              ref={photoButton}
              type="button"
              className={smallButton}
              disabled={busy}
              aria-label={`${row.photoUrl === null ? 'Upload' : 'Replace'} the photo of ${row.fullName}`}
              onClick={() => fileInput.current?.click()}
            >
              {uploading ? 'UPLOADING…' : row.photoUrl === null ? 'UPLOAD' : 'REPLACE'}
            </button>
            {row.photoUrl !== null && (
              <button
                type="button"
                className={smallButton}
                disabled={busy}
                onClick={() => {
                  run(
                    deleteJson<ApiPastOfficerList>(
                      `/officer/past-officers/${row.id}/photo`,
                    ),
                    'photo',
                  )
                  // REMOVE goes away with the photo; UPLOAD takes its place.
                  photoButton.current?.focus()
                }}
              >
                REMOVE
              </button>
            )}
            {row.user?.photoUrl && (
              <span className="text-xs text-faint">
                The linked account&rsquo;s photo is shown instead.
              </span>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-error wide:col-span-2">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3 wide:col-span-2">
        <button type="submit" className={`${formButton} btn-primary`} disabled={busy}>
          {busy && !uploading ? 'SAVING…' : row === null ? 'ADD' : 'SAVE'}
        </button>
        <button
          type="button"
          className={`${formButton} border-base-content/28 btn-outline text-base-content hover:border-base-content hover:bg-base-content/6`}
          onClick={onCancel}
          disabled={busy}
        >
          CANCEL
        </button>
        {row !== null && (
          <button
            type="button"
            className={`${formButton} ml-auto btn-outline btn-error`}
            disabled={busy}
            onClick={() => {
              setConfirmingDelete(true)
            }}
          >
            DELETE
          </button>
        )}
      </div>

      {confirmingDelete && row !== null && (
        <ConfirmDialog
          title={`Remove ${row.fullName}?`}
          confirmLabel="REMOVE"
          busy={busy}
          onDismiss={() => {
            setConfirmingDelete(false)
          }}
          onConfirm={() => {
            setConfirmingDelete(false)
            run(
              deleteJson<ApiPastOfficerList>(`/officer/past-officers/${row.id}`),
              'deleted',
            )
          }}
        >
          <p>They come off the past officers list.</p>
        </ConfirmDialog>
      )}
    </form>
  )
}
