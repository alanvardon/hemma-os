import { describe, expect, it } from 'vitest'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Inputs } from './calc'
import { cheapest, homesOf, monthParts, sliderEnd, stepSpan, upfrontSteps } from './home-purchase'
import type { Scenario } from './storage'

const inputs = (over: Partial<Inputs> = {}): Inputs => ({ ...DEFAULT_INPUTS, ...over })
const amounts = (over: Partial<Inputs> = {}, savings = 0) => {
  const i = inputs(over)
  return upfrontSteps(i, derive(i), savings)
}

describe('monthParts', () => {
  it('has the whole interest, and adds up to the monthly cost before the deduction', () => {
    // Loan 5 850 000 at 3,5 %: 204 750 a year, 17 062,50 a month.
    const { bankA } = derive(inputs())
    const parts = monthParts(bankA)
    expect(parts.map((part) => part.key)).toEqual(['interest', 'amort', 'drift', 'fee'])
    expect(parts[0].amount).toBeCloseTo(17_062.5, 6)
    expect(parts[1].amount).toBeCloseTo(9_750, 6)
    expect(parts[2].amount).toBe(3_000)
    expect(parts[3].amount).toBeCloseTo(810.4167, 3)
    expect(parts.reduce((sum, part) => sum + part.amount, 0)).toBeCloseTo(bankA.total, 6)
    expect(bankA.total).toBeCloseTo(30_622.9167, 3)
  })
})

describe('upfrontSteps', () => {
  it('walks from the sale to what is missing', () => {
    // 4 500 000 − 2 000 000 − 140 000 = 2 360 000; − 650 000 − 97 500 − 77 000 = 1 535 500.
    expect(amounts().map(({ key, amount }) => [key, amount])).toEqual([
      ['sale', 4_500_000], ['mortgage', -2_000_000], ['moving', -140_000], ['proceeds', 2_360_000],
      ['deposit', -650_000], ['lagfart', -97_500], ['pantbrev', -77_000], ['left', 1_535_500],
    ])
  })
  it('shows the tax when there is a gain, and savings when there are any', () => {
    // Gain 4 500 000 − 120 000 − 3 380 000 = 1 000 000, tax 22 %.
    const steps = amounts({ purchasePrice: 3_380_000 }, 100_000)
    expect(steps.find((step) => step.key === 'tax')?.amount).toBeCloseTo(-220_000, 6)
    expect(steps.find((step) => step.key === 'savings')?.amount).toBe(100_000)
    expect(steps.at(-1)?.amount).toBeCloseTo(1_415_500, 6)
  })
  it.each([
    ['loss', { purchasePrice: 5_000_000 }], ['no gain', { purchasePrice: 4_380_000 }], ['nothing sold', { salePrice: 0 }],
  ] as const)('has no tax step with %s', (_name, over) => {
    expect(amounts(over).some((step) => step.key === 'tax')).toBe(false)
  })
  it.each([[{}, 0], [{ purchasePrice: 3_000_000, deposit: 5_000_000 }, 250_000], [{ salePrice: 0 }, 0]] as const)(
    'every step begins where the one above ended, also below zero (%o)', (over, savings) => {
      const steps = amounts(over, savings)
      steps.forEach((step, n) => {
        if (n === 0) return
        if (step.total) expect(step.to).toBeCloseTo(steps[n - 1].to, 6)
        else expect(step.from).toBeCloseTo(steps[n - 1].to, 6)
      })
    })
  it('is drawn on a span that holds zero and everything below it', () => {
    expect(stepSpan(amounts())).toEqual({ low: 0, high: 4_500_000 })
    expect(stepSpan(amounts({ salePrice: 0 }))).toEqual({ low: -2_964_500, high: 0 })
    expect(stepSpan([])).toEqual({ low: 0, high: 1 })
  })
})

describe('cheapest', () => {
  const home = (id: string, newPrice: number, more: Partial<Scenario> = {}): Scenario => ({ id, name: id, savedAt: '2026-12-01', inputs: inputs({ newPrice }), ...more })
  it('finds the lowest month and how much less it is than the next', () => {
    const homes = homesOf([home('dear', 8_000_000), home('cheap', 4_000_000), home('middle', 6_000_000)], DEFAULT_CONSTANTS)
    const best = cheapest(homes)!
    expect([best.home.scenario.id, best.next?.scenario.id]).toEqual(['cheap', 'middle'])
    expect(best.less).toBeCloseTo(best.next!.figures.totalMonthly - best.home.figures.totalMonthly, 6)
    expect(best.less).toBeGreaterThan(0)
    expect(homes[0].scenario.id).toBe('dear') // the list keeps its order
  })
  it('compares before the interest deduction, also when the order is the other one after it', () => {
    // Loan 4 000 000 at 3 %, nothing paid off: 10 000 a month, 7 150 after the deduction
    // (30 % of 100 000 + 21 % of 20 000 = 34 200 a year). No loan, 9 000 to run: 9 000 either way.
    const plain = { newPrice: 5_000_000, amortRate: 0, propertyTax: 0, interestRateA: 3 }
    const homes = homesOf([
      home('loan', 0, { inputs: inputs({ ...plain, deposit: 1_000_000, driftkostnad: 0 }) }),
      home('paid', 0, { inputs: inputs({ ...plain, deposit: 5_000_000, driftkostnad: 9_000 }) }),
    ], DEFAULT_CONSTANTS)
    expect(homes.map((one) => Math.round(one.figures.effectiveMonthly))).toEqual([7_150, 9_000])
    const best = cheapest(homes)!
    expect(best.home.scenario.id).toBe('paid')
    expect(best.less).toBeCloseTo(1_000, 6)
  })
  it('has no next with one home, and is null with none', () => {
    expect(cheapest(homesOf([home('one', 4_000_000)], DEFAULT_CONSTANTS))).toMatchObject({ next: null, less: 0 })
    expect(cheapest([])).toBeNull()
  })
  it('works a home out with its own settings, else the common ones', () => {
    const own = { ...DEFAULT_CONSTANTS, lagfartPct: 4 }
    const homes = homesOf([home('own', 4_000_000, { constants: own }), home('common', 4_000_000)], { ...DEFAULT_CONSTANTS, lagfartPct: 2 })
    expect(homes.map((one) => one.figures.lagfart)).toEqual([160_000, 80_000])
  })
})

it('sliderEnd is round and leaves room above the value', () => {
  expect(sliderEnd(6_500_000, 8_000_000, 1_000_000)).toBe(10_000_000)
  expect(sliderEnd(0, 8_000_000, 1_000_000)).toBe(8_000_000)
  expect(sliderEnd(Number.NaN, 5, 1)).toBe(5)
})
