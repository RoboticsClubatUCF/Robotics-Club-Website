import { HTTPException } from 'hono/http-exception'
import type Stripe from 'stripe'
import { prisma } from '../core/db.js'
import type { Prisma } from '../generated/prisma/client.js'
import { PrintCreditKind, PrintCreditStatus } from '../generated/prisma/enums.js'
import { currentTerm } from '../membership/semester.js'
import { stripe } from '../payments/stripe.js'
import { allowanceIn, roundGrams, type TermKey } from './printAllowance.js'
import {
  CREDIT_CENTS_PER_GRAM,
  TOP_UP_MAX_CENTS,
  TOP_UP_MIN_CENTS,
  costCentsFor,
  overGramsFor,
} from './printFees.js'

/**
 * Print credit: money a member adds ahead of time, spent on the grams of personal prints past the
 * free allowance.
 *
 * Adding credit is its own payment, on the printing page, never part of sending a print. A print
 * is charged when an officer marks it DONE, at the grams it actually used, so a withdrawn,
 * declined or edited print never needs a refund. Sending a plate only checks that the credit not
 * already spoken for by prints in the queue covers its estimate.
 *
 * Top-ups follow the dues rules: the server picks nothing but checks the amount, writes the row
 * before the intent, and credits only from Stripe's account of it (`applyTopUp`, from the page's
 * sync and the webhook, safe to run twice).
 */

export const paymentsEnabled = () => stripe !== null

type Db = Prisma.TransactionClient | typeof prisma

