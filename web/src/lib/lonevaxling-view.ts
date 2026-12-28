/* lonevaxling-view.ts — how Löneväxling's result is shown: the steps from salary to
   pension, the coins in the drawing, and the line of gains. Pure, and only for
   showing: every amount comes from `computeLonevaxling`. */

import { layOut, type Step } from './drawn-figures'
import { computeLonevaxling, type LonevaxlingInputs, type LonevaxlingResult } from './lonevaxling'
import type { SwedishFigures } from './yearly-figures'

export type GiveKey = 'sacrificed' | 'taxSaved' | 'givenUp'
export type GetKey = 'sacrificed' | 'uplift' | 'taxLater' | 'pension'

/** From the salary that is swapped to what is missed in the pocket. A year, in kronor. */
export const giveSteps = (r: LonevaxlingResult, per = 1): Step<GiveKey>[] => layOut<GiveKey>([
  { key: 'sacrificed', amount: r.sacrifice / per, total: true },
  { key: 'taxSaved', amount: -r.taxSavedNow / per },
  { key: 'givenUp', amount: r.netGivenUp / per, total: true },
])

/** From the same salary to what comes out of the pension after tax. */
export const getSteps = (r: LonevaxlingResult, per = 1): Step<GetKey>[] => layOut<GetKey>([
  { key: 'sacrificed', amount: r.sacrifice / per, total: true },
  { key: 'uplift', amount: r.upliftAmount / per },
  { key: 'taxLater', amount: (r.netPensionValue - r.premiumToPension) / per },
  { key: 'pension', amount: r.netPensionValue / per, total: true },
])

/** The tax difference in percentage points: above zero when the tax is lower later. */
export const taxDifference = (r: LonevaxlingResult) => (r.marginalRateNow - r.withdrawalRate) * 100

/** Whether the lower tax later is more than half of the gain. The rest is the uplift, after tax. */
export const taxIsMost = (r: LonevaxlingResult) => taxDifference(r) / 100 * r.sacrifice > r.upliftAmount * (1 - r.withdrawalRate)

/** What is gained in a month at an amount to swap, everything else as it is. */
export const monthlyGain = (inputs: LonevaxlingInputs, figures: SwedishFigures) => (sacrificeMonthly: number) =>
  computeLonevaxling({ ...inputs, sacrificeMonthly }, figures).netBenefit / 12

/**
 * The whole kronor a month that give the largest gain without lowering the state pension.
 * Past that limit the gain leaves out the pension that is lost, so a larger one there
 * can't be compared. Null when there is no room, or when no amount gives a gain.
 * Usually the limit itself, but less when the tax later is between two tax rates now.
 */
export function bestSacrifice(inputs: LonevaxlingInputs, figures: SwedishFigures): { amount: number; gain: number } | null {
  const gain = monthlyGain(inputs, figures)
  let from = 0, to = computeLonevaxling(inputs, figures).suggestedSacrifice
  let best = { amount: 0, gain: 0 }
  // The gain is made of straight pieces: look over all of it, then closer around the best.
  for (let step = Math.max(1, Math.ceil(to / 200)); ; step = Math.ceil(step / 20)) {
    for (let at = from; at < to + step; at += step) {
      const amount = Math.min(at, to), one = gain(amount)
      if (one > best.gain + 0.001) best = { amount, gain: one }
    }
    if (step === 1) break
    from = Math.max(0, best.amount - step)
    to = Math.min(to, best.amount + step)
  }
  // Half a krona is shown as nothing.
  return best.gain >= 0.5 ? best : null
}

/** How far the amounts to swap go: past what is safe, but never past the salary. */
export function sacrificeEnd(r: LonevaxlingResult): number {
  const end = Math.max(15_000, Math.ceil(r.maxSafeSacrifice * 1.25 / 500) * 500)
  return Math.max(1_000, Math.min(end, r.grossSalary / 12))
}

/** Coins of 10 kr for every 100 kr given up: the first ten are one's own, those after
 *  them the gain. The last may be a part of a coin. */
export const COINS = 35
export const coinPart = (leverage: number, n: number): number => Math.min(1, Math.max(0, leverage * 10 - n))
