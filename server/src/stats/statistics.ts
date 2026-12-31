import { prisma } from '../core/db.js'
import {
  DuesPaymentStatus,
  LoanStatus,
  PrintCreditKind,
  PrintCreditStatus,
  PrintRequestStatus,
  ProjectMemberRank,
  ProjectStatus,
  Season,
  SurveyQuestionKind,
} from '../generated/prisma/enums.js'
import { CAMPUS_ZONE } from '../lab/labStatus.js'
import { PAID_SEASONS, currentTerm, getTerm, termBefore } from '../membership/semester.js'
import { expandMeetings, meetingProjectSelect } from '../projects/meetings.js'

/**
 * The officers' statistics desk: what the club did, semester by semester.
 *
 * Everything is counted in JavaScript from narrow selects rather than in SQL. A club's worth of
 * rows is small, and the one rule every figure shares (which semester a date belongs to) lives
 * in `bucket` instead of being repeated in a dozen `CASE` expressions.
 *
 * A semester that ended before a figure's records begin answers null, never 0. Online dues, the
 * lab log and contributions all started partway through the history, and a zero there would be
 * read as a real one.
 *
 * A semester runs from the moment the one before it ends, so a break counts towards the term it
 * leads into, the way `currentTerm` and the print allowance count it, and nothing falls between.
 */

/** How many semesters the tables go back, summers included: three years. */
export const TERMS_SHOWN = 9

export interface Window {
  year: number
  season: Season
  from: Date
  to: Date
}

const SEASON_ORDER = { [Season.SPRING]: 0, [Season.SUMMER]: 1, [Season.FALL]: 2 }
const termKey = (term: { year: number; season: Season }) =>
  term.year * 3 + SEASON_ORDER[term.season]

/** The last `count` semesters, oldest first, ending with the one we're in. */
export async function termWindows(now: Date, count = TERMS_SHOWN): Promise<Window[]> {
  const terms: { year: number; season: Season }[] = []
  let term: { year: number; season: Season } = await currentTerm(now)
  // One more than shown: the oldest window starts where the term before it ended.
  for (let i = 0; i <= count; i++) {
    terms.unshift(term)
    term = termBefore(term)
  }
  const resolved = await Promise.all(terms.map((t) => getTerm(t.year, t.season)))
  return resolved.slice(1).map((t, i) => ({
    year: t.year,
    season: t.season,
    from: new Date(resolved[i]!.endsAt.getTime() + 1),
    to: t.endsAt,
  }))
}

/** Which window a date falls in, or -1 if before the first (or after the last). */
export function bucket(windows: Window[], at: Date | null): number {
  if (!at) return -1
  return windows.findIndex((w) => at >= w.from && at <= w.to)
}

/** The hours of [start, end] that fall inside a window. */
export function overlapHours(w: Window, start: Date, end: Date): number {
  const from = Math.max(w.from.getTime(), start.getTime())
  const to = Math.min(w.to.getTime(), end.getTime())
  return to > from ? (to - from) / 3_600_000 : 0
}

const campusDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAMPUS_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const median = (values: number[]) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Whether a semester ended before records of something began. No records at all is all unknown. */
const before = (w: Window, since: Date | null) => since === null || w.to < since

const earliest = (dates: (Date | null)[]) =>
  dates.reduce<Date | null>((min, d) => (d && (!min || d < min) ? d : min), null)

// ------------------------------------------------------------------ members

/**
 * Who was a member in each semester, by the payment rows: a payment covers every term from its
 * own through the one its `coversThrough` reaches into. Summer isn't charged for, and nothing
 * before the first payment row is known, so those semesters are null rather than an empty set.
 * A free-window claim writes no payment and isn't counted.
 */
export interface Coverage {
  since: Date | null
  paid: (Set<string> | null)[]
  granted: (Set<string> | null)[]
  /** Paid and granted together. */
  members: (Set<string> | null)[]
}

const paidSeason = (w: Window) => (PAID_SEASONS as readonly Season[]).includes(w.season)

/** The nearest paid semester before (`step` -1) or after (+1) window `i`, or -1. */
function paidNeighbour(windows: Window[], i: number, step: 1 | -1): number {
  let j = i + step
  while (j >= 0 && j < windows.length && !paidSeason(windows[j]!)) j += step
  return j >= 0 && j < windows.length ? j : -1
}

