// The one place that opens and closes things over the 3D view (plan 212).
// Closing gives focus back to the button that opened it, and lets the camera
// return if it was flown somewhere while a drawer was open ("Show where", a
// measuring step).

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Camera } from '../../../lib/husplanen/measure'
import type { SceneHandle } from '../scene/Scene'
import type { Open, OpenThing } from './open'

/** The id of whatever is open; there is never more than one. */
export const OPEN_ID = 'vp-open'
const BACK_MS = 900

export interface CloseOptions {
  /** Give focus back to what opened it (default). Off when the click that closed it went elsewhere. */
  focus?: boolean
  /** Fly the camera back to where it was (default). */
  fly?: boolean
}

export function useOpen(sceneRef: RefObject<SceneHandle | null>) {
  const [open, setOpen] = useState<Open>(null)
  const opener = useRef<HTMLElement | null>(null)
  const from = useRef<Camera | null>(null)
  const flown = useRef(false)
  /** The flight back that closing began: until it lands, the camera is on its way there. */
  const back = useRef<{ to: Camera; lands: number } | null>(null)
  /** The opener, while it is hidden: it gets focus once it is back on the page. */
  const waiting = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = waiting.current
    waiting.current = null
    if (!open && el?.isConnected) el.focus()
  }, [open])

  /** What is being typed counts, like clicking anywhere else would make it. */
  const settle = useCallback(() => {
    const el = document.activeElement
    if (el instanceof HTMLElement && document.getElementById(OPEN_ID)?.contains(el)) el.blur()
  }, [])
  /** Where the camera stands, or is about to: something opened during the flight back must not return to the middle of it. */
  const pose = useCallback(() => (back.current && performance.now() < back.current.lands ? back.current.to : sceneRef.current?.getPose() ?? null), [sceneRef])

  /** `by`: the button that opened it. Left out for a row in something already open, which goes away. */
  const show = useCallback((thing: OpenThing, by?: HTMLElement | null) => {
    settle()
    if (by) opener.current = by
    // from one drawer to another after a flight: closing the last still leads back to where the first was opened
    if (thing.kind !== 'drawer' || !flown.current || !from.current) {
      from.current = thing.kind === 'drawer' ? pose() : null
      flown.current = false
    }
    setOpen(thing)
  }, [settle, pose])

  const close = useCallback(({ focus = true, fly = true }: CloseOptions = {}) => {
    settle()
    if (fly && flown.current && from.current) {
      sceneRef.current?.flyTo(from.current, { ms: BACK_MS })
      back.current = { to: from.current, lands: performance.now() + BACK_MS }
    }
    if (focus && opener.current?.isConnected) {
      opener.current.focus()
      if (document.activeElement !== opener.current) waiting.current = opener.current
    }
    opener.current = from.current = null
    flown.current = false
    setOpen(null)
  }, [sceneRef, settle])

  /** The camera was flown to a spot because of what is open. */
  const noteFlown = useCallback(() => {
    flown.current = true
    back.current = null
  }, [])
  /** Whether it was, since this was opened. */
  const wasFlown = useCallback(() => flown.current, [])

  /** Where the camera stands when it has not been flown anywhere: where closing would take it back to. */
  const home = useCallback(() => (flown.current ? from.current : pose()), [pose])

  return { open, show, close, settle, noteFlown, wasFlown, home }
}
