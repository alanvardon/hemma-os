import { useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { useConfirm } from '../../components/useConfirm'
import { m } from './messages'
import type { BedroomPack } from './useBedroomPack'

export default function BedroomModels({ bedroom }: { bedroom: BedroomPack }) {
  const t = useMessages(m).bedroom
  const confirm = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [pickerRequested, setPickerRequested] = useState(false)
  const [multiple, setMultiple] = useState(false)
  if (!bedroom.user) return null
  const canImport = !bedroom.busy && !bedroom.pack
  const hint = pickerRequested ? t.pickerHelp : t.hint
  const error = multiple ? t.oneFile : bedroom.error && t[bedroom.error]

  // Preview browsers can intercept a file chooser without displaying it.
  // Drops and explicit paste events go through the same verified import.
  function receive(files: FileList | null) {
    if (!canImport || !files?.length) return
    setPickerRequested(false)
    setMultiple(files.length > 1)
    if (files.length === 1) void bedroom.importPack(files[0])
  }

  async function remove() {
    if (await confirm({ title: t.confirmTitle, message: t.confirmMessage })) await bedroom.forget()
  }

  return (
    <div
      className={'vp-group' + (canImport ? ' vp-pack-drop' + (dragging ? ' is-over' : '') : '')}
      id="vp-bedroom-models"
      role="group"
      aria-labelledby="vp-bedroom-title"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = canImport ? 'copy' : 'none'
        setDragging(canImport)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        receive(e.dataTransfer.files)
      }}
    >
      <h2 id="vp-bedroom-title">{t.title}</h2>
      <p className="vp-note" id="vp-pack-hint" role="status">{bedroom.busy ? t[bedroom.busy] : bedroom.pack ? t.saved : hint}</p>
      {error && <p className="vp-note vp-danger" role="alert">{error}</p>}
      <div className="vp-actions">
        {!bedroom.pack && bedroom.busy !== 'restoring' && (
          <>
            <input
              ref={input}
              type="file"
              id="vp-bedroom-pack"
              hidden
              aria-label={t.import}
              accept=".glb"
              onChange={(e) => {
                receive(e.target.files)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              className="btn btn-ghost"
              aria-describedby="vp-pack-hint"
              disabled={!canImport}
              onClick={(event) => {
                setPickerRequested(true)
                event.currentTarget.focus()
                input.current?.click()
              }}
              onPaste={(e) => {
                if (!e.clipboardData.files.length) return
                e.preventDefault()
                receive(e.clipboardData.files)
              }}
            >
              {t.import}
            </button>
          </>
        )}
        {bedroom.stored && (
          <button type="button" className="btn btn-ghost vp-danger" disabled={!!bedroom.busy} onClick={() => void remove()}>{t.remove}</button>
        )}
      </div>
    </div>
  )
}
