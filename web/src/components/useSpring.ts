import { useEffect, useRef } from 'react'
import { isCalm } from '../lib/page-motion'
import { atRest, stepSpring, type Spring } from '../lib/spring'

/** Moves a value towards `target` on a spring, and hands each new value to `apply`, without
 *  drawing the component again. It starts from `from`. Those who ask for less motion get the
 *  target at once. */
export function useSpring(target: number, apply: (value: number) => void, from = target) {
  const spring = useRef<Spring>({ at: from, speed: 0 })
  const draw = useRef(apply)
  draw.current = apply

  useEffect(() => {
    if (isCalm() || typeof requestAnimationFrame !== 'function') {
      spring.current = { at: target, speed: 0 }
      draw.current(target)
      return
    }
    let frame = 0, last = 0
    const tick = (now: number) => {
      const seconds = last ? (now - last) / 1000 : 1 / 60
      last = now
      spring.current = stepSpring(spring.current, target, seconds)
      if (atRest(spring.current, target)) spring.current = { at: target, speed: 0 }
      draw.current(spring.current.at)
      if (spring.current.speed !== 0 || spring.current.at !== target) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target])
}
