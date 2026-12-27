import { useEffect, useRef, useState } from 'react'
import { isModalOpen } from '../../lib/modal-open'

/** Files can be dropped anywhere on the page. True while some are held over it. */
export function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false)
  const latest = useRef(onFiles)
  useEffect(() => { latest.current = onFiles })
  useEffect(() => {
    if (!enabled) return
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...(e.dataTransfer.types ?? [])].includes('Files')
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      const taken = e.defaultPrevented // the drop area of the import shows this itself
      // Also where nothing takes the file: the browser would open it and leave the app.
      e.preventDefault()
      const blocked = isModalOpen()
      if (blocked && e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      setOver(!taken && !blocked)
    }
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false) }
    const onDrop = (e: DragEvent) => {
      setOver(false)
      if (e.defaultPrevented || !hasFiles(e)) return
      e.preventDefault()
      if (!isModalOpen()) latest.current([...e.dataTransfer!.files])
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
      setOver(false)
    }
  }, [enabled])
  return over
}
