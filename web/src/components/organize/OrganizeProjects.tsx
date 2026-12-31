import { useEffect, useRef, useState } from 'react'
import { useApi } from '../../lib/api/useApi'
import type { ApiOrganizedProject, ApiOrganizer } from '../../lib/api/api'
import { spanOf } from '../../lib/projects/semesters'
import { quietButton } from '../dashboard/queueChrome'
import { FilterChips } from '../shared/FilterChips'
import { FormPanel } from '../shared/formChrome'
import { MergeDialog } from './MergeDialog'
import { OrganizeRow } from './OrganizeRow'

type Filter = 'all' | 'undecided' | 'running' | 'archived' | 'hidden'

const MATCHES: Record<Filter, (project: ApiOrganizedProject) => boolean> = {
  all: () => true,
  undecided: (project) => project.archived === null,
  running: (project) => project.archived === false,
  archived: (project) => project.archived === true,
  hidden: (project) => project.hidden,
}

const LABEL: Record<Filter, string> = {
  all: 'ALL',
  undecided: 'NEEDS A DECISION',
  running: 'IN PROGRESS',
  archived: 'ARCHIVED',
  hidden: 'HIDDEN',
}

const FILTERS = Object.keys(LABEL) as Filter[]

const panelLabel = 'text-faint font-mono text-[10px] font-medium tracking-[0.16em]'

/**
 * Sorting the club's projects: which rows are one build, which are over, which are off the site.
 *
 * It reads its own list rather than the public `/projects`, because a hidden project has to stay
 * here for somebody to bring back.
 */
export function OrganizeProjects() {
  const loaded = useApi<ApiOrganizer>('/officer/organize')
  // Every write answers with the whole list, so the newest answer is the page.
  const [written, setWritten] = useState<ApiOrganizer | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  // Rows stay until another filter is pressed. Deciding one under NEEDS A DECISION would
  // otherwise take it, and the focus on it, off the page before a mistake could be undone.
  const [inView, setInView] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [merging, setMerging] = useState<string[] | null>(null)
  // An object, so merging the same project twice is two things to say.
  const [done, setDone] = useState<{ title: string } | null>(null)
  const doneRef = useRef<HTMLParagraphElement>(null)
  const listRef = useRef<HTMLElement>(null)
  // How many merges each project has been through, to start its open history over.
  const [merges, setMerges] = useState<Record<string, number>>({})

  // The button that opened the dialog has usually gone with the rows it merged.
  useEffect(() => {
    if (done) doneRef.current?.focus()
  }, [done])

  const write = (next: ApiOrganizer) => {
    setWritten(next)
    setDone(null)
  }

  const list = written ?? (loaded.status === 'ready' ? loaded.data : null)

  if (!list) {
    return loaded.status === 'error' ? (
      <p className="text-dim text-sm leading-[1.7]">
        We couldn&rsquo;t load the projects just now. Try again in a moment.
      </p>
    ) : (
      <div aria-busy="true" className="max-w-[64rem] space-y-6">
        <div className="bg-base-300 h-40 animate-pulse" />
        <div className="bg-base-300 h-96 animate-pulse" />
      </div>
    )
  }

  const byId = new Map(list.projects.map((project) => [project.id, project]))
  const suggested = list.suggestions.map((ids) => ids.flatMap((id) => byId.get(id) ?? []))
  const shown = list.projects.filter(
    (project) => MATCHES[filter](project) || inView.has(project.id),
  )
  // A row merged from a suggestion can still be ticked here.
  const ticked = [...selected].filter((id) => byId.has(id))

  return (
    <div className="max-w-[64rem] space-y-6">
      <p className="text-dim text-sm leading-[1.7] text-pretty">
        The public site doesn&rsquo;t use this page yet. What you set here takes effect when the
        new project pages go live.
      </p>

      {done && (
        <p ref={doneRef} role="status" tabIndex={-1} className="text-primary text-sm outline-none">
          {done.title} is one project now.
        </p>
      )}

      {suggested.length > 0 && (
        <FormPanel>
          <h2 className={`${panelLabel} mb-2`}>SUGGESTED MERGES</h2>
          <ul className="divide-rule divide-y">
            {suggested.map((group) => (
              <li
                key={group.map((project) => project.id).join()}
                className="flex items-center justify-between gap-4 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{group[0]?.title}</p>
                  <p className="text-faint text-[12px]">
                    {spanOf(group.flatMap((project) => project.semesters))}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Review merging ${group[0]?.title ?? ''}`}
                  className={`${quietButton} shrink-0`}
                  onClick={() => {
                    setMerging(group.map((project) => project.id))
                  }}
                >
                  REVIEW
                </button>
              </li>
            ))}
          </ul>
        </FormPanel>
      )}

      <section ref={listRef} tabIndex={-1} aria-label="Every project" className="outline-none">
        <div className="mb-3">
          <FilterChips
            options={FILTERS.map((value) => ({
              value,
              label: `${LABEL[value]} (${String(list.projects.filter(MATCHES[value]).length)})`,
            }))}
            value={filter}
            onChange={(next) => {
              setFilter(next)
              setInView(
                new Set(list.projects.filter(MATCHES[next]).map((project) => project.id)),
              )
            }}
          />
        </div>

        {shown.length === 0 ? (
          <p className="text-dim border-rule border-t py-5 text-sm">
            {list.projects.length === 0 ? 'There are no projects yet.' : 'No projects here.'}
          </p>
        ) : (
          <ul className="border-rule divide-rule divide-y border-y">
            {shown.map((project) => (
              <OrganizeRow
                key={project.id}
                project={project}
                selected={selected.has(project.id)}
                onSelect={(on) => {
                  setSelected((now) => {
                    const next = new Set(now)
                    if (on) next.add(project.id)
                    else next.delete(project.id)
                    return next
                  })
                }}
                historyKey={merges[project.id] ?? 0}
                onList={write}
                onSemesters={(semesters) => {
                  write({
                    ...list,
                    projects: list.projects.map((other) =>
                      other.id === project.id ? { ...other, semesters } : other,
                    ),
                  })
                }}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Over the cookie notice (z-20) on the same edge, under the nav's phone menu (z-30). */}
      {ticked.length > 0 && (
        <div className="border-primary/35 bg-base-200 sticky bottom-4 z-25 flex flex-wrap items-center justify-between gap-3 border px-4 py-3">
          <p className="text-[13px]">
            {ticked.length === 1 ? 'Tick another to merge.' : `${String(ticked.length)} selected`}
          </p>
          <div className="flex gap-2.5">
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                // The bar goes with the ticks, and this button with it.
                listRef.current?.focus({ preventScroll: true })
                setSelected(new Set())
              }}
            >
              CLEAR
            </button>
            <button
              type="button"
              disabled={ticked.length < 2}
              className={quietButton}
              onClick={() => {
                setMerging(ticked)
              }}
            >
              MERGE
            </button>
          </div>
        </div>
      )}

      {merging && (
        <MergeDialog
          ids={merging}
          onDismiss={() => {
            setMerging(null)
          }}
          onMerged={(next, title) => {
            setWritten(next)
            setSelected(new Set())
            setMerging(null)
            setDone({ title })
            // The one that's still listed is the one the others went into.
            const kept = next.projects.find((project) => merging.includes(project.id))
            if (kept) setMerges((now) => ({ ...now, [kept.id]: (now[kept.id] ?? 0) + 1 }))
          }}
        />
      )}
    </div>
  )
}
