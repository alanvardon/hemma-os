import type { StudentLoanInputs, StudentLoanResult } from '../../lib/studentloan'
import type { Cheapest, PayYear } from '../../lib/studentloan-view'

export interface ViewProps {
  inputs: StudentLoanInputs
  result: StudentLoanResult
  /** Empty when the loan should have been written off already. */
  years: PayYear[]
  best: Cheapest
  /** The place in `years` that is looked at. */
  at: number
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
}
