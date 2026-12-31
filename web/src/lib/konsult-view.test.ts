import { describe, expect, it, vi } from 'vitest'
import { computeContracting, defaultInputs, type KonsultInputs } from './konsult'
import { bestSalary, deal, highestSalary, hundred, monthly, NO_COINS, PILES, pocketAt, pocketSteps, salaryEnd, stepLines, STEPS, yearWeeks } from './konsult-view'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

const figures = { ...swedishFigures(2026).figures, burialPct: 0.292, churchPct: 0.9 }
const inputs = (change: Partial<KonsultInputs> = {}): KonsultInputs => ({ ...defaultInputs(figures), ...change })
const result = (change: Partial<KonsultInputs> = {}) => computeContracting(inputs(change), figures)
const count = (weeks: ReturnType<typeof yearWeeks>, kind: string) => weeks.filter((week) => week.kind === kind).reduce((sum, week) => sum + week.part, 0)

describe('the weeks of a year', () => {
  it('has every week once, with the holiday in the summer first', () => {
    const weeks = yearWeeks({ weeksPerYear: 52, holidayWeeks: 4, sickWeeks: 2 })
    expect(weeks).toHaveLength(52)
    expect(weeks.flatMap((week, n) => (week.kind === 'holiday' ? n + 1 : []))).toEqual([28, 29, 30, 31])
    expect(weeks.filter((week) => week.kind === 'work')).toHaveLength(46)
  })
  it('keeps the holiday in its place when the sick weeks change, and the other way round until they meet', () => {
    const holiday = (sickWeeks: number) => yearWeeks({ weeksPerYear: 52, holidayWeeks: 6, sickWeeks }).map((week) => week.kind === 'holiday')
    expect(holiday(12)).toEqual(holiday(0))
  })
  it('shows a part of a week, and weeks that are not counted', () => {
    const weeks = yearWeeks({ weeksPerYear: 45.5, holidayWeeks: 5.5, sickWeeks: 1 })
    expect([count(weeks, 'holiday'), count(weeks, 'sick'), count(weeks, 'off')]).toEqual([5.5, 1, 6.5])
  })
  it.each([[60, 0, 52, 0], [30, 40, 30, 22], [0, 52, 0, 52]])('never has more weeks than the year: %i of holiday and %i sick', (holidayWeeks, sickWeeks, holiday, sick) => {
    const weeks = yearWeeks({ weeksPerYear: 52, holidayWeeks, sickWeeks })
    expect([count(weeks, 'holiday'), count(weeks, 'sick'), weeks.length]).toEqual([holiday, sick, 52])
  })
})

describe('where every 100 kr goes', () => {
  it('is what the calculation says, in whole kronor that add up to 100', () => {
    // Of 1 600 000: 721 664 in the pocket (45.1), 60 000 pension (3.75), 543 258 tax and
    // fees (33.95), 60 000 costs (3.75), 215 078 kept (13.44).
    const r = result(), piles = hundred(r)!
    expect(piles).toEqual({ pocket: 45, pension: 4, tax: 34, costs: 4, kept: 13, missing: 0 })
    expect([r.totalNetIncome, r.totalTax, r.retainedProfit].map(Math.round)).toEqual([715_036, 549_887, 215_078])
  })
  it.each([0, 5_000, 20_000, 55_000, 72_200, 97_000])('adds up at a salary of %i', (grossSalaryMonthly) => {
    const piles = hundred(result({ grossSalaryMonthly }))!
    expect(PILES.reduce((sum, pile) => sum + piles[pile], 0) - 2 * piles.missing).toBe(100)
  })
  it('shows how much is missing when more is paid out than invoiced', () => {
    expect(hundred(result({ rate: 700 }))).toMatchObject({ kept: 0, missing: 0 })
    const poor = result({ rate: 500 }), short = hundred(poor)!
    expect(poor.retainedProfit).toBeLessThan(0)
    expect(short.kept).toBe(0)
    expect(short.missing).toBe(Math.round(-poor.retainedProfit / poor.revenue * 100))
    expect(short.pocket + short.pension + short.tax + short.costs).toBe(100 + short.missing)
  })
  it('says nothing when nothing, or nearly nothing, is invoiced', () => {
    expect(hundred(result({ rate: 0 }))).toBeNull()
    expect(hundred(result({ rate: 10 }))).toBeNull()
  })
  it('moves only as many coins as change pile, from the top', () => {
    const before = deal(NO_COINS, { pocket: 47, pension: 4, tax: 32, costs: 4, kept: 13, missing: 0 })
    const after = deal(before, { pocket: 49, pension: 4, tax: 33, costs: 4, kept: 10, missing: 0 })
    expect(after.kept).toEqual(before.kept.slice(0, 10))
    expect(after.pocket).toEqual([...before.pocket, ...before.kept.slice(10, 12)])
    expect(after.tax).toEqual([...before.tax, before.kept[12]])
    const all = PILES.flatMap((pile) => after[pile])
    expect(new Set(all).size).toBe(100)
  })
  it('has a coin of its own for every one that is missing', () => {
    const before = deal(NO_COINS, { pocket: 60, pension: 0, tax: 40, costs: 0, kept: 0, missing: 0 })
    const after = deal(before, { pocket: 70, pension: 0, tax: 40, costs: 0, kept: 0, missing: 10 })
    expect(new Set(PILES.flatMap((pile) => after[pile])).size).toBe(120)
  })
})

