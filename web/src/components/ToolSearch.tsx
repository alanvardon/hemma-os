import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { isModalOpen } from '../lib/modal-open'
import { savesData, setWaitingForCode, whenIdle } from '../lib/route-pages'
import { isSearchShortcut } from '../lib/shortcut'
import {
  closeToolSearch, isToolSearchOpen, loadedToolSearchDialog, loadToolSearchDialog, openToolSearch, subscribeToolSearch,
} from '../lib/tool-search'

/** Every tool, one shortcut away. Mounted once, in the app shell. */
export default function ToolSearch() {
  const open = useSyncExternalStore(subscribeToolSearch, isToolSearchOpen)
  const [Dialog, setDialog] = useState(loadedToolSearchDialog)
  const { pathname } = useLocation()

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!isSearchShortcut(event) || event.defaultPrevented) return
      // The browser's own Ctrl/Cmd+K is left alone where the search can't open.
      if (isModalOpen() || document.pointerLockElement || document.querySelector('[role="menu"][data-state="open"]')) return
      event.preventDefault()
      openToolSearch()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      closeToolSearch()
    }
  }, [])

  // Normally here long before anyone asks for it, and then it opens at once.
  useEffect(() => {
    if (Dialog || savesData()) return
    return whenIdle(() => { loadToolSearchDialog().then((loaded) => setDialog(() => loaded), () => {}) })
  }, [Dialog])
  useEffect(() => {
    if (!open || Dialog) return
    let gone = false
    setWaitingForCode(true)
    loadToolSearchDialog()
      .then((loaded) => { if (!gone) setDialog(() => loaded) }, () => { if (!gone) closeToolSearch() })
      .finally(() => setWaitingForCode(false))
    return () => { gone = true }
  }, [open, Dialog])

  return Dialog && <Dialog open={open} pathname={pathname} />
}
