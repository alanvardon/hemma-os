import { describe, expect, it } from 'vitest'
import { budgetStreams, layoutFlow, shareOf, type Stream } from './budget-flow'
import { applyMortgageSync, computeBudget, defaultState, type BudgetState, type Row } from './hushallsbudget'

const total = (streams: readonly Stream[]) => streams.reduce((sum, one) => sum + one.amount, 0)
const cost = (amount: number): Row => ({ id: 'x', label: 'Fiktiv', amount, owner: 'a' })

const outsOf = ({ groups }: ReturnType<typeof budgetStreams>) => groups.flatMap((group) => group.streams)
const flat = (streams: readonly Stream[]) => streams.map(({ id, amount }) => [id, amount])

describe('budgetStreams', () => {
  const example = computeBudget(defaultState())

  it('sorts the example budget by person, with what is shared in between', () => {
    // 42 000 + 36 000 in, so 39 000 each. 38 800 is shared: 19 400 each.
    const { ins, groups } = budgetStreams(example)
    expect(flat(ins)).toEqual([['in-a', 42_000], ['in-b', 36_000]])
    expect(groups.map((group) => [group.of, flat(group.streams)])).toEqual([
      ['a', [['left-a', 11_800], ['savings-a', 6_500], ['own-a', 1_300]]],
      ['joint', [['c-boende', 16_600], ['c-hushall', 10_000], ['c-transport', 5_000], ['c-forsakring', 3_700], ['c-ovrigt', 3_500]]],
      ['b', [['left-b', 11_900], ['savings-b', 6_500], ['own-b', 1_200]]],
    ])
  })

  it('shows the one who earns more giving the difference, and half of what is shared', () => {
    const { ins, groups } = budgetStreams(example, 'a')
    expect(flat(ins)).toEqual([['in-a', 42_000]])
    expect(groups.map((group) => [group.of, flat(group.streams)])).toEqual([
      ['a', [['left-a', 11_800], ['savings-a', 6_500], ['own-a', 1_300]]],
      ['joint', [['c-boende', 8_300], ['c-hushall', 5_000], ['c-transport', 2_500], ['c-forsakring', 1_850], ['c-ovrigt', 1_750]]],
      ['move', [['move', 3_000]]],
    ])
  })

  it('shows the other one getting it', () => {
    const { ins, groups } = budgetStreams(example, 'b')
    expect(flat(ins)).toEqual([['in-b', 36_000], ['move', 3_000]])
    expect(groups.map((group) => group.of)).toEqual(['b', 'joint'])
  })

  it('has the mortgage as a stream of its own', () => {
    const state = applyMortgageSync(defaultState(), { ranta: 8_550, amortering: 3_000 })
    const shared = (who?: 'a') => budgetStreams(computeBudget(state), who).groups.find((group) => group.of === 'joint')!
    expect(shared().streams[0]).toEqual({ id: '_bolan', amount: 11_550 })
    expect(shared('a').streams[0]).toEqual({ id: '_bolan', amount: 5_775 })
  })

  it('shows that one of them is short, even when there is money left together', () => {
    const state = defaultState()
    state.costs.push({ ...cost(14_000), owner: 'b' })
    const result = computeBudget(state)
    expect(result.surplus).toBe(9_700)
    const all = budgetStreams(result)
    expect(flat(all.ins)).toEqual([['in-a', 42_000], ['in-b', 36_000], ['missing-b', 2_100]])
    expect(outsOf(all).map((one) => one.id)).not.toContain('left-b')
    expect(flat(budgetStreams(result, 'b').ins)).toEqual([['in-b', 36_000], ['move', 3_000], ['missing-b', 2_100]])
  })

  it('shares income and savings that belong to both', () => {
    const state = defaultState()
    state.incomes.push({ ...cost(2_500), owner: 'joint' })
    state.savings.push({ ...cost(1_001), owner: 'joint' })
    const result = computeBudget(state)
    expect(flat(budgetStreams(result).ins)).toContainEqual(['in-joint', 2_500])
    expect(flat(outsOf(budgetStreams(result)))).toContainEqual(['savings-joint', 1_001])
    expect(flat(budgetStreams(result, 'b').ins)).toContainEqual(['in-joint', 1_250])
    expect(flat(outsOf(budgetStreams(result, 'b')))).toContainEqual(['savings-joint', 500.5])
  })

  it('always has as much going out as coming in', () => {
    const short = defaultState()
    short.incomes[1].amount = 0
    const both = defaultState()
    both.incomes.push({ ...cost(1_333.33), owner: 'joint' })
    both.savings.push({ ...cost(777.77), owner: 'joint' })
    const one: Partial<BudgetState> = { incomes: [{ ...cost(10_000), owner: 'b' }], costs: [cost(12_500)] }
    for (const state of [defaultState(), short, both, one]) {
      for (const who of ['all', 'a', 'b'] as const) {
        const streams = budgetStreams(computeBudget(state), who)
        expect(total(streams.ins)).toBeCloseTo(total(outsOf(streams)), 6)
      }
    }
  })

  it('has no stream for a rounding remainder, or for an empty budget', () => {
    const streams = budgetStreams(computeBudget({ incomes: [cost(0.3), { ...cost(0.3), owner: 'b' }], costs: [cost(0.1), cost(0.2), { ...cost(0.3), owner: 'b' }] }))
    expect(streams.ins.map((one) => one.id)).toEqual(['in-a', 'in-b'])
    expect(outsOf(streams).map((one) => one.id)).toEqual(['own-a', 'own-b'])
    for (const who of ['all', 'a', 'b'] as const) expect(budgetStreams(computeBudget({}), who)).toEqual({ ins: [], groups: [] })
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

  it('keeps room above a stream for the name of its group, as much as the stream is there', () => {
    const { outs, height } = layoutFlow([{ id: 'a', amount: 100 }], [{ id: 'x', amount: 50, before: 30 }, { id: 'y', amount: 50, before: 40 }], size)
    expect(outs.map((one) => one.slotY)).toEqual([30, 125])
    expect(height).toBe(175)
    const gone = layoutFlow([{ id: 'a', amount: 100 }], [{ id: 'x', amount: 100 }, { id: 'y', amount: 0, here: 0, before: 40 }], size)
    expect(gone.height).toBe(105)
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
