import { useEffect, useRef } from 'react'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

interface Props {
  open: boolean
  message: string
  onUndo: () => void
  /** Defaults to the localised "Ångra" / "Undo". */
  actionLabel?: string
  /** Called with true while the pointer or the focus is on the toast, then false. */
  onHold?: (held: boolean) => void
}

export default function UndoToast({ open, message, onUndo, actionLabel, onHold }: Props) {
  const t = useMessages(m).undoToast
  const on = useRef({ pointer: false, focus: false })
  const update = (change: Partial<typeof on.current>) => {
    Object.assign(on.current, change)
    onHold?.(on.current.pointer || on.current.focus)
  }
  // A toast that closes or is removed under the pointer gets no event for it.
  useEffect(() => {
    if (!open) return
    return () => {
      on.current = { pointer: false, focus: false }
      onHold?.(false)
    }
  }, [open, onHold])
  return (
    <div className={open ? 'undo-toast open' : 'undo-toast'} role="status" aria-live="polite"
      aria-hidden={!open || undefined} inert={!open}
      onPointerEnter={() => update({ pointer: true })} onPointerLeave={() => update({ pointer: false })}
      onFocus={() => update({ focus: true })} onBlur={() => update({ focus: false })}>
      <span>{message}</span>
      <button type="button" className="btn btn-ghost" onClick={onUndo}>
        {actionLabel ?? t.undo}
      </button>
    </div>
  )
}
