import { useMemo } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { MonthEndItemReadReasonCode, MonthEndItemReadResult } from '../../../lib/manadsavslut-store'
import { m } from '../messages'

/** Until the purchases have been read, and when some of them could not be. */
export default function ReadState({ read, loading, hasItems, onRetry }: { read: MonthEndItemReadResult | null; loading: boolean; hasItems: boolean; onRetry: () => void }) {
  const t = useMessages(m)
  const diagnosis = useMemo(() => {
    if (!read?.rejectedRowCount) return ''
    const labels: Record<MonthEndItemReadReasonCode, string> = t.degraded.reasons
    const reasons = [...new Set(read.diagnostics.map((one) => {
      const label = one.code === 'invalid_date' && one.fieldPath.endsWith('.date_purchased') ? t.degraded.reasons.invalid_purchase_date : labels[one.code]
      return one.shape ? `${label} (${one.shape})` : label
    }))]
    return t.degraded.rejectedCount(read.rejectedRowCount, reasons.join(', '))
  }, [read, t])

  if (!read) return <p className="view-reading" role="status">{hasItems ? t.loading.cached : t.loading.reading}</p>
  if (!read.degraded) return null
  return (
    <section className="card" role="alert">
      <div className="card-head"><h2>{t.degraded.title}</h2></div>
      {read.allCloudRowsRejected ? (<>
        <p>{t.degraded.allRejected}</p>
        <p className="empty">{read.source === 'cache' && hasItems ? t.degraded.cacheShown : t.degraded.noneShown}</p>
      </>) : read.source === 'cache' ? (<>
        <p>{t.degraded.cloudDown}</p>
        {!hasItems && <p className="empty">{t.degraded.cacheEmpty}</p>}
      </>) : <p>{read.source === 'unavailable' ? t.degraded.unavailable : t.degraded.someRejected(read.rejectedRowCount)}</p>}
      {diagnosis && <p className="empty">{t.degraded.diagnosis(diagnosis)}</p>}
      <button type="button" className="btn btn-primary" onClick={onRetry} disabled={loading}>{loading ? t.degraded.retrying : t.degraded.retry}</button>
    </section>
  )
}
