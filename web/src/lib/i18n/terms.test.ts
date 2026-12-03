import { describe, expect, it } from 'vitest'
import { TERMS, toolNames } from './terms'

describe('TERMS', () => {
  const entries = Object.entries(TERMS)

  it('has a non-empty Swedish and English rendering for every term', () => {
    for (const [key, t] of entries) {
      expect(t.sv.trim(), key).not.toBe('')
      expect(t.en.trim(), key).not.toBe('')
    }
  })

  it('never translates two different Swedish terms to the same English', () => {
    const svByEn = new Map<string, string>()
    for (const [, t] of entries) {
      const prior = svByEn.get(t.en)
      if (prior !== undefined) expect(prior).toBe(t.sv)
      svByEn.set(t.en, t.sv)
    }
  })

  it('keeps the provenance labels distinct', () => {
    const labels = [TERMS.observed, TERMS.estimate, TERMS.forecast, TERMS.hypothetical, TERMS.syncedFrom]
    expect(new Set(labels.map((t) => t.sv)).size).toBe(labels.length)
    expect(new Set(labels.map((t) => t.en)).size).toBe(labels.length)
  })
})

describe('toolNames', () => {
  it('maps every tool to a distinct, non-empty English name', () => {
    const en = Object.values(toolNames)
    expect(en.every((n) => n.trim() !== '')).toBe(true)
    expect(new Set(en).size).toBe(en.length)
  })
})
