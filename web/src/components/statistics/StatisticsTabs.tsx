import { useId } from 'react'
import { Link } from 'react-router'
import type { ApiStatistics, ApiStatsTerm, ApiSurveyBreakdown } from '../../lib/api/api'
import { longDate } from '../../lib/format/formats'
import { termLabel } from '../../lib/dues/dues'
import { count, dollars, hours, kept, orDash, share, termName, yearBefore } from '../../lib/statistics'
import { InfoTip } from '../shared/InfoTip'
import { LabWeek } from './LabWeek'
import { ProjectHealth } from './ProjectHealth'
import { type Figure, Figures, TermTable, sectionLabel } from './statsChrome'

type Props = { stats: ApiStatistics }

const link =
  'text-primary font-mono text-[11px] font-medium tracking-[0.12em] underline-offset-4 hover:underline focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2'

/**
 * The headline figures' title, and the "a year earlier" line under each. A null figure from a
 * year earlier is unknown, not zero, so it gets no line at all.
 */
function current(stats: ApiStatistics) {
  const last = stats.terms.length - 1
  const prior = yearBefore(last)
  return {
    last,
    title: `${termLabel(stats.terms[last]!).toUpperCase()} SO FAR`,
    before: <T, V>(rows: T[], pick: (row: T) => V | null, format: (value: V) => string) => {
      if (prior === null) return null
      const value = pick(rows[prior]!)
      return value === null ? null : `${termLabel(stats.terms[prior]!)}: ${format(value)}`
    },
  }
}

export function MembershipTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.members.terms
  const now = rows[last]!
  const active = stats.members.active
  const activeSince = active.since
    ? ` Signing in is counted since ${longDate(active.since)}.`
    : ' Signing in is counted from the next time somebody visits.'

  const figures: Figure[] = [
    { label: 'SIGNUPS', value: count(now.signups), before: before(rows, (r) => r.signups, count) },
    {
      label: 'DUES PAID OR GRANTED',
      value: orDash(now.members, count),
      before: before(rows, (r) => r.members, count),
    },
    { label: 'NEW', value: orDash(now.new, count) },
    { label: 'RETURNING', value: orDash(now.returning, count) },
    {
      label: 'ACTIVE',
      value: orDash(active.terms[last]!.active, count),
      before: before(active.terms, (r) => r.active, count),
    },
  ]

  return (
    <>
      <Figures
        title={title}
        figures={figures}
        note={`${count(stats.members.now.inGoodStanding)} in good standing today, of ${count(stats.members.now.accounts)} accounts.`}
      />
      <TermTable
        caption="BY SEMESTER"
        helpLabel="About membership by semester"
        help={`Dues paid and granted count payment records${stats.members.since ? `, kept since ${longDate(stats.members.since)}` : ''}. Members from before then, or on a free window, aren't in them; in good standing counts everyone paid up today. Summer isn't charged for.`}
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.signups === 0 && !r.members}
        columns={[
          { label: 'Signups', value: (r) => count(r.signups) },
          { label: 'Dues paid', value: (r) => orDash(r.paid, count) },
          { label: 'Granted', value: (r) => orDash(r.granted, count) },
          { label: 'New', value: (r) => orDash(r.new, count) },
          { label: 'Returning', value: (r) => orDash(r.returning, count) },
        ]}
      />
      <TermTable
        caption="ACTIVE MEMBERS"
        helpLabel="About active members"
        help={`Members with dues who signed in, sent a print, borrowed something or were on one of the semester's projects; idle did none of them. The semester signing in began counting in is a dash.${activeSince}`}
        terms={stats.terms}
        rows={active.terms}
        empty={(r) => !r.signedIn && !r.printed && !r.borrowed && !r.onProject}
        columns={[
          { label: 'Active', value: (r) => orDash(r.active, count) },
          { label: 'Signed in', value: (r) => orDash(r.signedIn, count) },
          { label: 'Printed', value: (r) => orDash(r.printed, count) },
          { label: 'Borrowed', value: (r) => orDash(r.borrowed, count) },
          { label: 'On a project', value: (r) => orDash(r.onProject, count) },
          { label: 'Idle', value: (r) => orDash(r.idle, count) },
        ]}
      />
      <TermTable
        caption="RETENTION"
        helpLabel="About retention"
        help="Of each semester's members, how many were members again the next semester (summer skipped) and a year on. A year's dues cover both semesters, so yearly payers always stay into the second. The latest figures keep rising until the semester running now ends."
        terms={stats.terms}
        rows={stats.members.retention}
        empty={(r) => r.members === null}
        columns={[
          { label: 'Members', value: (r) => orDash(r.members, count) },
          { label: 'Next semester', value: (r) => kept(r.keptNext, r.members) },
          { label: 'A year on', value: (r) => kept(r.keptYear, r.members) },
          { label: 'New', value: (r) => orDash(r.new, count) },
          { label: 'New, next semester', value: (r) => kept(r.newKeptNext, r.new) },
        ]}
      />
    </>
  )
}

