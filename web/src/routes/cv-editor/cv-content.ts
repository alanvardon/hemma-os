import type {
  CvBullet, CvContact, CvDocument, CvEmployer, CvEntry, CvParagraph, CvRole, CvSection,
} from '../../lib/cv'

interface ContentItem<Type, Item> {
  type: Type
  item: Item
  siblings: Item[]
  depth: number
}

export type CvContentItem =
  | ContentItem<'section', CvSection>
  | ContentItem<'employer', CvEmployer>
  | ContentItem<'role', CvRole>
  | ContentItem<'bullet', CvBullet>
  | ContentItem<'paragraph', CvParagraph>
  | ContentItem<'contact', CvContact>
  | ContentItem<'entry', CvEntry>

function row<Type extends CvContentItem['type'], Item>(type: Type, item: Item, siblings: Item[], depth: number) {
  return { type, item, siblings, depth }
}

export function cvContentItems({ sections }: CvDocument): CvContentItem[] {
  const rows: CvContentItem[] = []
  for (const section of sections) {
    rows.push(row('section', section, sections, 0))
    switch (section.kind) {
      case 'profile':
        for (const paragraph of section.paragraphs) rows.push(row('paragraph', paragraph, section.paragraphs, 1))
        break
      case 'contacts':
        for (const contact of section.contacts) rows.push(row('contact', contact, section.contacts, 1))
        break
      case 'experience':
        for (const employer of section.employers) {
          rows.push(row('employer', employer, section.employers, 1))
          for (const role of employer.roles) {
            rows.push(row('role', role, employer.roles, 2))
            for (const bullet of role.bullets) rows.push(row('bullet', bullet, role.bullets, 3))
          }
        }
        break
      default:
        for (const entry of section.entries) rows.push(row('entry', entry, section.entries, 1))
    }
  }
  return rows
}

export const sectionLabels: Record<CvSection['kind'], string> = {
  profile: 'Profil',
  contacts: 'Kontaktuppgifter',
  skills: 'Kompetenser',
  education: 'Utbildning',
  earlier: 'Tidigare erfarenhet',
  experience: 'Arbetslivserfarenhet',
}

export const contactLabels: Record<CvContact['kind'], string> = {
  email: 'E-post',
  phone: 'Telefon',
  linkedin: 'LinkedIn',
  location: 'Ort',
  link: 'Länk',
}

export function cvContentLabel(row: CvContentItem) {
  switch (row.type) {
    case 'section': return row.item.heading || sectionLabels[row.item.kind]
    case 'employer': return row.item.name || 'Arbetsgivare'
    case 'role': return row.item.title || 'Roll'
    case 'entry': return row.item.heading || row.item.text.map((run) => run.text).join('') || 'Post'
    case 'contact': return row.item.text || contactLabels[row.item.kind]
    case 'paragraph': return row.item.text.map((run) => run.text).join('') || 'Stycke'
    case 'bullet': return row.item.text.map((run) => run.text).join('') || 'Punkt'
  }
}

export function makeCvSection(kind: CvSection['kind']): CvSection {
  const base = {
    id: crypto.randomUUID(),
    heading: sectionLabels[kind],
    column: kind === 'profile' || kind === 'experience' ? 'main' as const : 'sidebar' as const,
  }
  switch (kind) {
    case 'profile': return { ...base, kind, paragraphs: [] }
    case 'contacts': return { ...base, kind, contacts: [] }
    case 'experience': return { ...base, kind, employers: [] }
    default: return { ...base, kind, entries: [] }
  }
}

function siblingPosition(row: CvContentItem, direction: -1 | 1) {
  const index = row.siblings.findIndex((item) => item.id === row.item.id)
  if (row.type !== 'section') return index + direction
  for (let scan = index + direction; scan >= 0 && scan < row.siblings.length; scan += direction) {
    if (row.siblings[scan].column === row.item.column) return scan
  }
  return -1
}

export function canMoveCvItem(row: CvContentItem, direction: -1 | 1) {
  const next = siblingPosition(row, direction)
  return next >= 0 && next < row.siblings.length
}

export function moveCvItem(row: CvContentItem, direction: -1 | 1) {
  if (!canMoveCvItem(row, direction)) return
  const siblings: { id: string }[] = row.siblings
  const index = siblings.findIndex((item) => item.id === row.item.id)
  const next = siblingPosition(row, direction)
  const [item] = siblings.splice(index, 1)
  siblings.splice(next, 0, item)
}