async function coverage(windows: Window[]): Promise<Coverage> {
  const payments = await prisma.duesPayment.findMany({
    where: { status: DuesPaymentStatus.SUCCEEDED },
    select: {
      userId: true,
      termYear: true,
      termSeason: true,
      coversThrough: true,
      amountCents: true,
      paidAt: true,
      createdAt: true,
    },
  })
  const since = earliest(payments.map((p) => p.paidAt ?? p.createdAt))

  const sets = windows.map((w) => {
    if (!paidSeason(w) || before(w, since)) return null
    const paid = new Set<string>()
    const granted = new Set<string>()
    for (const p of payments) {
      // Bought for a later term, or ran out before this one's window opened.
      if (termKey({ year: p.termYear, season: p.termSeason }) > termKey(w)) continue
      if (p.coversThrough <= w.from) continue
      ;(p.amountCents > 0 ? paid : granted).add(p.userId)
    }
    for (const id of paid) granted.delete(id)
    return { paid, granted }
  })

  return {
    since,
    paid: sets.map((s) => s?.paid ?? null),
    granted: sets.map((s) => s?.granted ?? null),
    members: sets.map((s) => (s ? new Set([...s.paid, ...s.granted]) : null)),
  }
}

const overlap = (a: Iterable<string>, b: Set<string>) => {
  let n = 0
  for (const id of a) if (b.has(id)) n++
  return n
}

async function members(windows: Window[], now: Date, cov: Coverage) {
  const since = windows[0]!.from
  const [signups, standing, accounts] = await Promise.all([
    prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.user.count({ where: { duesPaidThrough: { gte: now } } }),
    prisma.user.count(),
  ])

  const rows = windows.map((w, i) => {
    const signedUp = signups.filter((u) => bucket([w], u.createdAt) === 0).length
    const all = cov.members[i]
    if (!all) {
      return { signups: signedUp, members: null, paid: null, granted: null, returning: null, new: null }
    }
    // Unknown the semester before makes new and returning unknown.
    const j = paidNeighbour(windows, i, -1)
    const prior = j >= 0 ? cov.members[j] : null
    const returning = prior ? overlap(all, prior) : null
    return {
      signups: signedUp,
      members: all.size,
      paid: cov.paid[i]!.size,
      granted: cov.granted[i]!.size,
      returning,
      new: returning === null ? null : all.size - returning,
    }
  })

  return { since: cov.since, now: { inGoodStanding: standing, accounts }, terms: rows }
}

/**
 * Of each semester's members, how many were members again the next paid semester and the same
 * semester a year on, and the same for its new members alone. A year's dues cover both
 * semesters, so a yearly payer always counts as kept into the second. The semester running now
 * is still filling, so the one before it reads low until this one ends.
 */
export function retention(windows: Window[], cov: Coverage) {
  return windows.map((_, i) => {
    const here = cov.members[i]
    if (!here) return { members: null, keptNext: null, keptYear: null, new: null, newKeptNext: null }
    const j = paidNeighbour(windows, i, -1)
    const prior = j >= 0 ? cov.members[j] : null
    const fresh = prior ? [...here].filter((id) => !prior.has(id)) : null
    const k = paidNeighbour(windows, i, 1)
    const next = k >= 0 ? cov.members[k] : null
    const yearOn = i + 3 < windows.length ? cov.members[i + 3] : null
    return {
      members: here.size,
      keptNext: next ? overlap(here, next) : null,
      keptYear: yearOn ? overlap(here, yearOn) : null,
      new: fresh ? fresh.length : null,
      newKeptNext: fresh && next ? overlap(fresh, next) : null,
    }
  })
}

/**
 * Everybody on a project in each semester, one entry a seat. A project's own semester is its live
 * roster, and every other one is what the reset or an officer filed.
 */
async function rosters(sinceYear: number) {
  const [live, filed] = await Promise.all([
    prisma.projectMember.findMany({
      where: { project: { termYear: { gte: sinceYear } } },
      select: { userId: true, project: { select: { termYear: true, termSeason: true } } },
    }),
    prisma.projectSemesterPerson.findMany({
      where: { semester: { termYear: { gte: sinceYear } } },
      select: { userId: true, semester: { select: { termYear: true, termSeason: true } } },
    }),
  ])
  return [
    ...live.map(({ userId, project }) => ({ userId, ...project })),
    ...filed.map(({ userId, semester }) => ({ userId, ...semester })),
  ]
}

