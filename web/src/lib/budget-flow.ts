/* budget-flow.ts — the budget as streams: what comes in, and where it goes.
   Pure: amounts from computeBudget's result, and positions for the drawing. */

import type { BudgetResult } from './hushallsbudget'

export interface Stream { id: string; amount: number }

/** Ids that are not a cost group's own. `_bolan` and `_other` come from computeBudget. */
export const STREAM = { a: 'in-a', b: 'in-b', joint: 'in-joint', missing: 'missing', own: 'own', savings: 'savings', left: 'left' } as const

/** Both sides add up to the same: a budget that costs more than it brings in has
 *  the difference among what comes in, as `missing`. */
export function budgetStreams(result: BudgetResult): { ins: Stream[]; outs: Stream[] } {
  // A computed remainder of less than an öre is nothing.
  const some = (streams: Stream[]) => streams.filter((stream) => stream.amount >= 0.005)
  return {
    ins: some([
      { id: STREAM.a, amount: result.incomeA },
      { id: STREAM.b, amount: result.incomeB },
      { id: STREAM.joint, amount: result.incomeJoint },
      { id: STREAM.missing, amount: -result.surplus },
    ]),
    outs: some([
      ...result.jointCategories.map(({ id, amount }) => ({ id, amount })),
      { id: STREAM.own, amount: result.costsA + result.costsB },
      { id: STREAM.savings, amount: result.totalSavings },
      { id: STREAM.left, amount: result.surplus },
    ]),
  }
}

/** `y` and `thick` where the stream ends, `poolY` where it meets the pool, and the
 *  room its text has: at least `minSlot`, however thin the stream is. */
export interface Placed { id: string; y: number; thick: number; poolY: number; slotY: number; slot: number }
export interface FlowLayout { height: number; pool: { y: number; height: number }; ins: Placed[]; outs: Placed[] }

/** `here` (0–1) is how much of its smallest room a stream has: less than 1 while it
 *  comes or goes. */
export function layoutFlow(ins: readonly (Stream & { here?: number })[], outs: readonly (Stream & { here?: number })[], { poolHeight, minSlot, gap }: { poolHeight: number; minSlot: number; gap: number }): FlowLayout {
  const sum = (streams: readonly Stream[]) => streams.reduce((total, one) => total + Math.max(0, one.amount), 0)
  const scale = poolHeight / Math.max(sum(ins), sum(outs), 1)
  const side = (streams: readonly (Stream & { here?: number })[]) => {
    let y = 0, poolY = 0
    const placed = streams.map(({ id, amount, here = 1 }): Placed => {
      const thick = Math.max(0, amount) * scale
      const slot = Math.max(thick, minSlot * here)
      const one = { id, thick, slot, slotY: y, y: y + (slot - thick) / 2, poolY }
      y += slot + gap * here
      poolY += thick
      return one
    })
    return { placed, height: Math.max(0, y - gap * (streams.at(-1)?.here ?? 1)) }
  }
  const left = side(ins), right = side(outs)
  const height = Math.max(left.height, right.height, poolHeight)
  const poolY = (height - poolHeight) / 2
  const centred = ({ placed, height: own }: typeof left) => {
    const down = (height - own) / 2
    return placed.map((one) => ({ ...one, y: one.y + down, slotY: one.slotY + down, poolY: one.poolY + poolY }))
  }
  return { height, pool: { y: poolY, height: poolHeight }, ins: centred(left), outs: centred(right) }
}

/** A cost as a share of all income, e.g. "21 %": with one decimal below 10 %,
 *  and nothing when there is no income to be a share of. */
export function shareOf(income: number) {
  if (!(income > 0)) return () => null
  return (amount: number) => {
    const part = amount / income
    return new Intl.NumberFormat('sv-SE', { style: 'percent', maximumFractionDigits: part < 0.1 ? 1 : 0 }).format(part)
  }
}
