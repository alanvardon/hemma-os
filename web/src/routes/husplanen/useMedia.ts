import { useCallback, useSyncExternalStore } from 'react'

/** Whether a media query matches now, followed as the window changes. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const q = matchMedia(query)
    q.addEventListener('change', changed)
    return () => q.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches, () => false)
}
