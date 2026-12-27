import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { mortgageMonthlyFigures, plannedAmortization, projectDebt, projectMilestones, rateWhatIf } from './mortgage'
import type { LoanPart, Payment, RatePeriod, Valuation } from './mortgage'

// Plan 126 §7 — mortgageMonthlyFigures is now a THREE-way outcome, and every
// input (balance, the balances the blended rate is weighted by, and the
// amortisation history) is read at one `asOf`. The old single "null" conflated
// "nothing to sync" with "we cannot price today", and swallowed a legitimately
// covered 0 % period; both are separated here.
function part(over: Partial<LoanPart> = {}): LoanPart {
  return {
    id: 'part-1', created_at: '', label: 'Bolån', loan_number: '1',
    start_balance: 3_003_000, start_date: '2026-01-01', archived: false, ...over,
  }
}
function period(over: Partial<RatePeriod> = {}): RatePeriod {
  return {
    id: 'rate-1', created_at: '', loan_part_id: 'part-1',
    start_date: '2026-01-01', end_date: null, rate: 3.42, rate_type: 'rörlig', ...over,
  }
}
function amortRow(id: string, date: string, amount: number, balance_after: number, loan_part_id = 'part-1'): Payment {
  return {
    id, created_at: '', loan_part_id, date, kind: 'amortization',
    description: '', amount, balance_after, paid_by: 'joint', source: '',
  }
}

