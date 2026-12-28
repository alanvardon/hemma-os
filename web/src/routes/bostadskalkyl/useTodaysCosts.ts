import { useCallback, useEffect, useRef, useState } from 'react'
import { computeBudget } from '../../lib/hushallsbudget'
import { loadBudget } from '../../lib/hushallsbudget-store'
import { activeAgreementMonthlyCost, type ActiveAgreementMonthlyCost } from '../../lib/mortgage'
import { loadActiveMortgageCostSnapshot } from '../../lib/mortgage-store'

export type TodaysLoan =
  | { status: 'loading' | 'empty' | 'missing-rate' | 'unavailable' }
  | { status: 'ready'; cost: ActiveAgreementMonthlyCost & { rate: number; interest: number } }
export type SharedCosts = { status: 'loading' | 'empty' | 'unavailable' } | { status: 'ready'; joint: number }

/**
 * What the household pays today: the loan from Bolånekoll and the shared costs from
 * Hushållsbudget. Only read, and never written into a home: `currentMortgage` there
 * is what the user put in, and can differ. The two are fetched apart, since one can
 * be out of reach alone. Nothing is guessed: no answer is not the same as 0 kr.
 */
export function useTodaysCosts(enabled: boolean) {
  const [loan, setLoan] = useState<TodaysLoan>({ status: 'loading' })
  const [shared, setShared] = useState<SharedCosts>({ status: 'loading' })
  // An answer that a later question, or leaving the page, has overtaken is dropped.
  const loanAsked = useRef(0)
  const sharedAsked = useRef(0)

  const refresh = useCallback(async () => {
    const asked = ++loanAsked.current
    setLoan({ status: 'loading' })
    const read = await loadActiveMortgageCostSnapshot().catch(() => null)
    if (asked !== loanAsked.current) return
    if (!read) { setLoan({ status: 'unavailable' }); return }
    const cost = activeAgreementMonthlyCost(read.mortgages, read.parts, read.periods, read.payments)
    if (!cost.mortgageId || cost.balance <= 0) setLoan({ status: 'empty' })
    else if (cost.rate == null || cost.interest == null) setLoan({ status: 'missing-rate' })
    else setLoan({ status: 'ready', cost: { ...cost, rate: cost.rate, interest: cost.interest } })
  }, [])

  const refreshShared = useCallback(async () => {
    const asked = ++sharedAsked.current
    setShared({ status: 'loading' })
    let next: SharedCosts
    try {
      const budget = await loadBudget()
      next = budget ? { status: 'ready', joint: computeBudget(budget).costsJoint } : { status: 'empty' }
    } catch {
      next = { status: 'unavailable' }
    }
    if (asked === sharedAsked.current) setShared(next)
  }, [])

  useEffect(() => {
    if (!enabled) return
    void refresh()
    void refreshShared()
    const loans = loanAsked, budgets = sharedAsked
    return () => { loans.current++; budgets.current++ }
  }, [enabled, refresh, refreshShared])

  return { loan, shared, refresh: () => void refresh(), refreshShared: () => void refreshShared() }
}
export type TodaysCosts = ReturnType<typeof useTodaysCosts>
