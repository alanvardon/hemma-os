import { useEffect, useRef, useState, type RefObject } from 'react'
import { useLocation, useNavigate, type To } from 'react-router-dom'

/**
 * Which of a tool's views is shown. It is in the address (`?view=costs`; nothing for
 * the first one), so that reloading keeps it. Not useSearchParams: it would be added
 * to the JavaScript that Home waits for (e2e/route-pages.spec.ts).
 */
export function useToolView<View extends string>(views: readonly View[], main: RefObject<HTMLElement | null>, onChange: () => void) {
  const { search } = useLocation()
  const navigate = useNavigate()
  const asked = new URLSearchParams(search).get('view')
  const view = views.find((one) => one === asked) ?? views[0]
  const addressOf = (one: View): To => {
    const next = new URLSearchParams(search)
    if (one === views[0]) next.delete('view')
    else next.set('view', one)
    return { search: next.toString() }
  }
  const showView = (one: View) => { if (one !== view) navigate(addressOf(one), { replace: true }) }

  const latest = useRef(onChange)
  useEffect(() => { latest.current = onChange })
  const shown = useRef(view)
  useEffect(() => {
    if (shown.current === view) return
    shown.current = view
    latest.current()
    window.scrollTo(0, 0)
    // A tab keeps the focus. A button in the old view is gone, and took it along.
    if (!document.activeElement || document.activeElement === document.body) main.current?.focus({ preventScroll: true })
  }, [view, main])

  return { view, addressOf, showView }
}

/** Whether the page's big figure has been scrolled away, and the top bar should show it. */
export function useFigureAway(): [figure: (element: HTMLElement | null) => void, away: boolean] {
  const [figure, setFigure] = useState<HTMLElement | null>(null)
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!figure || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting && entry.boundingClientRect.top < 200), { rootMargin: '-70px 0px 0px' })
    watch.observe(figure)
    return () => { watch.disconnect(); setAway(false) }
  }, [figure])
  return [setFigure, away]
}
