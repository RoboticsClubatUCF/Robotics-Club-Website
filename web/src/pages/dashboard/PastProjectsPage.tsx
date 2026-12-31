import { Link } from 'react-router'
import {
  FormEyebrow,
  FormHeading,
  FormPanel,
  measureClass,
} from '../../components/shared/formChrome'
import type { ApiPastSeat } from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { termName } from '../../lib/projects/semesters'

/**
 * Every semester somebody was on a project, before the one they're on now.
 *
 * By semester rather than by project: somebody three years on one build did three different
 * things on it, and this is the page that says which.
 */
export function PastProjectsPage() {
  const history = useApi<ApiPastSeat[]>('/me/history')

  return (
    <>
      <FormEyebrow>/ MY PROJECTS · PAST</FormEyebrow>
      <FormHeading>What you&rsquo;ve worked on.</FormHeading>

      {/* The states that are one panel rather than a grid of them get a measure, like every
          other page in the section that is a sentence. */}
      {history.status === 'loading' && (
        <div className={measureClass}>
          <FormPanel>
            <div aria-busy="true" className="space-y-2.5">
              <div className="bg-base-300 h-4 w-2/3 animate-pulse rounded-[2px]" />
              <div className="bg-base-300 h-3 w-1/2 animate-pulse rounded-[2px]" />
            </div>
          </FormPanel>
        </div>
      )}

      {history.status === 'error' && (
        <div className={measureClass}>
          <FormPanel>
            <p className="text-dim text-sm leading-[1.7] text-pretty">
              We couldn&rsquo;t load your projects just now. Try again in a moment.
            </p>
          </FormPanel>
        </div>
      )}

      {history.status === 'ready' && <Terms seats={history.data} />}
    </>
  )
}

function Terms({ seats }: { seats: ApiPastSeat[] }) {
  if (seats.length === 0) {
    return (
      <div className={measureClass}>
        <FormPanel>
          <p className="text-dim text-sm leading-[1.7] text-pretty">
            Nothing here yet. A project lands here once its semester is over.
          </p>
        </FormPanel>
      </div>
    )
  }

  // The server sends them newest first, so the terms come out in order.
  const terms = new Map<string, ApiPastSeat[]>()
  for (const seat of seats) {
    const term = termName(seat)
    terms.set(term, [...(terms.get(term) ?? []), seat])
  }

  // A term to a cell rather than a term to a row. These are years of history and each panel is
  // short — usually one project — so stacked they were a column of near-empty boxes down the left
  // of the screen. `items-start` because a term with one project in it has no business being as
  // tall as the term beside it with four.
  return (
    <div className="grid-fluid items-start gap-5 [--col-min:22rem]">
      {[...terms].map(([term, projects]) => (
        <FormPanel key={term}>
          <h2 className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
            {term.toUpperCase()}
          </h2>

          <ul className="space-y-4">
            {projects.map(({ project, rank, title, teamName }) => {
              const standing = [
                rank === 'PROJECT_LEAD'
                  ? 'Project lead'
                  : rank === 'TEAM_LEAD'
                    ? 'Team lead'
                    : null,
                title,
                teamName,
              ]
                .filter(Boolean)
                .join(' · ')

              return (
                <li key={project.slug}>
                  <Link
                    to={`/projects/${project.slug}`}
                    className="hover:text-primary text-sm font-semibold transition-colors duration-200"
                  >
                    {project.title}
                  </Link>
                  {standing && (
                    <p className="text-faint mt-0.5 font-mono text-[10px] font-medium tracking-[0.14em] uppercase">
                      {standing}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </FormPanel>
      ))}
    </div>
  )
}
