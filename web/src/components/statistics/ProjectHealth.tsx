import { useId } from 'react'
import { Link } from 'react-router'
import type { ApiProjectHealth } from '../../lib/api/api'
import { count, projectFlags } from '../../lib/statistics'
import { InfoTip } from '../shared/InfoTip'
import { sectionLabel } from './statsChrome'

/**
 * This semester's projects with what shows each is alive, the ones that need a look first. A
 * project's name opens its manage page. What's wrong sits under the name, in the column that
 * stays put, so a phone shows it without scrolling the table.
 */
export function ProjectHealth({ projects }: { projects: ApiProjectHealth[] }) {
  const id = useId()
  const rows = projects
    .map((project) => ({ project, flags: projectFlags(project) }))
    .sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0))
  const pinned = 'bg-base-100 sticky left-0 z-[1]'

  return (
    <section aria-labelledby={id} className="mb-8 max-w-[64rem]">
      <h2 id={id} className={sectionLabel}>
        THIS SEMESTER&rsquo;S PROJECTS
        <InfoTip label="About this semester's projects">
          From the start of the semester to today. Meetings are the ones its schedule held, cancelled
          ones left out. Members includes the leads.
        </InfoTip>
      </h2>
      {rows.length === 0 ? (
        <p className="text-dim text-[13px]">No projects this semester.</p>
      ) : (
        <div className="border-rule overflow-x-auto border">
          <table className="table-sm table w-full text-[13px]">
            <thead>
              <tr>
                <th scope="col" className={pinned}>
                  Project
                </th>
                <th scope="col" className="text-right">Leads</th>
                <th scope="col" className="text-right">Members</th>
                <th scope="col" className="text-right">Meetings</th>
                <th scope="col" className="text-right">Events</th>
                <th scope="col" className="text-right">Prints</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ project, flags }) => (
                <tr key={project.id}>
                  <th scope="row" className={`${pinned} max-w-[14rem] font-medium`}>
                    <Link
                      to={`/dashboard/projects/${project.slug}/manage`}
                      className="hover:text-primary focus-visible:outline-primary wrap-break-word underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {project.title}
                    </Link>
                    {flags.length > 0 && (
                      <span className="text-warning mt-0.5 block text-[11px] font-normal">
                        {flags.map((flag, i) => (
                          <span key={flag}>
                            {i > 0 && ' · '}
                            <span className="whitespace-nowrap">{flag}</span>
                          </span>
                        ))}
                      </span>
                    )}
                  </th>
                  <td className="text-right tabular-nums">{count(project.leads)}</td>
                  <td className="text-right tabular-nums">{count(project.members)}</td>
                  <td className="text-right tabular-nums">{count(project.meetings)}</td>
                  <td className="text-right tabular-nums">{count(project.events)}</td>
                  <td className="text-right tabular-nums">{count(project.prints)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
