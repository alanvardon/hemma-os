import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

/** The fill behind the chosen item in a row of tabs or choices. It is placed first
 *  in the row, which needs a `position`, and is measured inside it. Motion's
 *  `layoutId` measures against the page instead: with the page scrolled, or the
 *  content above changed, the mark came flying in from outside its row. */
export default function SlidingMark({ className, at }: {
  className: string
  /** What is chosen. The mark slides when this changes, and otherwise just follows. */
  at: string | undefined
}) {
  const mark = useRef<HTMLSpanElement>(null)
  const last = useRef<string | undefined>(undefined)

  const place = useCallback((slide: boolean) => {
    const el = mark.current
    const chosen = el?.parentElement?.querySelector<HTMLElement>(':scope > :is([aria-current="page"], [aria-checked="true"], [aria-pressed="true"])')
    if (!el) return
    el.hidden = !chosen
    if (!chosen) return
    el.style.transition = slide ? '' : 'none'
    el.style.transform = `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`
    el.style.width = `${chosen.offsetWidth}px`
    el.style.height = `${chosen.offsetHeight}px`
  }, [])

  useLayoutEffect(() => {
    place(last.current !== undefined && last.current !== at)
    last.current = at
  }, [at, place])

  // Another language, a late font or a turned phone: follow without sliding.
  useEffect(() => {
    const row = mark.current?.parentElement
    if (!row || typeof ResizeObserver === 'undefined') return
    const sizes = new Map<Element, string>()
    const observer = new ResizeObserver((entries) => {
      let changed = false
      for (const { target, contentRect: { width, height } } of entries) {
        const size = `${width}x${height}`
        // Also the first time: something can have grown since the mark was placed.
        if (sizes.get(target) !== size) changed = true
        sizes.set(target, size)
      }
      if (changed) place(false)
    })
    for (const el of [row, ...row.children]) if (el !== mark.current) observer.observe(el)
    return () => observer.disconnect()
  }, [place])

  return <span ref={mark} className={`sliding-mark ${className}`} aria-hidden="true" />
}
