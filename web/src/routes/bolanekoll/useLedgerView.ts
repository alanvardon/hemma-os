import { useCallback, useState } from 'react'
import type { LedgerKind } from './ledger'

/** What the ledger shows, kept while another view is open. */
export function useLedgerView() {
  const [part, setPart] = useState('all')
  const [kind, setKind] = useState<LedgerKind>('all')
  // Only what has been pressed; the ledger itself knows what is open to begin with.
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [showFuture, setShowFuture] = useState(false)
  const [futurePart, setFuturePart] = useState('all')

  const choosePart = useCallback((next: string) => {
    setPart(next)
    // A down payment belongs to the agreement, not to a part.
    setKind(k => (k === 'down' ? 'all' : k))
    setFolds({})
  }, [])
  const chooseKind = useCallback((next: LedgerKind) => {
    setKind(next)
    if (next === 'down') setPart('all')
    setFolds({})
  }, [])
  const setOpen = useCallback((key: string, open: boolean) => setFolds(f => ({ ...f, [key]: open })), [])
  /** Everything, with these months folded out. */
  const showMonths = useCallback((months: string[]) => {
    setPart('all')
    setKind('all')
    setFolds(Object.fromEntries(months.flatMap(mk => [[mk.slice(0, 4), true], [mk, true]])))
  }, [])

  return {
    part, kind, folds, choosePart, chooseKind, setOpen, showMonths,
    showFuture, setShowFuture, futurePart, setFuturePart,
  }
}
export type LedgerView = ReturnType<typeof useLedgerView>
