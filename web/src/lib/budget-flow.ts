/* budget-flow.ts — the budget as streams: what comes in, and where it goes.
   Pure: amounts from computeBudget's result, and positions for the drawing. */

import type { BudgetResult } from './hushallsbudget'

export interface Stream { id: string; amount: number }

export type Slot = 'a' | 'b'
/** Whose money is shown: the household's, or one person's own month. */
export type Who = 'all' | Slot
/** Where money goes: to one person, to what is shared, or `move`, over to the other. */
export interface StreamGroup { of: Slot | 'joint' | 'move'; streams: Stream[] }

/** The ids of the streams that are not a cost group. Those have the group's own id, and
 *  `_bolan` and `_other` come from computeBudget. */
export const STREAM = {
  income: (of: Slot | 'joint') => `in-${of}`,
  left: (slot: Slot) => `left-${slot}`,
  missing: (slot: Slot) => `missing-${slot}`,
  savings: (of: Slot | 'joint') => `savings-${of}`,
  own: (slot: Slot) => `own-${slot}`,
  move: 'move',
} as const

/** Both sides add up to the same: what somebody is short of is among what comes in, as
 *  `missing`, also when there is money left together. One person's month has half of
 *  what is shared, and what evens out the incomes. */
export function budgetStreams(result: BudgetResult, who: Who = 'all'): { ins: Stream[]; groups: StreamGroup[] } {
  // A computed remainder of less than an öre is nothing.
  const some = (streams: Stream[]) => streams.filter((stream) => stream.amount >= 0.005)
  const person = { a: result.personA, b: result.personB }
  const slots: Slot[] = who === 'all' ? ['a', 'b'] : [who]
  const part = who === 'all' ? 1 : 0.5
  const gets = who === 'all' ? 0 : who === result.transfer.to ? result.transfer.amount : -result.transfer.amount
  const own = (slot: Slot): StreamGroup => ({ of: slot, streams: [
    { id: STREAM.left(slot), amount: person[slot].leftover },
    { id: STREAM.savings(slot), amount: person[slot].ownSavings },
    { id: STREAM.own(slot), amount: person[slot].ownCosts },
  ] })
  const shared: StreamGroup = { of: 'joint', streams: [
    ...result.jointCategories.map(({ id, amount }) => ({ id, amount: amount * part })),
    { id: STREAM.savings('joint'), amount: result.savingsJoint * part },
  ] }
  return {
    ins: some([
      ...slots.map((slot) => ({ id: STREAM.income(slot), amount: person[slot].ownIncome })),
      { id: STREAM.income('joint'), amount: result.incomeJoint * part },
      { id: STREAM.move, amount: gets },
      ...slots.map((slot) => ({ id: STREAM.missing(slot), amount: -person[slot].leftover })),
    ]),
    groups: [own(slots[0]), shared, ...slots.slice(1).map(own), { of: 'move' as const, streams: [{ id: STREAM.move, amount: -gets }] }]
      .map((group) => ({ ...group, streams: some(group.streams) }))
      .filter((group) => group.streams.length > 0),
  }
}

/** `y` and `thick` where the stream ends, `poolY` where it meets the pool, and the
 *  room its text has: at least `minSlot`, however thin the stream is. */
export interface Placed { id: string; y: number; thick: number; poolY: number; slotY: number; slot: number }
export interface FlowLayout { height: number; pool: { y: number; height: number }; ins: Placed[]; outs: Placed[] }

/** `here` (0–1) is how much of its smallest room a stream has: less than 1 while it
 *  comes or goes. `before` is room kept free above it, for the name of its group. */
type Shown = Stream & { here?: number; before?: number }
export function layoutFlow(ins: readonly Shown[], outs: readonly Shown[], { poolHeight, minSlot, gap }: { poolHeight: number; minSlot: number; gap: number }): FlowLayout {
  const sum = (streams: readonly Stream[]) => streams.reduce((total, one) => total + Math.max(0, one.amount), 0)
  const scale = poolHeight / Math.max(sum(ins), sum(outs), 1)
  const side = (streams: readonly Shown[]) => {
    let y = 0, poolY = 0
    const placed = streams.map(({ id, amount, here = 1, before = 0 }): Placed => {
      y += before * here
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
