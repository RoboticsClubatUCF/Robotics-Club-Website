import { Link } from 'react-router'
import type { ApiStatistics } from '../../lib/api/api'
import { longDate } from '../../lib/format/formats'
import { termLabel } from '../../lib/dues/dues'
import { count, dollars, hours, orDash, yearBefore } from '../../lib/statistics'
import { type Figure, Figures, TermTable, sectionLabel } from './statsChrome'

type Props = { stats: ApiStatistics }

const link =
  'text-primary font-mono text-[11px] font-medium tracking-[0.12em] underline-offset-4 hover:underline'

/** The headline figures' title and the comparison line under each. */
function current(stats: ApiStatistics) {
  const last = stats.terms.length - 1
  const prior = yearBefore(last)
  return {
    last,
    title: `${termLabel(stats.terms[last]!).toUpperCase()} SO FAR`,
    before: <T,>(rows: T[], format: (row: T) => string | null) =>
      prior === null ? null : `${termLabel(stats.terms[prior]!)}: ${format(rows[prior]!) ?? '—'}`,
  }
}

export function MembershipTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.members.terms
  const now = rows[last]!

  const figures: Figure[] = [
    { label: 'IN GOOD STANDING', value: count(stats.members.now.inGoodStanding) },
    { label: 'SIGNUPS', value: count(now.signups), before: before(rows, (r) => count(r.signups)) },
    {
      label: 'DUES PAID OR GRANTED',
      value: orDash(now.members, count),
      before: before(rows, (r) => orDash(r.members, count)),
    },
    { label: 'NEW', value: orDash(now.new, count) },
    { label: 'RETURNING', value: orDash(now.returning, count) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        help="Dues counts members with a payment or grant covering the semester. Members from before online dues, or on a free window, aren't in it; IN GOOD STANDING counts everyone paid up today. Summer isn't charged for."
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
      <p className="text-faint text-[12px]">{count(stats.members.now.accounts)} accounts in all.</p>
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
    { label: 'HOURS OPEN', value: hours(now.hours), before: before(rows, (r) => hours(r.hours)) },
    { label: 'DAYS OPEN', value: count(now.days), before: before(rows, (r) => count(r.days)) },
    { label: 'OPENINGS', value: count(now.sessions) },
    { label: 'AVERAGE OPENING', value: orDash(now.averageHours, hours) },
    { label: 'ALL TIME', value: hours(stats.lab.allTimeHours) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        help={`Counted since ${longDate(stats.lab.since)}. An opening that runs past midnight counts towards the day it started.`}
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.sessions === 0 && r.hours === 0}
        columns={[
          { label: 'Hours', value: (r) => hours(r.hours) },
          { label: 'Days', value: (r) => count(r.days) },
          { label: 'Openings', value: (r) => count(r.sessions) },
          { label: 'Average', value: (r) => orDash(r.averageHours, hours) },
          { label: 'Closed at curfew', value: (r) => count(r.closedByCurfew) },
        ]}
      />
    </>
  )
}

export function MoneyTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.money.terms
  const now = rows[last]!
  const all = stats.money.allTime

  const figures: Figure[] = [
    { label: 'TOTAL', value: dollars(now.total), before: before(rows, (r) => dollars(r.total)) },
    { label: 'DUES', value: dollars(now.dues) },
    { label: 'PRINT CREDIT', value: dollars(now.printCredit) },
    { label: 'SPONSORSHIP', value: dollars(now.sponsorCash) },
    { label: 'IN KIND', value: dollars(now.sponsorInKind) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        help="Money in, less refunds. In-kind gifts are their estimated value and aren't in the total."
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.total === 0 && r.sponsorInKind === 0}
        columns={[
          { label: 'Dues', value: (r) => dollars(r.dues) },
          { label: 'Print credit', value: (r) => dollars(r.printCredit) },
          { label: 'Sponsorship', value: (r) => dollars(r.sponsorCash) },
          { label: 'Total', value: (r) => dollars(r.total) },
          { label: 'In kind', value: (r) => dollars(r.sponsorInKind) },
        ]}
      />

      <section aria-label="By sponsor" className="mb-8 max-w-[40rem]">
        <h2 className={sectionLabel}>BY SPONSOR, ALL TIME</h2>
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
                  <tr key={s.name}>
                    <th scope="row" className="font-medium wrap-anywhere">{s.name}</th>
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

      <p className="text-faint text-[12px] tabular-nums">
        All time: {dollars(all.total)}, plus {dollars(all.sponsorInKind)} in kind.
      </p>
    </>
  )
}

