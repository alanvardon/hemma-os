import { useEffect } from 'react'

/** How high the "couldn't save" notice is, as `--notice-h`, so that this page's own
 *  messages can stay above it. It is one to four lines and lives outside the page. */
export function useNoticeHeight() {
  useEffect(() => {
    const notice = document.querySelector<HTMLElement>('.persistence-notice')
    if (!notice || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const observer = new ResizeObserver(() => root.style.setProperty('--notice-h', notice.offsetHeight + 'px'))
    observer.observe(notice)
    return () => { observer.disconnect(); root.style.removeProperty('--notice-h') }
  }, [])
}