/**
 * Who used the club each semester. Printing (by submission), borrowing (by checkout) and being on
 * one of the semester's projects are known throughout. Signing in is known only from the first
 * `TermVisit`, so before then it, the union and the idle count are null.
 */
async function active(windows: Window[], cov: Coverage) {
  const since = windows[0]!.from
  const firstYear = windows[0]!.year
  const [visits, first, prints, loans, seats] = await Promise.all([
    prisma.termVisit.findMany({
      where: { termYear: { gte: firstYear } },
      select: { userId: true, termYear: true, termSeason: true },
    }),
    prisma.termVisit.findFirst({ orderBy: { firstAt: 'asc' }, select: { firstAt: true } }),
    prisma.printRequest.findMany({
      where: { submittedAt: { gte: since }, status: { not: PrintRequestStatus.DRAFT } },
      select: { userId: true, submittedAt: true },
    }),
    prisma.equipmentLoan.findMany({
      where: { checkedOutAt: { gte: since } },
      select: { userId: true, checkedOutAt: true },
    }),
    rosters(firstYear),
  ])
  const visitsSince = first?.firstAt ?? null
  const sameTerm = (w: Window, t: { termYear: number; termSeason: Season }) =>
    t.termYear === w.year && t.termSeason === w.season

  // Members only, so active and idle add up to the semester's members. A semester is known for
  // sign-ins only if the log began before it did: the one it began in would count early visitors
  // as idle.
  const terms = windows.map((w, i) => {
    const memberSet = cov.members[i]
    if (!memberSet) {
      return { signedIn: null, printed: null, borrowed: null, onProject: null, active: null, idle: null }
    }
    const of = (ids: string[]) => new Set(ids.filter((id) => memberSet.has(id)))
    const printed = of(prints.filter((p) => bucket([w], p.submittedAt) === 0).map((p) => p.userId))
    const borrowed = of(loans.filter((l) => bucket([w], l.checkedOutAt) === 0).map((l) => l.userId))
    const onProject = of(
      seats.flatMap((s) => (s.userId !== null && sameTerm(w, s) ? [s.userId] : [])),
    )
    const known = visitsSince !== null && visitsSince <= w.from
    const signedIn = known ? of(visits.filter((v) => sameTerm(w, v)).map((v) => v.userId)) : null
    const all = signedIn ? new Set([...signedIn, ...printed, ...borrowed, ...onProject]) : null
    return {
      signedIn: signedIn?.size ?? null,
      printed: printed.size,
      borrowed: borrowed.size,
      onProject: onProject.size,
      active: all?.size ?? null,
      idle: all ? memberSet.size - all.size : null,
    }
  })

  return { since: visitsSince, terms }
}

// ---------------------------------------------------------------------- lab

/** Open hours, by the session log. Nothing before the log began is known. */
async function lab(windows: Window[], now: Date) {
  const sessions = await prisma.labSession.findMany({
    where: { OR: [{ closedAt: null }, { closedAt: { gte: windows[0]!.from } }] },
    select: { openedAt: true, closedAt: true, closeReason: true },
  })
  const first = await prisma.labSession.findFirst({
    orderBy: { openedAt: 'asc' },
    select: { openedAt: true },
  })
  const all = await prisma.labSession.findMany({ select: { openedAt: true, closedAt: true } })
  const allHours = all.reduce(
    (sum, s) => sum + ((s.closedAt ?? now).getTime() - s.openedAt.getTime()) / 3_600_000,
    0,
  )

  const since = first?.openedAt ?? null

  const terms = windows.map((w) => {
    if (before(w, since)) {
      return { hours: null, sessions: null, days: null, averageHours: null, closedByCurfew: null }
    }
    let hours = 0
    let opened = 0
    let curfew = 0
    const days = new Set<string>()
    for (const s of sessions) {
      const end = s.closedAt ?? now
      const h = overlapHours(w, s.openedAt, end)
      if (h > 0) hours += h
      if (bucket([w], s.openedAt) === 0) {
        opened++
        days.add(campusDay.format(s.openedAt))
        if (s.closeReason === 'CURFEW') curfew++
      }
    }
    return {
      hours: round1(hours),
      sessions: opened,
      days: days.size,
      averageHours: opened ? round1(hours / opened) : null,
      closedByCurfew: curfew,
    }
  })

  // The current semester and the one before it, each from no earlier than the log's start.
  const last = windows.length - 1
  const span = (w: Window | undefined, to: Date) => {
    if (!w || !since || w.to < since) return null
    return weekGrid(all, w.from < since ? since : w.from, to, now)
  }

  return {
    since,
    open: sessions.some((s) => s.closedAt === null),
    allTimeHours: round1(allHours),
    terms,
    week: {
      current: span(windows[last], now),
      last: span(windows[last - 1], windows[last - 1]?.to ?? now),
      allTime: since ? weekGrid(all, since, now, now) : null,
    },
  }
}

