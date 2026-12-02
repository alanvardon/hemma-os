import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CvDocument } from '../../lib/cv'
import { cvPageItems, paginateCv, type CvPageData } from '../../lib/cv-pagination'
import { browserCvMeasurements } from './cv-measure'
import { CvPage, type CvPreviewSelection } from './CvPage'

export { CvPage, CvIconMark, type CvPreviewSelection } from './CvPage'

interface CvPreviewProps {
  document: CvDocument
  zoom?: number
  selected?: CvPreviewSelection
  onSelect?: (selection: CvPreviewSelection) => void
  onPagesChange?: (pages: CvPageData[] | null) => void
}

const CSS_PIXELS_PER_MM = 96 / 25.4

export default function CvPreview({
  document, zoom = document.layout.zoom, selected, onSelect, onPagesChange,
}: CvPreviewProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const probes = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(210 * CSS_PIXELS_PER_MM)
  const { sections, theme, header: { name, title } } = document
  const columns = useMemo(() => cvPageItems({ sections }), [sections])
  const key = useMemo(() => ({ columns, theme, name, title }), [columns, theme, name, title])
  const [pagination, setPagination] = useState<{ key: object; pages: CvPageData[] } | null>(null)
  const needsMeasurement = pagination?.key !== key

  useLayoutEffect(() => {
    const node = viewport.current
    if (!node) return
    function fit() {
      if (node && node.clientWidth > 0) setWidth(node.clientWidth)
    }
    fit()
    const resize = new ResizeObserver(fit)
    resize.observe(node)
    return () => resize.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!needsMeasurement || !probes.current) return
    const [first, compact] = Array.from(probes.current.children)
    let current = true
    const measure = () => {
      if (current) setPagination({ key, pages: paginateCv(columns, browserCvMeasurements(first, compact)) })
    }
    const fonts = first.ownerDocument.fonts
    const fontRequests = ['400', '700'].map(weight => `${weight} 14px "${document.theme.fontFamily}"`)
    if (!fonts || fontRequests.every(font => fonts.check(font))) {
      measure()
    } else {
      void Promise.allSettled(fontRequests.map(font => fonts.load(font))).then(measure)
    }
    return () => { current = false }
  }, [columns, document.theme.fontFamily, key, needsMeasurement])

  const pages = needsMeasurement ? null : pagination?.pages ?? null
  useLayoutEffect(() => { onPagesChange?.(pages) }, [onPagesChange, pages])
  const scale = Math.min(1, width / (210 * CSS_PIXELS_PER_MM)) * zoom

  return (
    <div className="cv-preview" ref={viewport} aria-busy={needsMeasurement || undefined}>
      {needsMeasurement && (
        <div className="cv-layout-probes" ref={probes} aria-hidden="true" inert>
          <CvPage document={document} page={{ number: 1, ...columns, fill: { sidebar: 0, main: 0 } }} />
          <CvPage document={document} page={{ number: 2, ...columns, fill: { sidebar: 0, main: 0 } }} />
        </div>
      )}
      <div className="cv-preview-pages" style={{ '--cv-preview-scale': scale } as CSSProperties}>
        {pagination?.pages.map(page => (
          <div key={page.number} className="cv-preview-sheet">
            <CvPage document={document} page={page} selected={selected} onSelect={onSelect} />
          </div>
        ))}
      </div>
    </div>
  )
}