describe('mortgageMonthlyFigures', () => {
  // Saldo 3 003 000 on 2026-01-31, 3 000 000 on 2026-02-28.
  const LEDGER = [
    amortRow('pay-1', '2026-01-31', 3_000, 3_003_000),
    amortRow('pay-2', '2026-02-28', 3_000, 3_000_000),
  ]

  it('ok: steady-state gross interest and observed monthly amortization at asOf', () => {
    // Balance at 2026-03-15 = latest saldo 3 000 000 (no later rows).
    // Interest  = 3 000 000 × 3.42/100 / 12 = 8 550 kr/mån.
    // Amort     = timeline 2026-01 (3 003 000) → 2026-02 (3 000 000) over
    //             1 month = 3 000 kr/mån.
    expect(mortgageMonthlyFigures([part()], [period()], LEDGER, '2026-03-15'))
      .toEqual({ status: 'ok', figures: { ranta: 8_550, amortering: 3_000 } })
  })

  it('ok: a COVERED 0 % period is a real rate — 0 kr ränta, never "empty"', () => {
    // The old `blended <= 0` gate treated this as broken data and wiped the
    // synced rows. 0 % is contractual: the ränta row belongs in the budget at
    // 0 kr, and the amortering row is untouched by it.
    expect(mortgageMonthlyFigures([part()], [period({ rate: 0 })], LEDGER, '2026-03-15'))
      .toEqual({ status: 'ok', figures: { ranta: 0, amortering: 3_000 } })
  })

  it('ok: the blended rate weights the SAME as-of balances the interest uses', () => {
    // Two parts, 1 000 000 kr at 4 % and 3 000 000 kr at 2 % as of 2026-03-15.
    // A 2026-06-30 saldo on the cheap part would flip the weighting if the
    // as-of date leaked; it must not.
    const parts: LoanPart[] = [
      part({ id: 'a', start_balance: 1_000_000 }),
      part({ id: 'b', start_balance: 3_000_000 }),
    ]
    const periods: RatePeriod[] = [
      period({ id: 'ra', loan_part_id: 'a', rate: 4 }),
      period({ id: 'rb', loan_part_id: 'b', rate: 2 }),
    ]
    const payments = [amortRow('future', '2026-06-30', 2_900_000, 100_000, 'b')]
    // Blended = (4 × 1 000 000 + 2 × 3 000 000) / 4 000 000 = 2.5 %
    // Interest = 4 000 000 × 2.5/100 / 12 = 8 333.33 kr/mån
    const out = mortgageMonthlyFigures(parts, periods, payments, '2026-03-15')
    expect(out).toEqual({ status: 'ok', figures: { ranta: 8_333.33, amortering: 0 } })
  })

  it('ok: amortisation history ignores ledger rows dated after asOf', () => {
    const payments = [
      amortRow('m1', '2026-01-31', 10_000, 990_000),
      amortRow('m2', '2026-02-28', 10_000, 980_000),
      amortRow('m3', '2026-03-31', 80_000, 900_000), // after asOf — invisible
    ]
    // As of 2026-02-28: balance 980 000, timeline 2026-01 (990 000) →
    // 2026-02 (980 000) over 1 month = 10 000 kr/mån. Including the March row
    // would read 45 000 kr/mån off a 2-month drop of 90 000.
    // Interest = 980 000 × 3/100 / 12 = 2 450 kr/mån.
    expect(mortgageMonthlyFigures(
      [part({ start_balance: 1_000_000 })], [period({ rate: 3 })], payments, '2026-02-28',
    )).toEqual({ status: 'ok', figures: { ranta: 2_450, amortering: 10_000 } })
  })

  describe('amortisation set on the loan parts', () => {
    const amortering = (parts: LoanPart[], payments = LEDGER) => {
      const out = mortgageMonthlyFigures(parts, parts.map(p => period({ id: 'r-' + p.id, loan_part_id: p.id })), payments, '2026-03-15')
      return out.status === 'ok' ? out.figures.amortering : out.status
    }
    it('is used instead of the average paid, which holds one-off extra payments', () => {
      // 3 003 000 → 2 900 000 in one month is 103 000 kr/mån on average, 100 000 of it an extra payment.
      const extra = [LEDGER[0], amortRow('pay-2', '2026-02-28', 103_000, 2_900_000)]
      expect(amortering([part()], extra)).toBe(103_000)
      expect(amortering([part({ planned_amortization: 3_000 })], extra)).toBe(3_000)
    })
    it('leaves the interest as it is', () => {
      // 3 000 000 × 3.42/100 / 12 = 8 550.
      expect(mortgageMonthlyFigures([part({ planned_amortization: 5_100 })], [period()], LEDGER, '2026-03-15'))
        .toEqual({ status: 'ok', figures: { ranta: 8_550, amortering: 5_100 } })
    })
    it('counts a set 0 as set', () => { expect(amortering([part({ planned_amortization: 0 })])).toBe(0) })
    it('adds up the parts, and a part without an amount adds nothing', () => {
      const other = (id: string, over: Partial<LoanPart>) => part({ id, start_balance: 1_000_000, ...over })
      expect(amortering([part({ planned_amortization: 3_000 }), other('b', { planned_amortization: 2_100.5 }), other('c', {})])).toBe(5_100.5)
    })
    it('is only used while it applies', () => {
      expect(amortering([part({ planned_amortization: 9_000, planned_amortization_start: '2026-03-15' })])).toBe(9_000)
      expect(amortering([part({ planned_amortization: 9_000, planned_amortization_start: '2026-03-16' })])).toBe(3_000)
      expect(amortering([part({ planned_amortization: 9_000, planned_amortization_end: '2026-03-14' })])).toBe(3_000)
    })
    it('is not a cost on a part that is paid off or closed', () => {
      const paidOff = part({ id: 'b', start_balance: 0, planned_amortization: 4_000 })
      const closed = part({ id: 'c', archived: true, planned_amortization: 4_000 })
      expect(amortering([part({ planned_amortization: 3_000 }), paidOff, closed])).toBe(3_000)
      expect(amortering([part(), paidOff, closed])).toBe(3_000) // nothing set on the rest: 3 000 on average
    })
    it('falls back to the average for an amount that can not be read', () => {
      expect(amortering([part({ planned_amortization: -1 })])).toBe(3_000)
      expect(amortering([part({ planned_amortization: 'x' as unknown as number })])).toBe(3_000)
    })
  })

  it('empty: no active part carries a positive balance at asOf', () => {
    expect(mortgageMonthlyFigures([], [period()], [], '2026-03-15')).toEqual({ status: 'empty' })
    // Fully repaid before asOf.
    expect(mortgageMonthlyFigures(
      [part({ start_balance: 100_000 })], [period()],
      [amortRow('done', '2026-02-01', 100_000, 0)], '2026-03-15',
    )).toEqual({ status: 'empty' })
    // Archived parts are not synced at all.
    expect(mortgageMonthlyFigures([part({ archived: true })], [period()], LEDGER, '2026-03-15'))
      .toEqual({ status: 'empty' })
  })

  it('missing-current-rate: a funded part with no rate period at all', () => {
    expect(mortgageMonthlyFigures([part()], [], LEDGER, '2026-03-15'))
      .toEqual({ status: 'missing-current-rate', loan_part_ids: ['part-1'] })
  })

  it('missing-current-rate: names exactly the uncovered funded parts', () => {
    const parts: LoanPart[] = [
      part({ id: 'covered', start_balance: 1_000_000 }),
      part({ id: 'future', start_balance: 1_000_000 }),
      part({ id: 'gapped', start_balance: 1_000_000 }),
      part({ id: 'settled', start_balance: 0 }),
      part({ id: 'archived', start_balance: 1_000_000, archived: true }),
    ]
    const periods: RatePeriod[] = [
      period({ id: 'r-cov', loan_part_id: 'covered' }),
      // Starts tomorrow — the reported defect. Never promoted to "today".
      period({ id: 'r-fut', loan_part_id: 'future', start_date: '2026-03-16' }),
      // A hole around asOf.
      period({ id: 'r-gap-a', loan_part_id: 'gapped', start_date: '2026-01-01', end_date: '2026-02-28' }),
      period({ id: 'r-gap-b', loan_part_id: 'gapped', start_date: '2026-04-01', end_date: null }),
      // Uncovered, but settled / archived — must not block the sync.
      period({ id: 'r-arch', loan_part_id: 'archived', start_date: '2026-09-01' }),
    ]
    expect(mortgageMonthlyFigures(parts, periods, [], '2026-03-15'))
      .toEqual({ status: 'missing-current-rate', loan_part_ids: ['future', 'gapped'] })
  })

  it('missing-current-rate: overlapping periods are conflicting terms, not a rate', () => {
    const periods = [
      period({ id: 'r-a', start_date: '2026-01-01', end_date: null, rate: 3.42 }),
      period({ id: 'r-b', start_date: '2026-02-01', end_date: null, rate: 3.9 }),
    ]
    expect(mortgageMonthlyFigures([part()], periods, LEDGER, '2026-03-15'))
      .toEqual({ status: 'missing-current-rate', loan_part_ids: ['part-1'] })
  })

  it('a period ending today still covers today; its successor takes over tomorrow', () => {
    const periods = [
      period({ id: 'now', start_date: '2026-01-01', end_date: '2026-03-15', rate: 3.42 }),
      period({ id: 'next', start_date: '2026-03-16', end_date: null, rate: 4.02 }),
    ]
    // 3 000 000 × 3.42/100 / 12 = 8 550 today; × 4.02/100 / 12 = 10 050 tomorrow.
    expect(mortgageMonthlyFigures([part()], periods, LEDGER, '2026-03-15'))
      .toEqual({ status: 'ok', figures: { ranta: 8_550, amortering: 3_000 } })
    expect(mortgageMonthlyFigures([part()], periods, LEDGER, '2026-03-16'))
      .toEqual({ status: 'ok', figures: { ranta: 10_050, amortering: 3_000 } })
  })
})