const campusHour = new Intl.DateTimeFormat('en-US', {
  timeZone: CAMPUS_ZONE,
  weekday: 'short',
  hour: 'numeric',
  hourCycle: 'h23',
})
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * Over [from, to], two grids of the campus week, Monday first, by weekday and hour: the hours the
 * lab was open in each, and the hours of the range that fell in each. The page divides one by the
 * other: how often the lab was open at that hour. A range that starts on a Tuesday evening has one
 * more Tuesday evening than its length in weeks says, which is why it isn't divided by weeks.
 * Campus offsets are whole hours, so UTC hour boundaries are campus ones too.
 */
export function weekGrid(
  sessions: { openedAt: Date; closedAt: Date | null }[],
  from: Date,
  to: Date,
  now: Date,
) {
  const empty = () => WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0))
  const hours = empty()
  const slots = empty()
  const spread = (grid: number[][], start: number, end: number) => {
    let at = start
    while (at < end) {
      const next = Math.min(end, (Math.floor(at / 3_600_000) + 1) * 3_600_000)
      const parts = campusHour.formatToParts(new Date(at))
      const day = WEEKDAYS.indexOf(parts.find((p) => p.type === 'weekday')!.value)
      const hour = Number(parts.find((p) => p.type === 'hour')!.value)
      grid[day]![hour]! += (next - at) / 3_600_000
      at = next
    }
  }
  for (const s of sessions) {
    spread(
      hours,
      Math.max(s.openedAt.getTime(), from.getTime()),
      Math.min((s.closedAt ?? now).getTime(), to.getTime()),
    )
  }
  spread(slots, from.getTime(), to.getTime())
  const round = (grid: number[][]) => grid.map((day) => day.map((h) => Math.round(h * 100) / 100))
  return { from, to, hours: round(hours), slots: round(slots) }
}

// -------------------------------------------------------------------- money

/**
 * Money in, in cents: dues by when they were paid (grants are zero), print credit top-ups by
 * when they settled less what was refunded, and sponsorships by the day received. In-kind gifts
 * are kept apart from cash and out of the total.
 */