export function LabTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.lab.terms
  const now = rows[last]!

  if (stats.lab.since === null) {
    return (
      <p className="border-rule bg-base-200 text-dim border p-5 text-[13px]">
        No lab hours yet. They're counted from the next time the lab opens.
      </p>
    )
  }

  const figures: Figure[] = [
    { label: 'HOURS OPEN', value: orDash(now.hours, hours), before: before(rows, (r) => r.hours, hours) },
    { label: 'DAYS OPEN', value: orDash(now.days, count), before: before(rows, (r) => r.days, count) },
    { label: 'OPENINGS', value: orDash(now.sessions, count) },
    { label: 'AVERAGE OPENING', value: orDash(now.averageHours, hours) },
  ]

  return (
    <>
      <Figures
        title={title}
        figures={figures}
        note={`${hours(stats.lab.allTimeHours)} since ${longDate(stats.lab.since)}.`}
      />
      <TermTable
        caption="BY SEMESTER"
        helpLabel="About lab hours by semester"
        help={`Counted since ${longDate(stats.lab.since)}. An opening that runs past midnight counts towards the day it started.`}
        terms={stats.terms}
        rows={rows}
        empty={(r) => !r.sessions && !r.hours}
        columns={[
          { label: 'Hours', value: (r) => orDash(r.hours, hours) },
          { label: 'Days', value: (r) => orDash(r.days, count) },
          { label: 'Openings', value: (r) => orDash(r.sessions, count) },
          { label: 'Average', value: (r) => orDash(r.averageHours, hours) },
          { label: 'Closed at curfew', value: (r) => orDash(r.closedByCurfew, count) },
        ]}
      />
      <LabWeek week={stats.lab.week} since={stats.lab.since} />
    </>
  )
}