// Plan 82 — rate what-if. Both legs COMPUTED with balance × rate/100 / 12 + the
// observed monthly amortization; deduction applies ranteavdrag() to the MONTHLY
// interest (same convention as monthlyCost). Every expected number below is
// hand-computed with the arithmetic shown in the comment.
describe('rateWhatIf', () => {
  it('golden case: 3 000 000 kr, Ø 3,42 % → 4,00 %, 3 000 kr/mån amort', () => {
    const w = rateWhatIf(3_000_000, 3.42, 4.0, 3000)!
    expect(w).not.toBeNull()

    // now (3.42 %): interest = 3 000 000 × 3.42/100 / 12 = 8 550
    //               gross    = 8 550 + 3 000              = 11 550
    //               deduction = 8 550 × 0.30              = 2 565  (< 100 000, flat 30 %)
    //               net      = 11 550 − 2 565             = 8 985
    expect(w.now.interest).toBe(8550)
    expect(w.now.gross).toBe(11550)
    expect(w.now.deduction).toBe(2565)
    expect(w.now.net).toBe(8985)

    // hyp (4.00 %): interest = 3 000 000 × 4/100 / 12 = 10 000
    //               gross    = 10 000 + 3 000          = 13 000
    //               deduction = 10 000 × 0.30          = 3 000
    //               net      = 13 000 − 3 000          = 10 000
    expect(w.hyp.interest).toBe(10000)
    expect(w.hyp.gross).toBe(13000)
    expect(w.hyp.deduction).toBe(3000)
    expect(w.hyp.net).toBe(10000)

    // delta_month = 13 000 − 11 550 = 1 450 ; delta_year = 1 450 × 12 = 17 400
    expect(w.delta_month).toBe(1450)
    expect(w.delta_year).toBe(17400)
    // no household costs passed → no household total
    expect(w.household).toBeNull()
  })

  it('household total layers only the rate delta on the budgeted shared costs', () => {
    // shared costs 40 000 kr/mån (mortgage line left as budgeted); rate 3,42→4,00
    const w = rateWhatIf(3_000_000, 3.42, 4.0, 3000, 40000)!
    // now = budgeted shared costs, untouched
    expect(w.household!.now).toBe(40000)
    // hyp = 40 000 + delta_month(1 450) = 41 450 — only the rate effect is added
    expect(w.household!.hyp).toBe(41450)
  })

  it('household total moves down on a rate cut', () => {
    const w = rateWhatIf(3_000_000, 3.42, 2.92, 3000, 40000)!
    // delta_month = −1 250 → household hyp = 40 000 − 1 250 = 38 750
    expect(w.household!.now).toBe(40000)
    expect(w.household!.hyp).toBe(38750)
  })

  it('household is null when shared costs are zero or omitted', () => {
    expect(rateWhatIf(3_000_000, 3.42, 4, 3000, 0)!.household).toBeNull()
    expect(rateWhatIf(3_000_000, 3.42, 4, 3000)!.household).toBeNull()
  })

  it('rate cut: 3 000 000 kr, Ø 3,42 % → 2,92 %', () => {
    const w = rateWhatIf(3_000_000, 3.42, 2.92, 3000)!
    // hyp interest = 3 000 000 × 2.92/100 / 12 = 7 300 ; gross = 7 300 + 3 000 = 10 300
    expect(w.hyp.interest).toBe(7300)
    expect(w.hyp.gross).toBe(10300)
    // delta_month = 10 300 − 11 550 = −1 250 ; delta_year = −1 250 × 12 = −15 000
    expect(w.delta_month).toBe(-1250)
    expect(w.delta_year).toBe(-15000)
  })

  it('bracket quirk runs on monthly figures: 50 M kr at 3,00 %', () => {
    const w = rateWhatIf(50_000_000, 3.0, 3.0, 0)!
    // interest  = 50 000 000 × 3/100 / 12 = 125 000
    // deduction = 100 000 × 0.30 + 25 000 × 0.21 = 30 000 + 5 250 = 35 250
    // net       = 125 000 − 35 250 = 89 750  (gross = interest, amort = 0)
    expect(w.hyp.interest).toBe(125000)
    expect(w.hyp.gross).toBe(125000)
    expect(w.hyp.deduction).toBe(35250)
    expect(w.hyp.net).toBe(89750)
    // both legs identical → zero delta
    expect(w.delta_month).toBe(0)
    expect(w.delta_year).toBe(0)
  })

  it('rate = 0 is a valid question ("what if it were free")', () => {
    const w = rateWhatIf(3_000_000, 3.42, 0, 3000)!
    expect(w).not.toBeNull()
    expect(w.hyp.interest).toBe(0)
    expect(w.hyp.gross).toBe(3000)         // just the amortization
    expect(w.hyp.deduction).toBe(0)
    // delta_month = 3 000 − 11 550 = −8 550
    expect(w.delta_month).toBe(-8550)
  })

  it('negative amortization clamps to 0', () => {
    const w = rateWhatIf(3_000_000, 3.42, 4.0, -500)!
    // amort clamps to 0 → gross == interest on both legs
    expect(w.amortization).toBe(0)
    expect(w.now.gross).toBe(8550)
    expect(w.hyp.gross).toBe(10000)
  })

  it('gates to null: zero balance', () => {
    expect(rateWhatIf(0, 3.42, 4, 3000)).toBeNull()
  })
  it('gates to null: zero/absent base rate', () => {
    expect(rateWhatIf(3_000_000, 0, 4, 3000)).toBeNull()
  })
  it('gates to null: negative hypothetical rate', () => {
    expect(rateWhatIf(3_000_000, 3.42, -1, 3000)).toBeNull()
  })
})