async function money(windows: Window[]) {
  const [dues, credit, contributions] = await Promise.all([
    prisma.duesPayment.findMany({
      where: { status: DuesPaymentStatus.SUCCEEDED, amountCents: { gt: 0 } },
      select: { amountCents: true, paidAt: true, createdAt: true },
    }),
    prisma.printCredit.findMany({
      where: { kind: PrintCreditKind.TOP_UP, status: PrintCreditStatus.SETTLED },
      select: { amountCents: true, refundedCents: true, settledAt: true },
    }),
    prisma.sponsorContribution.findMany({
      select: {
        amountCents: true,
        inKind: true,
        receivedOn: true,
        sponsor: { select: { id: true, name: true } },
      },
    }),
  ])

  type Field = 'dues' | 'printCredit' | 'sponsorCash' | 'sponsorInKind'
  type Sums = Record<Field, number | null> & { total: number | null }

  const receivedAt = (c: (typeof contributions)[number]) =>
    // Noon UTC is the same calendar day in Orlando, so a contribution lands in its day's term.
    new Date(c.receivedOn.getTime() + 12 * 3_600_000)

  const since: Record<Field, Date | null> = {
    dues: earliest(dues.map((d) => d.paidAt ?? d.createdAt)),
    printCredit: earliest(credit.map((c) => c.settledAt)),
    sponsorCash: earliest(contributions.filter((c) => !c.inKind).map(receivedAt)),
    sponsorInKind: earliest(contributions.filter((c) => c.inKind).map(receivedAt)),
  }

  const terms: Sums[] = windows.map((w) => ({
    dues: before(w, since.dues) ? null : 0,
    printCredit: before(w, since.printCredit) ? null : 0,
    sponsorCash: before(w, since.sponsorCash) ? null : 0,
    sponsorInKind: before(w, since.sponsorInKind) ? null : 0,
    total: null,
  }))
  const allTime = { dues: 0, printCredit: 0, sponsorCash: 0, sponsorInKind: 0, total: 0 }

  const add = (field: Field, at: Date | null, cents: number) => {
    allTime[field] += cents
    const i = bucket(windows, at)
    if (i >= 0) terms[i]![field] = (terms[i]![field] ?? 0) + cents
  }

  for (const d of dues) add('dues', d.paidAt ?? d.createdAt, d.amountCents)
  for (const c of credit) add('printCredit', c.settledAt, c.amountCents - c.refundedCents)
  for (const c of contributions) {
    add(c.inKind ? 'sponsorInKind' : 'sponsorCash', receivedAt(c), c.amountCents)
  }

  // The known sources added up; unknown only when none of them had begun.
  for (const t of terms) {
    const cash = [t.dues, t.printCredit, t.sponsorCash].filter((v) => v !== null)
    t.total = cash.length ? cash.reduce((a, b) => a + b, 0) : null
  }
  allTime.total = allTime.dues + allTime.printCredit + allTime.sponsorCash

  const bySponsor = new Map<string, { id: string; name: string; cash: number; inKind: number }>()
  for (const c of contributions) {
    const row = bySponsor.get(c.sponsor.id) ?? { id: c.sponsor.id, name: c.sponsor.name, cash: 0, inKind: 0 }
    if (c.inKind) row.inKind += c.amountCents
    else row.cash += c.amountCents
    bySponsor.set(c.sponsor.id, row)
  }

  return {
    allTime,
    terms,
    sponsors: [...bySponsor.values()].sort((a, b) => b.cash + b.inKind - (a.cash + a.inKind)),
  }
}

// ----------------------------------------------------------------- printing

/**
 * A rejected print is declined when nobody put it on a printer, and stopped when it was already
 * printing (`startedAt` set): a failed or cancelled print.
 */
async function printing(windows: Window[]) {
  const since = windows[0]!.from
  const [submitted, settled, trained, rejections] = await Promise.all([
    prisma.printRequest.findMany({
      where: { submittedAt: { gte: since }, status: { not: PrintRequestStatus.DRAFT } },
      select: { submittedAt: true, userId: true },
    }),
    prisma.printRequest.findMany({
      where: {
        settledAt: { gte: since },
        status: { in: [PrintRequestStatus.DONE, PrintRequestStatus.REJECTED] },
      },
      select: {
        status: true,
        settledAt: true,
        submittedAt: true,
        createdAt: true,
        gramsUsed: true,
        estimatedSeconds: true,
        startedAt: true,
      },
    }),
    prisma.user.findMany({
      where: { slicerTrainedAt: { gte: since } },
      select: { slicerTrainedAt: true },
    }),
    prisma.printRequest.findMany({
      where: { status: PrintRequestStatus.REJECTED, settledAt: { not: null } },
      orderBy: { settledAt: 'desc' },
      take: RECENT_REJECTIONS,
      select: {
        id: true,
        fileName: true,
        settledAt: true,
        startedAt: true,
        officerNote: true,
        project: { select: { title: true } },
      },
    }),
  ])

  const terms = windows.map((w) => {
    const asked = submitted.filter((p) => bucket([w], p.submittedAt) === 0)
    const done = settled.filter(
      (p) => p.status === PrintRequestStatus.DONE && bucket([w], p.settledAt) === 0,
    )
    const rejected = settled.filter(
      (p) => p.status === PrintRequestStatus.REJECTED && bucket([w], p.settledAt) === 0,
    )
    const turnaround = done.map(
      (p) => (p.settledAt!.getTime() - (p.submittedAt ?? p.createdAt).getTime()) / 3_600_000,
    )
    const middle = median(turnaround)
    return {
      submitted: asked.length,
      members: new Set(asked.map((p) => p.userId)).size,
      done: done.length,
      rejected: rejected.length,
      stopped: rejected.filter((p) => p.startedAt !== null).length,
      grams: Math.round(done.reduce((sum, p) => sum + (p.gramsUsed?.toNumber() ?? 0), 0)),
      // Only sliced prints carry an estimate, so none of them means unknown rather than 0.
      printHours: done.some((p) => p.estimatedSeconds !== null)
        ? round1(done.reduce((sum, p) => sum + (p.estimatedSeconds ?? 0), 0) / 3600)
        : null,
      medianTurnaroundHours: middle === null ? null : round1(middle),
      trained: trained.filter((u) => bucket([w], u.slicerTrainedAt) === 0).length,
    }
  })

  return {
    terms,
    recentRejections: rejections.map((p) => ({
      id: p.id,
      fileName: p.fileName,
      settledAt: p.settledAt!,
      stopped: p.startedAt !== null,
      note: p.officerNote,
      project: p.project?.title ?? null,
    })),
  }
}

