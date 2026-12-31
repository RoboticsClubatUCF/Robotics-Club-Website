import type { ProjectMemberRank } from '../api/api'

/**
 * The dashboard's sub-pages, listed once for the two places that draw them: the rail's
 * dropdowns and the strip of links a page shows on phones, where the rail is folded away.
 * A label or address written in both would drift.
 *
 * The first entry is the section's own address. It has to stay first: the rail's parent row
 * links there, and `/dashboard/profile` is also where the email-change link lands.
 *
 * A label never repeats one already in the rail. EVENTS under a project says PROJECT, because
 * the rail has its own EVENTS row going somewhere else.
 */
export interface SubPage {
  label: string
  to: string
}

export const PROFILE_PAGES: readonly SubPage[] = [
  { label: 'PROFILE', to: '/dashboard/profile' },
  { label: 'ACCOUNT', to: '/dashboard/profile/account' },
  { label: 'STANDING', to: '/dashboard/profile/standing' },
]

export const OFFICER_PAGES: readonly SubPage[] = [
  { label: 'OFFICER BOARD', to: '/dashboard/officer/board' },
  { label: 'HANDOVER', to: '/dashboard/officer/board/handover' },
  { label: 'LEADS', to: '/dashboard/officer/leads' },
  { label: 'GRANT MEMBERSHIP', to: '/dashboard/officer/grant' },
  { label: 'TITLES', to: '/dashboard/officer/titles' },
]

export const SURVEY_PAGES: readonly SubPage[] = [
  { label: 'RESULTS', to: '/dashboard/officer/survey' },
  { label: 'QUESTIONS', to: '/dashboard/officer/survey/questions' },
]

export const FRONT_PAGE_PAGES: readonly SubPage[] = [
  { label: 'PHOTOS', to: '/dashboard/officer/front-page' },
  { label: 'HEADLINE', to: '/dashboard/officer/front-page/headline' },
  { label: 'FAQ', to: '/dashboard/officer/front-page/faq' },
  { label: 'PARTNERS', to: '/dashboard/officer/front-page/partners' },
]

export const SPONSORS_PAGES: readonly SubPage[] = [
  { label: 'LIST', to: '/dashboard/officer/sponsors' },
  { label: 'TIERS', to: '/dashboard/officer/sponsors/tiers' },
  { label: 'CONTRIBUTIONS', to: '/dashboard/officer/sponsors/contributions' },
]

/**
 * Every statistics tab has its own address, the first included; the section's bare address
 * redirects to it.
 */
export const STATISTICS_PAGES: readonly SubPage[] = [
  { label: 'MEMBERSHIP', to: '/dashboard/officer/statistics/members' },
  { label: 'LAB HOURS', to: '/dashboard/officer/statistics/lab' },
  { label: 'MONEY', to: '/dashboard/officer/statistics/money' },
  { label: 'PRINTING', to: '/dashboard/officer/statistics/printing' },
  { label: 'FILAMENT', to: '/dashboard/officer/statistics/filament' },
  { label: 'BORROWING', to: '/dashboard/officer/statistics/borrowing' },
  { label: 'ACTIVITY', to: '/dashboard/officer/statistics/activity' },
  { label: 'SURVEY', to: '/dashboard/officer/statistics/survey' },
]

export const PROJECTS_DESK_PAGES: readonly SubPage[] = [
  { label: 'ALL PROJECTS', to: '/dashboard/officer/projects' },
  { label: 'NEW PROJECT', to: '/dashboard/officer/projects/new' },
  { label: 'RUN ONE AGAIN', to: '/dashboard/officer/projects/again' },
  { label: 'ORGANIZE', to: '/dashboard/officer/projects/organize' },
]

export const PRINT_QUEUE_PAGES: readonly SubPage[] = [
  { label: 'QUEUE', to: '/dashboard/officer/print' },
  { label: 'SLICER PROFILES', to: '/dashboard/officer/print/profiles' },
  { label: 'OPERATORS', to: '/dashboard/officer/print/operators' },
]

/** The parts of a project's manage page, in the order the rail and the page list them. */
export type ManagePart =
  | 'members'
  | 'teams'
  | 'events'
  | 'meetings'
  | 'calendars'
  | 'settings'

/**
 * A project's pages: its own page, then the manage sub-pages this rank can use.
 *
 * A team lead gets their team and events, the same panels the manage page has
 * always drawn for them. Their roster lives at the `members` address under the label TEAM,
 * so the rank decides the label and not the route. Somebody with no lead rank has no
 * manage pages, so the rail draws the project as a plain row.
 */
export function projectPages(
  slug: string,
  rank: ProjectMemberRank,
): readonly SubPage[] {
  const page = `/dashboard/projects/${slug}`
  const manage = `${page}/manage`

  if (rank === 'MEMBER') return []

  if (rank === 'TEAM_LEAD') {
    return [
      { label: 'PROJECT PAGE', to: page },
      { label: 'MY TEAM', to: manage },
      { label: 'PROJECT EVENTS', to: `${manage}/events` },
    ]
  }

  return [
    { label: 'PROJECT PAGE', to: page },
    { label: 'MEMBERS', to: manage },
    { label: 'TEAMS', to: `${manage}/teams` },
    { label: 'PROJECT EVENTS', to: `${manage}/events` },
    { label: 'MEETINGS', to: `${manage}/meetings` },
    { label: 'CALENDARS', to: `${manage}/calendars` },
    { label: 'SETTINGS', to: `${manage}/settings` },
  ]
}

/** Whether `pathname` is one of `pages` or somewhere beneath one. */
export function within(pathname: string, pages: readonly SubPage[]) {
  return pages.some(
    ({ to }) => pathname === to || pathname.startsWith(`${to}/`),
  )
}
