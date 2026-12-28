import { describe, expect, it } from 'vitest'
import { computeStudentLoan, defaultStudentLoanInputs, type StudentLoanInputs } from './studentloan'
import { cheapest, coinWorth, costAt, loanCoins, payYears, runIsCheapest, tips } from './studentloan-view'

const base = defaultStudentLoanInputs('2026-12-28')
const loan = (change: Partial<StudentLoanInputs> = {}) => {
  const inputs = { ...base, ...change }, result = computeStudentLoan(inputs)
  return { inputs, result, years: payYears(inputs, result) }
}
/** No interest and nothing earned elsewhere, so that it can be worked out by hand: income
 *  £36 900 is £10 000 over the limit, and 9 % of that is £75 a month, £900 a year. */
const plain = { interest_rate: 0, opportunity_rate_pct: 0, salary_growth_pct: 0, income_sek: 369_000, fx_sek_per_gbp: 10, se_threshold_gbp: 26_900 }

describe('the years', () => {
  it('pays a little each month until the rest is paid in one go', () => {
    const { years } = loan({ ...plain, balance_gbp: 9_000, first_due_year: 2020 })
    // 9 000 / 900 a year: paid off by itself during the tenth year, 2035.
    expect(years.map((one) => one.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036])
    expect(years[0]).toMatchObject({ run: false, monthly: 0, lump: 9_000, nominal: 9_000, writtenOff: 0 })
    expect(years[3]).toMatchObject({ run: false, monthly: 2_700, lump: 6_300, nominal: 9_000, writtenOff: 0 })
    expect(years[10]).toMatchObject({ run: true, lump: 0, writtenOff: 0 })
    expect(years[10].monthly).toBeCloseTo(9_000, 6)
  })

  it('ends with what is written off', () => {
    const { years } = loan({ ...plain, balance_gbp: 20_000 })
    // Written off in 2040, after 14 years at 900.
    expect(years).toHaveLength(15)
    expect(years.at(-1)).toMatchObject({ year: 2040, run: true, lump: 0 })
    expect(years.at(-1)!.monthly).toBeCloseTo(12_600, 6)
    expect(years.at(-1)!.writtenOff).toBeCloseTo(7_400, 6)
  })

  it('agrees with the calculation at both ends, and every pound of a year is somewhere', () => {
    for (const { result, years } of [loan(), loan({ balance_gbp: 30_000 }), loan({ balance_gbp: 8_000, opportunity_rate_pct: 7 })]) {
      expect(years[0].pv).toBe(result.pay_off_now.pv_gbp)
      expect(years.at(-1)!.pv).toBe(result.ride_it_out.pv_gbp)
      expect(years.at(-1)!.nominal).toBe(result.ride_it_out.nominal_gbp)
      for (const one of years) expect(one.monthly + one.lump).toBeCloseTo(one.nominal, 6)
    }
  })

  it('has no years when the loan should have been written off, and one choice less when it is the last', () => {
    expect(loan({ first_due_year: 2001 }).years).toEqual([])
    expect(loan({ first_due_year: 1990 }).years).toEqual([])
    expect(loan({ first_due_year: 2002 }).years.map((one) => [one.year, one.run])).toEqual([[2026, false], [2027, true]])
  })

  it('has an amount between two years', () => {
    const years = [{ pv: 100 }, { pv: 200 }, { pv: 50 }] as ReturnType<typeof payYears>
    expect([0, 0.5, 1, 1.5, 2, -1, 9].map((at) => costAt(years, at))).toEqual([100, 150, 200, 125, 50, 100, 50])
  })
})

describe('the cheapest', () => {
  it('compares letting it run with paying it now', () => {
    const { result, years } = loan({ ...plain, balance_gbp: 20_000 })
    const one = cheapest(result, years)
    expect(one).toMatchObject({ way: 'run', at: 14 })
    expect(one.gain).toBeCloseTo(7_400, 6)
  })

  it('compares with now also when the last year would be the next best', () => {
    // The loan is paid off by itself, and the money earns more than the loan costs. The
    // calculation's own `savings_gbp` is against the last month, which is the same thing.
    const { result, years } = loan({ opportunity_rate_pct: 7 })
    expect(result).toMatchObject({ recommendation: 'never', outcome: 'cleared' })
    expect(result.savings_gbp).toBeLessThan(1)
    expect(cheapest(result, years).gain).toBeCloseTo(20_000 - result.ride_it_out.pv_gbp, 6)
    expect(cheapest(result, years).gain).toBeGreaterThan(3_000)
  })

  it('compares paying now with letting it run', () => {
    const { result, years } = loan({ rate_stress: 3 })
    expect(cheapest(result, years)).toEqual({ way: 'now', at: 0, gain: result.ride_it_out.pv_gbp - 20_000 })
  })
})

describe('what would change the answer', () => {
  it('knows which is cheapest just as the calculation does', () => {
    const ways = new Set<string>()
    for (const balance_gbp of [0, 4_000, 20_000, 45_000]) for (const income_sek of [0, 380_000, 600_000, 1_100_000])
      for (const opportunity_rate_pct of [0, 2.5, 4.1, 8]) for (const rate_stress of [0, 4]) for (const first_due_year of [2001, 2004, 2018]) {
        const { inputs, result } = loan({ balance_gbp, income_sek, opportunity_rate_pct, rate_stress, first_due_year })
        ways.add(result.recommendation)
        expect([inputs, runIsCheapest(inputs)]).toEqual([inputs, result.recommendation === 'never'])
      }
    expect([...ways].sort()).toEqual(['never', 'pay_now'])
  })

  it('finds the nearest round amount on the other side, and nothing nearer', () => {
    for (const change of [{}, { balance_gbp: 30_000 }, { opportunity_rate_pct: 7 }]) {
      const { inputs } = loan(change), found = tips(inputs), now = runIsCheapest(inputs)
      expect(found.length).toBeGreaterThan(0)
      for (const { lever, value, more } of found) {
        const step = lever === 'income_sek' ? 10_000 : 0.1, back = value + (more ? -step : step)
        expect(more).toBe(value > inputs[lever])
        expect(runIsCheapest({ ...inputs, [lever]: value })).toBe(!now)
        expect(runIsCheapest({ ...inputs, [lever]: back })).toBe(now)
      }
    }
  })

  it('works it out from the rates: money that earns more than the loan costs is better kept', () => {
    // Nothing is written off, so only the rates count: 4,1 % on the loan.
    const { inputs } = loan({ balance_gbp: 8_000 })
    expect(tips(inputs).find((tip) => tip.lever === 'opportunity_rate_pct')).toEqual({ lever: 'opportunity_rate_pct', value: 4.1, more: true })
  })

  it('says nothing about what makes no difference', () => {
    expect(tips(loan({ balance_gbp: 0 }).inputs)).toEqual([])
    // Written off long before it could be paid, whatever is earned.
    expect(tips(loan({ first_due_year: 2001 }).inputs)).toEqual([])
  })
})

describe('the coins', () => {
  it('are worth the same every year, and few enough to see', () => {
    const { years } = loan(), worth = coinWorth(years)
    expect(worth).toBe(500)
    expect(loanCoins(years[0], worth)).toEqual({ monthly: 0, lump: 40, writtenOff: 0 })
    expect(loanCoins(years.at(-1)!, worth)).toEqual({ monthly: 53, lump: 0, writtenOff: 0 })
    expect(coinWorth(loan({ balance_gbp: 150_000 }).years)).toBe(5_000)
    expect(coinWorth([])).toBe(10)
  })
})
