import { useEffect, useRef, type ReactNode } from 'react'

export interface DialogProps {
  open: boolean
  onClose: () => void
  className?: string
  ariaLabel?: string
  closeOnBackdrop?: boolean
  children: ReactNode
}

// Wraps a native <dialog>, driving showModal()/close() off the `open` prop and
// closing on a backdrop click — the exact lifecycle every tool dialog
// hand-rolled (ref + effect + onClick backdrop check). showModal() gives the
// focus trap, Escape-to-close and background inert-ing for free. The per-tool
// look is supplied via `className` (e.g. 'bk-dialog', 'ma-dialog'); the dialog
// body is the children. `ariaLabel` names the dialog when there's no visible
// heading to reference. `closeOnBackdrop={false}` is for a dialog whose content
// can't be opened again.
//
// Tools use DialogShell. Only what every page loads, Home too, uses this
// directly, so that Home doesn't wait for the side panel's code.
export default function CentredDialog({ open, onClose, className, ariaLabel, closeOnBackdrop = true, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close() }, [open])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={ariaLabel}
      // Escape fires the native `cancel` event and closes the <dialog> in the
      // DOM; sync that back to React state so `open` doesn't get stuck true
      // (which would leave the dialog un-reopenable).
      onCancel={onClose}
      onClick={(e) => { if (closeOnBackdrop && e.target === e.currentTarget) onClose() }}
    >
      {children}
    </dialog>
  )
}
