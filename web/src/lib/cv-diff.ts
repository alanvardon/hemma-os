import type { CvDocument, CvRichText } from './cv'
import { cvItemLabel, cvLabelText, type CvLabelItem } from './cv-labels'
import type { Lang } from './i18n/lang'
import { normalizeCvRichText } from './cv-richtext'

/**
 * How a COPY differs from its master. `added` = the copy has it and the master
 * does not; `removed` = the master has it and the copy lacks it.
 *
 * `path` holds the labels of the item's ancestors (empty for sections and the
 * header); the UI joins `[...path, label]` with ' › '. `id` is the item's id in
 * whichever document has it (header: 'header'), so the UI can select it.
 */
export type CvChange =
  | { type: 'added'; path: string[]; label: string; id: string }
  | { type: 'removed'; path: string[]; label: string; id: string }
  | { type: 'edited'; path: string[]; label: string; id: string; fields: string[] }
  | { type: 'hidden' | 'shown'; path: string[]; label: string; id: string }

type Node = CvLabelItem & { item: { id: string } }

const json = (value: unknown) => JSON.stringify(value ?? null)
const richText = (runs: CvRichText) => json(normalizeCvRichText(runs))

/** Fields compared per item type (children are handled separately). */
function changedFields(a: Node, b: Node): string[] {
  const fields: string[] = []
  const check = (name: string, left: unknown, right: unknown, rich = false) => {
    const same = rich ? richText(left as CvRichText) === richText(right as CvRichText) : (left ?? '') === (right ?? '')
    if (!same) fields.push(name)
  }
  if (a.type === 'section' && b.type === 'section') {
    check('heading', a.item.heading, b.item.heading)
    check('column', a.item.column, b.item.column)
    check('pageBreakBefore', !!a.item.pageBreakBefore, !!b.item.pageBreakBefore)
  } else if (a.type === 'employer' && b.type === 'employer') {
    check('name', a.item.name, b.item.name)
  } else if (a.type === 'role' && b.type === 'role') {
    check('title', a.item.title, b.item.title)
    check('location', a.item.location, b.item.location)
    check('dates', a.item.dates, b.item.dates)
  } else if (a.type === 'entry' && b.type === 'entry') {
    check('heading', a.item.heading, b.item.heading)
    check('organization', a.item.organization, b.item.organization)
    check('location', a.item.location, b.item.location)
    check('dates', a.item.dates, b.item.dates)
    check('text', a.item.text, b.item.text, true)
  } else if (a.type === 'contact' && b.type === 'contact') {
    check('kind', a.item.kind, b.item.kind)
    check('text', a.item.text, b.item.text)
    check('href', a.item.href, b.item.href)
  } else if ((a.type === 'paragraph' || a.type === 'bullet') && (b.type === 'paragraph' || b.type === 'bullet')) {
    check('text', a.item.text, b.item.text, true)
  }
  return fields
}

/**
 * Items are matched by id within the same parent, so an item moved to another
 * parent shows as removed + added. Reordering is never a change. A bullet whose
 * text and visibility both changed yields `edited` followed by `hidden`/`shown`.
 *
 * Output order is the copy's document order; items only the master has are
 * placed right after the nearest preceding master sibling that the copy still
 * has (or first when there is none). Theme, layout, document title, kind,
 * sourceId and revision are ignored; `lang` only chooses the fallback labels of
 * untitled items; the document title is an identifier that
 * always differs between a master and its copies.
 */
export function diffCv(master: CvDocument, copy: CvDocument, lang: Lang = 'sv'): CvChange[] {
  const label = (node: CvLabelItem) => cvItemLabel(node, lang)
  const changes: CvChange[] = []

  const headerFields = (['name', 'title'] as const).filter((key) => master.header[key] !== copy.header[key])
  if (headerFields.length) changes.push({ type: 'edited', path: [], label: cvLabelText(lang).header, id: 'header', fields: headerFields })

  function compareLists(masterNodes: Node[], copyNodes: Node[], path: string[], descend: (a: Node, b: Node, path: string[]) => void) {
    const masterById = new Map(masterNodes.map((node) => [node.item.id, node]))
    const copyIds = new Set(copyNodes.map((node) => node.item.id))
    // Master-only items, keyed by the nearest preceding master item the copy keeps.
    const orphans = new Map<string | null, Node[]>()
    let anchor: string | null = null
    for (const node of masterNodes) {
      if (copyIds.has(node.item.id)) anchor = node.item.id
      else orphans.set(anchor, [...(orphans.get(anchor) ?? []), node])
    }
    const flush = (key: string | null) => {
      for (const node of orphans.get(key) ?? []) {
        changes.push({ type: 'removed', path, label: label(node), id: node.item.id })
      }
    }

    flush(null)
    for (const node of copyNodes) {
      const id = node.item.id
      const original = masterById.get(id)
      if (!original) {
        changes.push({ type: 'added', path, label: label(node), id })
        continue
      }
      const fields = changedFields(original, node)
      if (fields.length) changes.push({ type: 'edited', path, label: label(node), id, fields })
      if (original.type === 'bullet' && node.type === 'bullet' && original.item.hidden !== node.item.hidden) {
        changes.push({ type: node.item.hidden ? 'hidden' : 'shown', path, label: label(node), id })
      }
      descend(original, node, [...path, label(node)])
      flush(id)
    }
  }

  const sectionNodes = (doc: CvDocument): Node[] => doc.sections.map((item) => ({ type: 'section', item }))

  compareLists(sectionNodes(master), sectionNodes(copy), [], (a, b, path) => {
    if (a.type !== 'section' || b.type !== 'section') return
    const sa = a.item
    const sb = b.item
    if (sa.kind === 'profile' && sb.kind === 'profile') {
      compareLists(
        sa.paragraphs.map((item) => ({ type: 'paragraph', item })),
        sb.paragraphs.map((item) => ({ type: 'paragraph', item })),
        path,
        () => undefined,
      )
    } else if (sa.kind === 'contacts' && sb.kind === 'contacts') {
      compareLists(
        sa.contacts.map((item) => ({ type: 'contact', item })),
        sb.contacts.map((item) => ({ type: 'contact', item })),
        path,
        () => undefined,
      )
    } else if (sa.kind === 'experience' && sb.kind === 'experience') {
      compareLists(
        sa.employers.map((item) => ({ type: 'employer', item })),
        sb.employers.map((item) => ({ type: 'employer', item })),
        path,
        (ea, eb, employerPath) => {
          if (ea.type !== 'employer' || eb.type !== 'employer') return
          compareLists(
            ea.item.roles.map((item) => ({ type: 'role', item })),
            eb.item.roles.map((item) => ({ type: 'role', item })),
            employerPath,
            (ra, rb, rolePath) => {
              if (ra.type !== 'role' || rb.type !== 'role') return
              compareLists(
                ra.item.bullets.map((item) => ({ type: 'bullet', item })),
                rb.item.bullets.map((item) => ({ type: 'bullet', item })),
                rolePath,
                () => undefined,
              )
            },
          )
        },
      )
    } else if ('entries' in sa && 'entries' in sb) {
      compareLists(
        sa.entries.map((item) => ({ type: 'entry', item })),
        sb.entries.map((item) => ({ type: 'entry', item })),
        path,
        () => undefined,
      )
    }
  })

  return changes
}
