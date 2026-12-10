import type { ApiLabWeek, ApiProjectHealth, ApiStatsTerm } from './api/api'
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

/** A whole-number percentage of `of`, or a dash when there is nothing to take it of. */
export function share(n: number, of: number): string {
  return of > 0 ? `${Math.round((n / of) * 100)}%` : '—'
}

/** "12 · 60%": how many, and what share of `of`. Unknown is a dash. */
export function kept(n: number | null, of: number | null): string {
  return n === null || of === null ? '—' : `${count(n)} · ${share(n, of)}`
}

/** The server's week grid is Monday first. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** `18` as "6 pm", for a row of the lab week. */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12
  return `${h} ${hour < 12 ? 'am' : 'pm'}`
}

/** How often the lab was open in one hour of the week, 0 to 1. */
export function openShare(week: ApiLabWeek, day: number, hour: number): number {
  const slots = week.slots[day]![hour]!
  return slots > 0 ? Math.min(1, week.hours[day]![hour]! / slots) : 0
}

/** The shade a share of weeks draws in, 0 (never open) to 4 (most weeks). */
export function shade(fraction: number): 0 | 1 | 2 | 3 | 4 {
  if (fraction <= 0) return 0
  if (fraction < 0.25) return 1
  if (fraction < 0.5) return 2
  if (fraction < 0.75) return 3
  return 4
}

/** The hours worth a row: from the first any day was open to the last. Empty if never. */
export function openHours(week: ApiLabWeek): number[] {
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) =>
    week.hours.some((day) => day[h]! > 0),
  )
  if (used.length === 0) return []
  const first = used[0]!
  return Array.from({ length: used.at(-1)! - first + 1 }, (_, i) => first + i)
}

/** The hours the lab was most often open, most first, for the sentence under the grid. */
export function busiest(week: ApiLabWeek, top = 3) {
  const cells: { day: number; hour: number; share: number }[] = []
  week.hours.forEach((hours, day) => {
    hours.forEach((_, hour) => {
      const value = openShare(week, day, hour)
      if (value > 0) cells.push({ day, hour, share: value })
    })
  })
  return cells.sort((a, b) => b.share - a.share || a.day - b.day || a.hour - b.hour).slice(0, top)
}

/** What looks wrong with a project this semester, worded for its row. */
export function projectFlags(project: ApiProjectHealth): string[] {
  // A finished or shelved project isn't expected to be doing anything.
  if (project.status === 'COMPLETED' || project.status === 'ARCHIVED') return []
  const flags: string[] = []
  if (project.leads === 0) flags.push('No lead')
  if (project.members <= project.leads) flags.push('No members')
  if (project.meetings === 0 && project.events === 0) flags.push('Nothing held')
  return flags
}
