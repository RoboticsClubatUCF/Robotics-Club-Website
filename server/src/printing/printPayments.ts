import { HTTPException } from 'hono/http-exception'
import type Stripe from 'stripe'
import { prisma } from '../core/db.js'
import { PrintPaymentStatus } from '../generated/prisma/enums.js'
import { stripe } from '../payments/stripe.js'
import { allowanceIn, roundGrams, type TermKey } from './printAllowance.js'
import { feeCentsFor, overGramsFor } from './printFees.js'

/**
 * Print fees at Stripe: quoting, checkout, crediting and refunds.
 *
 * The same rules as dues. The browser names a request, never a price; the amount is worked out
 * here and frozen on a `PrintPayment` row with the intent. Money is credited only from Stripe's
 * own account of an intent, through `applyPrintIntent`, which the page's sync and the webhook
 * both call and which is safe to run twice.
 */

/** What a personal print costs past the allowance, from the grams it's charged at. */
export interface PrintQuote {
  limitGrams: number
  /** Printed this term plus what sent plates are holding. */
  committedGrams: number
  grams: number
  overGrams: number
  feeCents: number
  /** Already paid on this request and not refunded. */
  paidCents: number
  dueCents: number
  /** False without Stripe keys: an officer collects the fee instead. */
  paymentsEnabled: boolean
}

export const paymentsEnabled = () => stripe !== null

/** Stripe won't take a card payment under 50 cents. */
const STRIPE_MIN_CENTS = 50

/**
 * What's left to pay. A plate edited after paying owes only the difference, and a difference
 * Stripe can't charge is let go rather than blocking the send.
 */
export function topUp(feeCents: number, paidCents: number): number {
  const due = Math.max(0, feeCents - paidCents)
  return paidCents > 0 && due < STRIPE_MIN_CENTS ? 0 : due
}

export async function paidCentsOn(requestId: string): Promise<number> {
  const paid = await prisma.printPayment.findMany({
    where: { requestId, status: PrintPaymentStatus.PAID },
    select: { amountCents: true, refundedCents: true },
  })
  return paid.reduce((sum, row) => sum + row.amountCents - row.refundedCents, 0)
}

export async function quoteFor(
  userId: string,
  term: TermKey,
  grams: number,
  requestId: string | null,
): Promise<PrintQuote> {
  const [allowance, paidCents] = await Promise.all([
    allowanceIn(userId, term),
    requestId ? paidCentsOn(requestId) : Promise.resolve(0),
  ])
  const committedGrams = roundGrams(allowance.usedGrams + allowance.heldGrams)
  const overGrams = overGramsFor(committedGrams, grams, allowance.limitGrams)
  const feeCents = feeCentsFor(overGrams)
  return {
    limitGrams: allowance.limitGrams,
    committedGrams,
    grams,
    overGrams,
    feeCents,
    paidCents,
    dueCents: topUp(feeCents, paidCents),
    paymentsEnabled: paymentsEnabled(),
  }
}

/**
 * A fee billed after a print (resin), still unpaid. Blocks the member's next personal print, but
 * only while the site takes cards: without them nothing here could clear it.
 */
