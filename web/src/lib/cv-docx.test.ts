import { describe, expect, it } from 'vitest'
import { cvExportName, makeCvDocx } from './cv-docx'
import { createExampleCv } from './cv-example'
import { cvPageItems, paginateCv } from './cv-pagination'

function unzipText(archive: Uint8Array): Map<string, string> {
  const parts = new Map<string, string>()
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const decoder = new TextDecoder()
  let offset = 0
  while (view.getUint32(offset, true) === 0x04034b50) {
    const size = view.getUint32(offset + 18, true)
    const nameLength = view.getUint16(offset + 26, true)
    const extra = view.getUint16(offset + 28, true)
    const name = decoder.decode(archive.subarray(offset + 30, offset + 30 + nameLength))
    const data = offset + 30 + nameLength + extra
    parts.set(name, decoder.decode(archive.subarray(data, data + size)))
    offset = data + size
  }
  expect(view.getUint32(offset, true)).toBe(0x02014b50)
  return parts
}

const measurements = { capacity: () => 100, height: () => 1, split: () => null }

describe('CV export', () => {
  it('sanitizes a title for both Word and PDF filenames', () => {
    expect(cvExportName('  Ansökan: Uppsala/Lead.docx  ')).toBe('Ansökan- Uppsala-Lead')
    expect(cvExportName(' . ')).toBe('CV')
    expect(cvExportName('CON.pdf')).toBe('CV-CON')
  })

  it('writes native editable lists, headings, bold text, links, and icon images in a Word package', () => {
    const document = createExampleCv()
    document.theme.colors.bullet = '#14816D'
    document.header.name = 'A & B <example> 😀\uD800\x01'
    const pages = paginateCv(cvPageItems(document), measurements)
    const icons = new Map([['contact-email', new Uint8Array([1, 2, 3])]])
    const parts = unzipText(makeCvDocx(document, pages, icons))
    const body = parts.get('word/document.xml') ?? ''
    const relationships = parts.get('word/_rels/document.xml.rels') ?? ''
    expect(parts.has('[Content_Types].xml')).toBe(true)
    expect(parts.has('word/media/icon-1.png')).toBe(true)
    expect(body.match(/A &amp; B &lt;example&gt; 😀�/g)).toHaveLength(2)
    expect(body.match(/<w:numPr>/g)).toHaveLength(24)
    expect(body.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1)
    expect(body).toContain('<w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>')
    expect(body).toContain('<w:pStyle w:val="Heading1"/>')
    expect(body).toContain('<w:pStyle w:val="Heading3"/>')
    expect(body).toContain('<w:b w:val="1"/>')
    expect(body).toContain('<w:hyperlink r:id="')
    expect(relationships).toContain('Target="mailto:jamie@holm.example" TargetMode="External"')
    expect(relationships).toContain('Target="tel:+12025550147" TargetMode="External"')
    expect(parts.get('word/numbering.xml')).toContain('<w:color w:val="14816D"/>')
  })

  it('omits hidden text and gives a split bullet one native list marker', () => {
    const document = createExampleCv()
    const rows = cvPageItems(document).main
    const bullet = rows.find(row => row.kind === 'bullet')
    if (!bullet || bullet.kind !== 'bullet') throw new Error('Missing bullet fixture')
    const body = unzipText(makeCvDocx(document, [
      { number: 1, sidebar: [], fill: { sidebar: 0, main: 0 }, main: [
        { ...bullet, text: [{ text: 'Visible part.' }] },
        { ...bullet, bullet: { ...bullet.bullet, hidden: true }, text: [{ text: 'Hidden placeholder.' }] },
      ] },
      { number: 2, sidebar: [], fill: { sidebar: 0, main: 0 }, main: [
        { ...bullet, continued: true, text: [{ text: ' Continued part.', href: 'https://example.test/?a=1&b=2' }] },
        { ...bullet, continued: true, text: [{ text: 'Plain text only.', href: 'javascript:example' }] },
      ] },
    ])).get('word/document.xml') ?? ''
    expect(body.match(/<w:numPr>/g)).toHaveLength(1)
    expect(body).not.toContain('Hidden placeholder.')
    expect(body).toContain('Visible part.')
    expect(body).toContain(' Continued part.')
    expect(body).toContain('Plain text only.')
    expect(body.match(/<w:hyperlink /g)).toHaveLength(1)
  })
})
