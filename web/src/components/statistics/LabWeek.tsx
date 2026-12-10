import { useId, useState } from 'react'
import type { ApiStatistics } from '../../lib/api/api'
import { longDate } from '../../lib/format/formats'
import { WEEKDAYS, busiest, hourLabel, openHours, openShare, share, shade } from '../../lib/statistics'
import { FilterChips } from '../shared/FilterChips'
import { InfoTip } from '../shared/InfoTip'
import { sectionLabel } from './statsChrome'

type Range = 'current' | 'last' | 'allTime'

const RANGES = [
  { value: 'current', label: 'THIS SEMESTER' },
  { value: 'last', label: 'LAST SEMESTER' },
  { value: 'allTime', label: 'ALL TIME' },
] as const

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

// One gold, stronger for more often. Text never sits on it; the number is in the cell's title
// and its screen-reader text.
const SHADES = ['bg-base-200', 'bg-primary/30', 'bg-primary/50', 'bg-primary/75', 'bg-primary']

/**
 * When the lab is open: each hour of the campus week, shaded by how many of the range's weeks the
 * lab was open in it. Hours nobody opened at either end of the day are left off.
 */
export function LabWeek({ week, since }: { week: ApiStatistics['lab']['week']; since: string }) {
  const id = useId()
  const ranges = RANGES.filter((r) => week[r.value] !== null)
  const [picked, setPicked] = useState<Range>(week.current ? 'current' : 'allTime')
  const range = week[picked] ?? week.allTime
  if (!range) return null

  const rows = openHours(range)
  const top = busiest(range)
  const said = (day: number, hour: number) =>
    `${DAY_NAMES[day]!} ${hourLabel(hour)}: open ${share(openShare(range, day, hour), 1)} of weeks`

  return (
    <section aria-labelledby={id} className="mb-8 max-w-[34rem]">
      <h2 id={id} className={sectionLabel}>
        WHEN IT&rsquo;S OPEN
        <InfoTip label="About when the lab is open">
          How many of the range&rsquo;s weeks the lab was open in each hour, campus time. Counted since{' '}
          {longDate(since)}.
        </InfoTip>
      </h2>
      {ranges.length > 1 && (
        <div className="mb-4">
          <FilterChips<Range> options={ranges} value={picked} onChange={setPicked} />
        </div>
      )}

      {rows.length === 0 ? (
        <p className="text-dim text-[13px]">The lab wasn&rsquo;t open in this range.</p>
      ) : (
        <>
          <table className="w-full table-fixed border-separate border-spacing-[2px] text-[11px]">
            <caption className="sr-only">
              How often the lab was open in each hour of the week, campus time
            </caption>
            <thead>
              <tr>
                <th scope="col" className="w-12">
                  <span className="sr-only">Hour</span>
                </th>
                {WEEKDAYS.map((day, i) => (
                  <th
                    key={day}
                    scope="col"
                    abbr={DAY_NAMES[i]}
                    className="text-faint pb-1 text-center font-mono text-[10px] font-medium tracking-[0.12em]"
                  >
                    {day.toUpperCase()}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((hour) => (
                <tr key={hour}>
                  <th
                    scope="row"
                    className="text-faint pr-2 text-right font-mono text-[10px] font-medium whitespace-nowrap"
                  >
                    {hourLabel(hour)}
                  </th>
                  {WEEKDAYS.map((day, d) => {
                    const fraction = openShare(range, d, hour)
                    return (
                      <td key={day} className="p-0">
                        <div
                          title={said(d, hour)}
                          className={`h-5 rounded-[2px] ${SHADES[shade(fraction)]!}`}
                        >
                          <span className="sr-only">{said(d, hour)}</span>
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          <div aria-hidden="true" className="text-faint mt-3 flex items-center gap-1.5 font-mono text-[10px] tracking-[0.12em]">
            <span className="mr-1">LESS</span>
            {SHADES.map((tone) => (
              <span key={tone} className={`border-rule h-3 w-4 rounded-[2px] border ${tone}`} />
            ))}
            <span className="ml-1">MORE OFTEN</span>
          </div>

          <p className="text-dim mt-3 text-[13px] leading-[1.6]">
            Most often open:{' '}
            {top
              .map((cell) => `${WEEKDAYS[cell.day]!} ${hourLabel(cell.hour)} (${share(cell.share, 1)})`)
              .join(', ')}
            .
          </p>
        </>
      )}
    </section>
  )
}
