import { describe, expect, it } from 'vitest'
import { DEFAULT_DRIFT_LABELS, driftLabelFor } from './driftLabels'

describe('driftLabelFor', () => {
  it('translates the legacy mixed-language defaults into either language', () => {
    expect(driftLabelFor('Electricity', 'sv')).toBe('El')
    expect(driftLabelFor('Electricity', 'en')).toBe('Electricity')
    expect(driftLabelFor('Vatten / avlopp', 'sv')).toBe('Vatten / avlopp')
    expect(driftLabelFor('Vatten / avlopp', 'en')).toBe('Water / sewage')
    expect(driftLabelFor('Renhållning', 'en')).toBe('Waste collection')
    expect(driftLabelFor('Home insurance', 'sv')).toBe('Hemförsäkring')
    expect(driftLabelFor('Internet', 'sv')).toBe('Internet')
  })

  it('maps a Swedish default label to English and back', () => {
    expect(driftLabelFor('El', 'en')).toBe('Electricity')
    expect(driftLabelFor('Hemförsäkring', 'en')).toBe('Home insurance')
    expect(driftLabelFor('Hemförsäkring', 'sv')).toBe('Hemförsäkring')
  })

  it('maps an English default label to Swedish and back', () => {
    expect(driftLabelFor('Water / sewage', 'sv')).toBe('Vatten / avlopp')
    expect(driftLabelFor('Waste collection', 'sv')).toBe('Renhållning')
    expect(driftLabelFor('Water / sewage', 'en')).toBe('Water / sewage')
  })

  it('round-trips every default through both languages', () => {
    for (const d of DEFAULT_DRIFT_LABELS) {
      for (const stored of [d.legacy, d.sv, d.en]) {
        expect(driftLabelFor(stored, 'sv')).toBe(d.sv)
        expect(driftLabelFor(stored, 'en')).toBe(d.en)
      }
    }
  })

  it('passes user-edited labels through verbatim', () => {
    expect(driftLabelFor('Bredband (Telia)', 'en')).toBe('Bredband (Telia)')
    expect(driftLabelFor('Electricity ', 'sv')).toBe('Electricity ') // not an exact match
    expect(driftLabelFor('electricity', 'sv')).toBe('electricity')
    expect(driftLabelFor('Vatten/avlopp', 'en')).toBe('Vatten/avlopp')
  })

  it('handles empty and malformed stored labels', () => {
    expect(driftLabelFor('', 'en')).toBe('')
    expect(driftLabelFor(undefined, 'sv')).toBe('')
    expect(driftLabelFor(null, 'en')).toBe('')
    expect(driftLabelFor(42, 'en')).toBe('')
    expect(driftLabelFor({ label: 'Electricity' }, 'sv')).toBe('')
  })
})
