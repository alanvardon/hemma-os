// Dragging a new thing out of the Add tray and into the room. Until it is let
// go it is only shown: nothing is in the plan, so nothing is saved and Esc (or
// letting go outside the house) leaves no trace. With a finger the tray
// scrolls instead; a tap puts the thing where it fits.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { makeItem } from '../../lib/husplanen/items'
import { dragTo, isMovable } from '../../lib/husplanen/moving'
import type { Item, ItemType, PlanV2 } from '../../lib/husplanen/plan'
import { newItemId } from './planOps'
import type { SceneHandle } from './scene/Scene'

/** How far the pointer goes before a press is a drag. */
const DRAG_PX = 8
/** This far outside the walls still counts as the house. */
const EDGE = 0.4

export function usePlacing({ plan, sceneRef, onStart, onDrop, onCancel }: {
  plan: PlanV2 | null
  sceneRef: RefObject<SceneHandle | null>
  /** The drag began: make way for it. */
  onStart: (id: string) => void
  onDrop: (item: Item) => void
  onCancel: () => void
}) {
  /** The thing where the pointer has it, or null while that is outside the house. */
  const [item, setItem] = useState<Item | null>(null)
  const [placing, setPlacing] = useState(false)
  const live = useRef({ plan, onStart, onDrop, onCancel })
  useEffect(() => {
    live.current = { plan, onStart, onDrop, onCancel }
  })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  function grab(type: ItemType, e: ReactPointerEvent) {
    const from = live.current.plan
    if (!from || e.button !== 0 || e.pointerType === 'touch') return
    const geo = deriveGeometry(from.options.attic)
    const fresh = makeItem(geo, from, type, newItemId())
    if (!isMovable(fresh)) return
    stop.current?.()
    const { pointerId, clientX, clientY } = e
    let began = false
    let at: Item | null = null
    const end = () => {
      stop.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      document.removeEventListener('keydown', key, true)
      document.documentElement.classList.remove('vp-is-placing')
      setItem(null)
      setPlacing(false)
    }
    const cancel = () => {
      end()
      if (began) live.current.onCancel()
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!began) {
        if (Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < DRAG_PX) return
        began = true
        setPlacing(true)
        document.documentElement.classList.add('vp-is-placing')
        live.current.onStart(fresh.id)
      }
      const p = sceneRef.current?.floorAt(ev.clientX, ev.clientY)
      const inside = !!p && p.x > -EDGE && p.x < geo.L + EDGE && Math.abs(p.z) < geo.HALF + EDGE
      at = inside ? ({ ...fresh, ...dragTo(geo, live.current.plan ?? from, fresh, p.x, p.z) } as Item) : null
      setItem(at)
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!at) return cancel()
      end()
      live.current.onDrop(at)
    }
    const key = (ev: KeyboardEvent) => {
      if (!began || ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    document.addEventListener('keydown', key, true)
    stop.current = end
  }

  return { placing, item, grab }
}
