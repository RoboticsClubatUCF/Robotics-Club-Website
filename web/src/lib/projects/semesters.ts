import type { ApiProjectTerm, Season } from '../api/api'

export const SEASON_LABEL: Record<Season, string> = {
  SPRING: 'Spring',
  SUMMER: 'Summer',
  FALL: 'Fall',
}

/** "Fall 2026". */
export const termName = (term: ApiProjectTerm) =>
  `${SEASON_LABEL[term.termSeason]} ${String(term.termYear)}`

const SEASONS = Object.keys(SEASON_LABEL)

const byDate = (a: ApiProjectTerm, b: ApiProjectTerm) =>
  a.termYear - b.termYear || SEASONS.indexOf(a.termSeason) - SEASONS.indexOf(b.termSeason)

/** "Fall 2024 – Fall 2026", from terms in any order. */
export function rangeOf(semesters: ApiProjectTerm[]): string {
  const [oldest, ...later] = [...semesters].sort(byDate)
  const newest = later.at(-1)
  if (!oldest) return 'no semesters'
  return newest ? `${termName(oldest)} – ${termName(newest)}` : termName(oldest)
}

/** "5 semesters · Fall 2024 – Fall 2026". */
export const spanOf = (semesters: ApiProjectTerm[]) =>
  semesters.length === 0
    ? 'No semesters'
    : `${String(semesters.length)} ${semesters.length === 1 ? 'semester' : 'semesters'} · ${rangeOf(semesters)}`
