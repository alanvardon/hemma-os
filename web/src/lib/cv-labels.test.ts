import { describe, expect, it } from 'vitest'
import { type CvLabelItem, contactLabels, contactLabelsFor, cvItemLabel, sectionLabels, sectionLabelsFor } from './cv-labels'

const text = (value: string) => [{ text: value }]

describe('cv-labels', () => {
  it('keeps the Swedish names as the default', () => {
    expect(sectionLabels.experience).toBe('Arbetslivserfarenhet')
    expect(contactLabels.email).toBe('E-post')
    expect(sectionLabelsFor('sv')).toBe(sectionLabels)
    expect(contactLabelsFor('sv')).toBe(contactLabels)
  })

  it('has an English name for every section and contact kind', () => {
    expect(sectionLabelsFor('en').experience).toBe('Work experience')
    expect(contactLabelsFor('en').location).toBe('Location')
    expect(Object.keys(sectionLabelsFor('en'))).toEqual(Object.keys(sectionLabelsFor('sv')))
  })

  it('falls back to a label in the chosen language for empty items', () => {
    const empty = { id: 'x' }
    expect(cvItemLabel({ type: 'employer', item: { ...empty, name: '', roles: [] } })).toBe('Arbetsgivare')
    expect(cvItemLabel({ type: 'employer', item: { ...empty, name: '', roles: [] } }, 'en')).toBe('Employer')
    expect(cvItemLabel({ type: 'bullet', item: { ...empty, text: text(''), hidden: false } }, 'sv')).toBe('Punkt')
    expect(cvItemLabel({ type: 'bullet', item: { ...empty, text: text(''), hidden: false } }, 'en')).toBe('Bullet')
    expect(cvItemLabel({ type: 'contact', item: { ...empty, kind: 'phone', text: '' } }, 'en')).toBe('Phone')
  })

  it('never translates what the user typed', () => {
    const row: CvLabelItem = { type: 'role', item: { id: 'r', title: 'Utvecklare', dates: '', location: '', bullets: [] } }
    expect(cvItemLabel(row, 'sv')).toBe('Utvecklare')
    expect(cvItemLabel(row, 'en')).toBe('Utvecklare')
  })
})