export const dollars = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`

/** Every settled line, less what Stripe refunded. */
export async function balanceCents(userId: string, db: Db = prisma): Promise<number> {
  const sum = await db.printCredit.aggregate({
    where: { userId, status: PrintCreditStatus.SETTLED },
    _sum: { amountCents: true, refundedCents: true },
  })
  return (sum._sum.amountCents ?? 0) - (sum._sum.refundedCents ?? 0)
}

export interface CreditStanding {
  balanceCents: number
  /** What plates in the queue will cost past the allowance, by their estimates. */
  heldCents: number
  /** The balance less what's held: what a new print can use. */
  availableCents: number
}

/** A member's credit, with what this term's sent prints will take from it. */
export async function creditFor(userId: string, term?: TermKey): Promise<CreditStanding> {
  const key = term ?? (await termKey())
  const [balance, allowance] = await Promise.all([balanceCents(userId), allowanceIn(userId, key)])
  const heldCents = costCentsFor(
    overGramsFor(allowance.usedGrams, allowance.heldGrams, allowance.limitGrams),
  )
  return { balanceCents: balance, heldCents, availableCents: balance - heldCents }
}

const termKey = async (): Promise<TermKey> => {
  const term = await currentTerm()
  return { termYear: term.year, termSeason: term.season }
}

/** What sending a personal print of `grams` takes from credit, and whether there's enough. */
export interface PrintQuote extends CreditStanding {
  limitGrams: number
  /** Printed this term plus what sent plates hold. */
  committedGrams: number
  grams: number
  overGrams: number
  costCents: number
  /** Credit covers it, and the balance isn't below zero. */
  covered: boolean
  /** False without Stripe keys: nothing is charged and nothing is refused. */
  paymentsEnabled: boolean
  centsPerGram: number
}

export async function quoteFor(userId: string, term: TermKey, grams: number): Promise<PrintQuote> {
  const [allowance, credit] = await Promise.all([allowanceIn(userId, term), creditFor(userId, term)])
  const committedGrams = roundGrams(allowance.usedGrams + allowance.heldGrams)
  const overGrams = overGramsFor(committedGrams, grams, allowance.limitGrams)
  const costCents = costCentsFor(overGrams)
  return {
    ...credit,
    limitGrams: allowance.limitGrams,
    committedGrams,
    grams,
    overGrams,
    costCents,
    covered: credit.balanceCents >= 0 && costCents <= credit.availableCents,
    paymentsEnabled: paymentsEnabled(),
    centsPerGram: CREDIT_CENTS_PER_GRAM,
  }
}

/** The refusal for a personal print credit can't cover. */
export function shortOfCredit(quote: Pick<PrintQuote, 'costCents' | 'availableCents' | 'balanceCents' | 'overGrams'>) {
  if (quote.balanceCents < 0) {
    return `Your print credit is ${dollars(quote.balanceCents)}. Add credit on the printing page first.`
  }
  return `This is ${String(quote.overGrams)} g past your allowance, which takes ${dollars(quote.costCents)} of print credit. You have ${dollars(Math.max(0, quote.availableCents))} free. Add credit on the printing page first.`
}

/** A resin print has no estimate, so sending one only needs a balance that isn't below zero. */
export async function requireCreditNotNegative(userId: string): Promise<void> {
  if (!paymentsEnabled()) return
  const balance = await balanceCents(userId)
  if (balance < 0) {
    throw new HTTPException(402, {
      message: `Your print credit is ${dollars(balance)}. Add credit on the printing page first.`,
    })
  }
}

/**
 * Takes a finished personal print's grams past the allowance out of credit, in the transaction
 * that marks it DONE. `usedBefore` is the member's finished grams for the request's term without
 * this one. Without Stripe nothing is charged, since nothing could have been added.
 */
export async function chargeFor(
  tx: Prisma.TransactionClient,
  request: { id: string; userId: string; fileName: string },
  usedBefore: number,
  limit: number,
  grams: number,
): Promise<number> {
  if (!paymentsEnabled()) return 0
  const overGrams = overGramsFor(usedBefore, grams, limit)
  const cost = costCentsFor(overGrams)
  if (cost <= 0) return 0
  await tx.printCredit.create({
    data: {
      userId: request.userId,
      kind: PrintCreditKind.CHARGE,
      status: PrintCreditStatus.SETTLED,
      amountCents: -cost,
      requestId: request.id,
      grams: overGrams,
      label: request.fileName,
      settledAt: new Date(),
    },
  })
  return cost
}

function requireStripe(): Stripe {
  if (!stripe) {
    throw new HTTPException(503, {
      message: 'Card payments are not switched on yet. Ask an officer.',
    })
  }
  return stripe
}

export interface Checkout {
  clientSecret: string
  paymentIntentId: string
  amountCents: number
}

/** A Stripe payment intent to add `amountCents` of credit. */
export async function checkoutTopUp(
  payer: { id: string; email: string | null },
  amountCents: number,
): Promise<Checkout> {
  const client = requireStripe()
  if (!Number.isInteger(amountCents) || amountCents < TOP_UP_MIN_CENTS || amountCents > TOP_UP_MAX_CENTS) {
    throw new HTTPException(400, {
      message: `Add between ${dollars(TOP_UP_MIN_CENTS)} and ${dollars(TOP_UP_MAX_CENTS)}.`,
    })
  }
  // Written before the intent, so there's a record of what this server meant to take.
  const row = await prisma.printCredit.create({
    data: {
      userId: payer.id,
      kind: PrintCreditKind.TOP_UP,
      status: PrintCreditStatus.PENDING,
      amountCents,
    },
  })
  const intent = await client.paymentIntents.create({
    amount: amountCents,
    currency: 'usd',
    automatic_payment_methods: { enabled: true },
    // `kind` routes the webhook here rather than to dues.
    metadata: { kind: 'print-credit', creditId: row.id, userId: payer.id },
    description: 'RCCF 3D print credit',
    ...(payer.email ? { receipt_email: payer.email } : {}),
  })
  if (!intent.client_secret) {
    throw new HTTPException(502, { message: 'Stripe did not return a usable payment. Please try again.' })
  }
  await prisma.printCredit.update({
    where: { id: row.id },
    data: { stripePaymentIntentId: intent.id },
  })
  return { clientSecret: intent.client_secret, paymentIntentId: intent.id, amountCents }
}

/** Whatever Stripe says about a top-up's intent, recorded once. */
export async function applyTopUp(
  intent: Pick<Stripe.PaymentIntent, 'id' | 'status'>,
  receiptUrl: string | null = null,
): Promise<{ status: PrintCreditStatus } | null> {
  const row = await prisma.printCredit.findUnique({
    where: { stripePaymentIntentId: intent.id },
    select: { id: true },
  })
  if (!row) return null
  if (intent.status === 'succeeded') {
    await prisma.printCredit.updateMany({
      where: { id: row.id, status: { not: PrintCreditStatus.SETTLED } },
      data: { status: PrintCreditStatus.SETTLED, settledAt: new Date(), receiptUrl },
    })
  } else if (intent.status === 'canceled') {
    await prisma.printCredit.updateMany({
      where: { id: row.id, status: PrintCreditStatus.PENDING },
      data: { status: PrintCreditStatus.CANCELED },
    })
  }
  return prisma.printCredit.findUniqueOrThrow({ where: { id: row.id }, select: { status: true } })
}

/** Asks Stripe about one of this member's top-ups and records the answer. */
export async function syncTopUp(userId: string, paymentIntentId: string) {
  const client = requireStripe()
  const row = await prisma.printCredit.findUnique({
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
  return (await applyTopUp(intent, receipt))!
}

/** A refund made in Stripe's dashboard, from the webhook's `charge.refunded`. */
export async function recordCreditRefund(intentId: string, amountRefunded: number) {
  await prisma.printCredit.updateMany({
    where: { stripePaymentIntentId: intentId },
    data: { refundedCents: amountRefunded },
  })
}
