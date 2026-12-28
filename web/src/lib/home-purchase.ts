/* home-purchase.ts — what Bostadskalkyl draws: the parts a month is made of, the
   steps from the sale to what is left, and the homes in order. Pure, and only for
   showing: every amount comes from `derive` in calc.ts. */

import { derive, type BankFigures, type Constants, type Figures, type Inputs } from './calc'
import { layOut, type Step } from './drawn-figures'
import type { Scenario } from './storage'

export type MonthPart = 'interest' | 'amort' | 'drift' | 'fee'
export interface Part { key: MonthPart; amount: number }

/** A month before the interest deduction. The parts add up to `bank.total`. */
export function monthParts(bank: BankFigures): Part[] {
  return [
    { key: 'interest', amount: bank.interest },
    { key: 'amort', amount: bank.amort },
    { key: 'drift', amount: bank.drift },
    { key: 'fee', amount: bank.tax },
  ]
}

export type StepKey = 'sale' | 'mortgage' | 'moving' | 'tax' | 'proceeds' | 'deposit' | 'lagfart' | 'pantbrev' | 'savings' | 'left'
/** From what the home is sold for to what is left when the new one is paid. */
export function upfrontSteps(i: Inputs, f: Figures, savings: number): Step<StepKey>[] {
  return layOut<StepKey>([
    { key: 'sale', amount: i.salePrice, total: true },
    { key: 'mortgage', amount: -i.currentMortgage },
    { key: 'moving', amount: -(i.agentCost + i.movingCost) },
    ...(f.sale.kind === 'gain' && f.sale.tax > 0 ? [{ key: 'tax' as const, amount: -f.sale.tax }] : []),
    { key: 'proceeds', amount: f.netProceeds, total: true },
    { key: 'deposit', amount: -i.deposit },
    { key: 'lagfart', amount: -f.lagfart },
    { key: 'pantbrev', amount: -f.pantbrevCost },
    ...(savings !== 0 ? [{ key: 'savings' as const, amount: savings }] : []),
    { key: 'left', amount: f.cashBalance + savings, total: true },
  ])
}

export interface Home { scenario: Scenario; constants: Constants; figures: Figures }

/** Every home worked out with its own settings, or the common ones if it has none. */
export const homesOf = (scenarios: readonly Scenario[], fallback: Constants): Home[] => scenarios.map((scenario) => {
  const constants = scenario.constants ?? fallback
  return { scenario, constants, figures: derive(scenario.inputs, constants) }
})

/** The home that costs least each month before the interest deduction, and how much less than the next one. */
export function cheapest(homes: readonly Home[]): { home: Home; next: Home | null; less: number } | null {
  const [home, next] = homes.toSorted((a, b) => a.figures.totalMonthly - b.figures.totalMonthly)
  return home ? { home, next: next ?? null, less: next ? next.figures.totalMonthly - home.figures.totalMonthly : 0 } : null
}
