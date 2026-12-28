import { useEffect, useState } from 'react'
import { buildMonthViews, transferStatus, type MonthView } from '../../lib/loner'
import * as salaryDraftsStore from '../../lib/salary-drafts-store'
import * as salaryStore from '../../lib/salary-store'
import * as salaryTransferStore from '../../lib/salary-transfer-store'
import { currentMonth } from '../loner-labels'

/** How far this month's salaries have come (plan 139), for the line that opens
 *  Löner. Null until it is known, and when it can't be read. */
export function useSalaryStatus(): { month: MonthView; awaitingTransfer: boolean } | null {
  const [month, setMonth] = useState<MonthView | null>(null)
  // Plan 172. A failed read leaves this false, never a guessed "waiting".
  const [awaitingTransfer, setAwaitingTransfer] = useState(false)
  useEffect(() => {
    let alive = true
    const current = currentMonth()
    Promise.all([salaryStore.list(), salaryDraftsStore.listDrafts(current)]).then(([rows, pending]) => {
      if (!alive) return
      const view = buildMonthViews(rows, pending, current).find((one) => one.month === current) ?? null
      setMonth(view)
      const row = view?.status === 'complete' ? view.submission : null
      if (!row?.id) return
      const id = row.id
      Promise.resolve().then(() => salaryTransferStore.list()).then((confirmations) => {
        if (alive && confirmations instanceof Map) setAwaitingTransfer(transferStatus(row, confirmations.get(id) ?? null).kind === 'awaiting')
      }).catch(() => { /* the status without it */ })
    }).catch(() => { /* no line */ })
    return () => { alive = false }
  }, [])
  return month && { month, awaitingTransfer }
}
