import { useOutletContext } from 'react-router'
import type { DashboardContext } from '../../components/dashboard/DashboardLayout'
import { DuesLocked } from '../../components/dashboard/DuesLocked'
import { OfficerOnly } from '../../components/dashboard/OfficerOnly'
import { SubNav } from '../../components/dashboard/SubNav'
import { SubPage } from '../../components/dashboard/SubPage'
import {
  ActivityTab,
  BorrowingTab,
  LabTab,
  MembershipTab,
  MoneyTab,
  PrintingTab,
} from '../../components/statistics/StatisticsTabs'
import { FormEyebrow, FormHeading } from '../../components/shared/formChrome'
import type { ApiStatistics } from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { isOfficer } from '../../lib/auth/session'
import { STATISTICS_PAGES } from '../../lib/dashboard/subPages'
import { duesLocked } from '../../lib/dues/dues'

/**
 * `/dashboard/officer/statistics/<tab>`: what the club did, semester by semester. One read for
 * every tab, all kept mounted, so switching tabs doesn't fetch again.
 */
type Part = 'members' | 'lab' | 'money' | 'printing' | 'borrowing' | 'activity'

const LABEL: Record<Part, string> = {
  members: 'MEMBERSHIP',
  lab: 'LAB HOURS',
  money: 'MONEY',
  printing: 'PRINTING',
  borrowing: 'BORROWING',
  activity: 'ACTIVITY',
}

const eyebrow = (part: Part) => `/ MANAGE · STATISTICS · ${LABEL[part]}`

export function OfficerStatisticsPage({ part }: { part: Part }) {
  const { user, membership } = useOutletContext<DashboardContext>()

  if (duesLocked(membership, user.role)) return <DuesLocked eyebrow={eyebrow(part)} />
  if (!isOfficer(user.role)) {
    return <OfficerOnly eyebrow={eyebrow(part)} why="The club's figures, money included, are board business." />
  }
  return <Statistics part={part} />
}

function Statistics({ part }: { part: Part }) {
  const stats = useApi<ApiStatistics>('/officer/statistics')

  return (
    <>
      <FormEyebrow>{eyebrow(part)}</FormEyebrow>
      <FormHeading>How the club is doing.</FormHeading>
      <SubNav label="Statistics pages" pages={STATISTICS_PAGES} />

      {stats.status === 'loading' && (
        <div aria-busy="true" aria-label="Loading statistics">
          <div className="skeleton mb-8 h-28 w-full" />
          <div className="skeleton h-64 w-full" />
        </div>
      )}

      {stats.status === 'error' && (
        <p className="border-rule bg-base-200 text-dim border p-5 text-[13px]">
          {stats.code === 0 ? "Couldn't reach the server." : "Couldn't load the statistics."}
        </p>
      )}

      {stats.status === 'ready' && (
        <>
          <SubPage shown={part === 'members'}>
            <MembershipTab stats={stats.data} />
          </SubPage>
          <SubPage shown={part === 'lab'}>
            <LabTab stats={stats.data} />
          </SubPage>
          <SubPage shown={part === 'money'}>
            <MoneyTab stats={stats.data} />
          </SubPage>
          <SubPage shown={part === 'printing'}>
            <PrintingTab stats={stats.data} />
          </SubPage>
          <SubPage shown={part === 'borrowing'}>
            <BorrowingTab stats={stats.data} />
          </SubPage>
          <SubPage shown={part === 'activity'}>
            <ActivityTab stats={stats.data} />
          </SubPage>
        </>
      )}
    </>
  )
}
