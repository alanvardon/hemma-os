import { describe, expect, it } from 'vitest'
import { budgetStreams, layoutFlow, shareOf, type Stream } from './budget-flow'
import { applyMortgageSync, computeBudget, defaultState, type Row } from './hushallsbudget'

const total = (streams: readonly Stream[]) => streams.reduce((sum, one) => sum + one.amount, 0)
const cost = (amount: number): Row => ({ id: 'x', label: 'Fiktiv', amount, owner: 'a' })

describe('budgetStreams', () => {
  it('has the example budget as streams that add up on both sides', () => {
    // 42 000 + 36 000 in. Costs 38 800 shared and 2 500 own, savings 13 000, so 23 700 is left.
    const { ins, outs } = budgetStreams(computeBudget(defaultState()))
    expect(ins).toEqual([{ id: 'in-a', amount: 42_000 }, { id: 'in-b', amount: 36_000 }])
    expect(outs).toEqual([
      { id: 'c-boende', amount: 16_600 }, { id: 'c-hushall', amount: 10_000 }, { id: 'c-transport', amount: 5_000 },
      { id: 'c-forsakring', amount: 3_700 }, { id: 'c-ovrigt', amount: 3_500 },
      { id: 'own', amount: 2_500 }, { id: 'savings', amount: 13_000 }, { id: 'left', amount: 23_700 },
    ])
    expect(total(ins)).toBe(total(outs))
  })

  it('has the mortgage as a stream of its own', () => {
    const state = applyMortgageSync(defaultState(), { ranta: 8_550, amortering: 3_000 })
    expect(budgetStreams(computeBudget(state)).outs[0]).toEqual({ id: '_bolan', amount: 11_550 })
  })

  it('shows what is missing among what comes in, and nothing left', () => {
    const { ins, outs } = budgetStreams(computeBudget({ incomes: [{ ...cost(10_000), owner: 'b' }], costs: [cost(12_500)] }))
    expect(ins).toEqual([{ id: 'in-b', amount: 10_000 }, { id: 'missing', amount: 2_500 }])
    expect(outs).toEqual([{ id: 'own', amount: 12_500 }])
  })

  it('has no stream for a rounding remainder, or for an empty budget', () => {
    const { ins, outs } = budgetStreams(computeBudget({ incomes: [cost(0.3)], costs: [cost(0.1), cost(0.2)] }))
    expect(ins.map((one) => one.id)).toEqual(['in-a'])
    expect(outs.map((one) => one.id)).toEqual(['own'])
    expect(budgetStreams(computeBudget({}))).toEqual({ ins: [], outs: [] })
  })
})

describe('layoutFlow', () => {
  const size = { poolHeight: 100, minSlot: 20, gap: 5 }

  it('draws every stream as thick as its amount, next to each other at the pool', () => {
    const { ins, outs, pool, height } = layoutFlow([{ id: 'a', amount: 60 }, { id: 'b', amount: 40 }], [{ id: 'x', amount: 95 }, { id: 'y', amount: 5 }], size)
    expect(ins.map((one) => one.thick)).toEqual([60, 40])
    expect(outs.map((one) => one.thick)).toEqual([95, 5])
    expect(outs[1].poolY).toBe(outs[0].poolY + 95)
    // 95 + 5 + a slot of 20 for the thin one.
    expect(height).toBe(120)
    expect(pool).toEqual({ y: 10, height: 100 })
    expect(outs[1]).toMatchObject({ slotY: 100, slot: 20, y: 107.5 })
  })

  it('never lets two texts share room, whatever the amounts', () => {
    const outs = Array.from({ length: 14 }, (_, i) => ({ id: String(i), amount: i ? 1 : 9_000 }))
    const { outs: placed, height } = layoutFlow([{ id: 'a', amount: 9_013 }], outs, size)
    placed.forEach((one, i) => {
      expect(one.slot).toBeGreaterThanOrEqual(20)
      if (i) expect(one.slotY).toBeGreaterThanOrEqual(placed[i - 1].slotY + placed[i - 1].slot + 4.99)
    })
    expect(placed.at(-1)!.slotY + placed.at(-1)!.slot).toBeCloseTo(height)
  })

  it('takes no room for a stream that has gone, and copes with nothing and with minus', () => {
    const { outs } = layoutFlow([{ id: 'a', amount: 10 }], [{ id: 'x', amount: 10 }, { id: 'y', amount: 0, here: 0 }], size)
    expect(outs[1].slot).toBe(0)
    expect(layoutFlow([], [], size)).toMatchObject({ height: 100, ins: [], outs: [] })
    expect(layoutFlow([{ id: 'a', amount: -5 }], [{ id: 'x', amount: 10 }], size).ins[0].thick).toBe(0)
  })
})

describe('shareOf', () => {
  it('writes a cost as a whole percent of income', () => {
    expect(shareOf(78_000)(16_600)).toBe('21\u00a0%')
  })
  it('keeps one decimal below ten percent', () => {
    expect(shareOf(78_000)(3_700)).toBe('4,7\u00a0%')
  })
  it('can go above 100 % when the costs are more than the income', () => {
    expect(shareOf(10_000)(12_000)).toBe('120\u00a0%')
  })
  it('says nothing when there is no income', () => {
    expect(shareOf(0)(500)).toBeNull()
    expect(shareOf(Number.NaN)(500)).toBeNull()
  })
})