export async function outstandingFee(userId: string) {
  if (!paymentsEnabled()) return null
  return prisma.printPayment.findFirst({
    where: { userId, owedAfterPrint: true, status: PrintPaymentStatus.DUE },
    select: {
      id: true,
      amountCents: true,
      grams: true,
      createdAt: true,
      request: { select: { id: true, fileName: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
}

export const OUTSTANDING_FEE = (cents: number) =>
  `Pay the ${dollars(cents)} you owe for your last print on the printing page first.`

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

function requireStripe(): Stripe {
  if (!stripe) {
    throw new HTTPException(503, {
      message: 'Card payments are not switched on yet. An officer will collect the fee.',
    })
  }
  return stripe
}

const OPEN_STATES = new Set<Stripe.PaymentIntent.Status>([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
])

export interface Checkout {
  clientSecret: string
  paymentIntentId: string
  amountCents: number
}

interface Payer {
  id: string
  email: string | null
}

/**
 * An intent for this row's amount: the one it already has while it can still be paid, otherwise a
 * new one. A paid or processing intent is never replaced, so two tabs can't charge twice.
 */
async function intentFor(
  client: Stripe,
  payer: Payer,
  row: { id: string; amountCents: number; grams: number; requestId: string | null; stripePaymentIntentId: string | null },
  description: string,
): Promise<Checkout> {
  if (row.stripePaymentIntentId) {
    const old = await client.paymentIntents.retrieve(row.stripePaymentIntentId)
    if (old.status === 'succeeded' || old.status === 'processing') {
      await applyPrintIntent(old)
      throw new HTTPException(409, {
        message:
          old.status === 'succeeded'
            ? 'That fee is already paid.'
            : 'Your last payment is still going through. Check back in a minute.',
      })
    }
    if (OPEN_STATES.has(old.status) && old.amount === row.amountCents && old.client_secret) {
      return { clientSecret: old.client_secret, paymentIntentId: old.id, amountCents: row.amountCents }
    }
    if (OPEN_STATES.has(old.status)) {
      await client.paymentIntents.cancel(old.id).catch((error: unknown) => {
        console.error(`print payment: could not cancel ${old.id}`, error)
      })
    }
  }

  const intent = await client.paymentIntents.create({
    amount: row.amountCents,
    currency: 'usd',
    automatic_payment_methods: { enabled: true },
    // `kind` routes the webhook here rather than to dues.
    metadata: {
      kind: 'print',
      paymentId: row.id,
      userId: payer.id,
      requestId: row.requestId ?? '',
      grams: String(row.grams),
    },
    description,
    ...(payer.email ? { receipt_email: payer.email } : {}),
  })
  if (!intent.client_secret) {
    throw new HTTPException(502, { message: 'Stripe did not return a usable payment. Please try again.' })
  }
  await prisma.printPayment.update({
    where: { id: row.id },
    data: { stripePaymentIntentId: intent.id },
  })
  return { clientSecret: intent.client_secret, paymentIntentId: intent.id, amountCents: row.amountCents }
}

/** Checkout for a draft's fee. The open row for the draft is reused, repriced if the plate changed. */
export async function checkoutDraft(
  payer: Payer,
  draft: { id: string; fileName: string },
  quote: PrintQuote,
): Promise<Checkout> {
  const client = requireStripe()
  if (quote.dueCents <= 0) {
    throw new HTTPException(409, { message: 'There is nothing to pay on this plate.' })
  }
  const open = await prisma.printPayment.findFirst({
    where: { requestId: draft.id, status: PrintPaymentStatus.DUE, owedAfterPrint: false },
    orderBy: { createdAt: 'desc' },
  })
  const row = open
    ? await prisma.printPayment.update({
        where: { id: open.id },
        data: { amountCents: quote.dueCents, grams: quote.overGrams },
      })
    : await prisma.printPayment.create({
        data: {
          userId: payer.id,
          requestId: draft.id,
          grams: quote.overGrams,
          amountCents: quote.dueCents,
        },
      })
  return intentFor(
    client,
    payer,
    { ...row, grams: row.grams.toNumber() },
    `RCCF 3D print, ${String(quote.overGrams)} g past the allowance (${draft.fileName})`,
  )
}

/** Checkout for a fee billed after a print. */
export async function checkoutOwed(payer: Payer, paymentId: string): Promise<Checkout> {
  const client = requireStripe()
  const row = await prisma.printPayment.findUnique({
    where: { id: paymentId },
    include: { request: { select: { fileName: true } } },
  })
  if (!row || row.userId !== payer.id || !row.owedAfterPrint) {
    throw new HTTPException(404, { message: 'No such payment.' })
  }
  if (row.status !== PrintPaymentStatus.DUE) {
    throw new HTTPException(409, { message: 'That fee is already settled.' })
  }
  return intentFor(
    client,
    payer,
    { ...row, grams: row.grams.toNumber() },
    `RCCF 3D print, ${row.grams.toString()} g past the allowance (${row.request?.fileName ?? 'print'})`,
  )
}

/** Whatever Stripe says about an intent, recorded. Idempotent; the webhook and sync race. */
export async function applyPrintIntent(
  intent: Pick<Stripe.PaymentIntent, 'id' | 'status'>,
  receiptUrl: string | null = null,
): Promise<{ status: PrintPaymentStatus; receiptUrl: string | null } | null> {
  const row = await prisma.printPayment.findUnique({
    where: { stripePaymentIntentId: intent.id },
  })
  if (!row) return null

  if (intent.status === 'succeeded') {
    const { count } = await prisma.printPayment.updateMany({
      where: { id: row.id, status: { in: [PrintPaymentStatus.DUE, PrintPaymentStatus.CANCELED] } },
      data: { status: PrintPaymentStatus.PAID, paidAt: new Date(), receiptUrl },
    })
    // Paid for a draft that was discarded, or sent as a project print, while the card was out.
    if (count > 0 && (row.status === PrintPaymentStatus.CANCELED || (row.requestId === null && !row.owedAfterPrint))) {
      await releasePayment(row.id)
    }
  } else if (intent.status === 'canceled' && row.status === PrintPaymentStatus.DUE) {
    // A resin fee is still owed; only the attempt went. A draft's row starts over at checkout.
    await prisma.printPayment.update({
      where: { id: row.id },
      data: row.owedAfterPrint
        ? { stripePaymentIntentId: null }
        : { status: PrintPaymentStatus.CANCELED },
    })
  }

  const now = await prisma.printPayment.findUniqueOrThrow({
    where: { id: row.id },
    select: { status: true, receiptUrl: true },
  })
  return now
}

/** Asks Stripe about an intent of this member's and records the answer. */
export async function syncPrintPayment(userId: string, paymentIntentId: string) {
  const client = requireStripe()
  const row = await prisma.printPayment.findUnique({
    where: { stripePaymentIntentId: paymentIntentId },
    select: { userId: true },
  })
  if (!row || row.userId !== userId) {
    throw new HTTPException(404, { message: 'No such payment.' })
  }
  const intent = await client.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] })
  const charge = intent.latest_charge
  const receipt = typeof charge === 'object' && charge ? (charge.receipt_url ?? null) : null
  // Non-null: the row was found above by this intent.
  return (await applyPrintIntent(intent, receipt))!
}

/**
 * Gives a fee back: refunds what's left of a paid one, or calls off one still due. Used when the
 * print it paid for won't happen (discarded, withdrawn, declined, or sent for a project).
 */
export async function releasePayment(paymentId: string, cents?: number): Promise<void> {
  const row = await prisma.printPayment.findUnique({ where: { id: paymentId } })
  if (!row) return

  if (row.status === PrintPaymentStatus.DUE) {
    if (row.stripePaymentIntentId && stripe) {
      await stripe.paymentIntents.cancel(row.stripePaymentIntentId).catch((error: unknown) => {
        console.error(`print payment: could not cancel ${String(row.stripePaymentIntentId)}`, error)
      })
    }
    await prisma.printPayment.update({
      where: { id: row.id },
      data: { status: PrintPaymentStatus.CANCELED },
    })
    return
  }

  if (row.status !== PrintPaymentStatus.PAID || !row.stripePaymentIntentId) return
  const left = row.amountCents - row.refundedCents
  const amount = Math.min(left, cents ?? left)
  if (amount <= 0) return
  if (!stripe) {
    console.error(`print payment: ${row.id} should be refunded ${dollars(amount)} but Stripe is not configured`)
    return
  }
  // The key makes a retry (the sweep, a second click) the same refund rather than another.
  await stripe.refunds.create(
    { payment_intent: row.stripePaymentIntentId, amount },
    { idempotencyKey: `print-refund:${row.id}:${String(row.refundedCents)}:${String(amount)}` },
  )
  const refundedCents = row.refundedCents + amount
  await prisma.printPayment.update({
    where: { id: row.id },
    data: {
      refundedCents,
      ...(refundedCents >= row.amountCents ? { status: PrintPaymentStatus.REFUNDED } : {}),
    },
  })
  console.log(`print payment: refunded ${dollars(amount)} on ${row.id}`)
}

/** Everything held on one request, given back. Failures are logged; the sweep tries again. */
export async function releaseRequestPayments(requestId: string): Promise<void> {
  const rows = await prisma.printPayment.findMany({
    where: {
      requestId,
      owedAfterPrint: false,
      status: { in: [PrintPaymentStatus.PAID, PrintPaymentStatus.DUE] },
    },
    select: { id: true },
  })
  for (const row of rows) {
    await releasePayment(row.id).catch((error: unknown) => {
      console.error(`print payment: could not release ${row.id}`, error)
    })
  }
}

/** Refunds what a request was paid past what it now costs, newest payment first. */
export async function refundExcess(requestId: string, cents: number): Promise<void> {
  let left = cents
  const rows = await prisma.printPayment.findMany({
    where: { requestId, status: PrintPaymentStatus.PAID },
    orderBy: { paidAt: 'desc' },
    select: { id: true, amountCents: true, refundedCents: true },
  })
  for (const row of rows) {
    if (left <= 0) break
    const amount = Math.min(left, row.amountCents - row.refundedCents)
    await releasePayment(row.id, amount)
    left -= amount
  }
}

/**
 * Fees whose request is gone (a discarded, withdrawn or expired draft) are given back. Called
 * after those deletions and on the API's ten-minute timer, which retries any refund that failed.
 */
export async function releaseOrphanPayments(): Promise<number> {
  const rows = await prisma.printPayment.findMany({
    where: {
      requestId: null,
      owedAfterPrint: false,
      status: { in: [PrintPaymentStatus.PAID, PrintPaymentStatus.DUE] },
    },
    select: { id: true },
    take: 50,
  })
  for (const row of rows) {
    await releasePayment(row.id).catch((error: unknown) => {
      console.error(`print payment: could not release ${row.id}`, error)
    })
  }
  return rows.length
}

/** Called after a webhook's `charge.refunded`, which also covers refunds made in Stripe's dashboard. */
export async function recordPrintRefund(intentId: string, amountRefunded: number, full: boolean) {
  await prisma.printPayment.updateMany({
    where: { stripePaymentIntentId: intentId },
    data: {
      refundedCents: amountRefunded,
      ...(full ? { status: PrintPaymentStatus.REFUNDED } : {}),
    },
  })
}
