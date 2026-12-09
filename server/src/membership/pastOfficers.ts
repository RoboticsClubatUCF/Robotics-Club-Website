/**
 * The past officers list: the order `/officers` shows it in. Kept by hand on that page;
 * nothing here or anywhere else writes it from the board.
 *
 * A term is free text ("2024–2025", "Spring 2019"), so terms are ordered by the first year
 * each names, newest first, and a term naming no year goes last. Inside a term, people are
 * in `sortOrder`, which officers move up and down.
 */

/** The four-digit years a term names, in the order it names them. */
export const yearsNamed = (term: string): number[] =>
  [...term.matchAll(/\b(19|20)\d{2}\b/g)].map((match) => Number(match[0]))

/** Newest term first. Ties fall back to the label, so the order never depends on insert order. */
export function compareTerms(a: string, b: string): number {
  const ay = yearsNamed(a)
  const by = yearsNamed(b)
  const first = (by[0] ?? -1) - (ay[0] ?? -1)
  if (first !== 0) return first
  const last = (by.at(-1) ?? -1) - (ay.at(-1) ?? -1)
  if (last !== 0) return last
  return a.localeCompare(b)
}

type Row = { term: string; sortOrder: number; createdAt: Date }

/** Rows in the page's order: term by term, then by place inside the term. */
export const inListOrder = <T extends Row>(rows: T[]): T[] =>
  [...rows].sort(
    (a, b) =>
      compareTerms(a.term, b.term) ||
      a.sortOrder - b.sortOrder ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  )

/** The distinct terms of rows already in list order. */
export function termsOf(rows: { term: string }[]): string[] {
  const seen: string[] = []
  for (const row of rows) if (!seen.includes(row.term)) seen.push(row.term)
  return seen
}
