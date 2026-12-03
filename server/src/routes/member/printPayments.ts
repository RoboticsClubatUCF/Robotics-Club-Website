import { Hono } from 'hono'
import { z } from 'zod'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { rateLimit } from '../../core/rateLimit.js'
import { validate } from '../../core/validate.js'
import { PrintPaymentStatus } from '../../generated/prisma/enums.js'
import {
  checkoutOwed,
  paymentsEnabled,
  syncPrintPayment,
} from '../../printing/printPayments.js'

/**
 * Fees for personal prints past the allowance (`printing/printFees.ts`).
 *
 *   GET  /api/print/payments                -> fees billed after a print and still owed, and paid ones
 *   POST /api/print/payments/:id/checkout   -> a Stripe payment intent for an owed fee
 *   POST /api/print/payments/sync           -> ask Stripe how one turned out
 *
 * A plate's fee is quoted and paid from the slicer (`printDrafts.ts`); this page's half is the
 * resin bill and the sync both use. Not dues-gated: a lapsed member can still settle a bill.
 */
export const printPayments = new Hono<AuthEnv>()

const writes = rateLimit('printPay', 10)
const checks = rateLimit('printPaySync', 30)

printPayments.get('/payments', requireAuth, async (c) => {
  const user = c.get('user')
  const rows = await prisma.printPayment.findMany({
    where: {
      userId: user.id,
      OR: [
        { owedAfterPrint: true, status: PrintPaymentStatus.DUE },
        { status: { in: [PrintPaymentStatus.PAID, PrintPaymentStatus.REFUNDED] } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      status: true,
      grams: true,
      amountCents: true,
      refundedCents: true,
      receiptUrl: true,
      paidAt: true,
      createdAt: true,
      request: { select: { id: true, fileName: true } },
    },
  })
  return c.json({
    paymentsEnabled: paymentsEnabled(),
    payments: rows.map((row) => ({ ...row, grams: row.grams.toNumber() })),
  })
})

printPayments.post('/payments/:id/checkout', originGuard, requireAuth, writes, async (c) => {
  return c.json(await checkoutOwed(c.get('user'), c.req.param('id')))
})

printPayments.post(
  '/payments/sync',
  originGuard,
  requireAuth,
  checks,
  validate('json', z.object({ paymentIntentId: z.string().trim().min(1).max(255) })),
  async (c) => {
    const { paymentIntentId } = c.req.valid('json')
    return c.json(await syncPrintPayment(c.get('user').id, paymentIntentId))
  },
)
