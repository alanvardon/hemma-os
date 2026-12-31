import { useEffect, type RefObject } from 'react'

/** Makes room for a banner that is fixed at the top. `shown` is what it shows now,
 *  or null when it is not there. */
export function useBannerHeight(ref: RefObject<HTMLElement | null>, shown: string | null): void {
  // The banner is fixed at the top, so it would otherwise overlay the sticky
  // page header and swallow taps on its actions. Publish the banner's live
  // height (it wraps on narrow screens) so the layout can reserve space and
  // push sticky headers below it.
  useEffect(() => {
    const el = ref.current
    if (!shown || !el) return
    const root = document.documentElement
    const apply = () => root.style.setProperty('--offline-banner-h', `${el.offsetHeight}px`)
    apply()
    root.classList.add('has-offline-banner')
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      root.classList.remove('has-offline-banner')
      root.style.removeProperty('--offline-banner-h')
    }
  }, [ref, shown])
}
