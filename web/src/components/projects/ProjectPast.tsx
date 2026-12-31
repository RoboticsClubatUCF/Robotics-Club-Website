import { useState } from 'react'
import { Link } from 'react-router'
import type { ApiProjectDetail, ApiProjectPast } from '../../lib/api/api'
import { frameStyle } from '../../lib/media/imageFraming'
import { imageSrc } from '../../lib/media/storedFiles'
import { termName } from '../../lib/projects/semesters'
import { ProjectProse } from './ProjectProse'

/** Rosters longer than this start folded. */
const SHOWN = 12

/** A semester with nothing on it but its name. */
const isBare = (semester: ApiProjectPast) =>
  !semester.update && !semester.results && !semester.writeUp && semester.people.length === 0

/** `memberLabel`'s order, set for the middle of a line rather than the end of a row. */
function roleOf(person: ApiProjectPast['people'][number]): string | null {
  if (person.rank === 'PROJECT_LEAD') return 'project lead'
  if (person.rank === 'TEAM_LEAD') {
    return person.teamName ? `team lead, ${person.teamName}` : 'team lead'
  }
  return person.title
}

/**
 * `/ HISTORY`: every semester before this one, with what happened, how it did and who was on it.
 * The one it's on now is the page above, and joins the list once its lead has written something.
 */
export function ProjectPast({ project }: { project: ApiProjectDetail }) {
  const shown = project.history.filter((semester) => !semester.current || !isBare(semester))
  if (shown.length === 0) return null

  return (
    <section aria-labelledby="project-history" className="mt-12">
      <h2
        id="project-history"
        className="mb-4 font-mono text-[13px] font-bold tracking-[0.2em] text-faint"
      >
        / HISTORY
      </h2>
      <ul className="divide-y divide-rule border-y border-rule">
        {shown.map((semester) => (
          <Semester key={termName(semester)} semester={semester} slug={project.slug} />
        ))}
      </ul>
    </section>
  )
}

function Semester({ semester, slug }: { semester: ApiProjectPast; slug: string }) {
  const [all, setAll] = useState(false)
  const { people, cover } = semester
  const named = all ? people : people.slice(0, SHOWN)

  return (
    <li className="py-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-lg leading-snug font-semibold">{termName(semester)}</h3>
        {people.length > 0 && (
          <p className="font-mono text-[11px] font-medium text-faint">
            {people.length === 1 ? '1 person' : `${String(people.length)} people`}
          </p>
        )}
      </div>

      {isBare(semester) && !cover && (
        <p className="mt-2 text-sm text-faint">Nothing recorded for this semester.</p>
      )}

      {cover && (
        <div className="relative mt-4 aspect-[16/10] w-full max-w-[22rem] overflow-hidden border border-rule bg-hatch">
          <img
            src={imageSrc(cover.url)}
            alt=""
            loading="lazy"
            decoding="async"
            style={frameStyle(cover)}
            className="absolute inset-0 h-full w-full"
          />
        </div>
      )}

      {semester.results && (
        <p className="mt-3 text-sm leading-[1.7] text-pretty whitespace-pre-line">
          {semester.results}
        </p>
      )}
      {semester.update && (
        <p className="mt-3 text-sm leading-[1.7] text-pretty whitespace-pre-line text-dim">
          {semester.update}
        </p>
      )}
      <ProjectProse
        description={semester.writeUp}
        className="mt-3 text-sm leading-[1.7] text-pretty text-dim"
      />

      {people.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {named.map((person, index) => {
            const role = roleOf(person)
            return (
              // No ids on the public roster, and two people can share a name.
              <li key={`${person.name}-${String(index)}`} className="wrap-anywhere">
                {person.name}
                {role && <span className="text-faint"> ({role})</span>}
              </li>
            )
          })}
        </ul>
      )}
      {people.length > SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          aria-label={`${all ? 'Show fewer people' : `Show all ${String(people.length)} people`} on ${termName(semester)}`}
          onClick={() => {
            setAll(!all)
          }}
          className="mt-1 min-h-11 cursor-pointer font-mono text-[10px] font-medium tracking-[0.14em] text-faint transition-colors duration-200 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary wide:min-h-0"
        >
          {all ? 'SHOW FEWER' : `SHOW ALL ${String(people.length)}`}
        </button>
      )}

      {(semester.links.length > 0 || semester.documents.length > 0) && (
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          {semester.documents.map((document) => (
            <li key={document.id}>
              <Link
                to={`/projects/${slug}/docs?doc=${document.id}`}
                className="text-primary underline-offset-2 hover:underline"
              >
                {document.title}
              </Link>
            </li>
          ))}
          {semester.links.map((link) => (
            <li key={link.id}>
              <a
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline-offset-2 hover:underline"
              >
                {link.label} <span aria-hidden>↗</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