export function PrintingTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.printing.terms
  const now = rows[last]!

  const figures: Figure[] = [
    { label: 'PRINTS DONE', value: count(now.done), before: before(rows, (r) => count(r.done)) },
    { label: 'FILAMENT', value: `${count(now.grams)} g`, before: before(rows, (r) => `${count(r.grams)} g`) },
    { label: 'MEMBERS PRINTING', value: count(now.members) },
    { label: 'MEDIAN TURNAROUND', value: orDash(now.medianTurnaroundHours, hours) },
    { label: 'NEWLY TRAINED', value: count(now.trained) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
        help="Requests count when submitted; done and rejected count when an officer settled them. Turnaround runs from submission to done. Print time is the slicer's estimate."
        terms={stats.terms}
        rows={rows}
        empty={(r) => r.submitted === 0 && r.done === 0 && r.rejected === 0 && r.trained === 0}
        columns={[
          { label: 'Requests', value: (r) => count(r.submitted) },
          { label: 'Members', value: (r) => count(r.members) },
          { label: 'Done', value: (r) => count(r.done) },
          { label: 'Rejected', value: (r) => count(r.rejected) },
          { label: 'Filament', value: (r) => `${count(r.grams)} g` },
          { label: 'Print time', value: (r) => hours(r.printHours) },
          { label: 'Turnaround', value: (r) => orDash(r.medianTurnaroundHours, hours) },
          { label: 'Trained', value: (r) => count(r.trained) },
        ]}
      />
      <Link to="/dashboard/officer/print/usage" className={link}>
        FILAMENT BY DAY AND PROJECT →
      </Link>
    </>
  )
}

export function BorrowingTab({ stats }: Props) {
  const { last, title, before } = current(stats)
  const rows = stats.equipment.terms
  const now = rows[last]!

  const figures: Figure[] = [
    { label: 'OVERDUE NOW', value: count(stats.equipment.overdueNow) },
    { label: 'CHECKED OUT', value: count(now.checkedOut), before: before(rows, (r) => count(r.checkedOut)) },
    { label: 'BORROWERS', value: count(now.borrowers) },
    { label: 'RETURNED LATE', value: count(now.returnedLate) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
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
      <section aria-label="Most borrowed" className="max-w-[40rem]">
        <h2 className={sectionLabel}>MOST BORROWED, ALL TIME</h2>
        {stats.equipment.mostBorrowed.length === 0 ? (
          <p className="text-dim text-[13px]">Nothing borrowed yet.</p>
        ) : (
          <ol className="border-rule divide-rule divide-y border text-[13px]">
            {stats.equipment.mostBorrowed.map((item) => (
              <li key={item.name} className="flex justify-between gap-4 px-4 py-2">
                <span className="wrap-anywhere">{item.name}</span>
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
    { label: 'PROJECTS', value: count(now.projects), before: before(rows, (r) => count(r.projects)) },
    { label: 'PROJECT MEMBERS', value: count(now.projectSeats) },
    { label: 'CLUB EVENTS', value: count(now.clubEvents) },
    { label: 'CONTACT MESSAGES', value: count(now.contactMessages) },
  ]

  return (
    <>
      <Figures title={title} figures={figures} />
      <TermTable
        caption="BY SEMESTER"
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
    </>
  )
}
