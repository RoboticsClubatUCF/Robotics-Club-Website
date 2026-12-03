import { roundGrams } from './printAllowance.js'

/**
 * What printing past the allowance costs, out of a member's print credit (`printCredit.ts`).
 *
 * Only the grams past the free allowance are charged, at $20 a kilogram whatever the material.
 * Credit is added in amounts from $5 (Stripe's fees make less not worth taking) up to a ceiling
 * that only catches typos.
 */
export const CREDIT_CENTS_PER_GRAM = 2
export const TOP_UP_MIN_CENTS = 500
export const TOP_UP_MAX_CENTS = 50_000

/**
 * The grams of one print that land past the allowance, given what was already counted before
 * it. A print that starts under and ends over is charged only for its part over.
 */
export function overGramsFor(before: number, grams: number, limit: number): number {
  const was = Math.max(0, before - limit)
  const now = Math.max(0, before + grams - limit)
  return roundGrams(now - was)
}

/** Cents of credit for that many grams over. */
export const costCentsFor = (overGrams: number): number =>
  overGrams <= 0 ? 0 : Math.round(overGrams * CREDIT_CENTS_PER_GRAM)
