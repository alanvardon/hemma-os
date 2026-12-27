import { useCallback, useEffect, useRef, useState } from 'react'
import { useSaveFlash } from '../../components/useSaveFlash'
import { todayISO } from '../../lib/date'
import { applyMortgageSync, defaultState, type BudgetState } from '../../lib/hushallsbudget'
import { loadBudget, saveBudget } from '../../lib/hushallsbudget-store'
import { mortgageMonthlyFigures } from '../../lib/mortgage'
import { loadMortgageSyncSnapshot } from '../../lib/mortgage-store'
import { reportPersistenceError } from '../../lib/persistence-error'
import { failedReads } from '../../lib/read-status'

const RESOURCE = 'tool_state:hushallsbudget'
const SAVE_AFTER = 250

type Figures = { ranta: number; amortering: number }
interface Mortgage {
  figures: Figures | null
  /** Plan 126 §7: funded loan parts with no rate for today. The sync was then left
   *  out on purpose, and the user is told that the lines are the previous ones. */
  gapParts: number
}
/** 'example' until something is changed: made-up figures, which are never saved. */
export type BudgetStatus = 'loading' | 'failed' | 'example' | 'own'

/** The budget: read once, with the mortgage's lines brought up to date, and saved a
 *  moment after every change, or at once when the page is left. */
export function useBudget() {
  const [state, setState] = useState<BudgetState | null>(null)
  const [status, setStatus] = useState<BudgetStatus>('loading')
  const [mortgage, setMortgage] = useState<Mortgage>({ figures: null, gapParts: 0 })
  const { saveVisible, flashSaved } = useSaveFlash()
  /** What was read, or the example: the one state that must not be saved. */
  const untouched = useRef<BudgetState | null>(null)

  useEffect(() => {
    let alive = true
    // ONE day for the whole sync, so that the balance, the rate and the amortisation
    // are never read on two sides of midnight.
    const asOf = todayISO()
    void Promise.all([loadBudget(), loadMortgageSyncSnapshot().catch(() => null)]).then(([loaded, snapshot]) => {
      if (!alive) return
      // Nothing came, and not because there is nothing.
      if (!loaded && failedReads().has(RESOURCE)) { setStatus('failed'); return }
      const sync = snapshot ? mortgageMonthlyFigures(snapshot.parts, snapshot.periods, snapshot.payments, asOf) : null
      const figures = sync?.status === 'ok' ? sync.figures : null
      setMortgage({ figures, gapParts: sync?.status === 'missing-current-rate' ? sync.loan_part_ids.length : 0 })
      const base = loaded ?? defaultState()
      // Two outcomes must keep `base` ITSELF, which isn't saved: the mortgage could
      // not be read, and no rate covers today. 'empty' means that there is nothing to
      // sync, so old lines are removed (or `base` comes back, when there were none).
      const synced = !sync || sync.status === 'missing-current-rate' ? base : applyMortgageSync(base, figures)
      untouched.current = loaded ? base : synced
      setStatus(loaded ? 'own' : 'example')
      setState(synced)
    })
    return () => { alive = false }
  }, [])

  const unsaved = useRef<BudgetState | null>(null)
  const saveNow = useCallback(() => {
    const next = unsaved.current
    unsaved.current = null
    if (next) void saveBudget(next).then(flashSaved).catch(reportPersistenceError)
  }, [flashSaved])
  useEffect(() => {
    if (!state || state === untouched.current) return
    untouched.current = null
    unsaved.current = state
    setStatus('own')
    const timer = setTimeout(saveNow, SAVE_AFTER)
    return () => clearTimeout(timer)
  }, [state, saveNow])
  // The last change is kept when the page is left within that moment.
  useEffect(() => {
    window.addEventListener('pagehide', saveNow)
    return () => { window.removeEventListener('pagehide', saveNow); saveNow() }
  }, [saveNow])

  /** `change` gets the budget as it is and returns the new one, or the same for no change. */
  const edit = useCallback((change: (now: BudgetState) => BudgetState) => {
    setState((now) => (now ? change(now) : now))
  }, [])

  return { state, status, mortgage, edit, saved: saveVisible }
}