// Plan 213, Q1 — one amortisation figure for the monthly cost and the pay-off
// date: the amount set on the loan parts, and the average paid only when no part
// has one.
describe('plannedAmortization', () => {
  // 3 000 000 kr in January 2024. In November 2026, 34 months later, 34 × 5 100 =
  // 173 400 kr and a one-off 100 000 kr are paid: 2 726 600 kr left.
  // Average paid = 273 400 / 34 = 8 041,18 kr a month.
  const HISTORY = [amortRow('last', '2026-11-30', 5_100, 2_726_600)]
  const loan = (over: Partial<LoanPart> = {}) => part({ start_balance: 3_000_000, start_date: '2024-01-01', ...over })
  const TODAY = '2026-12-10'

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(TODAY + 'T10:00:00') }) })
  afterEach(() => { vi.useRealTimers() })

  it('the set amount wins over the average paid, which holds one-off extras', () => {
    expect(plannedAmortization([loan({ planned_amortization: 5_100 })], HISTORY, TODAY)).toEqual({ amount: 5_100, source: 'set' })
    expect(plannedAmortization([loan()], HISTORY, TODAY)).toEqual({ amount: 8_041.18, source: 'paid' })
  })

  it('a set 0 counts as set', () => {
    expect(plannedAmortization([loan({ planned_amortization: 0 })], HISTORY, TODAY)).toEqual({ amount: 0, source: 'set' })
  })

  it('all, some and no parts', () => {
    const second = (over: Partial<LoanPart> = {}) => part({ id: 'part-2', start_balance: 1_000_000, start_date: '2024-01-01', ...over })
    // 5 100 + 1 500 = 6 600
    expect(plannedAmortization([loan({ planned_amortization: 5_100 }), second({ planned_amortization: 1_500 })], HISTORY, TODAY))
      .toEqual({ amount: 6_600, source: 'set' })
    // Only the second one: the first adds nothing, although it has a history.
    expect(plannedAmortization([loan(), second({ planned_amortization: 1_500 })], HISTORY, TODAY)).toEqual({ amount: 1_500, source: 'set' })
    // None: 273 400 / 34, the second part has not moved.
    expect(plannedAmortization([loan(), second()], HISTORY, TODAY)).toEqual({ amount: 8_041.18, source: 'paid' })
    // A closed part's amount is not used.
    expect(plannedAmortization([loan(), second({ planned_amortization: 1_500, archived: true })], HISTORY, TODAY)).toEqual({ amount: 8_041.18, source: 'paid' })
    expect(plannedAmortization([], [], TODAY)).toEqual({ amount: 0, source: 'paid' })
  })

  it('an amount that starts later or has ended is not used, on the day itself it is', () => {
    const from = (planned_amortization_start: string) => plannedAmortization([loan({ planned_amortization: 5_100, planned_amortization_start })], HISTORY, TODAY)
    const until = (planned_amortization_end: string) => plannedAmortization([loan({ planned_amortization: 5_100, planned_amortization_end })], HISTORY, TODAY)
    expect(from('2026-12-11')).toEqual({ amount: 8_041.18, source: 'paid' })
    expect(from('2026-12-10')).toEqual({ amount: 5_100, source: 'set' })
    expect(until('2026-12-09')).toEqual({ amount: 8_041.18, source: 'paid' })
    expect(until('2026-12-10')).toEqual({ amount: 5_100, source: 'set' })
  })

  it('an amount that is not a number, or negative, is not set', () => {
    expect(plannedAmortization([loan({ planned_amortization: NaN })], HISTORY, TODAY).source).toBe('paid')
    expect(plannedAmortization([loan({ planned_amortization: -1 })], HISTORY, TODAY).source).toBe('paid')
  })

  describe('the pay-off date and the loan-to-value use the same figure', () => {
    const worth = (value: number): Valuation[] => [{ id: 'v', created_at: '', date: '2024-01-01', value, note: '', is_purchase: false }]
    const at = (planned_amortization: number | null, extraMonthly: number, value = 4_400_000) =>
      projectMilestones([loan({ planned_amortization })], HISTORY, value ? worth(value) : [], {}, { extraMonthly })

    it('with and without extra', () => {
      // 70 % of 4 400 000 = 3 080 000, already below. 50 % = 2 200 000: 526 600 kr to go.
      // 2 726 600 / 5 100 = 534,6 → 535 months. 526 600 / 5 100 = 103,3 → 104.
      expect(at(5_100, 0)).toMatchObject({ flat: false, per_month: 5_100, payoff_months: 535, ltv70_months: 0, ltv50_months: 104 })
      // 8 100 a month: 336,6 → 337. 65 × 8 100 = 526 500 is 100 kr short → 66.
      expect(at(5_100, 3_000)).toMatchObject({ flat: false, per_month: 8_100, payoff_months: 337, ltv70_months: 0, ltv50_months: 66 })
      // Nothing set, so the average: 2 726 600 / 8 041,18 = 339,1 → 340.
      expect(at(null, 0)).toMatchObject({ per_month: 8_041.18, payoff_months: 340 })
    })

    it('70 % in the future', () => {
      // 70 % of 3 800 000 = 2 660 000: 66 600 kr to go. / 5 100 = 13,1 → 14. / 8 100 = 8,2 → 9.
      expect(at(5_100, 0, 3_800_000).ltv70_months).toBe(14)
      expect(at(5_100, 3_000, 3_800_000).ltv70_months).toBe(9)
    })

    it('interest-only: never paid off, until there is an extra amount', () => {
      expect(at(0, 0)).toMatchObject({ flat: true, per_month: 0, payoff_months: null, ltv70_months: 0, ltv50_months: null })
      // 2 726 600 / 2 000 = 1 363,3 months is past the 1 200 that are counted. 526 600 / 2 000 = 263,3 → 264.
      expect(at(0, 2_000)).toMatchObject({ flat: false, per_month: 2_000, payoff_months: null, ltv50_months: 264 })
      // 2 726 600 / 10 000 = 272,66 → 273
      expect(at(0, 10_000).payoff_months).toBe(273)
    })

    it('without a property value there is a pay-off date but no loan-to-value', () => {
      expect(at(5_100, 0, 0)).toMatchObject({ payoff_months: 535, ltv70_months: null, ltv50_months: null })
    })
  })

  it('projectDebt: the debt month by month, down to exactly 0', () => {
    const debt = projectDebt([loan({ planned_amortization: 1_000_000 })], HISTORY, { extraMonthly: 300_000 })
    // 2 726 600 − 1 300 000 = 1 426 600 → 126 600 → 0
    expect(debt).toMatchObject({ flat: false, start_balance: 2_726_600, months: 3 })
    expect(debt.schedule).toEqual([{ month_index: 1, balance: 1_426_600 }, { month_index: 2, balance: 126_600 }, { month_index: 3, balance: 0 }])
    expect(projectDebt([loan({ planned_amortization: 0 })], HISTORY)).toMatchObject({ flat: true, start_balance: 2_726_600, schedule: [] })
  })
})
