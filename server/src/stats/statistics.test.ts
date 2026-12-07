import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { createSession } from '../auth/session.js'
import { prisma } from '../core/db.js'
import { env } from '../core/env.js'
import { Season, UserRole } from '../generated/prisma/enums.js'
import { clearCalendarCache } from '../membership/semester.js'
import { TERMS_SHOWN, bucket, overlapHours, statistics, termWindows } from './statistics.js'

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
  await prisma.labSession.deleteMany({
    where: { openedBy: { email: { startsWith: PREFIX } } },
  })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
}

let officerId = ''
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
  officerCookie = `${env.SESSION_COOKIE_NAME}=${(await createSession(officer!.id)).token}`
  memberCookie = `${env.SESSION_COOKIE_NAME}=${(await createSession(member!.id)).token}`
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearCalendarCache()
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
