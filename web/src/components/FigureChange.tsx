import { useEffect, useRef, useState } from 'react'

/** By how much the big figure it stands in just changed. Seen only: the figure
 *  itself says the rest. The figure needs a `position`. */
export default function FigureChange({ value, format }: { value: number; format: (amount: number) => string }) {
  const [change, setChange] = useState<{ by: number; n: number } | null>(null)
  const before = useRef<number | null>(null)
  useEffect(() => {
    const from = before.current
    // Several at once are shown as one.
    const wait = setTimeout(() => {
      before.current = value
      if (from !== null && Math.abs(value - from) >= 0.005) setChange((now) => ({ by: value - from, n: (now?.n ?? 0) + 1 }))
    }, from === null ? 0 : 260)
    return () => clearTimeout(wait)
  }, [value])
  if (!change) return null
  return <span key={change.n} className="figure-change" aria-hidden="true">{change.by > 0 ? '+' : '−'}{format(Math.abs(change.by))}</span>
}
