import { describe, expect, it, vi } from 'vitest'
import { computeLonevaxling, defaultInputs, type LonevaxlingInputs } from './lonevaxling'
import { bestSacrifice, coinPart, getSteps, giveSteps, monthlyGain, sacrificeEnd, taxDifference, taxIsMost } from './lonevaxling-view'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

const figures = { ...swedishFigures(2026).figures, burialPct: 0, churchPct: 0 }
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

describe('bestSacrifice', () => {
  const best = (over: Partial<LonevaxlingInputs>) => bestSacrifice({ ...defaultInputs(), ...over }, figures)
  it('is the most that keeps the state pension, when every krona gains', () => {
    // 60 000 − 56 086,50 and 72 500 − 56 086,50, rounded down. Each krona gives
    // 1,0576 × 0,68 − 0,4762 = 0,242968 kr.
    expect(best({})).toEqual({ amount: 3_913, gain: expect.closeTo(951, 0) })
    expect(best({ grossSalaryMonthly: 72_500 })).toEqual({ amount: 16_413, gain: expect.closeTo(3_987.83, 2) })
    // 20 150 kr has a larger number, 1 858 kr, but there state pension is lost that isn't counted.
    expect(of({ sacrificeMonthly: 20_150 }).netBenefit / 12).toBeCloseTo(1_858, 0)
  })
  it('does not depend on what is swapped now', () => {
    expect(best({ sacrificeMonthly: 0 })).toEqual(best({ sacrificeMonthly: 45_000 }))
  })
  it.each([
    { grossSalaryMonthly: 72_500 }, { grossSalaryMonthly: 69_000, upliftPct: 0, withdrawalTaxPct: 53 }, { grossSalaryMonthly: 67_500, upliftPct: 0, withdrawalTaxPct: 52.5 },
    { grossSalaryMonthly: 90_000, withdrawalTaxPct: 55 }, { grossSalaryMonthly: 57_000, upliftPct: 0, withdrawalTaxPct: 50 }, { grossSalaryMonthly: 250_000 },
  ])('no whole krona up to the limit gives more (%o)', (over) => {
    const inputs = { ...defaultInputs(), ...over }, gain = monthlyGain(inputs, figures)
    let most = 0
    for (let amount = 1; amount <= of(over).suggestedSacrifice; amount++) most = Math.max(most, gain(amount))
    const found = bestSacrifice(inputs, figures)
    expect(found?.gain ?? 0).toBeCloseTo(most < 0.5 ? 0 : most, 1)
    if (found) expect(gain(found.amount)).toBe(found.gain)
  })
  it('is less than the limit when only the first part gains', () => {
    // State tax starts below the pension ceiling in 2026 and 2027, so here it is moved up:
    // (700 000 + 17 400) / 12 = 59 783,33 kr. Above it a krona saves 52,38 % now, below it 32,38 %.
    const later = { ...figures, skiktgrans: 700_000 }
    const inputs = { ...defaultInputs(), grossSalaryMonthly: 69_000, upliftPct: 0, withdrawalTaxPct: 45 }
    // 9 216,67 × (0,5238 − 0,45) − 0,33 × (0,45 − 0,3238)
    expect(bestSacrifice(inputs, later)).toEqual({ amount: 9_217, gain: expect.closeTo(680.15, 2) })
    const limit = computeLonevaxling(inputs, later).suggestedSacrifice
    expect(limit).toBeGreaterThan(9_217)
    expect(monthlyGain(inputs, later)(limit)).toBeLessThan(680)
  })
  it.each([{ grossSalaryMonthly: 45_000 }, { grossSalaryMonthly: 0 }, { withdrawalTaxPct: 60 }, { withdrawalTaxPct: 100 }])('is nothing without room or without a gain (%o)', (over) => {
    expect(best(over)).toBeNull()
  })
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
