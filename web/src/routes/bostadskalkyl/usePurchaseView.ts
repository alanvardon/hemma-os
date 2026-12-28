import { useEffect, useRef, type RefObject } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'

export type View = 'compare' | 'month' | 'upfront'
const BASE = '/bostadskalkyl'

/** `home` is a saved home's id, or 'new' for the draft. */
export const addressOf = (home: string, view: Exclude<View, 'compare'> = 'month') => `${BASE}/${home}${view === 'upfront' ? '?view=upfront' : ''}`

/**
 * What the address shows: all the homes, or one of them (`/:id`, `/new` for the
 * draft) and which of its views. The page stays while the address changes, so the
 * top bar and its mark don't start over. Like useToolView, which only has views.
 */
export function usePurchaseView(main: RefObject<HTMLElement | null>, onChange: () => void) {
  const { id } = useParams()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const home = id ?? (pathname.replace(/\/+$/, '') === BASE + '/new' ? 'new' : null)
  const view: View = !home ? 'compare' : new URLSearchParams(search).get('view') === 'upfront' ? 'upfront' : 'month'

  const latest = useRef(onChange)
  useEffect(() => { latest.current = onChange })
  const place = `${home} ${view}`
  const shown = useRef(place)
  useEffect(() => {
    if (shown.current === place) return
    shown.current = place
    latest.current()
    window.scrollTo(0, 0)
    // A tab keeps the focus. A button in the old view is gone, and took it along.
    if (!document.activeElement || document.activeElement === document.body) main.current?.focus({ preventScroll: true })
  }, [place, main])

  return {
    home, view,
    toCompare: () => navigate(BASE),
    toHome: (to: string, options?: { view?: Exclude<View, 'compare'>; replace?: boolean }) => navigate(addressOf(to, options?.view), { replace: options?.replace }),
  }
}
