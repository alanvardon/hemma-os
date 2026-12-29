import { useCallback, useState } from 'react'

/**
 * Where a chart's readout box goes beside the crosshair at `x`: on the side
 * with more room, and never past either edge of the chart, however narrow.
 * The box is measured as it is drawn, so this holds for any length of text.
 */
export function useSideTip() {
  const [wide, setWide] = useState(0)
  const ref = useCallback((box: HTMLDivElement | null) => {
    if (!box) return
    setWide(box.offsetWidth)
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => setWide(box.offsetWidth))
    watch.observe(box)
    return () => watch.disconnect()
  }, [])
  const place = (x: number, y: number, chartWidth: number) => {
    const flip = x > chartWidth / 2
    const left = flip ? x - 14 - wide : x + 14
    const kept = Math.max(4, Math.min(left, chartWidth - wide - 4))
    return { transform: `translate3d(${Math.round(kept)}px, ${Math.round(y)}px, 0) translate(0, -50%)` }
  }
  return { ref, place }
}
