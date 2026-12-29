import { useEffect, useRef, useState } from 'react'

/** How long a chart takes to glide from one set of values to the next. */
export const TWEEN_MS = 480

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

export interface TweenFrame {
  values: (number | null)[][]
  yMax: number
}

function sameFrame(a: TweenFrame, b: TweenFrame): boolean {
  if (a.yMax !== b.yMax || a.values.length !== b.values.length) return false
  for (let s = 0; s < a.values.length; s++) {
    const x = a.values[s]
    const y = b.values[s]
    if (x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  }
  return true
}

/** Whether two frames can be blended point by point: same series, same length. */
export function canBlend(from: TweenFrame, to: TweenFrame): boolean {
  if (from.values.length !== to.values.length) return false
  return from.values.every((v, s) => v.length === to.values[s].length)
}

/** The frame `t` (0..1) of the way from `from` to `to`. A point that is missing
 * at either end is shown as it is at the end, never invented in between. */
export function blendFrame(from: TweenFrame, to: TweenFrame, t: number): TweenFrame {
  return {
    yMax: from.yMax + (to.yMax - from.yMax) * t,
    values: to.values.map((vals, s) =>
      vals.map((v, i) => {
        const a = from.values[s][i]
        return v == null || a == null ? v : a + (v - a) * t
      }),
    ),
  }
}

/**
 * Display-only easing between successive chart frames, so a line moves to its
 * new shape when an input changes instead of jumping there. The figures the
 * chart is given are never altered — only what is drawn on the way. A frame
 * that cannot be blended (another series count or length), or a reader who
 * asks for less motion, gets the new frame at once.
 */
export function useTweenedSeries(target: TweenFrame): TweenFrame {
  const [shown, setShown] = useState(target)
  const shownRef = useRef(target)
  const goalRef = useRef(target)
  const frameRef = useRef(0)

  // A re-render with the same figures must not stop a glide half-way, so the
  // frame is only cancelled by a new goal or when the chart goes away.
  useEffect(() => () => cancelAnimationFrame(frameRef.current), [])

  useEffect(() => {
    if (sameFrame(goalRef.current, target)) return
    goalRef.current = target
    cancelAnimationFrame(frameRef.current)
    const from = shownRef.current
    const show = (f: TweenFrame) => {
      shownRef.current = f
      setShown(f)
    }
    if (prefersReducedMotion() || !canBlend(from, target)) {
      show(target)
      return
    }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / TWEEN_MS)
      show(t >= 1 ? target : blendFrame(from, target, easeOutCubic(t)))
      if (t < 1) frameRef.current = requestAnimationFrame(step)
    }
    frameRef.current = requestAnimationFrame(step)
  }, [target])

  // Until the first effect has run, and whenever the shape changed, draw the target.
  return canBlend(shown, target) ? shown : target
}
