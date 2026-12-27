// The keyboard for the selected thing: arrows move it, R turns it, Delete takes
// it away and Cmd/Ctrl-D makes a copy. Esc belongs to the page, which knows
// what else is open.

import { useEffect, useRef } from 'react'
import { isArrow, type ArrowKey } from '../../lib/husplanen/moving'
import { OPEN_ID } from './menu/useOpen'

export interface ItemKeys {
  /** `far`: with Shift held. */
  move: (key: ArrowKey, far: boolean) => void
  /** `back`: with Shift held. */
  turn: (back: boolean) => void
  remove: () => void
  duplicate: () => void
}

/** Keys that mean something else where the focus is: a field, a slider, or anything in an open menu, tray or drawer. */
const taken = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || !!el.closest(`input, select, textarea, dialog, #${OPEN_ID}`))

export function useItemKeys(on: boolean, keys: ItemKeys) {
  const live = useRef(keys)
  useEffect(() => {
    live.current = keys
  })
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || taken(e.target) || document.querySelector('dialog[open]')) return
      const k = live.current
      const key = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (key !== 'd' || e.shiftKey) return
        if (!e.repeat) k.duplicate()
      } else if (isArrow(e.key)) k.move(e.key, e.shiftKey)
      else if (key === 'r') {
        if (!e.repeat) k.turn(e.shiftKey)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!e.repeat) k.remove()
      } else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [on])
}

const mac = () => /Mac|iPhone|iPad/.test(navigator.platform)
/** The keys as they are written on the buttons. */
export const keyNames = () => ({ duplicate: mac() ? '⌘D' : 'Ctrl+D', turn: 'R', delete: 'Delete' })
