import { describe, expect, it } from 'vitest'
import { buildTreatmentHistory, makeItem, type Item } from '../../lib/manadsavslut'
import { deriveBankTriage, rebaseTriageRow, startingClass, type BankTriageRow, type TriageRow } from './shared'

const saved = (over: Partial<Item>): Item => ({ ...makeItem({ date_purchased: '2026-10-01', ...over }), id: 'i', created_at: '' })
const bankRow = (description: string, charge: number, frontedBy: 'a' | 'b' = 'a'): BankTriageRow =>
  ({ inboxId: description, accountId: 'acc', date_purchased: '2026-11-28', description, charge, frontedBy })
const derived = (suggested: TriageRow['suggested'], duplicate = false) =>
  ({ kind: 'charge' as const, charge: 10, duplicate, suggested })

describe('startingClass', () => {
  it('skips duplicates, else takes the suggestion, else the default', () => {
    expect(startingClass(derived('full', true), 'split')).toBe('exclude')
    expect(startingClass(derived('full'), 'split')).toBe('full')
    expect(startingClass(derived(null), 'split')).toBe('split')
  })
})

describe('deriveBankTriage with history', () => {
  it("suggests per row from the row owner's own history", () => {
    const history = buildTreatmentHistory([saved({ description: 'Spotify', split: false, fronted_by: 'a', owed_by: 'b' })])
    const rows = deriveBankTriage([bankRow('SPOTIFY P1', 119), bankRow('Spotify', 119, 'b'), bankRow('Coop', 80)], [], history)
    expect(rows.map(r => r.suggested)).toEqual(['full', null, null])
  })
  it('suggests nothing without a history', () => {
    expect(deriveBankTriage([bankRow('Spotify', 119)], [])[0].suggested).toBeNull()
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
