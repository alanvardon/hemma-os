import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import { buildMonthViews, transferStatus, type SalaryTransferConfirmation, type TransferStatus } from '../../lib/loner'
import * as salaryDraftsStore from '../../lib/salary-drafts-store'
import type { SalaryDraft } from '../../lib/salary-drafts-store'
import * as salaryEmailStore from '../../lib/salary-email-store'
import type { ResultsEmailStatus } from '../../lib/salary-email-store'
import * as salaryStore from '../../lib/salary-store'
import * as salaryTransferStore from '../../lib/salary-transfer-store'
import { SYNC_STATUS_EVENT } from '../../lib/sync'

/** The months, what is sent in for those that aren't finished, whether their
 *  transfers are made, and which results were emailed. */
export function useSalaries(thisMonth: string) {
  const [subs, setSubs] = useState<SalarySubmission[]>([])
  const [drafts, setDrafts] = useState<SalaryDraft[]>([])
  const [loaded, setLoaded] = useState(false)

  // Only the latest request's answer is used.
  const request = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++request.current
    const [rows, pending] = await Promise.all([salaryStore.list(), salaryDraftsStore.listDrafts()])
    if (mine === request.current) { setSubs(rows); setDrafts(pending); setLoaded(true) }
    return buildMonthViews(rows, pending, thisMonth)
  }, [thisMonth])
  useEffect(() => { void reload() }, [reload])
  // A change that waited on this device has been sent, thrown away or replaced.
  useEffect(() => {
    const onSync = () => { void reload() }
    window.addEventListener(SYNC_STATUS_EVENT, onSync)
    return () => window.removeEventListener(SYNC_STATUS_EVENT, onSync)
  }, [reload])

  // Plan 172, from the server only. Undefined until it is read. Null when that
  // failed: then nothing is said about any transfer, never a guessed "waiting".
  const [confirmations, setConfirmations] = useState<Map<string, SalaryTransferConfirmation> | null>()
  const reloadConfirmations = useCallback(async () => {
    try { setConfirmations(await salaryTransferStore.list()) } catch { setConfirmations(null) }
  }, [])
  useEffect(() => { void reloadConfirmations() }, [reloadConfirmations])
  const transferOf = useCallback((row: SalarySubmission): TransferStatus | null => (
    confirmations && row.id ? transferStatus(row, confirmations.get(row.id) ?? null) : null
  ), [confirmations])

  const [emails, setEmails] = useState<Map<string, ResultsEmailStatus>>(new Map())
  const reloadEmails = useCallback(async () => { setEmails(await salaryEmailStore.listResultsEmailStatus()) }, [])
  useEffect(() => { void reloadEmails() }, [reloadEmails])

  const views = useMemo(() => buildMonthViews(subs, drafts, thisMonth), [subs, drafts, thisMonth])
  return { subs, views, loaded, reload, transferOf, transfersRead: confirmations !== undefined, reloadConfirmations, emails, reloadEmails }
}
export type Salaries = ReturnType<typeof useSalaries>
