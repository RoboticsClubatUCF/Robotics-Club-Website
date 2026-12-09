import { hits } from './equipment/catalogue'
import type { OfficerPosition } from './api/api'

/** A seat name, or the label for a seat with no name in the catalogue. */
export function seatLabel(position: OfficerPosition | null): string {
  if (position === null) return 'Officer'
  if (position.startsWith('custom:')) return position.slice('custom:'.length)

  return position
    .split('_')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ')
}

/**
 * The past officers list on `/officers`: what the search box and the two chip rows do, and
 * how the list is grouped. Rows arrive from the server already in page order (newest term
 * first, then the order officers set), so nothing here sorts.
 */

/** What every function below reads off a row. Both the public and the editing shapes fit. */
export type PastLike = { term: string; position: string; fullName: string }

/** `ALL` is the chip rows' resting state: no filter rather than a value. */
export const ANY = 'ALL' as const

export type PastFilters = {
  query: string
  position: string
  term: string
}

/** Distinct values in the order they first appear. */
function distinct(values: string[]): string[] {
  const seen: string[] = []
  for (const value of values) if (!seen.includes(value)) seen.push(value)
  return seen
}

/** Every term on the list, in page order: the TERM chips and the term picker. */
export const termsIn = (rows: PastLike[]): string[] =>
  distinct(rows.map((row) => row.term))

/**
 * Every position on the list, in the order they first appear: the POSITION chips. Off the
 * rows rather than the board's seats, because past boards had positions today's doesn't.
 */
export const positionsIn = (rows: PastLike[]): string[] =>
  distinct(rows.map((row) => row.position))

/**
 * The search box matches the name only. Position and term have their own chips directly
 * above it, and a search that matched those too would make the chips look broken.
 */
export const matchesName = (row: PastLike, query: string): boolean =>
  hits([row.fullName], query)

/** The list, narrowed by all three controls at once. */
export function filterPast<T extends PastLike>(
  rows: T[],
  { query, position, term }: PastFilters,
): T[] {
  return rows.filter(
    (row) =>
      (position === ANY || row.position === position) &&
      (term === ANY || row.term === term) &&
      matchesName(row, query),
  )
}

/** A heading per term, then its people, in the order they arrived. A filtered list never
    leaves an empty heading behind. */
export function groupByTerm<T extends PastLike>(
  rows: T[],
): { term: string; rows: T[] }[] {
  const groups: { term: string; rows: T[] }[] = []

  for (const row of rows) {
    const group = groups.find((candidate) => candidate.term === row.term)
    if (group) group.rows.push(row)
    else groups.push({ term: row.term, rows: [row] })
  }

  return groups
}
