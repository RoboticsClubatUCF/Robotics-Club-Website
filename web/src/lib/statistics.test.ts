import { describe, expect, it } from 'vitest'
import { centsFromDollars, dollars, rowsToShow, yearBefore } from './statistics'

describe('statistics helpers', () => {
  it('drops leading empty semesters but always keeps the last year', () => {
    expect(rowsToShow([0, 3, 0, 0, 0, 0, 5], (n) => n === 0)).toEqual([6, 5, 4, 3, 2, 1])
    expect(rowsToShow([0, 0, 0, 0, 0, 0], (n) => n === 0)).toEqual([5, 4, 3, 2])
    expect(rowsToShow([0, 0], (n) => n === 0)).toEqual([1, 0])
  })

  it('looks back three terms for the same semester a year earlier', () => {
    expect(yearBefore(8)).toBe(5)
    expect(yearBefore(2)).toBeNull()
  })

  it('prints whole dollars without cents and the rest with them', () => {
    expect(dollars(250_000)).toBe('$2,500')
    expect(dollars(12_050)).toBe('$120.50')
    expect(dollars(0)).toBe('$0')
  })

  it('reads typed dollars as cents and refuses anything else', () => {
    expect(centsFromDollars('500')).toBe(50_000)
    expect(centsFromDollars(' $1,250.5 ')).toBe(125_050)
    expect(centsFromDollars('0')).toBeNull()
    expect(centsFromDollars('12.345')).toBeNull()
    expect(centsFromDollars('ten')).toBeNull()
    expect(centsFromDollars('-5')).toBeNull()
  })
})
