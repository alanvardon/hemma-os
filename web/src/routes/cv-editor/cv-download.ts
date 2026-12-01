import { CV_DOCX_MIME, cvExportName, makeCvDocx } from '../../lib/cv-docx'
import type { CvDocument } from '../../lib/cv'
import type { CvPageData } from '../../lib/cv-pagination'

const ICON_PIXELS = 96

async function iconPng(holder: HTMLElement, mark: SVGSVGElement): Promise<Uint8Array> {
  const svg = mark.cloneNode(true) as SVGSVGElement
  const markSize = ICON_PIXELS * 0.75
  svg.setAttribute('width', String(markSize))
  svg.setAttribute('height', String(markSize))
  svg.style.color = holder.style.color
  const fill = holder.style.backgroundColor
  const image = new Image()
  const source = new XMLSerializer().serializeToString(svg)
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source)
  await image.decode()

  const canvas = holder.ownerDocument.createElement('canvas')
  canvas.width = canvas.height = ICON_PIXELS
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas rendering unavailable')
  context.fillStyle = fill
  context.beginPath()
  context.arc(ICON_PIXELS / 2, ICON_PIXELS / 2, ICON_PIXELS / 2, 0, 2 * Math.PI)
  context.fill()
  const inset = (ICON_PIXELS - markSize) / 2
  context.drawImage(image, inset, inset, markSize, markSize)
  const imageBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob)
    else reject(new Error('PNG export unavailable'))
  }, 'image/png'))
  return new Uint8Array(await imageBlob.arrayBuffer())
}

export async function downloadCvWord(document: CvDocument, pages: CvPageData[], workspace: HTMLElement) {
  const captures = new Map<string, Promise<Uint8Array>>()
  const icons = workspace.querySelectorAll<HTMLElement>('.cv-preview-pages [data-cv-icon-slot]')
  for (const holder of icons) {
    const slot = holder.dataset.cvIconSlot
    const mark = holder.querySelector<SVGSVGElement>('svg[data-cv-icon]')
    if (slot && mark && !captures.has(slot)) captures.set(slot, iconPng(holder, mark))
  }
  const rendered = await Promise.all([...captures].map(async ([slot, pixels]) => [slot, await pixels] as const))
  const bytes = makeCvDocx(document, pages, new Map(rendered))
  downloadBlob(workspace.ownerDocument, new Blob([bytes], { type: CV_DOCX_MIME }), cvExportName(document.title) + '.docx')
}

export function downloadBlob(owner: Document, blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = owner.createElement('a')
  anchor.href = url
  anchor.download = filename
  owner.body.append(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    // The browser can still be reading the Blob after the click returns.
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
