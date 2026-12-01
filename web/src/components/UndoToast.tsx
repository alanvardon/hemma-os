interface Props {
  open: boolean
  message: string
  onUndo: () => void
  actionLabel?: string
}

export default function UndoToast({ open, message, onUndo, actionLabel = 'Undo' }: Props) {
  return (
    <div className={open ? 'undo-toast open' : 'undo-toast'} role="status" aria-live="polite"
      aria-hidden={!open || undefined} inert={!open}>
      <span>{message}</span>
      <button type="button" className="btn btn-ghost" onClick={onUndo}>
        {actionLabel}
      </button>
    </div>
  )
}
