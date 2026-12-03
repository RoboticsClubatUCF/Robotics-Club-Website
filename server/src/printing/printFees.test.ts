import { describe, expect, it } from 'vitest'
import { feeCentsFor, overGramsFor } from './printFees.js'

describe('overGramsFor', () => {
  it('bills nothing inside the allowance', () => {
    expect(overGramsFor(100, 300, 500)).toBe(0)
    expect(overGramsFor(200, 300, 500)).toBe(0)
  })

  it('bills only the part of a print past the allowance', () => {
    expect(overGramsFor(450, 200, 500)).toBe(150)
  })

  it('bills the whole print once the allowance is gone', () => {
    expect(overGramsFor(500, 80, 500)).toBe(80)
    expect(overGramsFor(700, 80.25, 500)).toBe(80.25)
  })
})

describe('feeCentsFor', () => {
  it('is nothing for nothing over', () => {
    expect(feeCentsFor(0)).toBe(0)
  })

  it('is $5 flat under 100 g', () => {
    expect(feeCentsFor(0.01)).toBe(500)
    expect(feeCentsFor(99.99)).toBe(500)
  })

  it('never drops below $5 from 100 g', () => {
    expect(feeCentsFor(100)).toBe(500)
    expect(feeCentsFor(249)).toBe(500)
  })

  it('is $20 a kilogram past that', () => {
    expect(feeCentsFor(250)).toBe(500)
    expect(feeCentsFor(300)).toBe(600)
    expect(feeCentsFor(1000)).toBe(2000)
    expect(feeCentsFor(333.33)).toBe(667)
  })
})
