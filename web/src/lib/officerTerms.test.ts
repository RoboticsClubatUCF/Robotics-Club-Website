import { describe, expect, it } from 'vitest'
import {
  ANY,
  filterPast,
  groupByTerm,
  matchesName,
  positionsIn,
  seatLabel,
  termsIn,
} from './officerTerms'

const row = (term: string, position: string, fullName: string) => ({
  term,
  position,
  fullName,
})

/** In page order, as the server sends it. */
const rows = [
  row('2024–2025', 'President', 'Priya Raman'),
  row('2024–2025', 'Treasurer', 'Elena Vasquez'),
  row('2023–2024', 'President', 'Grace Okonkwo'),
  row('Spring 2019', 'Captain', 'Mei-Lin Zhao'),
]

describe('seatLabel', () => {
  it('names a built-in seat, a custom one, and none', () => {
    expect(seatLabel('VICE_PRESIDENT')).toBe('Vice President')
    expect(seatLabel('custom:Webmaster')).toBe('Webmaster')
    expect(seatLabel(null)).toBe('Officer')
  })
})

describe('the past officers list', () => {
  it('lists terms and positions once each, in the order they appear', () => {
    expect(termsIn(rows)).toEqual(['2024–2025', '2023–2024', 'Spring 2019'])
    expect(positionsIn(rows)).toEqual(['President', 'Treasurer', 'Captain'])
  })

  it('searches names only, so the chips are the way to filter by position', () => {
    expect(matchesName(rows[0]!, 'priya')).toBe(true)
    expect(matchesName(rows[0]!, 'president')).toBe(false)
  })

  it('narrows by all three controls at once', () => {
    const all = { query: '', position: ANY, term: ANY }
    expect(filterPast(rows, all)).toHaveLength(4)
    expect(
      filterPast(rows, { ...all, position: 'President' }).map((r) => r.fullName),
    ).toEqual(['Priya Raman', 'Grace Okonkwo'])
    expect(
      filterPast(rows, { query: 'grace', position: 'President', term: '2023–2024' }),
    ).toHaveLength(1)
    expect(filterPast(rows, { ...all, term: '2023–2024', query: 'priya' })).toHaveLength(
      0,
    )
  })

  it('groups under a heading per term, in arrival order, with no empty headings', () => {
    const groups = groupByTerm(
      filterPast(rows, { query: '', position: 'President', term: ANY }),
    )
    expect(groups.map((group) => group.term)).toEqual(['2024–2025', '2023–2024'])
    expect(groups[0]!.rows.map((r) => r.fullName)).toEqual(['Priya Raman'])
  })
})
