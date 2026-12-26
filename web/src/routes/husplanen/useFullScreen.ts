// The browser's own full screen (the 3D view fills the window either way).
// iPhone Safari has none: `supported` is then false and nothing offers it.

import { useCallback, useEffect, useRef, useState } from 'react'

export function useFullScreen() {
  const supported = typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function'
  const [on, setOn] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement)
  /** It is on because we asked for it: leaving the page then leaves it. */
  const ours = useRef(false)

  const enter = useCallback(() => {
    if (!supported || document.fullscreenElement) return
    document.documentElement.requestFullscreen().then(
      () => { ours.current = true },
      () => { /* refused (no user gesture, iframe, …): filling the window is enough */ },
    )
  }, [supported])
  const exit = useCallback(() => {
    ours.current = false
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  }, [])

  useEffect(() => {
    const onChange = () => {
      setOn(!!document.fullscreenElement)
      if (!document.fullscreenElement) ours.current = false
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (ours.current && document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])

  return { supported, on, enter, exit }
}
