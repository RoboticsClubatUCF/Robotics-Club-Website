import { Hono } from 'hono'
import { z } from 'zod'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { rateLimit } from '../../core/rateLimit.js'
import { validate } from '../../core/validate.js'
import { PrintCreditStatus } from '../../generated/prisma/enums.js'
import {
  checkoutTopUp,
  creditFor,
  paymentsEnabled,
  syncTopUp,
} from '../../printing/printCredit.js'
import {
  CREDIT_CENTS_PER_GRAM,
  TOP_UP_MAX_CENTS,
  TOP_UP_MIN_CENTS,
} from '../../printing/printFees.js'

/**
 * Print credit (`printing/printCredit.ts`).
 *
 *   GET  /api/print/credit           -> balance, what queued prints hold, and the history
 *   POST /api/print/credit/checkout  -> a Stripe payment intent to add credit
 *   POST /api/print/credit/sync      -> ask Stripe how a top-up turned out
 *
 * Not dues-gated: a lapsed member can still see and add to their credit.
 */
export const printCredit = new Hono<AuthEnv>()

const writes = rateLimit('printCredit', 10)
const checks = rateLimit('printCreditSync', 30)

printCredit.get('/credit', requireAuth, async (c) => {
  const user = c.get('user')
  const [standing, lines] = await Promise.all([
    creditFor(user.id),
    prisma.printCredit.findMany({
      where: { userId: user.id, status: PrintCreditStatus.SETTLED },
      orderBy: { settledAt: 'desc' },
      take: 50,
      select: {
        id: true,
        kind: true,
        amountCents: true,
        refundedCents: true,
        grams: true,
        label: true,
        receiptUrl: true,
        settledAt: true,
      },
    }),
  ])
  return c.json({
    ...standing,
    paymentsEnabled: paymentsEnabled(),
    minTopUpCents: TOP_UP_MIN_CENTS,
    maxTopUpCents: TOP_UP_MAX_CENTS,
    centsPerGram: CREDIT_CENTS_PER_GRAM,
    lines: lines.map((line) => ({ ...line, grams: line.grams?.toNumber() ?? null })),
  })
})

printCredit.post(
  '/credit/checkout',
  originGuard,
  requireAuth,
  writes,
  validate('json', z.object({ amountCents: z.number().int() })),
  async (c) => {
    return c.json(await checkoutTopUp(c.get('user'), c.req.valid('json').amountCents))
  },
)

printCredit.post(
  '/credit/sync',
  originGuard,
  requireAuth,
  checks,
  validate('json', z.object({ paymentIntentId: z.string().trim().min(1).max(255) })),
  async (c) => {
    return c.json(await syncTopUp(c.get('user').id, c.req.valid('json').paymentIntentId))
  },
)
