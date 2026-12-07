import type { ApiStatsTerm } from './api/api'
import { termLabel } from './dues/dues'

/** Whole dollars where there are no cents, so a column of dues doesn't read `.00` all the way down. */
export function dollars(cents: number): string {
  const whole = cents % 100 === 0
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })
}

export const hours = (value: number) =>
  `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })} h`

export const count = (value: number) => value.toLocaleString('en-US')

/** A null figure is one that doesn't apply (summer dues, a median of nothing). */
export const orDash = <T>(value: T | null, format: (v: T) => string) =>
  value === null ? '—' : format(value)

/** The semester's name, with "so far" on the one still running. */
export function termName(term: ApiStatsTerm, current: boolean): string {
  return current ? `${termLabel(term)} so far` : termLabel(term)
}

/**
 * The index of the same semester a year earlier, or null when the table doesn't go back that
 * far. Three terms a year, summer included.
 */
export const yearBefore = (index: number) => (index >= 3 ? index - 3 : null)

/**
 * The rows a table shows, newest first: every semester from the first with anything in it, and
 * always the last year, so the figure's "a year earlier" line points at a row on screen.
 */
export function rowsToShow<T>(rows: T[], empty: (row: T) => boolean): number[] {
  const first = rows.findIndex((row) => !empty(row))
  const yearAgo = Math.max(0, rows.length - 4)
  const start = first === -1 ? yearAgo : Math.min(first, yearAgo)
  const indexes: number[] = []
  for (let i = rows.length - 1; i >= start; i--) indexes.push(i)
  return indexes
}

/** Dollars typed into a box, as cents: `500`, `$1,250.50`. Null for anything else or zero. */
export function centsFromDollars(typed: string): number | null {
  const clean = typed.trim().replace(/^\$/, '').replaceAll(',', '')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null
  const cents = Math.round(Number(clean) * 100)
  return cents > 0 ? cents : null
}

/** Today on this device's calendar, as a date input wants it. */
export function today(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
