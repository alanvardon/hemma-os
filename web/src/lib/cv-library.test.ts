import { describe, expect, it } from 'vitest'
import { createExampleCv } from './cv-example'
import { formatCvChangedDate, groupCvLibrary } from './cv-library'
import type { SavedCvDocument } from './cv-store'

const doc = (id: string, extra: Partial<SavedCvDocument>): SavedCvDocument =>
  ({ ...createExampleCv(id), title: id, ...extra })

describe('groupCvLibrary', () => {
  it('nests copies under their master, newest first, and collects orphans', () => {
    const m1 = doc('m1', { updatedAt: '2026-11-30T10:00:00Z' })
    const m2 = doc('m2', { updatedAt: '2026-11-01T10:00:00Z' })
    const old = doc('old', { kind: 'tailored', sourceId: 'm1', updatedAt: '2026-10-01T10:00:00Z' })
    const fresh = doc('fresh', { kind: 'tailored', sourceId: 'm1', updatedAt: '2026-11-20T10:00:00Z' })
    const gone = doc('gone', { kind: 'tailored', sourceId: 'deleted-master', updatedAt: '2026-11-10T10:00:00Z' })
    const none = doc('none', { kind: 'tailored' })
    const result = groupCvLibrary([old, m1, gone, m2, fresh, none])
    expect(result.masters.map((group) => group.master.id)).toEqual(['m1', 'm2'])
    expect(result.masters[0].copies.map((copy) => copy.id)).toEqual(['fresh', 'old'])
    expect(result.masters[1].copies).toEqual([])
    expect(result.orphans.map((copy) => copy.id)).toEqual(['gone', 'none'])
  })

  it('keeps input order for copies without dates, after dated ones', () => {
    const m = doc('m', {})
    const a = doc('a', { kind: 'tailored', sourceId: 'm' })
    const b = doc('b', { kind: 'tailored', sourceId: 'm', updatedAt: '2026-01-01T00:00:00Z' })
    const c = doc('c', { kind: 'tailored', sourceId: 'm' })
    expect(groupCvLibrary([m, a, b, c]).masters[0].copies.map((copy) => copy.id)).toEqual(['b', 'a', 'c'])
  })
})

describe('formatCvChangedDate', () => {
  const now = new Date('2026-12-03T12:00:00Z')
  it('omits the year in the current year and the trailing dot', () => {
    expect(formatCvChangedDate('2026-11-28T12:00:00Z', now)).toBe('28 nov')
    expect(formatCvChangedDate('2026-05-03T12:00:00Z', now)).toBe('3 maj')
  })
  it('includes the year for other years', () => {
    expect(formatCvChangedDate('2025-11-28T12:00:00Z', now)).toBe('28 nov 2025')
  })
  it('is empty when the date is missing or invalid', () => {
    expect(formatCvChangedDate(undefined, now)).toBe('')
    expect(formatCvChangedDate('nonsense', now)).toBe('')
  })
})

describe('formatCvChangedDate in English', () => {
  const now = new Date('2026-12-03T12:00:00Z')
  it('uses English month names and the same year rule', () => {
    expect(formatCvChangedDate('2026-11-28T12:00:00Z', now, 'en')).toBe('28 Nov')
    expect(formatCvChangedDate('2025-05-03T12:00:00Z', now, 'en')).toBe('3 May 2025')
    expect(formatCvChangedDate('nonsense', now, 'en')).toBe('')
  })
})
