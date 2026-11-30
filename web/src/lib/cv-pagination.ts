import {
  visibleCvSections, type CvBullet, type CvContact, type CvEmployer,
  type CvEntry, type CvParagraph, type CvRichText, type CvRole, type CvSection,
} from './cv'

type CvColumn = CvSection['column']

interface ItemContext {
  section: CvSection
  key: string
  keepWithNext?: boolean
}

export type CvPageItem = ItemContext & (
  | { kind: 'section' }
  | { kind: 'employer'; employer: CvEmployer }
  | { kind: 'role'; role: CvRole; firstRole: boolean }
  | { kind: 'contact'; contact: CvContact }
  | { kind: 'paragraph'; paragraph: CvParagraph; text: CvRichText; continued?: boolean }
  | { kind: 'entry'; entry: CvEntry; text: CvRichText; continued?: boolean }
  | { kind: 'bullet'; bullet: CvBullet; text: CvRichText; continued?: boolean }
)

export type CvRichPageItem = Extract<CvPageItem, { text: CvRichText }>

export interface CvPageData {
  number: number
  sidebar: CvPageItem[]
  main: CvPageItem[]
}

export interface CvPageMeasurements {
  capacity(column: CvColumn, page: number): number
  height(item: CvPageItem, page: number): number
  /** Return a two-fragment split or null when the original item cannot be split here. */
  split(item: CvRichPageItem, page: number, available: number): [CvRichPageItem, CvRichPageItem] | null
}

function sectionItems(section: CvSection): CvPageItem[] {
  const items: CvPageItem[] = []
  switch (section.kind) {
    case 'profile':
      for (const paragraph of section.paragraphs) {
        items.push({ kind: 'paragraph', section, key: paragraph.id, paragraph, text: paragraph.text })
      }
      break
    case 'contacts':
      for (const contact of section.contacts) items.push({ kind: 'contact', section, key: contact.id, contact })
      break
    case 'experience':
      for (const employer of section.employers) {
        items.push({
          kind: 'employer', section, key: employer.id, employer, keepWithNext: employer.roles.length > 0,
        })
        for (const [index, role] of employer.roles.entries()) {
          items.push({
            kind: 'role', section, key: role.id, role, firstRole: index === 0, keepWithNext: role.bullets.length > 0,
          })
          for (const bullet of role.bullets) {
            items.push({ kind: 'bullet', section, key: bullet.id, bullet, text: bullet.text })
          }
        }
      }
      break
    default:
      for (const entry of section.entries) items.push({ kind: 'entry', section, key: entry.id, entry, text: entry.text })
  }
  return [{ kind: 'section', section, key: section.id, keepWithNext: items.length > 0 }, ...items]
}

export function cvPageItems({ sections }: { sections: CvSection[] }): Pick<CvPageData, 'sidebar' | 'main'> {
  const columns: Pick<CvPageData, 'sidebar' | 'main'> = { sidebar: [], main: [] }
  for (const section of visibleCvSections(sections)) columns[section.column].push(...sectionItems(section))
  return columns
}

export function isRichPageItem(item: CvPageItem): item is CvRichPageItem {
  return 'text' in item
}

/** Slice across inline markup without losing emphasis, hyperlinks or source whitespace. */
export function sliceCvRichText(text: CvRichText, start: number, end = Infinity): CvRichText {
  let offset = 0
  const result: CvRichText = []
  for (const run of text) {
    const fragment = run.text.slice(Math.max(0, start - offset), Math.max(0, end - offset))
    if (fragment.length) result.push({ ...run, text: fragment })
    offset += run.text.length
    if (offset >= end) break
  }
  return result
}

function paginateColumn(items: CvPageItem[], column: CvColumn, measurements: CvPageMeasurements): CvPageItem[][] {
  const pages: CvPageItem[][] = [[]]
  let offset = 0
  let used = 0
  let continuation: CvRichPageItem | undefined
  const nextPage = () => {
    pages.push([])
    used = 0
  }

  while (continuation || offset < items.length) {
    const page = pages.length
    const destination = pages[page - 1]
    const first = continuation ?? items[offset]
    if (first.kind === 'section' && first.section.pageBreakBefore && destination.length) {
      nextPage()
      continue
    }

    const group = [first]
    if (!continuation) {
      for (let index = offset; items[index].keepWithNext && index + 1 < items.length; index++) {
        group.push(items[index + 1])
      }
    }
    const heights = group.map(item => measurements.height(item, page))
    const total = heights.reduce((sum, height) => sum + height, 0)
    const available = measurements.capacity(column, page) - used
    if (total <= available) {
      destination.push(...group)
      used += total
      if (continuation) continuation = undefined
      else offset += group.length
      continue
    }

    // Intact groups take priority over filling the current page.
    if (destination.length) {
      const nextHeight = group.reduce((sum, item) => sum + measurements.height(item, page + 1), 0)
      if (nextHeight <= measurements.capacity(column, page + 1)) {
        nextPage()
        continue
      }
    }

    const last = group[group.length - 1]
    if (isRichPageItem(last)) {
      const roomForLast = available - (total - heights[group.length - 1])
      const fragments = roomForLast > 0 ? measurements.split(last, page, roomForLast) : null
      if (fragments) {
        destination.push(...group.slice(0, -1), fragments[0])
        if (!continuation) offset += group.length
        continuation = fragments[1]
        nextPage()
        continue
      }
    }

    if (destination.length) {
      nextPage()
      continue
    }

    // Exceptional case: a run of headings taller than an empty page. Make
    // progress one row at a time rather than adding a sequence of blank pages.
    destination.push(first)
    used += heights[0]
    if (continuation) continuation = undefined
    else offset++
  }
  return pages
}

export function paginateCv(
  columns: ReturnType<typeof cvPageItems>,
  measurements: CvPageMeasurements,
): CvPageData[] {
  const sidebar = paginateColumn(columns.sidebar, 'sidebar', measurements)
  const main = paginateColumn(columns.main, 'main', measurements)
  return Array.from({ length: Math.max(sidebar.length, main.length) }, (_, index) => ({
    number: index + 1,
    sidebar: sidebar[index] ?? [],
    main: main[index] ?? [],
  }))
}