export function MoneyTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.money.terms
  const now = rows[last]!
  const all = stats.money.allTime
  const money = (cents: number | null) => orDash(cents, dollars)

  const figures: Figure[] = [
    { label: 'TOTAL', value: money(now.total), before: before(rows, (r) => r.total, dollars) },
    { label: 'DUES', value: money(now.dues) },
    { label: 'PRINT CREDIT', value: money(now.printCredit) },
    { label: 'SPONSORSHIP', value: money(now.sponsorCash) },
    { label: 'IN KIND', value: money(now.sponsorInKind) },
  ]

  return (
    <>
      <Figures
        title={title}
        figures={figures}
        note={`All time: ${dollars(all.total)}${all.sponsorInKind > 0 ? `, plus ${dollars(all.sponsorInKind)} in kind` : ''}.`}
      />
      <TermTable
        caption="BY SEMESTER"
        helpLabel="About money by semester"
        help="Money in, less refunds. A dash is a semester from before that kind of money was recorded here. In-kind gifts are their estimated value and aren't in the total."
        terms={stats.terms}
        rows={rows}
        empty={(r) => !r.total && !r.sponsorInKind}
        columns={[
          { label: 'Dues', value: (r) => money(r.dues) },
          { label: 'Print credit', value: (r) => money(r.printCredit) },
          { label: 'Sponsorship', value: (r) => money(r.sponsorCash) },
          { label: 'Total', value: (r) => money(r.total) },
          { label: 'In kind', value: (r) => money(r.sponsorInKind) },
        ]}
      />

      <section aria-labelledby="stats-by-sponsor" className="mb-8 max-w-[40rem]">
        <h2 id="stats-by-sponsor" className={sectionLabel}>
          BY SPONSOR, ALL TIME
        </h2>
        {stats.money.sponsors.length === 0 ? (
          <p className="text-dim text-[13px]">No contributions recorded.</p>
        ) : (
          <div className="border-rule overflow-x-auto border">
            <table className="table-sm table w-full text-[13px]">
              <thead>
                <tr>
                  <th scope="col">Sponsor</th>
                  <th scope="col" className="text-right">Cash</th>
                  <th scope="col" className="text-right">In kind</th>
                </tr>
              </thead>
              <tbody>
                {stats.money.sponsors.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" className="font-medium wrap-break-word">{s.name}</th>
                    <td className="text-right tabular-nums">{dollars(s.cash)}</td>
                    <td className="text-right tabular-nums">{dollars(s.inKind)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3">
          <Link to="/dashboard/officer/sponsors/contributions" className={link}>
            RECORD A CONTRIBUTION →
          </Link>
        </p>
      </section>
    </>
  )
}

export function PrintingTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.printing.terms
  const now = rows[last]!
  const grams = (g: number) => `${count(g)} g`

  const rejectedShare = (r: (typeof rows)[number]) => share(r.rejected, r.done + r.rejected)

  const figures: Figure[] = [
    { label: 'PRINTS DONE', value: count(now.done), before: before(rows, (r) => r.done, count) },
    { label: 'FILAMENT', value: grams(now.grams), before: before(rows, (r) => r.grams, grams) },
    { label: 'MEMBERS PRINTING', value: count(now.members) },
    { label: 'TURNAROUND', value: orDash(now.medianTurnaroundHours, hours) },
    { label: 'REJECTED %', value: rejectedShare(now) },
    { label: 'NEWLY TRAINED', value: count(now.trained) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        helpLabel="About printing by semester"
        help="Requests count when submitted; done and rejected count when an officer settled them. Stopped is rejected after it was on a printer: failed or cancelled. Turnaround runs from submission to done. Print time is the slicer's estimate, so prints that weren't sliced here have none."
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.submitted === 0 && r.done === 0 && r.rejected === 0 && r.trained === 0}
        columns={[
          { label: 'Requests', value: (r) => count(r.submitted) },
          { label: 'Members', value: (r) => count(r.members) },
          { label: 'Done', value: (r) => count(r.done) },
          { label: 'Rejected', value: (r) => count(r.rejected) },
          { label: 'Stopped', value: (r) => count(r.stopped) },
          { label: 'Rejected %', value: rejectedShare },
          { label: 'Filament', value: (r) => grams(r.grams) },
          { label: 'Print time', value: (r) => orDash(r.printHours, hours) },
          { label: 'Turnaround', value: (r) => orDash(r.medianTurnaroundHours, hours) },
          { label: 'Trained', value: (r) => count(r.trained) },
        ]}
      />
      <RecentRejections rejections={stats.printing.recentRejections} />
    </>
  )
}

export function BorrowingTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.equipment.terms
  const now = rows[last]!
  const overdue = stats.equipment.overdueNow

  const figures: Figure[] = [
    { label: 'CHECKED OUT', value: count(now.checkedOut), before: before(rows, (r) => r.checkedOut, count) },
    { label: 'BORROWERS', value: count(now.borrowers) },
    { label: 'RETURNED', value: count(now.returned) },
    { label: 'RETURNED LATE', value: count(now.returnedLate) },
  ]

  return (
    <>
      <Figures
        title={title}
        figures={figures}
        note={overdue === 0 ? 'Nothing overdue today.' : `${count(overdue)} overdue today.`}
      />
      <TermTable
        caption="BY SEMESTER"
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.requested === 0 && r.checkedOut === 0 && r.returned === 0}
        columns={[
          { label: 'Requests', value: (r) => count(r.requested) },
          { label: 'Checked out', value: (r) => count(r.checkedOut) },
          { label: 'Borrowers', value: (r) => count(r.borrowers) },
          { label: 'Returned', value: (r) => count(r.returned) },
          { label: 'Late', value: (r) => count(r.returnedLate) },
        ]}
      />
      <section aria-labelledby="stats-most-borrowed" className="max-w-[40rem]">
        <h2 id="stats-most-borrowed" className={sectionLabel}>
          MOST BORROWED, ALL TIME
        </h2>
        {stats.equipment.mostBorrowed.length === 0 ? (
          <p className="text-dim text-[13px]">Nothing borrowed yet.</p>
        ) : (
          <ol className="border-rule divide-rule divide-y border text-[13px]">
            {stats.equipment.mostBorrowed.map((item) => (
              <li key={item.id} className="flex justify-between gap-4 px-4 py-2">
                <span className="wrap-break-word">{item.name}</span>
                <span className="text-dim tabular-nums whitespace-nowrap">
                  {count(item.loans)} {item.loans === 1 ? 'loan' : 'loans'}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  )
}

export function ActivityTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.activity.terms
  const now = rows[last]!

  const figures: Figure[] = [
    { label: 'PROJECTS', value: count(now.projects), before: before(rows, (r) => r.projects, count) },
    { label: 'PROJECT MEMBERS', value: count(now.projectSeats) },
    { label: 'CLUB EVENTS', value: count(now.clubEvents) },
    { label: 'CONTACT MESSAGES', value: count(now.contactMessages) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        helpLabel="About activity by semester"
        help="Project members counts each place on a project, so someone on two projects counts twice. Events are published ones, by start date. Regular project meetings aren't events and aren't counted."
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.projects === 0 && r.clubEvents === 0 && r.projectEvents === 0 && r.contactMessages === 0}
        columns={[
          { label: 'Projects', value: (r) => count(r.projects) },
          { label: 'Project members', value: (r) => count(r.projectSeats) },
          { label: 'Club events', value: (r) => count(r.clubEvents) },
          { label: 'Project events', value: (r) => count(r.projectEvents) },
          { label: 'Contact messages', value: (r) => count(r.contactMessages) },
        ]}
      />
      <ProjectHealth projects={stats.activity.projects} />
    </>
  )
}

/** The latest rejected prints and the officer's reason for each. */
function RecentRejections({ rejections }: { rejections: ApiStatistics['printing']['recentRejections'] }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="mb-8 max-w-[44rem]">
      <h2 id={id} className={sectionLabel}>
        LATEST REJECTIONS
      </h2>
      {rejections.length === 0 ? (
        <p className="text-dim text-[13px]">Nothing rejected yet.</p>
      ) : (
        <ul className="border-rule divide-rule divide-y border text-[13px]">
          {rejections.map((r) => (
            <li key={r.id} className="px-4 py-2.5">
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium wrap-anywhere">{r.fileName}</span>
                <span className="text-faint font-mono text-[10px] tracking-[0.12em]">
                  {r.stopped ? 'STOPPED' : 'REJECTED'} · {longDate(r.settledAt).toUpperCase()}
                  {r.project ? ` · ${r.project.toUpperCase()}` : ''}
                </span>
              </p>
              <p className={`mt-1 text-pretty ${r.note ? 'text-dim' : 'text-faint'}`}>
                {r.note ?? 'No reason given.'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Each choice question's answers among the members of the last few semesters, and among
 * everyone who has answered. The questions are the survey's own, so this says nothing about
 * what they ask.
 */
export function SurveyTab({ stats }: Props) {
  const { questions, terms } = stats.survey
  const last = stats.terms.length - 1
  const columns = terms.map((i) => ({ term: stats.terms[i]!, current: i === last }))

  return (
    <>
      <div className="mb-6 flex items-center gap-1.5">
        <Link to="/dashboard/officer/survey" className={link}>
          EVERY ANSWER →
        </Link>
        <InfoTip label="About the survey breakdown">
          Each semester&rsquo;s members, by what they answer today. Newest first.
        </InfoTip>
      </div>
      {questions.length === 0 ? (
        <p className="text-dim text-[13px]">No choice questions on the survey.</p>
      ) : (
        questions.map((question) => (
          <SurveyQuestion key={question.id} question={question} columns={columns} />
        ))
      )}
    </>
  )
}

function SurveyQuestion({
  question,
  columns,
}: {
  question: ApiSurveyBreakdown
  columns: { term: ApiStatsTerm; current: boolean }[]
}) {
  const id = useId()
  // Everyone, then newest first, so a phone shows the useful columns without scrolling.
  const shown = [
    { key: 'everyone', head: 'Everyone', column: question.everyone },
    ...columns
      .map(({ term, current }, i) => ({
        key: `${term.year}-${term.season}`,
        head: termName(term, current),
        column: question.terms[i]!,
      }))
      .reverse(),
  ]
  const pinned = 'bg-base-100 sticky left-0 z-[1]'

  return (
    <section aria-labelledby={id} className="mb-8 max-w-[52rem]">
      <h2 id={id} className="mb-3 flex items-center gap-1.5 text-[15px] leading-[1.4] font-semibold text-pretty">
        {question.prompt}
        {question.multi && (
          <InfoTip label="About this question's shares">
            Members could pick more than one, so a column can add up past 100%.
          </InfoTip>
        )}
      </h2>
      {question.everyone.answered === 0 ? (
        <p className="text-dim text-[13px]">Nobody has answered this yet.</p>
      ) : (
        <div className="border-rule overflow-x-auto border">
          <table className="table-sm table w-full text-[13px]">
            <thead>
              <tr>
                <th scope="col" className={pinned}>
                  Answer
                </th>
                {shown.map(({ key, head }) => (
                  <th key={key} scope="col" className="text-right whitespace-nowrap">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {question.options.map((option, n) => (
                <tr key={option.id}>
                  <th scope="row" className={`${pinned} max-w-[16rem] font-medium wrap-break-word`}>
                    {option.label}
                  </th>
                  {shown.map(({ key, column }) => (
                    <td key={key} className="text-right whitespace-nowrap tabular-nums">
                      {share(column.counts[n]!, column.answered)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="text-dim">
                <th scope="row" className={`${pinned} font-normal`}>
                  Answered
                </th>
                {shown.map(({ key, column }) => (
                  <td key={key} className="text-right tabular-nums">
                    {count(column.answered)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
