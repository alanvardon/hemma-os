import { describe, expect, it } from 'vitest'
import { ownedShare } from './mortgage'

describe('ownedShare', () => {
  it('is the part of the home that is not the bank’s', () => {
    expect(ownedShare({ mine: 300_000, partner: 100_000, bank: 1_600_000 })).toBeCloseTo(0.2)
  })
  it('counts equity under water as nothing', () => {
    expect(ownedShare({ mine: -50_000, partner: 0, bank: 1_000_000 })).toBe(0)
  })
  it('has no share of a home worth nothing', () => {
    expect(ownedShare({ mine: 0, partner: 0, bank: 0 })).toBeNull()
  })
})
