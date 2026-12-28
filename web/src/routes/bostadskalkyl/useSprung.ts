import { useEffect, useRef, useState } from 'react'
import { isCalm } from '../../lib/page-motion'

/** Follows `target` like something on a spring: it can be pulled again while it moves,
 *  and swings past a little when `damping` is low. Only for drawings, never for a figure
 *  that is read. With less motion asked for it is always `target`. */
export function useSprung(target: number, { from = target, stiffness = 170, damping = 17, delay = 0 } = {}): number {
  const [calm] = useState(isCalm)
  const [at, setAt] = useState(calm ? target : from)
  const now = useRef({ at, speed: 0 })
  const wait = useRef(delay)
  useEffect(() => {
    const one = now.current
    if (calm || (one.at === target && one.speed === 0)) return
    let frame = 0, last = 0
    const step = (time: number) => {
      // A slow frame, or a tab that was away, must not throw it off.
      const passed = last ? Math.min(0.05, (time - last) / 1000) : 0
      last = time
      if (wait.current > 0) wait.current -= passed * 1000
      else for (let left = passed; left > 0; left -= 1 / 240) {
        const dt = Math.min(left, 1 / 240)
        one.speed += (stiffness * (target - one.at) - damping * one.speed) * dt
        one.at += one.speed * dt
      }
      const near = Math.max(1e-4, Math.abs(target) * 1e-4)
      if (wait.current <= 0 && Math.abs(target - one.at) < near && Math.abs(one.speed) < near * 10) {
        one.at = target
        one.speed = 0
        setAt(target)
        return
      }
      setAt(one.at)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, stiffness, damping, calm])
  return calm ? target : at
}