/** How many of the latest rejections the printing tab lists, with the officer's reason. */
export const RECENT_REJECTIONS = 8

// ---------------------------------------------------------------- equipment

async function equipment(windows: Window[], now: Date) {
  const since = windows[0]!.from
  const [loans, overdue, top] = await Promise.all([
    prisma.equipmentLoan.findMany({
      where: {
        OR: [{ requestedAt: { gte: since } }, { checkedOutAt: { gte: since } }, { returnedAt: { gte: since } }],
      },
      select: {
        requestedAt: true,
        checkedOutAt: true,
        returnedAt: true,
        dueAt: true,
        userId: true,
      },
    }),
    prisma.equipmentLoan.count({
      where: { status: LoanStatus.CHECKED_OUT, dueAt: { lt: now } },
    }),
    prisma.equipmentLoan.groupBy({
      by: ['equipmentId'],
      where: { checkedOutAt: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { equipmentId: 'desc' } },
      take: 5,
    }),
  ])

  const names = new Map(
    (
      await prisma.equipment.findMany({
        where: { id: { in: top.map((t) => t.equipmentId) } },
        select: { id: true, name: true },
      })
    ).map((e) => [e.id, e.name]),
  )

  const terms = windows.map((w) => {
    const out = loans.filter((l) => bucket([w], l.checkedOutAt) === 0)
    const back = loans.filter((l) => bucket([w], l.returnedAt) === 0)
    return {
      requested: loans.filter((l) => bucket([w], l.requestedAt) === 0).length,
      checkedOut: out.length,
      borrowers: new Set(out.map((l) => l.userId)).size,
      returned: back.length,
      returnedLate: back.filter((l) => l.dueAt && l.returnedAt! > l.dueAt).length,
    }
  })

  return {
    overdueNow: overdue,
    mostBorrowed: top.map((t) => ({
      id: t.equipmentId,
      name: names.get(t.equipmentId) ?? '—',
      loans: t._count._all,
    })),
    terms,
  }
}

// ----------------------------------------------------------------- activity

async function activity(windows: Window[], now: Date) {
  const since = windows[0]!.from
  const [projects, seats, events, messages, health] = await Promise.all([
    prisma.projectSemester.findMany({
      where: { termYear: { gte: windows[0]!.year } },
      select: { termYear: true, termSeason: true },
    }),
    rosters(windows[0]!.year),
    prisma.event.findMany({
      where: { published: true, startsAt: { gte: since } },
      select: { startsAt: true, projectId: true },
    }),
    prisma.contactMessage.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true },
    }),
    projectHealth(windows.at(-1)!, now),
  ])

  const terms = windows.map((w) => {
    const inTerm = (t: { termYear: number; termSeason: Season }) =>
      t.termYear === w.year && t.termSeason === w.season
    const held = events.filter((e) => bucket([w], e.startsAt) === 0)
    return {
      projects: projects.filter(inTerm).length,
      projectSeats: seats.filter(inTerm).length,
      clubEvents: held.filter((e) => e.projectId === null).length,
      projectEvents: held.filter((e) => e.projectId !== null).length,
      contactMessages: messages.filter((m) => bucket([w], m.createdAt) === 0).length,
    }
  })

  return { terms, projects: health }
}

