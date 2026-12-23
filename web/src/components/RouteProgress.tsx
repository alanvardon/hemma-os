import { startTransition, useEffect, useState } from 'react'
import { useNavigation } from 'react-router-dom'
import { m } from '../AppShell.messages'
import { isWaitingForCode, subscribeWaitingForCode } from '../lib/route-pages'
import { useMessages } from './LanguageProvider'

// Most pages are already here and open at once; a line that only flashes by is
// worse than none.
const SHOW_AFTER_MS = 150

/** The line at the top while a page is on its way (plan 205). It covers a card
 *  waiting for its tool's code and the router loading a page, as one wait. */
export default function RouteProgress() {
  const navigating = useNavigation().state === 'loading'
  const [waiting, setWaiting] = useState(isWaitingForCode)
  // In a transition, like the router's own state: when the router takes over
  // from the card, both changes land in the same render and the line stays put.
  // (useSyncExternalStore would drop the line one render too early.)
  useEffect(() => subscribeWaitingForCode(() => startTransition(() => setWaiting(isWaitingForCode()))), [])
  return navigating || waiting ? <Line /> : null
}

/** Mounted for as long as the wait lasts, so every wait has its own clock. */
function Line() {
  const t = useMessages(m)
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SHOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  return late ? <div className="route-progress" role="progressbar" aria-label={t.opening} /> : null
}
