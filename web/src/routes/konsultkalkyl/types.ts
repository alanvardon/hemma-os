import type { KonsultInputs, KonsultResult } from '../../lib/konsult'

export interface ViewProps {
  inputs: KonsultInputs
  result: KonsultResult
  /** The salary that leaves the most in the pocket, a month. Null when there is none. */
  best: { amount: number; pocket: number } | null
  /** Changes when a button set the values, and the handles glide. */
  jump: number
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onEdit: (change: Partial<KonsultInputs>) => void
  /** The best salary is taken. */
  onUse: (amount: number) => void
  onRates: () => void
  onGuide: () => void
}
