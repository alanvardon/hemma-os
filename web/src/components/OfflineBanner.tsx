import { useRef, useSyncExternalStore } from 'react'
import { useOnline } from '../lib/useOnline'
import { failedReads, subscribeFailedReads } from '../lib/read-status'
import { reloadApp } from '../lib/version'
import { useMessages } from './LanguageProvider'
import { m } from './messages'
import { useBannerHeight } from './useBannerHeight'

// Månadsavslut has its own card for a failed read of its items.
const HAS_OWN_MESSAGE = 'monthend_items'

/** One message at a time: offline, or else that a read from the cloud failed. */
export default function OfflineBanner() {
  const online = useOnline()
  const failed = useSyncExternalStore(subscribeFailedReads, failedReads)
  const all = useMessages(m)
  const t = all.offlineBanner
  const ref = useRef<HTMLDivElement>(null)
  const message = !online ? 'offline'
    : [...failed].some((resource) => resource !== HAS_OWN_MESSAGE) ? 'read-failed'
      : null

  useBannerHeight(ref, message)

  if (!message) return null
  return (
    <div ref={ref} className="offline-banner" role="status">
      {message === 'offline' ? t.text : (
        <>
          <span>{t.readFailed}</span>
          <button type="button" className="offline-banner-retry" onClick={reloadApp}>{all.common.retry}</button>
        </>
      )}
    </div>
  )
}
