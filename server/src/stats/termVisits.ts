import { prisma } from '../core/db.js'
import { currentTerm, type Term } from '../membership/semester.js'

/**
 * Records that somebody used the site signed in this semester, for the statistics desk's active
 * members. `GET /api/auth/me` calls it, since the site asks that on every page load.
 *
 * One row per person per term, so this writes at most once each; the set below skips even the
 * insert after the first time this process has seen them. It never throws: a lost visit costs
 * one person in a count, and `/auth/me` must not fail over it.
 */

let term: Term | null = null
const seen = new Set<string>()

export async function noteVisit(userId: string, now: Date = new Date()): Promise<void> {
  try {
    if (!term || now > term.endsAt) {
      term = await currentTerm(now)
      seen.clear()
    }
    if (seen.has(userId)) return
    await prisma.termVisit.createMany({
      data: [{ userId, termYear: term.year, termSeason: term.season, firstAt: now }],
      skipDuplicates: true,
    })
    seen.add(userId)
  } catch {
    // Counted next time instead.
  }
}

/** For tests, which change the clock and the rows underneath it. */
export function forgetVisits(): void {
  term = null
  seen.clear()
}