describe('the best salary', () => {
  it('empties the company: the whole allowance as dividend, and the rest as salary', () => {
    const best = bestSalary(inputs(), figures)!
    expect(best.amount).toBe(72_200)
    // 69 316,31 without the fees of 1,192 % on 789 000, and 315,72 that the two fixed amounts give.
    expect(best.pocket).toBeCloseTo(68_558.88, 2)
    const r = result({ grossSalaryMonthly: best.amount })
    expect(r.retainedProfit).toBe(0)
    expect(r.dividend).toBeGreaterThan(322_000)
    // 100 kr less leaves something in the company, and less in the pocket.
    expect(result({ grossSalaryMonthly: 72_100 }).retainedProfit).toBeGreaterThan(0)
  })
  it.each<[string, Partial<KonsultInputs>]>([
    ['the example', {}], ['a high rate', { rate: 1_500 }], ['a low rate', { rate: 400 }], ['a very low rate', { rate: 250 }],
    ['no pension', { lonevaxlingMonthly: 0 }], ['a very high rate', { rate: 5_000 }], ['decimals', { rate: 833.33, hoursPerWeek: 37.5 }],
  ])('is better than every other salary that the invoices pay for: %s', (_, change) => {
    const one = inputs(change), pocket = pocketAt(one, figures)
    const best = bestSalary(one, figures)!, highest = highestSalary(one, figures)!
    let most = { amount: 0, pocket: 0 }
    for (let amount = 0; amount <= highest; amount += 100) if (pocket(amount) > most.pocket + 0.001) most = { amount, pocket: pocket(amount) }
    expect(best.amount).toBeLessThanOrEqual(highest)
    expect(best.pocket).toBeCloseTo(most.pocket, 0)
  })
  it('never takes a salary that the invoices don’t cover, though the figure there is higher', () => {
    const one = inputs({ rate: 700 })
    expect(pocketAt(one, figures)(120_000)).toBeGreaterThan(bestSalary(one, figures)!.pocket)
    expect(result({ rate: 700, grossSalaryMonthly: bestSalary(one, figures)!.amount }).profitBeforeTax).toBeGreaterThanOrEqual(0)
  })
  it('knows the highest salary that is paid for, to the krona', () => {
    const highest = highestSalary(inputs(), figures)!
    expect(result({ grossSalaryMonthly: highest }).profitBeforeTax).toBeGreaterThanOrEqual(0)
    expect(result({ grossSalaryMonthly: highest + 1 }).profitBeforeTax).toBeLessThan(0)
  })
  it('has none when the invoices don’t even cover the other costs', () => {
    expect(highestSalary(inputs({ rate: 0 }), figures)).toBeNull()
    expect(bestSalary(inputs({ rate: 0 }), figures)).toBeNull()
    expect(bestSalary(inputs({ rate: 0, otherCostMonthly: 0 }), figures)).toEqual({ amount: 0, pocket: 0 })
  })
  it('draws a little past what is paid for', () => {
    expect(salaryEnd(97_900)).toBe(110_000)
    expect(salaryEnd(null)).toBe(40_000)
  })
})

describe('from the invoice to the pocket', () => {
  it.each<[string, Partial<KonsultInputs>]>([
    ['the example', {}], ['a loss', { rate: 500 }], ['nothing invoiced', { rate: 0 }], ['more pension than salary', { grossSalaryMonthly: 3_000 }], ['a high salary', { rate: 2_000, grossSalaryMonthly: 120_000 }],
  ])('ends with what is in the pocket: %s', (_, change) => {
    const steps = pocketSteps(result(change))
    expect(steps.map((step) => step.key)).toEqual([...STEPS])
    expect(steps.at(-2)!.to).toBeCloseTo(steps.at(-1)!.amount, 4)
    expect(pocketSteps(result(change), 12)[0].amount).toBeCloseTo(steps[0].amount / 12, 6)
  })
  it('has lines that add up to every total', () => {
    for (const change of [{}, { rate: 500 }, { rate: 2_000, grossSalaryMonthly: 120_000 }]) {
      for (const lines of Object.values(stepLines(result(change)))) {
        let sum = 0
        for (const line of lines) {
          if (line.total && lines.length > 1) expect(line.amount).toBeCloseTo(sum, 4)
          else sum += line.amount
        }
      }
    }
  })
  it('has every amount of the calculation in its lines', () => {
    const keys = new Set(Object.values(stepLines(result())).flat().map((line) => line.key))
    const others: string[] = ['billableWeeks', 'billableHours', 'grundavdrag', 'taxableIncome', 'totalTax', 'takeHomeRate', 'effectiveTaxRate']
    expect([...keys].filter((key) => key !== 'fees').concat(others as never[]).sort()).toEqual(Object.keys(result()).sort())
  })
})

describe('monthly', () => {
  it('splits the month like the coins, and the piles add up to what is invoiced', () => {
    const r = result()
    const month = monthly(r)
    const coins = hundred(r)!
    expect(month.pocket).toBeCloseTo(r.totalNetIncome / 12)
    expect(Math.abs(month.tax / (r.revenue / 12) * 100 - coins.tax)).toBeLessThan(1)
    const sum = month.pocket + month.pension + month.tax + month.costs + month.kept - month.missing
    expect(sum).toBeCloseTo(r.revenue / 12, 0)
  })
  it('shows money that is missing, and nothing kept, when the company pays out more than it earns', () => {
    const r = result({ grossSalaryMonthly: 200_000 })
    const month = monthly(r)
    expect(month.kept).toBe(0)
    expect(month.missing).toBeGreaterThan(0)
  })
})
