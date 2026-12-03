import { useMessages } from './LanguageProvider'
import { m } from './messages'

interface Props {
  open: boolean
  message: string
  onUndo: () => void
  /** Defaults to the localised "Ångra" / "Undo". */
  actionLabel?: string
}

export default function UndoToast({ open, message, onUndo, actionLabel }: Props) {
  const t = useMessages(m).undoToast
  return (
    <div className={open ? 'undo-toast open' : 'undo-toast'} role="status" aria-live="polite"
      aria-hidden={!open || undefined} inert={!open}>
      <span>{message}</span>
      <button type="button" className="btn btn-ghost" onClick={onUndo}>
        {actionLabel ?? t.undo}
      </button>
    </div>
  )
}
