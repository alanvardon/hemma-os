import { useCallback, useEffect, useRef, useState } from 'react'
import * as Bank from '../../lib/bank-feed-store'
import { isModalOpen } from '../../lib/modal-open'
import type { BankFeed } from './useBankFeed'
import type { MonthEnd } from './useMonthEnd'

/** Not more often than this, however often the page is looked at again. */
const AGAIN_AFTER_MS = 5_000

/**
 * How many purchases the other person has left to sort, by month. Null while it isn't
 * known. They sort on their own device, so it is asked again when the page is looked at
 * again, and then the purchases are read too: a count of nothing left beside a sum
 * without their last purchases would be wrong. `busy`: purchases are being saved here.
 */
export function usePartnerLeft(feed: BankFeed, monthEnd: MonthEnd, busy: boolean) {
  const [counts, setCounts] = useState<Readonly<Record<string, number>> | null>(null)
  const { loaded, code, loadAccounts } = feed
  const { refresh } = monthEnd
  const ask = useCallback(async () => {
    // Not told (offline, or a database without the function): the page says so.
    setCounts(await Bank.partnerLeft().catch(() => null))
  }, [])
  // Also after a code was entered: before that nothing is told.
  useEffect(() => { if (loaded) void ask() }, [loaded, code, ask])

  const working = useRef(busy)
  useEffect(() => { working.current = busy }, [busy])
  useEffect(() => {
    if (!loaded) return
    let last = Date.now()
    const look = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < AGAIN_AFTER_MS || working.current || isModalOpen()) return
      last = Date.now()
      // The count first: what was sorted before it was asked is then in the purchases.
      void Promise.all([ask(), loadAccounts()]).then(refresh)
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look) }
  }, [loaded, ask, loadAccounts, refresh])
  return counts
}
