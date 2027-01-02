import { useEffect, useId, useMemo, useRef, type PointerEvent, type ReactNode } from 'react'
import { isModalOpen } from '../lib/modal-open'
import { useMedia } from '../lib/useMedia'
import { PanelContext } from './panelContext'
import { SHEET_QUERY } from './sheetQuery'

/** How far a sheet is dragged down before letting go closes it. */
const CLOSE_AFTER_PX = 90

interface Drag { head: HTMLElement; pointerId: number; from: number }

/** The panel behind `<DialogShell variant="panel">`: use that. */
export default function PanelShell({ open, onClose, modal = true, contentKey, className, ariaLabel, closeOnBackdrop = true, children }: {
  open: boolean
  onClose: () => void
  modal?: boolean
  contentKey?: string
  className?: string
  ariaLabel?: string
  closeOnBackdrop?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const sheet = useMedia(SHEET_QUERY)
  const blocking = modal || sheet
  const latest = useRef({ onClose, sheet })
  useEffect(() => { latest.current = { onClose, sheet } })

  /** Where focus goes when the panel closes. */
  const opener = useRef<HTMLElement | null>(null)
  const shownAs = useRef<{ blocking: boolean; contentKey?: string } | null>(null)
  const drag = useRef<Drag | null>(null)
  const pressedInside = useRef(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const active = document.activeElement
    const outside = active instanceof HTMLElement && active !== document.body && !dialog.contains(active)

    if (!open) {
      if (!shownAs.current) return
      shownAs.current = null
      if (dialog.open) dialog.close()
      // Someone who has gone on to use the page beside the panel stays there.
      if (!outside && opener.current?.isConnected) opener.current.focus({ preventScroll: true })
      opener.current = null
      return
    }

    const before = shownAs.current
    shownAs.current = { blocking, contentKey }
    const newContent = !before || before.contentKey !== contentKey
    if (newContent && outside) opener.current = active
    if (before?.blocking !== blocking) {
      if (dialog.open) dialog.close()
      if (blocking) dialog.showModal()
      else dialog.show()
    }
    if (newContent) {
      const body = dialog.querySelector('.panel-body')
      if (body) body.scrollTop = 0
      // Not a field on a phone: the keyboard would cover the sheet.
      const field = latest.current.sheet ? null : body?.querySelector<HTMLElement>('input, select, textarea')
      const target = field ?? dialog.querySelector<HTMLElement>('.panel-title')
      target?.focus({ preventScroll: true })
    } else if (!outside && active instanceof HTMLElement) {
      active.focus({ preventScroll: true }) // the window was resized: carry on where they were
    }
  }, [open, blocking, contentKey])

  // Removed while open is also a way to close.
  useEffect(() => {
    const dialog = ref.current
    return () => {
      if (!shownAs.current || dialog?.isConnected) return
      if (document.activeElement === document.body) opener.current?.focus({ preventScroll: true })
    }
  }, [])

  // show() has no Escape of its own.
  useEffect(() => {
    if (!open || blocking) return
    const onKey = (event: KeyboardEvent) => {
      // A menu that closes on Escape has prevented the default.
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || isModalOpen()) return
      event.preventDefault()
      latest.current.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, blocking])

  function onPointerDown(event: PointerEvent<HTMLDialogElement>) {
    const target = event.target as HTMLElement
    pressedInside.current = target !== event.currentTarget
    if (!sheet || drag.current || !event.isPrimary || event.button !== 0) return
    // Only the title row, so that the content still scrolls and its text can be selected.
    const head = target.closest<HTMLElement>('.panel-head')
    if (!head || target.closest('button, a')) return
    head.setPointerCapture?.(event.pointerId)
    drag.current = { head, pointerId: event.pointerId, from: event.clientY }
    event.currentTarget.style.transition = 'none'
  }
  function onPointerMove(event: PointerEvent<HTMLDialogElement>) {
    if (drag.current?.pointerId !== event.pointerId) return
    event.currentTarget.style.transform = `translateY(${Math.max(0, event.clientY - drag.current.from)}px)`
  }
  function endDrag(event: PointerEvent<HTMLDialogElement>, cancelled: boolean) {
    const current = drag.current
    if (current?.pointerId !== event.pointerId) return
    drag.current = null
    // The stylesheet takes over from where the sheet is now, back up or on down.
    event.currentTarget.style.transition = ''
    event.currentTarget.style.transform = ''
    if (!cancelled && event.clientY - current.from > CLOSE_AFTER_PX) onClose()
  }

  const context = useMemo(() => ({ titleId, onClose: () => latest.current.onClose() }), [titleId])
  return (
    <dialog
      ref={ref}
      className={className ? `side-panel ${className}` : 'side-panel'}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : titleId}
      // Escape in a modal panel. A file field inside sends a `cancel` of its own.
      // `onClose` decides: a panel with steps goes back one and stays open.
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      // A browser may close it without asking, such as on a second Escape in a row.
      onClose={(event) => {
        if (event.target === event.currentTarget && shownAs.current && !event.currentTarget.open) {
          shownAs.current = null
          onClose()
        }
      }}
      // Selecting text can end outside the panel; that is not a click on the backdrop.
      onClick={(event) => {
        if (blocking && closeOnBackdrop && !pressedInside.current && event.target === event.currentTarget) onClose()
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, false)}
      onPointerCancel={(event) => endDrag(event, true)}
    >
      <PanelContext.Provider value={context}>{children}</PanelContext.Provider>
    </dialog>
  )
}
