import { describe, expect, it, vi } from 'vitest'
import { computeLonevaxling, defaultInputs, type LonevaxlingInputs } from './lonevaxling'
import { coinPart, getSteps, giveSteps, monthlyGain, sacrificeEnd, taxDifference, taxIsMost } from './lonevaxling-view'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

const { figures } = swedishFigures(2026)
const of = (over: Partial<LonevaxlingInputs> = {}) => computeLonevaxling({ ...defaultInputs(), ...over }, figures)

describe('the steps', () => {
  it.each([{}, { sacrificeMonthly: 12_000 }, { upliftPct: 0, withdrawalTaxPct: 55 }, { grossSalaryMonthly: 2_000 }])('end where the calculation does (%o)', (over) => {
    const r = of(over)
    for (const [steps, end] of [[giveSteps(r), r.netGivenUp], [getSteps(r), r.netPensionValue]] as const) {
      expect(steps.at(-1)!.amount).toBe(end)
      // The bars before it lead there: nothing is left out.
      expect(steps.at(-2)!.to).toBeCloseTo(end, 6)
    }
  })
  it('are a twelfth for a month', () => {
    const r = of()
    expect(getSteps(r, 12).map((step) => step.amount * 12)).toEqual(getSteps(r).map((step) => expect.closeTo(step.amount, 6)))
  })
})

it('monthlyGain is the net gain of the calculation at every amount, and nothing at 0', () => {
  const inputs = defaultInputs(), gain = monthlyGain(inputs, figures)
  expect(gain(0)).toBe(0)
  for (const sacrificeMonthly of [3_000, 9_400]) expect(gain(sacrificeMonthly)).toBeCloseTo(of({ sacrificeMonthly }).netBenefit / 12, 9)
})

it('sacrificeEnd has room above what is safe, but never above the salary', () => {
  expect(sacrificeEnd(of())).toBe(15_000)
  // (100 000 − 56 086,50) × 1,25 = 54 891,88
  expect(sacrificeEnd(of({ grossSalaryMonthly: 100_000 }))).toBe(55_000)
  expect(sacrificeEnd(of({ grossSalaryMonthly: 9_000 }))).toBe(9_000)
  expect(sacrificeEnd(of({ grossSalaryMonthly: 0 }))).toBe(1_000)
})

it('coinPart fills ten coins for 100 kr, and cuts only the last one', () => {
  const coins = (leverage: number) => Array.from({ length: 20 }, (_, n) => coinPart(leverage, n))
  expect(coins(1).reduce((sum, part) => sum + part, 0)).toBe(10)
  expect(coins(1.53).filter((part) => part === 1)).toHaveLength(15)
  expect(coinPart(1.53, 15)).toBeCloseTo(0.3, 9)
  expect(coinPart(1.53, 16)).toBe(0)
  expect(coins(0).every((part) => part === 0)).toBe(true)
})

it('taxIsMost only when the lower tax later gives more than the uplift', () => {
  expect(taxDifference(of())).toBeGreaterThan(15)
  expect(taxIsMost(of())).toBe(true)
  // The tax now is about 52 % on the default salary: with 50 % later the uplift gives more.
  const close = of({ withdrawalTaxPct: 50 })
  expect(taxDifference(close)).toBeGreaterThan(0)
  expect(taxIsMost(close)).toBe(false)
})
