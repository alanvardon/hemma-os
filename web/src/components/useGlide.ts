import { useEffect, useState } from 'react'
import { isCalm } from '../lib/page-motion'

const MS = 750
const eased = (part: number) => (part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2)
const placeOf = ({ value, from, part }: { value: number; from: number; part: number }) => (part < 1 ? from + (value - from) * eased(part) : value)

/** Where a slider's handle is drawn. It follows `value` at once, but when `jump` changes
 *  with it, because a button set the value, the handle glides there. Any other change
 *  ends that. Only for the drawing: the value itself is already the new one. */
export function useGlide(value: number, jump: number): number {
  const [one, setOne] = useState({ value, jump, from: value, part: 1 })
  if (one.value !== value || one.jump !== jump) {
    const glides = one.jump !== jump && one.value !== value && !isCalm()
    setOne({ value, jump, from: placeOf(one), part: glides ? 0 : 1 })
  }
  const moving = one.part < 1
  useEffect(() => {
    if (!moving) return
    let start = 0
    let frame = requestAnimationFrame(function step(time) {
      start ||= time
      const part = Math.min(1, (time - start) / MS)
      setOne((now) => (now.jump === jump && now.part < 1 ? { ...now, part } : now))
      if (part < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [moving, jump])
  return placeOf(one)
}
