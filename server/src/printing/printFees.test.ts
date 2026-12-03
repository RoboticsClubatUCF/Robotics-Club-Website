import { describe, expect, it } from 'vitest'
import { costCentsFor, overGramsFor } from './printFees.js'

describe('overGramsFor', () => {
  it('counts nothing inside the allowance', () => {
    expect(overGramsFor(100, 300, 500)).toBe(0)
    expect(overGramsFor(200, 300, 500)).toBe(0)
  })

  it('counts only the part of a print past the allowance', () => {
    expect(overGramsFor(450, 200, 500)).toBe(150)
  })

  it('counts the whole print once the allowance is gone', () => {
    expect(overGramsFor(500, 80, 500)).toBe(80)
    expect(overGramsFor(700, 80.25, 500)).toBe(80.25)
  })
})

describe('costCentsFor', () => {
  it('is nothing for nothing over', () => {
    expect(costCentsFor(0)).toBe(0)
  })

  it('is 2 cents a gram, to the cent', () => {
    expect(costCentsFor(10)).toBe(20)
    expect(costCentsFor(150)).toBe(300)
    expect(costCentsFor(1000)).toBe(2000)
    expect(costCentsFor(333.33)).toBe(667)
  })
})
