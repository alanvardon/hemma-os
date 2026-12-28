/* home-purchase.ts — what Bostadskalkyl draws: the parts a month is made of, the
   steps from the sale to what is left, and the homes in order. Pure, and only for
   showing: every amount comes from `derive` in calc.ts. */

import { derive, type BankFigures, type Constants, type Figures, type Inputs } from './calc'
import type { Scenario } from './storage'

export type MonthPart = 'interest' | 'amort' | 'drift' | 'fee'
export interface Part { key: MonthPart; amount: number }

/** A month after the interest deduction. The parts add up to `bank.effective`. */
export function monthParts(bank: BankFigures): Part[] {
  return [
    { key: 'interest', amount: bank.interest - bank.relief / 12 },
    { key: 'amort', amount: bank.amort },
    { key: 'drift', amount: bank.drift },
    { key: 'fee', amount: bank.tax },
  ]
}

export type StepKey = 'sale' | 'mortgage' | 'moving' | 'tax' | 'proceeds' | 'deposit' | 'lagfart' | 'pantbrev' | 'savings' | 'left'
/** `total`: where things stand after the steps above. The others change it. */
export interface Step { key: StepKey; amount: number; total?: true; from: number; to: number }

/** From what the home is sold for to what is left when the new one is paid. */
export function upfrontSteps(i: Inputs, f: Figures, savings: number): Step[] {
  const steps: Step[] = []
  let at = 0
  const total = (key: StepKey, amount: number) => { steps.push({ key, amount, total: true, from: 0, to: amount }); at = amount }
  const change = (key: StepKey, amount: number) => { steps.push({ key, amount, from: at, to: at + amount }); at += amount }
  total('sale', i.salePrice)
  change('mortgage', -i.currentMortgage)
  change('moving', -(i.agentCost + i.movingCost))
  if (f.sale.kind === 'gain' && f.sale.tax > 0) change('tax', -f.sale.tax)
  total('proceeds', f.netProceeds)
  change('deposit', -i.deposit)
  change('lagfart', -f.lagfart)
  change('pantbrev', -f.pantbrevCost)
  if (savings !== 0) change('savings', savings)
  total('left', f.cashBalance + savings)
  return steps
}

/** The span the steps are drawn on: always with 0 in it. */
export function stepSpan(steps: readonly Step[]): { low: number; high: number } {
  const ends = steps.flatMap((step) => [step.from, step.to])
  const low = Math.min(0, ...ends)
  return { low, high: Math.max(low + 1, ...ends) }
}

export interface Home { scenario: Scenario; constants: Constants; figures: Figures }

/** Every home worked out with its own settings, or the common ones if it has none. */
export const homesOf = (scenarios: readonly Scenario[], fallback: Constants): Home[] => scenarios.map((scenario) => {
  const constants = scenario.constants ?? fallback
  return { scenario, constants, figures: derive(scenario.inputs, constants) }
})

/** The home that costs least each month, and how much less than the next one. */
export function cheapest(homes: readonly Home[]): { home: Home; next: Home | null; less: number } | null {
  const [home, next] = homes.toSorted((a, b) => a.figures.effectiveMonthly - b.figures.effectiveMonthly)
  return home ? { home, next: next ?? null, less: next ? next.figures.effectiveMonthly - home.figures.effectiveMonthly : 0 } : null
}

/** A slider's end: round, well above the value, and at least `least`. */
export function sliderEnd(value: number, least: number, round: number): number {
  return Number.isFinite(value) ? Math.max(least, Math.ceil(value * 1.5 / round) * round) : least
}
