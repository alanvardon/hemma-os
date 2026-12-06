import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Download, FileJson, Printer } from 'lucide-react'
import { useMessages } from '../../components/LanguageProvider'
import { cvToJson, type CvDocument } from '../../lib/cv'
import { cvExportName } from '../../lib/cv-docx'
import type { CvPageData } from '../../lib/cv-pagination'
import { CvPage } from './CvPage'
import { downloadBlob, downloadCvWord } from './cv-download'
import { m } from './messages'
import './cv-print.css'

interface CvExportActionsProps {
  document: CvDocument
  pages: CvPageData[] | null
}

interface PrintSnapshot {
  document: CvDocument
  pages: CvPageData[]
}

export default function CvExportActions({ document, pages }: CvExportActionsProps) {
  const t = useMessages(m).exportActions
  const [printSnapshot, setPrintSnapshot] = useState<PrintSnapshot | null>(null)
  const [wordBusy, setWordBusy] = useState(false)
  const [error, setError] = useState('')
  const closePrint = useRef<(() => void) | null>(null)
  const ready = Boolean(pages?.length)

  useEffect(() => () => closePrint.current?.(), [])

  function printPdf() {
    if (!pages?.length) return
    const browserDocument = window.document
    closePrint.current?.()
    const title = browserDocument.title
    browserDocument.title = cvExportName(document.title)
    flushSync(() => {
      setError('')
      setPrintSnapshot({ document, pages })
    })

    const media = window.matchMedia('print')
    let blurred = false
    function restore() {
      window.removeEventListener('afterprint', restore)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      media.removeEventListener('change', onMediaChange)
      browserDocument.title = title
      closePrint.current = null
      setPrintSnapshot(null)
    }
    function onBlur() {
      blurred = true
    }
    function onFocus() {
      if (blurred && !media.matches) restore()
    }
    function onMediaChange(event: MediaQueryListEvent) {
      if (!event.matches) restore()
    }
    closePrint.current = restore
    window.addEventListener('afterprint', restore)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    media.addEventListener('change', onMediaChange)
    try {
      // Safari can return before presenting the dialog. The completion
      // listeners keep the snapshot in place until printing actually ends.
      window.print()
    } catch {
      restore()
      setError(t.printFailed)
    }
  }

  async function saveWord(event: MouseEvent<HTMLButtonElement>) {
    const workspace = event.currentTarget.closest<HTMLElement>('.cv-workspace')
    if (!pages?.length || wordBusy || !workspace) return
    setError('')
    setWordBusy(true)
    try {
      await downloadCvWord(document, pages, workspace)
    } catch {
      setError(t.wordFailed)
    } finally {
      setWordBusy(false)
    }
  }

  function saveJson() {
    setError('')
    try {
      const blob = new Blob([cvToJson(document)], { type: 'application/json' })
      downloadBlob(window.document, blob, cvExportName(document.title) + '.json')
    } catch {
      setError(t.jsonFailed)
    }
  }

  return (
    <>
      <button type="button" className="btn btn-ghost" disabled={!ready || wordBusy} onClick={(event) => void saveWord(event)}>
        <Download size={16} aria-hidden />{wordBusy ? t.wordBusy : t.word}
      </button>
      <button type="button" className="btn btn-ghost" onClick={saveJson}>
        <FileJson size={16} aria-hidden />{t.json}
      </button>
      <button type="button" className="btn btn-primary" disabled={!ready} onClick={printPdf}>
        <Printer size={16} aria-hidden />{t.print}
      </button>
      {error && <p className="cv-export-error" role="alert">{error}</p>}
      {printSnapshot && createPortal(
        <div className="cv-print-document">
          {printSnapshot.pages.map((page) => <CvPage key={page.number} page={page} document={printSnapshot.document} />)}
        </div>,
        window.document.body,
      )}
    </>
  )
}
