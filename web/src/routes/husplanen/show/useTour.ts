// Plays the tour (lib/husplanen/tour.ts) on the 3D view: a short cut to black,
// the light and the camera set behind it, then a slow move, then the next shot.
// It moves the camera only through `flyTo` and `setFov`, so a drag on the view
// can take over at any time; whoever drags pauses it. With reduced motion
// there are no moves and no black, only one picture after another, and it
// starts paused.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Camera } from '../../../lib/husplanen/measure'
import type { Shot } from '../../../lib/husplanen/tour'
import type { SceneHandle } from '../scene/Scene'

/** The show is still on, but something else has the window. */
export type Away = 'walk' | 'room' | 'photo' | null

const FADE_MS = 500
/** How long to hold the black for the picture to come right behind it. */
const SETTLE_MS = 260
const SETTLE_LIGHT_MS = 900
const BACK_MS = 900

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export interface TourState {
  at: number
  playing: boolean
  /** Black, between two shots. */
  cut: boolean
  /** The camera is on its way through the shot. */
  moving: boolean
  ended: boolean
  /** Counts the arrivals: 0 until the first picture is up. */
  run: number
}

export interface TourOptions {
  shots: readonly Shot[]
  sceneRef: RefObject<SceneHandle | null>
  /** The 3D view is there. */
  ready: boolean
  away: Away
  /** The pose to give back on the way out. */
  home: Camera | null
  /** Set the shot's light; whether that changed it. */
  onLight: (light: Shot['light']) => boolean
}

export function useTour(o: TourOptions) {
  const { sceneRef, ready, away } = o
  const [state, setState] = useState<TourState>(() => ({ at: 0, playing: !reducedMotion(), cut: false, moving: false, ended: false, run: 0 }))
  const patch = useCallback((p: Partial<TourState>) => setState((s) => ({ ...s, ...p })), [])
  const live = useRef(o)
  useEffect(() => { live.current = o })
  const [run] = useState(() => ({
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    at: 0,
    playing: !reducedMotion(),
    cut: false,
    ended: false,
    /** When the move began; null while the camera stands. */
    since: null as number | null,
    /** What is left of the move, ms. */
    left: 0,
    /** The view was dragged: this shot has to start over. */
    loose: false,
    /** Waiting for the picture to come up. */
    then: null as (() => void) | null,
    /** Sets off through the shot, or goes on with what is left of it. */
    move: null as (() => void) | null,
  }))
  /** The next time the view is ours, the shot starts over: at the start, and after a walk. */
  const fresh = useRef(true)

  const enter = useCallback((at: number) => {
    const scene = sceneRef.current
    const still = reducedMotion()
    clearTimeout(run.timer)
    Object.assign(run, { at, cut: !still, ended: false, since: null, loose: false, left: live.current.shots[at].ms })
    patch({ at, cut: !still, ended: false, moving: false })
    const arrive = () => {
      run.cut = false
      setState((s) => ({ ...s, cut: false, run: s.run + 1 }))
      if (run.playing) move()
      const { then } = run
      run.then = null
      then?.()
    }
    const change = () => {
      const shot = live.current.shots[at]
      const lit = live.current.onLight(shot.light)
      scene?.setFov(shot.fov)
      scene?.flyTo(still ? shot.to : shot.from, { instant: true })
      return lit
    }
    const move = () => {
      const shot = live.current.shots[at]
      if (!still) scene?.flyTo(shot.to, { ms: run.left, drift: true })
      run.since = performance.now()
      patch({ moving: true })
      run.timer = setTimeout(() => {
        run.since = null
        if (at + 1 < live.current.shots.length) enter(at + 1)
        else {
          Object.assign(run, { playing: false, ended: true })
          patch({ playing: false, moving: false, ended: true })
        }
      }, run.left)
    }
    run.move = move
    if (still) {
      change()
      arrive()
    } else {
      run.timer = setTimeout(() => {
        run.timer = setTimeout(arrive, change() ? SETTLE_LIGHT_MS : SETTLE_MS)
      }, FADE_MS)
    }
  }, [run, patch, sceneRef])

  const pause = useCallback(() => {
    if (!run.playing) return
    run.playing = false
    if (run.since !== null) {
      clearTimeout(run.timer)
      run.left = Math.max(0, run.left - (performance.now() - run.since))
      run.since = null
      const scene = sceneRef.current
      const pose = scene?.getPose()
      if (pose) scene?.flyTo(pose, { instant: true }) // the flight stops where it is
    }
    patch({ playing: false, moving: false })
  }, [run, patch, sceneRef])

  const play = useCallback(() => {
    run.playing = true
    patch({ playing: true })
    if (run.ended) enter(0)
    else if (run.cut) return // it starts when the picture is up
    else if (run.loose) enter(run.at)
    else run.move?.()
  }, [run, patch, enter])

  /** One shot forward or back; past the last one it ends as if it had played. */
  const step = useCallback((by: 1 | -1) => {
    const { shots } = live.current
    if (run.ended) enter(by < 0 ? Math.max(0, shots.length - 2) : 0)
    else enter(Math.min(shots.length - 1, Math.max(0, run.at + by)))
  }, [run, enter])

  /** The person has taken hold of the view. */
  const letGo = useCallback(() => {
    pause()
    run.loose = true
  }, [run, pause])

  /** Hold it, and do this as soon as there is a picture. */
  const whenStill = useCallback((then: () => void) => {
    pause()
    if (run.cut) run.then = then
    else then()
  }, [run, pause])

  useEffect(() => {
    if (away) {
      pause()
      if (away === 'photo') return
      // the walk moves the camera, and the realistic room takes the 3D view down
      clearTimeout(run.timer)
      Object.assign(run, { cut: false, then: null })
      patch({ cut: false })
      fresh.current = true
      return
    }
    if (!ready || !fresh.current) return
    fresh.current = false
    run.playing = !reducedMotion()
    patch({ playing: run.playing })
    enter(run.at)
  }, [away, ready, run, pause, patch, enter])

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') pause() }
    document.addEventListener('visibilitychange', onHidden)
    return () => document.removeEventListener('visibilitychange', onHidden)
  }, [pause])

  // however it ends, the 3D view gets its own lens back and stands where it stood
  useEffect(() => () => {
    clearTimeout(run.timer)
    fresh.current = true
    const scene = sceneRef.current
    scene?.setFov(null)
    if (live.current.home) scene?.flyTo(live.current.home, { ms: BACK_MS })
  }, [run, sceneRef])

  // the screen stays on while it plays, where the browser can do that
  const { playing } = state
  useEffect(() => {
    if (!playing || !navigator.wakeLock) return
    let lock: WakeLockSentinel | null = null
    let over = false
    navigator.wakeLock.request('screen').then((l) => { if (over) void l.release(); else lock = l }, () => {})
    return () => {
      over = true
      lock?.release().catch(() => {})
    }
  }, [playing])

  return { state, go: enter, step, play, pause, letGo, whenStill }
}
