import { safeCvHref, type CvDocument, type CvRichText, type CvTheme } from './cv'
import type { CvPageData, CvPageItem } from './cv-pagination'
import { cvZip } from './cv-zip'

export const CV_DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const WORDML = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const xml = (content: string) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + content
const twips = (millimetres: number) => Math.round(millimetres * 1440 / 25.4)
const size = (points: number) => Math.round(points * 2)
const lineHeight = (points: number) => Math.round(points * 20)
const hex = (color: string) => color.slice(1)

export function cvExportName(title: string): string {
  const safe = Array.from(title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').trim()).slice(0, 120).join('')
    .replace(/\.(?:pdf|docx)$/i, '').replace(/^[. ]+|[. ]+$/g, '')
  if (!safe) return 'CV'
  // Avoid reserved device names on filesystems used by Windows Word.
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safe) ? `CV-${safe}` : safe
}

function escapeXml(text: string): string {
  return text.replace(/\p{Cs}/gu, '�').replace(/[\p{Cc}\uFFFE\uFFFF]/gu, (character) => '\t\r\n'.includes(character) ? character : '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

interface RunStyle {
  points?: number
  color?: string
  bold?: boolean
  underline?: boolean
  caps?: boolean
}

function runProperties(style: RunStyle) {
  const { points, color, bold, underline, caps } = style
  return [
    bold === undefined ? '' : `<w:b w:val="${bold ? 1 : 0}"/>`,
    caps ? '<w:caps/>' : '',
    color ? `<w:color w:val="${hex(color)}"/>` : '',
    points === undefined ? '' : `<w:sz w:val="${size(points)}"/><w:szCs w:val="${size(points)}"/>`,
    underline ? '<w:u w:val="single"/>' : '',
  ].join('')
}

function textRun(text: string, style: RunStyle = {}) {
  const words = text.split(/\r\n|\r|\n/).map((part) => part.split('\t')
    .map((word) => `<w:t xml:space="preserve">${escapeXml(word)}</w:t>`).join('<w:tab/>')).join('<w:br/>')
  return `<w:r><w:rPr>${runProperties(style)}</w:rPr>${words}</w:r>`
}

interface ParagraphStyle {
  style?: 'Title' | 'Subtitle' | 'Heading1' | 'Heading2' | 'Heading3'
  line: number
  before?: number
  after?: number
  indent?: number
  tab?: number
  bullet?: boolean
  keepNext?: boolean
  divider?: string
}

function paragraph(content: string, options: ParagraphStyle) {
  const { style, line, before = 0, after = 0, indent, tab, bullet, keepNext, divider } = options
  const properties = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    keepNext ? '<w:keepNext/>' : '',
    '<w:widowControl w:val="0"/>',
    bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : '',
    divider ? `<w:pBdr><w:bottom w:val="single" w:sz="5" w:space="2" w:color="${hex(divider)}"/></w:pBdr>` : '',
    tab === undefined ? '' : `<w:tabs><w:tab w:val="left" w:pos="${twips(tab)}"/></w:tabs>`,
    `<w:spacing w:before="${twips(before)}" w:after="${twips(after)}" w:line="${lineHeight(line)}" w:lineRule="atLeast"/>`,
    indent === undefined ? '' : `<w:ind w:left="${twips(indent)}"/>`,
  ].join('')
  return `<w:p><w:pPr>${properties}</w:pPr>${content}</w:p>`
}

interface PackageRelationship {
  id: string
  type: string
  target: string
  external?: boolean
}

function relationshipPart(relationships: PackageRelationship[]) {
  return xml(`<Relationships xmlns="${PACKAGE_RELS}">${relationships.map(({ id, type, target, external }) =>
    `<Relationship Id="${id}" Type="${OFFICE_RELS}/${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`)
}

function wordContent(iconImages: ReadonlyMap<string, Uint8Array>) {
  const parts = new Map<string, string | Uint8Array>()
  const relationships: PackageRelationship[] = [
    { id: 'rId1', type: 'styles', target: 'styles.xml' },
    { id: 'rId2', type: 'numbering', target: 'numbering.xml' },
  ]
  const links = new Map<string, string>()
  const images = new Map<string, string>()
  let drawingId = 0

  function rich(runs: CvRichText, style: RunStyle = {}): string {
    return runs.map(({ text, bold, href }) => {
      const target = safeCvHref(href)
      const run = textRun(text, { ...style, bold: bold ?? style.bold, underline: Boolean(target) })
      if (!target) return run
      let id = links.get(target)
      if (!id) {
        id = `rId${relationships.length + 1}`
        links.set(target, id)
        relationships.push({ id, type: 'hyperlink', target, external: true })
      }
      return `<w:hyperlink r:id="${id}">${run}</w:hyperlink>`
    }).join('')
  }

  function richLines(runs: CvRichText): CvRichText[] {
    const lines: CvRichText[] = [[]]
    for (const run of runs) {
      for (const [index, text] of run.text.split(/\r\n|\r|\n/).entries()) {
        if (index) lines.push([])
        if (text) lines[lines.length - 1].push({ ...run, text })
      }
    }
    return lines
  }

  function icon(slot: string, width: number): string {
    const bytes = iconImages.get(slot)
    if (!bytes) return ''
    let relationship = images.get(slot)
    if (!relationship) {
      relationship = `rId${relationships.length + 1}`
      const target = `media/icon-${images.size + 1}.png`
      images.set(slot, relationship)
      relationships.push({ id: relationship, type: 'image', target })
      parts.set(`word/${target}`, bytes)
    }
    const extent = Math.round(width * 36000)
    const id = ++drawingId
    return `<w:r><w:drawing><wp:inline><wp:extent cx="${extent}" cy="${extent}"/><wp:docPr id="${id}" name="CV icon ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="CV icon"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationship}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${extent}" cy="${extent}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  }

  return { parts, relationships, rich, richLines, icon }
}

function columnRows(
  rows: CvPageItem[], theme: CvTheme, compact: boolean, sidebar: boolean, content: ReturnType<typeof wordContent>,
) {
  const bodySize = theme.bodySize + (compact ? 0.5 : 0)
  const bodyLine = bodySize * (sidebar ? 1.24 : 1.13)
  const column = rows.map((row): string => {
    switch (row.kind) {
      case 'section': {
        const points = theme.headingSize * (sidebar ? 0.78 : 1)
        const icon = content.icon(row.key, sidebar ? 3.75 : 4.2)
        return paragraph(icon + (icon ? textRun('  ') : '') + textRun(row.section.heading, { points, bold: true, caps: true }), {
          style: 'Heading1', line: points * 1.12, before: sidebar ? 3.4 : 0,
          after: sidebar ? 2.55 : 1.7, divider: theme.colors.divider, keepNext: row.keepWithNext,
        })
      }
      case 'employer':
        return paragraph(textRun(row.employer.name, { points: theme.headingSize + 2, bold: true, color: theme.colors.employer }), {
          style: 'Heading2', line: (theme.headingSize + 2) * 1.08, before: compact ? 3 : 0.35,
          after: 0.6, keepNext: row.keepWithNext,
        })
      case 'role': {
        const points = compact ? Math.max(theme.bodySize, theme.headingSize - 3) : theme.headingSize + 2
        const detail = [row.role.location, row.role.dates].filter(Boolean).join(' / ')
        const heading = paragraph(textRun(row.role.title, { points, bold: true }), {
          style: 'Heading3', line: points * 1.08, before: row.firstRole ? 0.15 : 0.85, keepNext: Boolean(detail) || row.keepWithNext,
        })
        return heading + (detail ? paragraph(textRun(detail, { points: bodySize - 1 }), {
          line: (bodySize - 1) * 1.13, before: 0.7, after: 0.65, keepNext: row.keepWithNext,
        }) : '')
      }
      case 'contact': {
        const icon = content.icon(row.key, 3.7)
        const label = content.rich([{ text: row.contact.text, href: row.contact.href }], { points: bodySize * 0.95 })
        return paragraph(icon + textRun('\t') + label, { line: Math.max(bodyLine, 13), tab: 6.35, after: 0.45 })
      }
      case 'paragraph':
        return content.richLines(row.text).map((line, index, lines) => paragraph(content.rich(line), {
          line: bodyLine, after: index === lines.length - 1 ? 1.4 : 0,
        })).join('')
      case 'bullet':
        if (row.bullet.hidden) return ''
        return paragraph(content.rich(row.text), {
          line: bodyLine, after: theme.bulletSpacing, bullet: !row.continued, indent: row.continued ? 4.05 : undefined,
        })
      case 'entry': {
        const earlier = row.section.kind === 'earlier'
        const line = row.section.kind === 'skills' || row.section.kind === 'education' ? bodySize * 1.47 : bodyLine
        const details: string[] = []
        if (!row.continued) {
          const { heading, organization, location, dates } = row.entry
          if (heading) details.push(textRun(heading, { points: earlier ? bodySize + 1 : bodySize, bold: earlier }))
          if (organization || location) details.push(textRun([organization, location].filter(Boolean).join(' · ')))
          if (dates) details.push(textRun(dates, { points: earlier ? bodySize * 0.9 : bodySize }))
        }
        if (row.text.length) details.push(...content.richLines(row.text).map((runs) => content.rich(runs)))
        const after = earlier ? 3.45 : row.section.kind === 'skills' ? 0.15 : 1.4
        return details.map((item, index) => paragraph(item, { line, after: index === details.length - 1 ? after : 0 })).join('')
      }
    }
  }).join('')
  return column || paragraph('', { line: 1 })
}

function wordPage(page: CvPageData, document: CvDocument, content: ReturnType<typeof wordContent>) {
  const { theme, header } = document
  const { colors } = theme
  const compact = page.number > 1
  const width = 194
  const sidebar = theme.sidebarWidth + (compact ? 6 : 0)
  const gutter = 4.3
  const main = width - sidebar - gutter
  const bannerSize = theme.nameSize * (compact ? 0.53 : 1)
  const banner = paragraph(textRun(header.name, { points: bannerSize, color: colors.bannerText, bold: true }), {
    style: 'Title', line: bannerSize * 1.04, keepNext: !compact,
  }) + (compact ? '' : paragraph(textRun(header.title, { points: theme.titleSize, color: colors.divider, bold: true }), {
    style: 'Subtitle', line: theme.titleSize * 1.12, before: 1,
  }))
  const margin = (edge: string, value: number) => `<w:${edge} w:w="${twips(value)}" w:type="dxa"/>`
  const border = `<w:tcBorders><w:left w:val="single" w:sz="12" w:color="${hex(colors.timeline)}"/></w:tcBorders>`
  const cell = (cellWidth: number, body: string, options: {
    fill?: string; span?: number; left?: number; right?: number; top?: number; bottom?: number; timeline?: boolean; center?: boolean
  } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${twips(cellWidth)}" w:type="dxa"/>${options.span ? `<w:gridSpan w:val="${options.span}"/>` : ''}${options.timeline ? border : ''}${options.fill ? `<w:shd w:val="clear" w:fill="${hex(options.fill)}"/>` : ''}<w:tcMar>${margin('top', options.top ?? 0)}${margin('left', options.left ?? 0)}${margin('bottom', options.bottom ?? 0)}${margin('right', options.right ?? 0)}</w:tcMar><w:vAlign w:val="${options.center ? 'center' : 'top'}"/></w:tcPr>${body}</w:tc>`
  const minHeight = (millimetres: number) => `<w:trHeight w:val="${twips(millimetres)}" w:hRule="atLeast"/>`
  // Leave a little space below the table for Word's page-break paragraph.
  const bannerHeight = compact ? 13.5 : 24.5
  const bodyHeight = 275 - bannerHeight

  return [
    // Exact line height prevents Word-compatible renderers from applying the
    // normal text line height to this spacer before the near-full-page table.
    compact ? '<w:p><w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>' : '',
    `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar>${margin('left', 0)}${margin('right', 0)}</w:tblCellMar></w:tblPr>`,
    `<w:tblGrid>${[sidebar, gutter, main].map((column) => `<w:gridCol w:w="${twips(column)}"/>`).join('')}</w:tblGrid>`,
    `<w:tr><w:trPr><w:cantSplit/>${minHeight(bannerHeight)}<w:tblHeader/></w:trPr>`,
    cell(width, banner, { fill: colors.banner, span: 3, left: 3.7, right: 3.7, top: 1.5, bottom: 1.3, center: true }),
    '</w:tr>',
    `<w:tr><w:trPr>${minHeight(bodyHeight)}</w:trPr>`,
    cell(sidebar, columnRows(page.sidebar, theme, compact, true, content), { fill: colors.sidebar, left: 3.8, right: 3.4, top: 5.05, bottom: 2.4 }),
    cell(gutter, paragraph('', { line: 1 })),
    cell(main, columnRows(page.main, theme, compact, false, content), { left: 5.15, right: 1.5, top: 4.85, bottom: 2.4, timeline: page.main.length > 0 }),
    '</w:tr></w:tbl>',
  ].join('')
}

function stylesPart(theme: CvTheme) {
  const font = escapeXml(theme.fontFamily)
  return xml(`<w:styles xmlns:w="${WORDML}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:color w:val="${hex(theme.colors.body)}"/><w:sz w:val="${size(theme.bodySize)}"/><w:szCs w:val="${size(theme.bodySize)}"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:qFormat/></w:style>
${[1, 2, 3].map((level) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`).join('')}</w:styles>`)
}

function numberingPart(theme: CvTheme) {
  const indent = twips(4.05)
  return xml(`<w:numbering xmlns:w="${WORDML}">
<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:suff w:val="tab"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="${indent}"/></w:tabs><w:ind w:left="${indent}" w:hanging="${indent}"/></w:pPr><w:rPr><w:rFonts w:ascii="${escapeXml(theme.fontFamily)}" w:hAnsi="${escapeXml(theme.fontFamily)}"/><w:color w:val="${hex(theme.colors.bullet)}"/></w:rPr></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`)
}

/** The measured pages supply the same content order and break points as PDF. */
export function makeCvDocx(
  document: CvDocument, pages: CvPageData[], icons: ReadonlyMap<string, Uint8Array> = new Map(),
): Uint8Array<ArrayBuffer> {
  const content = wordContent(icons)
  const body = pages.map(page => wordPage(page, document, content)).join('')
  content.parts.set('word/document.xml', xml(`<w:document xmlns:w="${WORDML}" xmlns:r="${OFFICE_RELS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="${twips(210)}" w:h="${twips(297)}"/><w:pgMar w:top="${twips(8)}" w:bottom="${twips(12)}" w:left="${twips(8)}" w:right="${twips(8)}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`))
  content.parts.set('word/styles.xml', stylesPart(document.theme))
  content.parts.set('word/numbering.xml', numberingPart(document.theme))
  content.parts.set('_rels/.rels', relationshipPart([{ id: 'rId1', type: 'officeDocument', target: 'word/document.xml' }]))
  content.parts.set('word/_rels/document.xml.rels', relationshipPart(content.relationships))
  content.parts.set('[Content_Types].xml', xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${CV_DOCX_MIME}.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`))
  return cvZip(content.parts)
}