/**
 * The running projects, each with what shows it is alive: who is on it, the meetings its
 * schedule has held (cancelled ones left out), its published events and its print requests, all
 * from the semester's start to now. The page flags the ones missing a lead, members or both
 * meetings and events.
 */
async function projectHealth(w: Window, now: Date) {
  const projects = await prisma.project.findMany({
    // Not by the semester they're on: between two of them that's still the last one.
    where: { status: ProjectStatus.IN_PROGRESS, mergedIntoId: null },
    orderBy: { title: 'asc' },
    select: {
      ...meetingProjectSelect,
      members: { select: { rank: true } },
      _count: {
        select: {
          events: { where: { published: true, startsAt: { gte: w.from, lte: now } } },
          printRequests: { where: { submittedAt: { gte: w.from, lte: now } } },
        },
      },
    },
  })
  const meetings = await expandMeetings(projects, w.from, now)
  const held = new Map<string, number>()
  for (const m of meetings) {
    if (!m.cancelled) held.set(m.projectId, (held.get(m.projectId) ?? 0) + 1)
  }

  return projects.map((p) => ({
    id: p.id,
    slug: p.slug,
    title: p.title,
    leads: p.members.filter((m) => m.rank === ProjectMemberRank.PROJECT_LEAD).length,
    members: p.members.length,
    meetings: held.get(p.id) ?? 0,
    events: p._count.events,
    prints: p._count.printRequests,
  }))
}

// ------------------------------------------------------------------- survey

/**
 * Each choice question's answers among each semester's members, for the last four semesters whose
 * members are known, and among everyone who has answered. The questions are rows officers edit,
 * so nothing here knows what they ask. Answers are today's, so a semester's column is what its
 * members say now, not what they said then.
 */
async function survey(windows: Window[], cov: Coverage) {
  const questions = await prisma.surveyQuestion.findMany({
    where: {
      archivedAt: null,
      kind: { in: [SurveyQuestionKind.SINGLE_CHOICE, SurveyQuestionKind.MULTI_CHOICE] },
    },
    orderBy: { position: 'asc' },
    select: {
      id: true,
      prompt: true,
      kind: true,
      options: {
        where: { archivedAt: null },
        orderBy: { position: 'asc' },
        select: { id: true, label: true },
      },
      answers: {
        select: { survey: { select: { userId: true } }, picked: { select: { optionId: true } } },
      },
    },
  })
  const shown = windows.flatMap((_, i) => (cov.members[i] ? [i] : [])).slice(-4)

  return {
    terms: shown,
    questions: questions.map((q) => {
      const picks = new Map(q.answers.map((a) => [a.survey.userId, a.picked.map((p) => p.optionId)]))
      return {
        id: q.id,
        prompt: q.prompt,
        multi: q.kind === SurveyQuestionKind.MULTI_CHOICE,
        options: q.options,
        terms: shown.map((i) => tally(q.options, picks, cov.members[i]!)),
        everyone: tally(q.options, picks, picks.keys()),
      }
    }),
  }
}

/**
 * How many of `people` answered, and how many picked each option. Someone who answered "none of
 * these" counts as answering and picks nothing.
 */
export function tally(
  options: { id: string }[],
  picks: Map<string, string[]>,
  people: Iterable<string>,
) {
  const counts = options.map(() => 0)
  let answered = 0
  for (const id of people) {
    const chosen = picks.get(id)
    if (!chosen) continue
    answered++
    options.forEach((o, n) => {
      if (chosen.includes(o.id)) counts[n]!++
    })
  }
  return { answered, counts }
}

/** Everything the desk shows, in one read. */
export async function statistics(now: Date = new Date()) {
  const windows = await termWindows(now)
  const cov = await coverage(windows)
  const [m, act, l, money_, p, e, a, s] = await Promise.all([
    members(windows, now, cov),
    active(windows, cov),
    lab(windows, now),
    money(windows),
    printing(windows),
    equipment(windows, now),
    activity(windows, now),
    survey(windows, cov),
  ])

  return {
    generatedAt: now,
    terms: windows,
    members: { ...m, retention: retention(windows, cov), active: act },
    lab: l,
    money: money_,
    printing: p,
    equipment: e,
    activity: a,
    survey: s,
  }
}
