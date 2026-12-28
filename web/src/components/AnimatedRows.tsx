import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, usePresence, useReducedMotion } from 'motion/react'

const EASE = [0.22, 1, 0.36, 1] as const

/** The rows of a list. One that is added unfolds and lights up for a moment, one
 *  that is deleted folds away, after `hold` seconds. Those there from the start don't. */
export default function AnimatedRows<T extends { id: string }>({ rows, className, hold = 0, children }: {
  rows: readonly T[]
  className: string
  hold?: number
  children: (row: T, index: number) => ReactNode
}) {
  const [shown, setShown] = useState(false)
  useEffect(() => setShown(true), [])
  return (
    <ul className={className}>
      <AnimatePresence initial={false}>
        {rows.map((row, i) => <Row key={row.id} added={shown} hold={hold}>{children(row, i)}</Row>)}
      </AnimatePresence>
    </ul>
  )
}

function Row({ added, hold, children }: { added: boolean; hold: number; children: ReactNode }) {
  const reduce = useReducedMotion()
  // Not useIsPresent: Motion is in the home page's file, which would get that too.
  const [present] = usePresence(false)
  const [fresh] = useState(added)
  return (
    <motion.li
      className={fresh ? 'is-fresh' : undefined}
      // On its way out it can't be pressed again.
      inert={!present}
      initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
      animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
      exit={{ height: 0, opacity: 0, overflow: 'hidden', transition: reduce ? { duration: 0 } : { duration: 0.34, ease: EASE, delay: hold } }}
      transition={reduce ? { duration: 0 } : { duration: 0.34, ease: EASE }}
    >
      {children}
    </motion.li>
  )
}
