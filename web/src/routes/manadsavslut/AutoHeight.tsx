import { motion, useReducedMotion } from 'motion/react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const EASE = [0.22, 1, 0.36, 1] as const

// Tweens its own height to follow the content's measured height, so a list
// that gains or loses rows (filter switch, add, delete, settle) grows and
// shrinks smoothly instead of the content below jumping in one frame.
//
// Per-cell reveals (bolanekoll's CellReveal) can't be used for the items
// table: at ≤760px each <tr> is a padded, bordered card, and a card's own
// padding/border can't collapse to zero from inside its cells.
//
// Overflow is clipped only while the height is moving, so focus rings and
// anything that pokes past the edges aren't cut off at rest. Without
// ResizeObserver (jsdom) it renders the content unwrapped. The inner box is a
// flow-root so children's margins are inside the measured height.
export default function AutoHeight({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion()
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | 'auto'>('auto')
  const [moving, setMoving] = useState(false)
  const supported = typeof ResizeObserver !== 'undefined'

  useLayoutEffect(() => {
    const el = inner.current
    if (!el || !supported) return
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [supported])

  if (!supported) return <>{children}</>
  return (
    <motion.div
      style={{ overflow: moving ? 'hidden' : 'visible' }}
      initial={false}
      animate={{ height }}
      transition={reduce ? { duration: 0 } : { duration: 0.28, ease: EASE }}
      onAnimationStart={() => setMoving(true)}
      onAnimationComplete={() => setMoving(false)}
    >
      <div ref={inner} style={{ display: 'flow-root' }}>{children}</div>
    </motion.div>
  )
}
