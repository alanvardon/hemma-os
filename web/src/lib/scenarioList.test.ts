import { describe, it, expect } from 'vitest'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, type Inputs } from './calc'
import type { Scenario } from './storage'
import { sortScenarios, filterScenarios } from './scenarioList'

const make = (id: string, name: string, savedAt: string, over: Partial<Inputs> = {}): Scenario => ({
  id,
  name,
  savedAt,
  inputs: { ...DEFAULT_INPUTS, ...over },
})

// Cheaper (lower newPrice/loan → lower monthly) vs pricier, plus distinct names
// and save times so each sort key has an unambiguous order.
const cheap = make('a', 'Villa', '2026-06-01T00:00:00Z', { newPrice: 3_000_000, deposit: 600_000 })
const mid = make('b', 'Apartment', '2026-06-10T00:00:00Z', { newPrice: 5_000_000, deposit: 750_000 })
const dear = make('c', 'Townhouse', '2026-06-05T00:00:00Z', { newPrice: 8_000_000, deposit: 1_000_000 })
const all = [cheap, mid, dear]

const ids = (xs: Scenario[]) => xs.map((s) => s.id)

describe('sortScenarios', () => {
  it('recent → newest savedAt first', () => {
    expect(ids(sortScenarios(all, 'recent', DEFAULT_CONSTANTS, 'Untitled'))).toEqual(['b', 'c', 'a'])
  })
  it('name → A→Z (sv collation)', () => {
    expect(ids(sortScenarios(all, 'name', DEFAULT_CONSTANTS, 'Untitled'))).toEqual(['b', 'c', 'a'])
  })
  it('price → high→low', () => {
    expect(ids(sortScenarios(all, 'price', DEFAULT_CONSTANTS, 'Untitled'))).toEqual(['c', 'b', 'a'])
  })
  it('monthly → the cheapest first', () => {
    expect(ids(sortScenarios(all, 'monthly', DEFAULT_CONSTANTS, 'Untitled'))).toEqual(['a', 'b', 'c'])
  })
  it('monthly → before the interest deduction, which would turn these two around', () => {
    // 10 000 a month in interest (7 150 after the deduction), against 9 000 in running costs.
    const plain = { newPrice: 5_000_000, amortRate: 0, propertyTax: 0, interestRateA: 3 }
    const loan = make('loan', 'Loan', '2026-06-01T00:00:00Z', { ...plain, deposit: 1_000_000, driftkostnad: 0 })
    const paid = make('paid', 'Paid', '2026-06-01T00:00:00Z', { ...plain, deposit: 5_000_000, driftkostnad: 9_000 })
    expect(ids(sortScenarios([loan, paid], 'monthly', DEFAULT_CONSTANTS, 'Untitled'))).toEqual(['paid', 'loan'])
  })
  it('does not mutate the input array', () => {
    const input = [...all]
    sortScenarios(input, 'price', DEFAULT_CONSTANTS, 'Untitled')
    expect(ids(input)).toEqual(['a', 'b', 'c'])
  })
})

describe('filterScenarios', () => {
  it('blank query → all (fresh array)', () => {
    const out = filterScenarios(all, '   ', 'Untitled')
    expect(ids(out)).toEqual(['a', 'b', 'c'])
    expect(out).not.toBe(all)
  })
  it('matches case-insensitively by name', () => {
    expect(ids(filterScenarios(all, 'TOWN', 'Untitled'))).toEqual(['c'])
  })
  it('no match → empty', () => {
    expect(filterScenarios(all, 'zzz', 'Untitled')).toEqual([])
  })
})

describe('unnamed scenarios use the displayed label', () => {
  const unnamed = make('u', '', '2026-06-02T00:00:00Z')
  const withUnnamed = [cheap, unnamed, mid]

  it('searching the Swedish label finds unnamed scenarios, not the English one', () => {
    expect(ids(filterScenarios(withUnnamed, 'namnl', 'Namnlöst'))).toEqual(['u'])
    expect(filterScenarios(withUnnamed, 'untitled', 'Namnlöst')).toEqual([])
  })
  it('searching the English label finds unnamed scenarios, not the Swedish one', () => {
    expect(ids(filterScenarios(withUnnamed, 'untitled', 'Untitled'))).toEqual(['u'])
    expect(filterScenarios(withUnnamed, 'namnl', 'Untitled')).toEqual([])
  })
  it('name sort places unnamed scenarios by the displayed label', () => {
    // "Namnlöst" sorts between Apartment and Villa; "Untitled" would sort after Townhouse-like names.
    expect(ids(sortScenarios(withUnnamed, 'name', DEFAULT_CONSTANTS, 'Namnlöst'))).toEqual(['b', 'u', 'a'])
    expect(ids(sortScenarios(withUnnamed, 'name', DEFAULT_CONSTANTS, 'Zzz'))).toEqual(['b', 'a', 'u'])
  })
})
