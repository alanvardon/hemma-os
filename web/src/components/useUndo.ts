import { useCallback, useEffect, useRef, useState } from 'react'
import { isQueued } from '../lib/persistence-error'

interface Options {
  /** Shown in the toast when an undo fails and can be tried again. */
  failedMessage: string
  /** The undo is done. `queuedError` is set when it still waits on this device. */
  onUndone?: (queuedError: unknown) => void | Promise<void>
  /** An undo failed after another action had taken its place, so it can't be tried again. */
  onLost?: () => void
  duration?: number
}

interface UndoState { message: string; open: boolean; canUndo: boolean }

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true
  return target instanceof HTMLInputElement
    && !['button', 'checkbox', 'radio', 'range', 'reset', 'submit'].includes(target.type)
}

/** Native dialogs opened with showModal(), and Radix ones. */
function isModalOpen(): boolean {
  return [...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.matches(':modal'))
    || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') !== null
}

/**
 * One undoable action: the latest. Its toast closes by itself; the action stays
 * until it is undone, replaced or cleared, and Ctrl/Cmd+Z runs it.
 *
 * An undo that is queued on this device is done: running it again would do it twice.
 */
export function useUndo(options: Options) {
  const { duration = 8000 } = options
  const [state, setState] = useState<UndoState>({ message: '', open: false, canUndo: false })
  const latest = useRef(options)
  useEffect(() => { latest.current = options })
  const action = useRef<{ run: () => Promise<unknown> } | null>(null)
  const running = useRef(false)
  const held = useRef(false)
  const open = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  /** Closes the toast. The action can still be undone. */
  const dismiss = useCallback(() => {
    stopTimer()
    open.current = false
    setState((s) => (s.open ? { ...s, open: false } : s))
  }, [stopTimer])
  const startTimer = useCallback(() => {
    stopTimer()
    if (open.current && !held.current && !running.current) timer.current = setTimeout(dismiss, duration)
  }, [dismiss, duration, stopTimer])
  const show = useCallback((message: string) => {
    open.current = true
    setState({ message, open: true, canUndo: true })
    startTimer()
  }, [startTimer])

  const offer = useCallback((message: string, run: () => Promise<unknown>) => {
    action.current = { run }
    show(message)
  }, [show])

  const clear = useCallback(() => {
    action.current = null
    dismiss()
    setState((s) => (s.canUndo ? { ...s, canUndo: false } : s))
  }, [dismiss])

  /** The toast stays while the pointer or the focus is on it. */
  const hold = useCallback((on: boolean) => {
    if (held.current === on) return
    held.current = on
    startTimer()
  }, [startTimer])

  const undo = useCallback(async () => {
    const current = action.current
    if (!current || running.current) return
    running.current = true
    stopTimer()
    let queuedError: unknown = null
    try {
      await current.run()
    } catch (error) {
      if (!isQueued(error)) {
        running.current = false
        if (action.current === current) show(latest.current.failedMessage)
        else { startTimer(); latest.current.onLost?.() }
        return
      }
      queuedError = error
    }
    running.current = false
    if (action.current === current) clear()
    else startTimer()
    await latest.current.onUndone?.(queuedError)
  }, [clear, show, startTimer, stopTimer])

  const { canUndo } = state
  useEffect(() => {
    if (!canUndo) return
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey === event.metaKey || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return
      if (event.defaultPrevented || isTextField(event.target) || isModalOpen()) return
      event.preventDefault()
      void undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canUndo, undo])

  useEffect(() => stopTimer, [stopTimer])

  return { ...state, offer, undo, clear, dismiss, hold }
}
