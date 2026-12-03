import { roundGrams } from './printAllowance.js'

/**
 * What a member pays for a personal print past their allowance.
 *
 * Only the grams past the allowance are billed. Under 100 g of them is a flat $5; from 100 g it's
 * $20 a kilogram, never less than the $5, so a bigger print never costs less than a smaller one.
 * Every filament and resin costs the same.
 */
export const PRINT_FEE_MIN_CENTS = 500
export const PRINT_FEE_CENTS_PER_GRAM = 2
export const PRINT_FEE_FLAT_BELOW_GRAMS = 100

/**
 * The grams of one print that land past the allowance, given what was already committed before
 * it. A print that starts under and ends over is billed only for its part over.
 */
export function overGramsFor(committedBefore: number, grams: number, limit: number): number {
  const before = Math.max(0, committedBefore - limit)
  const after = Math.max(0, committedBefore + grams - limit)
  return roundGrams(after - before)
}

/** Cents for that many grams over; zero when nothing is over. */
export function feeCentsFor(overGrams: number): number {
  if (overGrams <= 0) return 0
  if (overGrams < PRINT_FEE_FLAT_BELOW_GRAMS) return PRINT_FEE_MIN_CENTS
  return Math.max(PRINT_FEE_MIN_CENTS, Math.round(overGrams * PRINT_FEE_CENTS_PER_GRAM))
}
