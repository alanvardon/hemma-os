import { describe, expect, it } from 'vitest'
import { rebaseTriageRow, startingClass, type TriageRow } from './shared'

const derived = (suggested: TriageRow['suggested'], duplicate = false) =>
  ({ kind: 'charge' as const, charge: 10, duplicate, suggested })

describe('startingClass', () => {
  it('skips duplicates, else takes the suggestion, else the default', () => {
    expect(startingClass(derived('full', true), 'split')).toBe('exclude')
    expect(startingClass(derived('full'), 'split')).toBe('full')
    expect(startingClass(derived(null), 'split')).toBe('split')
  })
})

describe('rebaseTriageRow', () => {
  const row = (classification: TriageRow['classification'], suggested: TriageRow['suggested']): TriageRow =>
    ({ ...derived(suggested), classification })

  it('moves a row still on its suggestion to the new suggestion, or the default', () => {
    expect(rebaseTriageRow(row('full', 'full'), derived('exclude'), 'split').classification).toBe('exclude')
    expect(rebaseTriageRow(row('full', 'full'), derived(null), 'split').classification).toBe('split')
  })
  it('moves a row still on the default to a new suggestion', () => {
    expect(rebaseTriageRow(row('split', null), derived('full'), 'split').classification).toBe('full')
  })
  it('keeps a choice the owner made, and never moves a row that is now a duplicate', () => {
    expect(rebaseTriageRow(row('pending', 'full'), derived('split'), 'split').classification).toBe('pending')
    expect(rebaseTriageRow(row('split', null), derived('full', true), 'split').classification).toBe('split')
  })
})
