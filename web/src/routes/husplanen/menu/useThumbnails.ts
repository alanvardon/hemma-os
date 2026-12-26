// The View tray's small pictures (plan 212): each camera's view of the open
// plan, drawn by the 3D scene itself. One picture per idle moment, so the
// room never stutters, and again a little after the plan or the light changed.

import { useEffect, useRef, type RefObject } from 'react'
import type { Camera } from '../../../lib/husplanen/measure'
import type { SceneHandle } from '../scene/Scene'

const SETTLE_MS = 250
/** The scene may still be loading, or busy: ask again, but not for ever. */
const RETRY_MS = 400
const TRIES = 30
/** The sky and its light arrive a moment after a new time of day: draw once more when they have. */
const LATE_MS = 1600

const idle = (fn: () => void): (() => void) => {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: 500 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(fn, 30)
  return () => clearTimeout(id)
}

/**
 * Draws `poses[i]` into the i-th canvas. `key`: whatever the pictures depend
 * on; a new value draws them all again.
 */
export function useThumbnails(sceneRef: RefObject<SceneHandle | null>, poses: readonly Camera[], key: unknown): (i: number) => (el: HTMLCanvasElement | null) => void {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const latest = useRef(poses)
  useEffect(() => { latest.current = poses })
  useEffect(() => {
    let cancel = () => {}
    const later = (ms: number, fn: () => void) => {
      const id = setTimeout(fn, ms)
      cancel = () => clearTimeout(id)
    }
    const draw = (i: number, tries: number, then: () => void) => {
      const pose = latest.current[i]
      if (!pose) { then(); return }
      cancel = idle(() => {
        const canvas = canvases.current[i]
        if (!canvas || sceneRef.current?.snapshot(pose, canvas)) draw(i + 1, TRIES, then)
        else if (tries > 0) later(RETRY_MS, () => draw(i, tries - 1, then))
      })
    }
    later(SETTLE_MS, () => draw(0, TRIES, () => later(LATE_MS, () => draw(0, 0, () => {}))))
    return () => cancel()
  }, [sceneRef, key])
  return (i) => (el) => { canvases.current[i] = el }
}
