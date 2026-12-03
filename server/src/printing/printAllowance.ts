import { prisma } from '../core/db.js'
import { env } from '../core/env.js'
import type { Prisma } from '../generated/prisma/client.js'
import { PrintRequestStatus } from '../generated/prisma/enums.js'
import type { Season } from '../generated/prisma/enums.js'
import { currentTerm, getTerm } from '../membership/semester.js'
import type { Term } from '../membership/semester.js'

/**
 * How much material a member has left for their own prints this term.
 *
 * Nothing here is stored. The balance is the club's number minus the grams an officer recorded on
 * that member's finished personal prints for the term — counted at the moment it's asked for, the
 * way `EquipmentLoan` availability is `quantity` minus the loans holding a unit. A balance column
 * would go wrong quietly, and the per-semester reset would become a sweep somebody has to
 * remember to run in August, on a date UCF is free to move.
 *
 * Three parts of the rule, each a `where` clause:
 *
 * - Personal only. A print for a project is uncapped by the club's decision, so it isn't merely
 *   exempt from the subtraction, it isn't in the query at all.
 * - Finished only. The grams are spent when the thing is printed, not when it's asked for.
 * - This term only, by the request's frozen `termYear`/`termSeason` — which makes "resets each
 *   semester" a comparison of two enum values rather than date arithmetic.
 *
 * The term is `currentTerm`, not `billableTerm`, and that's the one place on the site where
 * summer is a term in its own right. Dues skip summer because the club doesn't charge for it; the
 * allowance doesn't, because every semester resets it and summer is a semester.
 */
export interface PrintAllowance {
  /** The club's figure for one term, from configuration. */
  limitGrams: number
  /** Grams already spent on finished personal prints this term. */
  usedGrams: number
  /**
   * What is left. **Allowed to be negative**, and deliberately not clamped: an
   * officer can knowingly print past somebody's allowance, and a balance that
   * bottomed out at zero would hide exactly the case the override exists for.
   */
  remainingGrams: number
  /**
   * Orca's estimates for personal plates sent this term and not yet finished. Not in
   * `remainingGrams`, which is what's been printed, but counted before a new print is charged
   * (`printFees.ts`), or a member could queue several big prints while still under.
   */
  heldGrams: number
  /** The term this balance belongs to, so a page can name when it resets. */
  term: Term
}

/**
 * Grams to the hundredth, the column's precision. Arithmetic on two such figures in floating point
 * can come out as 0.30000000000000004, so anything sent or compared goes through this.
 */
export const roundGrams = (grams: number): number => Math.round(grams * 100) / 100

/** Summed in Postgres as `numeric`, so exact; only the subtraction happens out here. */
const build = (spent: Prisma.Decimal | null, held: number | null, term: Term): PrintAllowance => {
  const usedGrams = spent === null ? 0 : spent.toNumber()
  return {
    limitGrams: env.PERSONAL_PRINT_GRAMS,
    usedGrams,
    remainingGrams: roundGrams(env.PERSONAL_PRINT_GRAMS - usedGrams),
    heldGrams: roundGrams(held ?? 0),
    term,
  }
}

/** The `where` all of this turns on, in one place so the two readers agree. */
const spentIn = (term: TermKey) => ({
  projectId: null,
  status: PrintRequestStatus.DONE,
  termYear: term.termYear,
  termSeason: term.termSeason,
})

/** Sent and not finished: a plate's estimate holds its grams until an officer records the real figure. */
const heldIn = (term: TermKey) => ({
  projectId: null,
  status: { in: [PrintRequestStatus.PENDING, PrintRequestStatus.PRINTING] },
  termYear: term.termYear,
  termSeason: term.termSeason,
})

/**
 * A term as a `PrintRequest` stores it.
 *
 * Which term a balance is about isn't always the one it is now. A request carries the term it was
 * made in, frozen, and that's the bucket its grams land in whenever an officer settles it — so a
 * print asked for in December and finished in January is charged to the fall, and the check that
 * it fits has to look at the fall too.
 */
export interface TermKey {
  termYear: number
  termSeason: Season
}

/** One member's balance in one named term. */
export async function allowanceIn(
  userId: string,
  term: TermKey,
): Promise<PrintAllowance> {
  const [spent, held, dates] = await Promise.all([
    prisma.printRequest.aggregate({
      where: { userId, ...spentIn(term) },
      _sum: { gramsUsed: true },
    }),
    prisma.printRequest.aggregate({
      where: { userId, ...heldIn(term) },
      _sum: { estimatedGrams: true },
    }),
    getTerm(term.termYear, term.termSeason),
  ])

  return build(spent._sum.gramsUsed, held._sum.estimatedGrams, dates)
}

/** One member's balance for the term we are in now — the member's own view. */
export async function allowanceFor(
  userId: string,
  now: Date = new Date(),
): Promise<PrintAllowance> {
  const term = await currentTerm(now)

  return allowanceIn(userId, { termYear: term.year, termSeason: term.season })
}

/** How a `(person, term)` pair keys the map below. */
export const allowanceKey = (userId: string, term: TermKey): string =>
  `${userId}:${term.termYear}:${term.termSeason}`

/**
 * The same answer for a whole queue, in one query.
 *
 * The officer queue draws up to a hundred rows and wants a balance beside each personal one.
 * Asking per row is the N+1 that turns a fast page slow without anybody noticing, so this is a
 * single `groupBy`.
 *
 * Grouped by term as well as by person, because a queue can hold requests from either side of a
 * semester boundary. Every pair asked about is in the map, including people who have spent
 * nothing: a caller should get a balance rather than an `undefined` it has to know means zero.
 */
export async function allowancesFor(
  pairs: ({ userId: string } & TermKey)[],
): Promise<Map<string, PrintAllowance>> {
  const unique = new Map(
    pairs.map((pair) => [allowanceKey(pair.userId, pair), pair]),
  )

  if (unique.size === 0) return new Map()

  const wanted = [...unique.values()]

  const [spent, held, terms] = await Promise.all([
    prisma.printRequest.groupBy({
      by: ['userId', 'termYear', 'termSeason'],
      where: { OR: wanted.map((pair) => ({ userId: pair.userId, ...spentIn(pair) })) },
      _sum: { gramsUsed: true },
    }),
    prisma.printRequest.groupBy({
      by: ['userId', 'termYear', 'termSeason'],
      where: { OR: wanted.map((pair) => ({ userId: pair.userId, ...heldIn(pair) })) },
      _sum: { estimatedGrams: true },
    }),
    // Distinct terms only — a live queue has one or two, and `getTerm` is
    // served from the day-long calendar cache besides.
    Promise.all(
      [...new Map(wanted.map((p) => [`${p.termYear}:${p.termSeason}`, p])).values()].map(
        async (pair) =>
          [
            `${pair.termYear}:${pair.termSeason}`,
            await getTerm(pair.termYear, pair.termSeason),
          ] as const,
      ),
    ),
  ])

  const dates = new Map(terms)
  const used = new Map(
    spent.map((row) => [allowanceKey(row.userId, row), row._sum.gramsUsed]),
  )
  const holding = new Map(
    held.map((row) => [allowanceKey(row.userId, row), row._sum.estimatedGrams]),
  )

  return new Map(
    wanted.map((pair) => {
      const key = allowanceKey(pair.userId, pair)
      // Non-null: every distinct term in `wanted` was just looked up above.
      const term = dates.get(`${pair.termYear}:${pair.termSeason}`)!

      return [key, build(used.get(key) ?? null, holding.get(key) ?? null, term)]
    }),
  )
}
