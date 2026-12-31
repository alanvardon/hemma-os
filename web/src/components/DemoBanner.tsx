import { useRef } from 'react'
import { setDemoMode } from '../lib/demo/mode'
import { useMessages } from './LanguageProvider'
import { m } from './messages'
import { useBannerHeight } from './useBannerHeight'
import { useConfirm } from './useConfirm'

/** On every page in demo mode: that nothing is real, and the way out. It asks
 *  first, because one wrong tap would show the real figures to whoever is watching. */
export default function DemoBanner() {
  const t = useMessages(m).demo
  const confirm = useConfirm()
  const ref = useRef<HTMLDivElement>(null)
  useBannerHeight(ref, 'demo')

  async function exit() {
    if (await confirm({ title: t.exitTitle, message: t.exitMessage, confirmLabel: t.exitConfirm, danger: false })) setDemoMode(false)
  }

  return (
    <div ref={ref} className="offline-banner demo-banner" role="status">
      <span>{t.banner}</span>
      <button type="button" className="offline-banner-retry" onClick={() => void exit()}>{t.exit}</button>
    </div>
  )
}
