import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { createSession } from '../auth/session.js'
import { prisma } from '../core/db.js'
import { env } from '../core/env.js'
import { Season, UserRole } from '../generated/prisma/enums.js'
import { clearCalendarCache } from '../membership/semester.js'
import {
  type Coverage,
  TERMS_SHOWN,
  bucket,
  overlapHours,
  retention,
  statistics,
  tally,
  termWindows,
  weekGrid,
} from './statistics.js'
import { forgetVisits, noteVisit } from './termVisits.js'

/**
 * The statistics desk reads the whole database, so nothing here asserts a count. Each case
 * reads the figures, adds prefixed fixtures, reads again at the same `now`, and checks the
 * difference is exactly what it added.
 */

const PREFIX = 'test-stats-'
const PAID_THROUGH = new Date(2099, 11, 31)

const clearRows = async () => {
  await prisma.sponsorContribution.deleteMany({
    where: { sponsor: { name: { startsWith: PREFIX } } },
  })
  await prisma.sponsor.deleteMany({ where: { name: { startsWith: PREFIX } } })
  await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } })
  await prisma.labSession.deleteMany({
    where: { openedBy: { email: { startsWith: PREFIX } } },
  })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
}

let officerId = ''
let memberId = ''
let officerCookie = ''
let memberCookie = ''

beforeEach(async () => {
  // Fixed fallback dates: nothing here calls UCF.
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('nope', { status: 503 }))))
  clearCalendarCache()
  await clearRows()

  const [officer, member] = await Promise.all(
    (['officer', 'member'] as const).map((who) =>
      prisma.user.create({
        data: {
          fullName: `Stats ${who}`,
          email: `${PREFIX}${who}@ucf.edu`,
          role: who === 'officer' ? UserRole.OFFICER : UserRole.MEMBER,
          duesPaidThrough: PAID_THROUGH,
        },
      }),
    ),
  )
  officerId = officer!.id
  memberId = member!.id
  officerCookie = `${env.SESSION_COOKIE_NAME}=${(await createSession(officer!.id)).token}`
  memberCookie = `${env.SESSION_COOKIE_NAME}=${(await createSession(member!.id)).token}`
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearCalendarCache()
  forgetVisits()
})

afterAll(async () => {
  await clearRows()
})

describe('the semester windows', () => {
  it('runs back three years, oldest first, with no gaps, ending in the current term', async () => {
    const now = new Date()
    const windows = await termWindows(now)

    expect(windows).toHaveLength(TERMS_SHOWN)
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i]!.from.getTime()).toBe(windows[i - 1]!.to.getTime() + 1)
    }
    expect(bucket(windows, now)).toBe(windows.length - 1)
  })

  it('clips a span to a window', () => {
    const w = {
      year: 2030,
      season: Season.FALL,
      from: new Date('2030-08-01T00:00:00Z'),
      to: new Date('2030-12-31T00:00:00Z'),
    }
    expect(overlapHours(w, new Date('2030-07-31T22:00:00Z'), new Date('2030-08-01T03:00:00Z'))).toBe(3)
    expect(overlapHours(w, new Date('2031-01-02T00:00:00Z'), new Date('2031-01-03T00:00:00Z'))).toBe(0)
  })
})

