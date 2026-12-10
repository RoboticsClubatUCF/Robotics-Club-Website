import { useState } from 'react'
import { useOutletContext } from 'react-router'
import type { DashboardContext } from '../../components/dashboard/DashboardLayout'
import { DuesLocked } from '../../components/dashboard/DuesLocked'
import { OfficerOnly } from '../../components/dashboard/OfficerOnly'
import { SubNav } from '../../components/dashboard/SubNav'
import { SubPage } from '../../components/dashboard/SubPage'
import { FilamentUsage } from '../../components/statistics/FilamentUsage'
import {
  ActivityTab,
  BorrowingTab,
  LabTab,
  MembershipTab,
  MoneyTab,
  PrintingTab,
  SurveyTab,
} from '../../components/statistics/StatisticsTabs'
import { FormEyebrow, FormHeading, secondaryClass } from '../../components/shared/formChrome'
import type { ApiStatistics } from '../../lib/api/api'
import { useApi } from '../../lib/api/useApi'
import { isOfficer } from '../../lib/auth/session'
import { STATISTICS_PAGES } from '../../lib/dashboard/subPages'
import { duesLocked } from '../../lib/dues/dues'

/**
 * `/dashboard/officer/statistics/<tab>`: what the club did, semester by semester. One read for
 * every tab but FILAMENT, which has its own; all are kept mounted, so switching tabs doesn't
 * fetch again.
 */
type Part = 'members' | 'lab' | 'money' | 'printing' | 'filament' | 'borrowing' | 'activity' | 'survey'

const LABEL: Record<Part, string> = {
  members: 'MEMBERSHIP',
  lab: 'LAB HOURS',
  money: 'MONEY',
  printing: 'PRINTING',
  filament: 'FILAMENT',
  borrowing: 'BORROWING',
  activity: 'ACTIVITY',
  survey: 'SURVEY',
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
  // Bumped by TRY AGAIN, which remounts the read.
  const [attempt, setAttempt] = useState(0)
  // FILAMENT loads every finished print, so it waits until it's first opened, then stays.
  const [filamentOpened, setFilamentOpened] = useState(part === 'filament')
  if (part === 'filament' && !filamentOpened) setFilamentOpened(true)

  return (
    <>
      <FormEyebrow>{eyebrow(part)}</FormEyebrow>
      <FormHeading>How the club is doing.</FormHeading>
      <SubNav label="Statistics pages" pages={STATISTICS_PAGES} />
      <Desk
        key={attempt}
        part={part}
        onRetry={() => {
          setAttempt((n) => n + 1)
        }}
      />
      {filamentOpened && (
        <SubPage shown={part === 'filament'}>
          <FilamentUsage />
        </SubPage>
      )}
    </>
  )
}

function Desk({ part, onRetry }: { part: Part; onRetry: () => void }) {
  const stats = useApi<ApiStatistics>('/officer/statistics')
  // FILAMENT doesn't use this read, so its waiting and failing aren't shown there.
  const own = part !== 'filament'

  return (
    <>
      {own && stats.status === 'loading' && (
        <div role="status" aria-busy="true" aria-label="Loading statistics">
          <div className="skeleton mb-8 h-28 w-full" />
          <div className="skeleton h-64 w-full" />
        </div>
      )}

      {own && stats.status === 'error' && (
        <div role="alert" className="border-rule bg-base-200 border p-5">
          <p className="text-dim mb-4 text-[13px]">
            {stats.code === 0 ? "Couldn't reach the server." : "Couldn't load the statistics."}
          </p>
          <button type="button" onClick={onRetry} className={secondaryClass}>
            TRY AGAIN
          </button>
        </div>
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
          <SubPage shown={part === 'survey'}>
            <SurveyTab stats={stats.data} />
          </SubPage>
        </>
      )}
    </>
  )
}
