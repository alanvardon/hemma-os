import { describe, expect, it } from 'vitest'
import { defaultState } from '../lib/hushallsbudget'
import { defaultLabel } from './hushallsbudgetDefaults'

describe('defaultLabel', () => {
  it('translates exact system defaults in English and keeps Swedish ones', () => {
    expect(defaultLabel('Boende', 'en')).toBe('Housing')
    expect(defaultLabel('Boende', 'sv')).toBe('Boende')
    expect(defaultLabel('Bolån — ränta', 'en')).toBe('Mortgage — interest (ränta)')
    expect(defaultLabel('Bolån — amortering', 'sv')).toBe('Bolån — amortering')
  })

  it('shows the Swedish half of the bilingual example labels in sv', () => {
    expect(defaultLabel('Lön / Salary', 'sv')).toBe('Lön')
    expect(defaultLabel('Lön / Salary', 'en')).toBe('Salary')
    expect(defaultLabel('El / Electricity', 'sv')).toBe('El')
  })

  it('returns user-edited or near-miss values verbatim in both languages', () => {
    for (const lang of ['sv', 'en'] as const) {
      expect(defaultLabel('Boende 2', lang)).toBe('Boende 2')
      expect(defaultLabel('boende', lang)).toBe('boende')
      expect(defaultLabel('', lang)).toBe('')
      expect(defaultLabel('constructor', lang)).toBe('constructor')
    }
  })

  it('covers every label and category in defaultState()', () => {
    const s = defaultState()
    const labels = [...s.categories.map((c) => c.name), ...[...s.incomes, ...s.costs, ...s.savings].map((r) => r.label)]
    for (const label of labels) {
      expect(defaultLabel(label, 'sv'), label).toBeTruthy()
      // every default has an English form that differs from the Swedish one,
      // except the words identical in both languages
      if (!['Transport', 'Gym', 'Hobby'].includes(label)) expect(defaultLabel(label, 'en'), label).not.toBe(label)
    }
  })
})
