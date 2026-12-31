import { useRef, useState } from 'react'
import { deleteJson, postJson } from '../../lib/api/api'
import type { ApiRejoin } from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { longDate } from '../../lib/format/formats'
import { useSectionStatus } from '../../lib/useSectionStatus'
import { FormPanel } from '../shared/formChrome'
import { Status } from '../shared/Status'
import { loudButton, quietButton } from './queueChrome'

/**
 * Whether somebody is back on the projects a new semester took them off.
 *
 * Nothing at all for whoever has no answer to give, and nothing if it can't be read: it's a
 * question, and the project's own page has a JOIN button either way.
 */
export function RejoinPanel({ reloadProjects }: { reloadProjects: () => Promise<void> }) {
  const loaded = useApi<ApiRejoin[]>('/me/rejoins')
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  const saidRef = useRef<HTMLParagraphElement>(null)
  const { message, busy, run } = useSectionStatus()

  const asking =
    loaded.status === 'ready'
      ? loaded.data.filter(({ project }) => !answered.has(project.id))
      : []
  if (asking.length === 0 && !said) return null

  const answer = (rejoin: ApiRejoin, back: boolean) => {
    if (busy) return
    const { id, title } = rejoin.project
    void run(async () => {
      if (back) await postJson(`/projects/${id}/join`, {})
      else await deleteJson(`/projects/${id}/rejoin`)
      setAnswered((now) => new Set(now).add(id))
      setSaid(back ? `You're back on ${title}.` : `You're off ${title} this semester.`)
      // The row goes with its buttons.
      saidRef.current?.focus()
      if (back) await reloadProjects()
    })
  }

  return (
    <div className="mb-5">
      <FormPanel tone="accent">
        <h2 className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
          NEW SEMESTER
        </h2>

        <p
          ref={saidRef}
          role="status"
          tabIndex={-1}
          className={said ? `text-sm outline-none ${asking.length > 0 ? 'mb-4' : ''}` : 'sr-only'}
        >
          {said}
        </p>

        {asking.length > 0 && (
          <ul className="space-y-5">
            {asking.map((rejoin) => (
              <li key={rejoin.project.id}>
                <p className="text-sm font-semibold">Still on {rejoin.project.title}?</p>
                <p className="text-dim mt-0.5 text-[13px] leading-[1.5] text-pretty">
                  {rejoin.keepsRole
                    ? `Rejoin by ${longDate(rejoin.until)} to keep its Discord role.`
                    : `Rejoin by ${longDate(rejoin.until)} to keep your place.`}
                </p>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    aria-disabled={busy}
                    aria-label={`Rejoin ${rejoin.project.title}`}
                    className={loudButton}
                    onClick={() => {
                      answer(rejoin, true)
                    }}
                  >
                    REJOIN
                  </button>
                  <button
                    type="button"
                    aria-disabled={busy}
                    aria-label={`Not on ${rejoin.project.title} this semester`}
                    className={quietButton}
                    onClick={() => {
                      answer(rejoin, false)
                    }}
                  >
                    NOT THIS SEMESTER
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <Status message={message} />
      </FormPanel>
    </div>
  )
}
