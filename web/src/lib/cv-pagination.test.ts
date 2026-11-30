import { describe, expect, it } from 'vitest'
import type { CvPageItem, CvPageMeasurements } from './cv-pagination'
import { cvPageItems, isRichPageItem, paginateCv, sliceCvRichText } from './cv-pagination'
import { createExampleCv } from './cv-example'

function textLength(row: CvPageItem) {
  return isRichPageItem(row) ? row.text.reduce((sum, run) => sum + run.text.length, 0) : 0
}

const measurements: CvPageMeasurements = {
  capacity: () => 10,
  height: item => (textLength(item) || 2),
  split(item, _page, available) {
    if (available < 1 || available >= textLength(item)) return null
    return [
      { ...item, text: sliceCvRichText(item.text, 0, available) },
      { ...item, text: sliceCvRichText(item.text, available), continued: true },
    ]
  },
}

function getExampleRows() {
  const { main } = cvPageItems(createExampleCv())
  const profile = main.find(row => row.key === 'profile-intro')
  const role = main.find(row => row.key === 'staff-engineer')
  const bullet = main.find(row => row.key === 'staff-engineer-bullet-1')
  if (profile?.kind !== 'paragraph' || role?.kind !== 'role' || bullet?.kind !== 'bullet') throw new Error('Missing fixture')
  return { profile, role, bullet }
}

describe('A4 CV pagination', () => {
  it('keeps the role heading and date with the first bullet at a page boundary', () => {
    const example = getExampleRows()
    const profile = { ...example.profile, text: [{ text: '1234567' }] }
    const bullet = { ...example.bullet, text: [{ text: '1234' }] }
    const columns = { main: [profile, example.role, bullet], sidebar: [] }
    const pages = paginateCv(columns, measurements)
    expect(pages.map(page => page.main.map(row => row.kind))).toEqual([['paragraph'], ['role', 'bullet']])
  })

  it('uses the exact page capacity and moves an intact following bullet', () => {
    const { role, bullet } = getExampleRows()
    const exact = { ...bullet, text: [{ text: '12345678' }] }
    const next = { ...bullet, key: 'next', text: [{ text: 'a' }] }
    const pages = paginateCv({ main: [role, exact, next], sidebar: [] }, measurements)
    expect(pages.map(page => page.main.map(row => row.key))).toEqual([
      [role.key, exact.key], [next.key],
    ])
  })

  it('continues an oversized bullet exactly once per page and retains links and bold', () => {
    const { role, bullet } = getExampleRows()
    const text = [
      { text: 'abc', bold: true },
      { text: 'defghijklmnopqrstuv', href: 'https://example.com/' },
      { text: 'w' },
    ]
    const pages = paginateCv({ main: [role, { ...bullet, text }], sidebar: [] }, measurements)
    expect(pages.map(page => page.main.map(row => row.kind))).toEqual([
      ['role', 'bullet'], ['bullet'], ['bullet'],
    ])
    const fragments = pages.flatMap(page => page.main.filter(row => row.kind === 'bullet'))
    expect(fragments.map(row => row.continued)).toEqual([undefined, true, true])
    expect(fragments.flatMap(row => row.text)).toEqual([
      text[0], { ...text[1], text: 'defgh' }, { ...text[1], text: 'ijklmnopqr' },
      { ...text[1], text: 'stuv' }, text[2],
    ])
  })

  it('holds both columns to their section breaks and excludes hidden content', () => {
    const example = createExampleCv()
    const work = example.sections.find(section => section.kind === 'experience')!
    if (work.kind !== 'experience') throw new Error('Missing experience')
    const hidden = work.employers[0].roles[0].bullets[0]
    hidden.hidden = true
    const base = { ...measurements, capacity: () => 100, height: () => 1 }
    const pages = paginateCv(cvPageItems(example), base)
    expect(pages).toHaveLength(2)
    expect(pages[0].main.filter(row => row.kind === 'role').map(row => row.key)).toEqual(['staff-engineer', 'senior-engineer'])
    expect(pages[1].main[0]?.key).toBe('analytics-experience')
    expect(pages[1].sidebar[0]?.key).toBe('earlier-experience')
    expect(pages.flatMap(page => page.main.map(row => row.key))).not.toContain(hidden.id)
  })

  it('returns to two pages when edits no longer exceed the first page', () => {
    const example = createExampleCv()
    const work = example.sections.find(section => section.kind === 'experience')!
    if (work.kind !== 'experience') throw new Error('Missing experience')
    const bullet = work.employers[0].roles[0].bullets[0]
    const text = bullet.text
    bullet.text = [{ text: 'X'.repeat(60) }]
    const heights: CvPageMeasurements = {
      ...measurements,
      capacity: () => 40,
      height: item => textLength(item) === 60 ? 60 : item.kind === 'bullet' && item.continued ? textLength(item) : 1,
    }
    expect(paginateCv(cvPageItems(example), heights)).toHaveLength(3)
    bullet.text = text
    expect(paginateCv(cvPageItems(example), heights)).toHaveLength(2)
  })
})
