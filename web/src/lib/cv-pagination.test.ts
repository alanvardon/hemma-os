import { describe, expect, it } from 'vitest'
import type { CvPageData, CvPageItem, CvPageMeasurements } from './cv-pagination'
import {
  CV_SPILL_THRESHOLD, cvPageItems, cvSpill, cvSpillHasVisibleBullets, isRichPageItem, paginateCv, sliceCvRichText,
} from './cv-pagination'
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

// Golden fill values. The stub gives every page a capacity of 10, measures a
// rich row (paragraph/entry/bullet) by its character count and every heading
// row (section/employer/role/contact) as 2. Bullets have no keepWithNext, so
// each bullet is its own group; a role with bullets keeps with the next row.
describe('A4 CV page fill and spill hint', () => {
  function bullets(...texts: string[]): CvPageItem[] {
    const { bullet } = getExampleRows()
    return texts.map((text, index) => ({ ...bullet, key: `b${index}`, text: [{ text }] }))
  }
  const fills = (pages: CvPageData[]) => pages.map(page => page.fill)

  it('uses 0.2 as the spill threshold', () => {
    expect(CV_SPILL_THRESHOLD).toBe(0.2)
  })

  it('reports the share of a single page used and no spill', () => {
    // Bullets of height 3 and 4 share page 1: used 3 + 4 = 7 of 10 -> 0.7.
    // The empty sidebar still has one empty page: 0 / 10 -> 0.
    const pages = paginateCv({ main: bullets('123', '1234'), sidebar: [] }, measurements)
    expect(pages).toHaveLength(1)
    expect(pages[0].fill.main).toBeCloseTo(0.7, 10)
    expect(pages[0].fill.sidebar).toBe(0)
    // Single-page CV: nothing can have spilled.
    expect(cvSpill(pages)).toBeNull()
  })

  it('flags a single height-1 row spilled onto page 2', () => {
    // 5 + 5 = 10 fills page 1 exactly (10 / 10 -> 1). The height-1 bullet has
    // 0 room left, so it moves intact to page 2: 1 / 10 -> 0.1 < 0.2.
    const pages = paginateCv({ main: bullets('12345', '12345', '1'), sidebar: [] }, measurements)
    expect(pages.map(page => page.main.map(row => row.key))).toEqual([['b0', 'b1'], ['b2']])
    expect(pages[0].fill.main).toBeCloseTo(1, 10)
    expect(pages[1].fill.main).toBeCloseTo(0.1, 10)
    expect(fills(pages).map(fill => fill.sidebar)).toEqual([0, 0])
    expect(cvSpill(pages)).toEqual({ page: 2, fill: expect.closeTo(0.1, 10), columns: ['main'] })
  })

  it('counts a whole keep-with-next group on the page it moves to', () => {
    // Bullet of 8 leaves 2 on page 1; role (2) + bullet (1) = 3 > 2, so the
    // group moves together. Page 1: 8 / 10 -> 0.8. Page 2: (2 + 1) / 10 -> 0.3.
    const { role } = getExampleRows()
    const [long, short] = bullets('12345678', '1')
    const pages = paginateCv({ main: [long, role, short], sidebar: [] }, measurements)
    expect(pages.map(page => page.main.map(row => row.key))).toEqual([['b0'], [role.key, 'b1']])
    expect(pages[0].fill.main).toBeCloseTo(0.8, 10)
    expect(pages[1].fill.main).toBeCloseTo(0.3, 10)
    expect(cvSpill(pages)).toBeNull()
  })

  it('does not flag a last page exactly at the threshold', () => {
    // 5 + 5 = 10 fills page 1; the height-2 bullet moves intact to page 2:
    // 2 / 10 -> 0.2, which is not strictly below 0.2.
    const pages = paginateCv({ main: bullets('12345', '12345', '12'), sidebar: [] }, measurements)
    expect(pages).toHaveLength(2)
    expect(pages[1].fill.main).toBe(0.2)
    expect(cvSpill(pages)).toBeNull()
  })

  it('takes the page count from the longer sidebar and zips a missing main page as 0', () => {
    // Sidebar: 5 + 5 = 10 on page 1 (1), height-1 bullet on page 2 (0.1).
    // Main: one height-4 bullet on page 1 (4 / 10 -> 0.4); no page 2 -> 0.
    const pages = paginateCv({ main: bullets('1234'), sidebar: bullets('12345', '12345', '1') }, measurements)
    expect(pages).toHaveLength(2)
    expect(pages[0].fill.sidebar).toBeCloseTo(1, 10)
    expect(pages[0].fill.main).toBeCloseTo(0.4, 10)
    expect(pages[1].fill.sidebar).toBeCloseTo(0.1, 10)
    expect(pages[1].fill.main).toBe(0)
    // max(0.1, 0) = 0.1 < 0.2.
    expect(cvSpill(pages)).toEqual({ page: 2, fill: expect.closeTo(0.1, 10), columns: ['sidebar'] })
  })

  it('uses the fuller column on the last page for the spill hint', () => {
    // Both columns fill page 1 (5 + 5 = 10). Page 2: sidebar 1 / 10 -> 0.1,
    // main 3 / 10 -> 0.3. max(0.1, 0.3) = 0.3 >= 0.2, so no spill hint.
    const pages = paginateCv({
      main: bullets('12345', '12345', '123'), sidebar: bullets('12345', '12345', '1'),
    }, measurements)
    expect(pages[1].fill.sidebar).toBeCloseTo(0.1, 10)
    expect(pages[1].fill.main).toBeCloseTo(0.3, 10)
    expect(cvSpill(pages)).toBeNull()
  })

  it('records fills that match the measured rows across a split bullet', () => {
    // Role (2) + 23-character bullet. Page 1: 10 - 2 = 8 room, the stub splits
    // 8 characters -> (2 + 8) / 10 = 1. Page 2: the 15-character continuation
    // splits at 10 -> 10 / 10 = 1. Page 3: the last 5 characters -> 0.5.
    const { role, bullet } = getExampleRows()
    const text = [{ text: 'abcdefghijklmnopqrstuvw' }]
    const pages = paginateCv({ main: [role, { ...bullet, text }], sidebar: [] }, measurements)
    expect(pages.map(page => page.main.map(textLength))).toEqual([[0, 8], [10], [5]])
    expect(pages.map(page => page.fill.main)).toEqual([
      expect.closeTo(1, 10), expect.closeTo(1, 10), expect.closeTo(0.5, 10),
    ])
    for (const page of pages) {
      const used = page.main.reduce((sum, row) => sum + measurements.height(row, page.number), 0)
      expect(page.fill.main).toBeCloseTo(used / 10, 10)
    }
  })

  it('records a split page by the measured fragment, not the room offered', () => {
    // A stub that splits one character short of the room it is offered.
    // Page 1: room 10 - 2 = 8, split at 7 -> (2 + 7) / 10 = 0.9; 16 left.
    // Page 2: room 10, split at 9 -> 9 / 10 = 0.9; 7 left.
    // Page 3: 7 fits -> 7 / 10 = 0.7.
    const short: CvPageMeasurements = {
      ...measurements,
      split: (item, page, available) => measurements.split(item, page, available - 1),
    }
    const { role, bullet } = getExampleRows()
    const text = [{ text: 'abcdefghijklmnopqrstuvw' }]
    const pages = paginateCv({ main: [role, { ...bullet, text }], sidebar: [] }, short)
    expect(pages.map(page => page.main.map(textLength))).toEqual([[0, 7], [9], [7]])
    expect(pages.map(page => page.fill.main)).toEqual([
      expect.closeTo(0.9, 10), expect.closeTo(0.9, 10), expect.closeTo(0.7, 10),
    ])
  })

  it('lets an oversized heading run exceed a full page without a spill hint', () => {
    // Every heading row measures 12 (> capacity 10), so the exceptional branch
    // places the section heading alone on page 1: 12 / 10 -> 1.2 (not clamped).
    // The role heading (12) + bullet (1) group then follows the same path on
    // page 2: role alone -> 1.2; page 3 holds the bullet: 1 / 10 -> 0.1.
    const { role } = getExampleRows()
    const section = cvPageItems(createExampleCv()).main.find(row => row.kind === 'section')!
    const [last] = bullets('1')
    const tall: CvPageMeasurements = {
      ...measurements,
      height: item => (isRichPageItem(item) ? textLength(item) : 12),
    }
    const pages = paginateCv({ main: [{ ...section, keepWithNext: false }, role, last], sidebar: [] }, tall)
    expect(pages.map(page => page.main.map(row => row.kind))).toEqual([['section'], ['role'], ['bullet']])
    expect(pages.map(page => page.fill.main)).toEqual([
      expect.closeTo(1.2, 10), expect.closeTo(1.2, 10), expect.closeTo(0.1, 10),
    ])
    expect(cvSpill(pages)).toEqual({ page: 3, fill: expect.closeTo(0.1, 10), columns: ['main'] })
    // An over-full last page is never a spill.
    expect(cvSpill(pages.slice(0, 2))).toBeNull()
  })

  it('treats a non-finite fill as no spill', () => {
    // The last page holds an overflowed bullet, so only the NaN keeps it from counting.
    const page = (number: number, main: number): CvPageData => ({ number, sidebar: [], main: bullets('x'), fill: { sidebar: 0, main } })
    expect(cvSpill([page(1, 1), page(2, 0.1)])).toEqual({ page: 2, fill: 0.1, columns: ['main'] })
    expect(cvSpill([page(1, 1), page(2, Number.NaN)])).toBeNull()
  })

  it('does not flag a last page that a deliberate page break started', () => {
    // The example CV starts page 2 with "Börja på ny sida" in both columns. At
    // capacity 100 and height 1 per row, page 2 is nearly empty, but hiding
    // content cannot remove a page the owner asked for.
    const pages = paginateCv(cvPageItems(createExampleCv()), { ...measurements, capacity: () => 100, height: () => 1 })
    expect(pages).toHaveLength(2)
    expect(pages[1].main[0]?.key).toBe('analytics-experience')
    expect(pages[1].sidebar[0]?.key).toBe('earlier-experience')
    expect(Math.max(pages[1].fill.main, pages[1].fill.sidebar)).toBeLessThan(CV_SPILL_THRESHOLD)
    expect(cvSpill(pages)).toBeNull()
  })

  it('treats a last page started on purpose in either column as no spill, and ignores empty columns', () => {
    const example = createExampleCv()
    const forced = cvPageItems(example).sidebar.find(row => row.key === 'earlier-experience')!
    expect(forced.kind === 'section' && forced.section.pageBreakBefore).toBe(true)
    const full: CvPageData = { number: 1, sidebar: bullets('x'), main: bullets('x'), fill: { sidebar: 1, main: 1 } }
    // Sidebar was forced onto page 2 and main has nothing there: no column spilled.
    expect(cvSpill([full, { number: 2, sidebar: [forced], main: [], fill: { sidebar: 0.05, main: 0 } }])).toBeNull()
    // Main overflowed by one short row, but page 2 exists anyway for the forced
    // sidebar section, so hiding main content cannot save a page.
    expect(cvSpill([full, { number: 2, sidebar: [forced], main: bullets('x'), fill: { sidebar: 0.5, main: 0.1 } }])).toBeNull()
    // Main overflowed and the sidebar has nothing on page 2: the empty column does not count.
    expect(cvSpill([full, { number: 2, sidebar: [], main: bullets('x'), fill: { sidebar: 0, main: 0.1 } }]))
      .toEqual({ page: 2, fill: 0.1, columns: ['main'] })
  })

  it('says hiding bullets can help only when a spilled column still shows a bullet', () => {
    const example = createExampleCv()
    // The example CV keeps every experience section, and so every bullet, in the main column.
    expect(cvSpillHasVisibleBullets(example.sections, { columns: ['main'] })).toBe(true)
    expect(cvSpillHasVisibleBullets(example.sections, { columns: ['sidebar'] })).toBe(false)
    for (const section of example.sections) {
      if (section.kind !== 'experience') continue
      for (const role of section.employers.flatMap(employer => employer.roles)) {
        for (const bullet of role.bullets) bullet.hidden = true
      }
    }
    expect(cvSpillHasVisibleBullets(example.sections, { columns: ['main', 'sidebar'] })).toBe(false)
  })
})