describe('GET /api/officer/statistics', () => {
  it('is for officers only', async () => {
    expect((await app.request('/api/officer/statistics')).status).toBe(401)
    expect(
      (await app.request('/api/officer/statistics', { headers: { cookie: memberCookie } })).status,
    ).toBe(403)

    const response = await app.request('/api/officer/statistics', {
      headers: { cookie: officerCookie },
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { terms: unknown[]; members: { terms: unknown[] } }
    expect(body.terms).toHaveLength(TERMS_SHOWN)
    expect(body.members.terms).toHaveLength(TERMS_SHOWN)
  })
})

describe('the figures', () => {
  it('counts a lab session by the hours inside the semester', async () => {
    const now = new Date()
    const before = await statistics(now)
    const last = before.terms.length - 1
    // Two hours that ended an hour ago, inside the current term's window.
    const openedAt = new Date(now.getTime() - 3 * 3_600_000)
    await prisma.labSession.create({
      data: {
        openedAt,
        openedById: officerId,
        closedAt: new Date(now.getTime() - 3_600_000),
        closedById: officerId,
        closeReason: 'OFFICER',
      },
    })

    const after = await statistics(now)
    // Unknown before the first session, so a fresh log starts from nothing.
    expect(after.lab.terms[last]!.hours! - (before.lab.terms[last]!.hours ?? 0)).toBeCloseTo(2, 1)
    expect(after.lab.terms[last]!.sessions! - (before.lab.terms[last]!.sessions ?? 0)).toBe(1)
    expect(after.lab.allTimeHours - before.lab.allTimeHours).toBeCloseTo(2, 1)
  })

  it('totals sponsorship cash and keeps in-kind apart', async () => {
    const now = new Date()
    const before = await statistics(now)
    const last = before.terms.length - 1
    const sponsor = await prisma.sponsor.create({ data: { name: `${PREFIX}acme` } })
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`)
    await prisma.sponsorContribution.createMany({
      data: [
        { sponsorId: sponsor.id, amountCents: 50_000, receivedOn: today },
        { sponsorId: sponsor.id, amountCents: 12_000, inKind: true, receivedOn: today },
      ],
    })

    const after = await statistics(now)
    const was = before.money.terms[last]!
    const is = after.money.terms[last]!
    expect(is.sponsorCash! - (was.sponsorCash ?? 0)).toBe(50_000)
    expect(is.sponsorInKind! - (was.sponsorInKind ?? 0)).toBe(12_000)
    expect(is.total! - (was.total ?? 0)).toBe(50_000)
    expect(after.money.sponsors.find((s) => s.name === `${PREFIX}acme`)).toEqual({
      id: sponsor.id,
      name: `${PREFIX}acme`,
      cash: 50_000,
      inKind: 12_000,
    })
  })

  it('answers null, not zero, for semesters before the lab log began', async () => {
    const now = new Date()
    // A session in the current term makes the log's start this term at the latest.
    await prisma.labSession.create({
      data: { openedAt: new Date(now.getTime() - 3_600_000), openedById: officerId, closedAt: now },
    })
    const stats = await statistics(now)
    const since = stats.lab.since!
    stats.terms.forEach((w, i) => {
      if (new Date(w.to) < since) expect(stats.lab.terms[i]!.hours).toBeNull()
    })
    expect(stats.lab.terms.at(-1)!.hours).not.toBeNull()
  })

  it('counts a signup in the semester it happened', async () => {
    const now = new Date(Date.now() + 60_000)
    const before = await statistics(now)
    const last = before.terms.length - 1
    await prisma.user.create({
      data: { fullName: 'Stats newcomer', email: `${PREFIX}new@ucf.edu` },
    })

    const after = await statistics(now)
    expect(after.members.terms[last]!.signups - before.members.terms[last]!.signups).toBe(1)
  })
})

describe('retention', () => {
  // Fall, spring, summer, fall: the summer is never known, and a year on from fall is fall.
  const windows = [
    { year: 2030, season: Season.FALL },
    { year: 2031, season: Season.SPRING },
    { year: 2031, season: Season.SUMMER },
    { year: 2031, season: Season.FALL },
  ].map((t, i) => ({
    ...t,
    from: new Date(Date.UTC(2030, 7 + i * 4, 1)),
    to: new Date(Date.UTC(2030, 11 + i * 4, 1)),
  }))
  const set = (...ids: string[]) => new Set(ids)
  const members = [set('a', 'b', 'c', 'd'), set('a', 'b', 'e'), null, set('a', 'e', 'f')]
  const cov: Coverage = { since: windows[0]!.from, paid: members, granted: members.map(() => set()), members }

  it('follows each semester into the next paid one, skipping summer, and a year on', () => {
    const rows = retention(windows, cov)
    expect(rows[0]).toEqual({ members: 4, keptNext: 2, keptYear: 1, new: null, newKeptNext: null })
    // e is new in spring and stays into fall.
    expect(rows[1]).toEqual({ members: 3, keptNext: 2, keptYear: null, new: 1, newKeptNext: 1 })
    expect(rows[2]!.members).toBeNull()
    expect(rows[3]).toEqual({ members: 3, keptNext: null, keptYear: null, new: 1, newKeptNext: null })
  })
})

describe('the lab week', () => {
  it('spreads an opening over the campus hours it covered', () => {
    // Monday 2 June 2031, 6:30 to 8:00 pm in Orlando (EDT, UTC-4).
    const openedAt = new Date('2031-06-02T22:30:00Z')
    const closedAt = new Date('2031-06-03T00:00:00Z')
    const from = new Date('2031-06-02T00:00:00Z')
    const to = new Date('2031-06-16T00:00:00Z')
    const grid = weekGrid([{ openedAt, closedAt }], from, to, to)

    // Two of every hour of the week in a fortnight.
    expect(grid.slots.flat().every((n) => n === 2)).toBe(true)
    expect(grid.hours[0]![18]).toBe(0.5)
    expect(grid.hours[0]![19]).toBe(1)
    expect(grid.hours.flat().reduce((a, b) => a + b, 0)).toBe(1.5)
  })

  it('clips an opening to the stretch asked about', () => {
    const grid = weekGrid(
      [{ openedAt: new Date('2031-06-02T12:00:00Z'), closedAt: new Date('2031-06-02T16:00:00Z') }],
      new Date('2031-06-02T14:00:00Z'),
      new Date('2031-06-02T15:00:00Z'),
      new Date('2031-06-03T00:00:00Z'),
    )
    expect(grid.hours.flat().reduce((a, b) => a + b, 0)).toBe(1)
  })

  it('counts each hour of the week as often as the range holds it', () => {
    // Tuesday 6 pm (EST) to the Wednesday three weeks later: four Tuesday 6 pm hours, not three.
    const grid = weekGrid([], new Date('2031-11-18T23:00:00Z'), new Date('2031-12-10T23:00:00Z'), new Date())
    expect(grid.slots[1]![18]).toBe(4)
    expect(grid.slots[0]![18]).toBe(3)
  })
})

describe('the survey tally', () => {
  it('counts answers among the people asked about only', () => {
    const options = [{ id: 'x' }, { id: 'y' }]
    const picks = new Map([
      ['a', ['x']],
      ['b', ['x', 'y']],
      ['c', []],
      ['d', ['y']],
    ])
    expect(tally(options, picks, ['a', 'b', 'c', 'z'])).toEqual({ answered: 3, counts: [2, 1] })
  })
})

describe('the new figures', () => {
  const term = async (now: Date) => {
    const w = (await termWindows(now)).at(-1)!
    return { termYear: w.year, termSeason: w.season }
  }

  it('counts a member signing in once per semester, and a print, towards active members', async () => {
    const now = new Date()
    const current = await term(now)
    // A visit from long ago, so the log began before this semester and its sign-ins are known.
    await prisma.termVisit.create({
      data: { userId: memberId, termYear: 2000, termSeason: 'FALL', firstAt: new Date(2000, 8, 1) },
    })
    // Active counts members only: the officer pays for this semester.
    await prisma.duesPayment.create({
      data: {
        userId: officerId,
        plan: 'SEMESTER',
        amountCents: 2000,
        status: 'SUCCEEDED',
        stripePaymentIntentId: `${PREFIX}${officerId}`,
        paidAt: new Date(now.getTime() - 300_000),
        coversThrough: PAID_THROUGH,
        ...current,
      },
    })
    const before = await statistics(now)
    const was = before.members.active.terms.at(-1)!

    await noteVisit(officerId, new Date(now.getTime() - 60_000))
    await noteVisit(officerId, new Date(now.getTime() - 30_000))
    expect(await prisma.termVisit.count({ where: { userId: officerId } })).toBe(1)

    await prisma.printRequest.create({
      data: {
        userId: officerId,
        fileName: `${PREFIX}part.stl`,
        fileSize: 1,
        submittedAt: new Date(now.getTime() - 60_000),
        ...(await term(now)),
      },
    })

    const is = (await statistics(now)).members.active.terms.at(-1)!
    // Summer has no dues, so no members to count.
    if (current.termSeason === 'SUMMER') return expect(is.active).toBeNull()
    expect(is.signedIn! - was.signedIn!).toBe(1)
    expect(is.printed! - was.printed!).toBe(1)
    // The same person both times, so one more active member, not two.
    expect(is.active! - was.active!).toBe(1)
    expect(is.idle! - was.idle!).toBe(-1)
  })

  it('counts the people filed on a past semester, account or no account', async () => {
    const now = new Date()
    const last = (await termWindows(now)).at(-2)!
    const at = async () => (await statistics(now)).activity.terms.at(-2)!
    const before = await at()

    await prisma.project.create({
      data: {
        slug: `${PREFIX}filed`,
        title: `${PREFIX}Filed`,
        ...(await term(now)),
        semesters: {
          create: {
            termYear: last.year,
            termSeason: last.season,
            people: { create: [{ name: 'Filed One', userId: memberId }, { name: 'Filed Two' }] },
          },
        },
      },
    })

    const after = await at()
    expect(after.projects - before.projects).toBe(1)
    expect(after.projectSeats - before.projectSeats).toBe(2)
  })

  it('records a visit from GET /api/auth/me', async () => {
    const response = await app.request('/api/auth/me', { headers: { cookie: officerCookie } })
    expect(response.status).toBe(200)
    await vi.waitFor(async () => {
      expect(await prisma.termVisit.count({ where: { userId: officerId } })).toBe(1)
    })
  })

  it('tells a stopped print from a declined one, and lists it with its reason', async () => {
    const now = new Date()
    const before = await statistics(now)
    const was = before.printing.terms.at(-1)!
    const at = new Date(now.getTime() - 1000)
    const base = {
      userId: officerId,
      fileSize: 1,
      status: 'REJECTED' as const,
      submittedAt: at,
      settledAt: at,
      ...(await term(now)),
    }
    await prisma.printRequest.create({ data: { ...base, fileName: `${PREFIX}declined.stl` } })
    const stopped = await prisma.printRequest.create({
      data: { ...base, fileName: `${PREFIX}stopped.stl`, startedAt: at, officerNote: 'Spaghetti' },
    })

    const after = await statistics(now)
    const is = after.printing.terms.at(-1)!
    expect(is.rejected - was.rejected).toBe(2)
    expect(is.stopped - was.stopped).toBe(1)
    expect(after.printing.recentRejections).toContainEqual(
      expect.objectContaining({ id: stopped.id, stopped: true, note: 'Spaghetti' }),
    )
  })

  it("reports a project's lead, members and events this semester", async () => {
    const now = new Date()
    const project = await prisma.project.create({
      data: { slug: `${PREFIX}rover`, title: `${PREFIX}rover`, ...(await term(now)) },
    })
    await prisma.projectMember.create({
      data: { projectId: project.id, userId: officerId, rank: 'PROJECT_LEAD' },
    })
    await prisma.event.create({
      data: {
        slug: `${PREFIX}demo`,
        title: `${PREFIX}demo`,
        projectId: project.id,
        published: true,
        startsAt: new Date(now.getTime() - 3_600_000),
      },
    })

    const row = (await statistics(now)).activity.projects.find((p) => p.id === project.id)
    expect(row).toMatchObject({ leads: 1, members: 1, events: 1, meetings: 0, prints: 0 })
  })
})
