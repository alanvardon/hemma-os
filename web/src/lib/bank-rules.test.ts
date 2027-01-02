// The rules of each investigated bank, and a replay that proves them: every
// month is forecast from only the charges before it, and has to give the date
// and the amount the bank then used. The amounts are fictional; the dates are a
// real month-end calendar.
import { describe, expect, it } from 'vitest'
import { bankingDueDate, days30360, isBankingDay, rulesForBank } from './bank-rules'
import {
  chargeMonth, effectiveBankProfile, expectedCharge, forecastInterest, hasChargeInMonth, matchManualRows, matchPredictedRows,
  pendingCharge, pendingChargeSeries,
  type Bank, type LoanPart, type Mortgage, type Payment, type RatePeriod,
} from './mortgage'

const danske = (over: Partial<Bank> = {}): Bank => ({ id: 'b1', created_at: '', label: 'Danske', catalog_id: 'catalog-danske', ...over })
const mortgages: Mortgage[] = [{ id: 'm1', created_at: '', bank_id: 'b1', label: 'Bolån', start_date: null, archived: false }]
const part: LoanPart = { id: 'p1', created_at: '', label: 'Del 1', loan_number: '', start_balance: 1_500_000, start_date: '2025-01-01', archived: false, mortgage_id: 'm1' }
const opts = { banks: [danske()], mortgages, parts: [part] }
const rate = (over: Partial<RatePeriod> = {}): RatePeriod => ({ id: 'r1', created_at: '', loan_part_id: 'p1', start_date: '2025-01-01', end_date: '2027-12-31', rate: 3.84, rate_type: 'bunden', ...over })
const row = (date: string, amount: number, over: Partial<Payment> = {}): Payment => ({
  id: 'i' + date, created_at: '', loan_part_id: 'p1', date, kind: 'interest', description: 'Ränta', amount,
  balance_after: 1_500_000, paid_by: 'joint', source: 'import:bank.csv', ...over,
})

// 1 500 000 × 3.84 % / 360 = 160 kr a day.
const FLAT = [
  row('2025-06-02', 5120), row('2025-06-30', 4480), row('2025-07-31', 4960), row('2025-09-01', 4800),
  row('2025-09-30', 4640), row('2025-10-31', 4960), row('2025-12-01', 4800), row('2025-12-30', 4640),
  row('2026-02-02', 5120), row('2026-03-02', 4800), row('2026-03-31', 4640), row('2026-04-30', 4640), row('2026-06-01', 4960),
]
// 6 000 kr amortised a month; the bank rounds to whole kronor.
const AMORTISING = ([
  ['2025-06-02', 4799, 1_400_000], ['2025-06-30', 4181, 1_394_000], ['2025-07-31', 4609, 1_388_000], ['2025-09-01', 4442, 1_382_000],
  ['2025-09-30', 4275, 1_376_000], ['2025-10-31', 4550, 1_370_000], ['2025-12-01', 4384, 1_364_000], ['2025-12-30', 4219, 1_358_000],
  ['2026-02-02', 4635, 1_352_000], ['2026-03-02', 4326, 1_346_000], ['2026-03-31', 4164, 1_340_000], ['2026-04-30', 4145, 1_334_000], ['2026-06-01', 4411, 1_328_000],
] as const).flatMap(([date, interest, balance_after]) => [
  row(date, interest, { balance_after }),
  row(date, interest + 6000, { id: 'b' + date, kind: 'payment', description: 'Betalning', balance_after }),
])

describe('Swedish banking days', () => {
  it.each([
    ['2027-01-01', 'New Year’s Day'], ['2027-01-06', 'Epiphany'], ['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday'],
    ['2026-05-01', '1 May'], ['2027-05-06', 'Ascension Day'], ['2028-06-06', 'National Day'], ['2027-06-25', 'Midsummer Eve'],
    ['2026-12-24', 'Christmas Eve'], ['2026-12-25', 'Christmas Day'], ['2025-12-26', 'Boxing Day'], ['2026-12-31', 'New Year’s Eve'],
    ['2027-01-30', 'a Saturday'], ['2027-01-31', 'a Sunday'],
  ])('%s is not one: %s', (date) => expect(isBankingDay(date)).toBe(false))

  it.each(['2027-02-01', '2027-03-25', '2027-06-24', '2027-06-18', '2026-12-30', '2027-05-07'])('%s is one', (date) => expect(isBankingDay(date)).toBe(true))

  it.each([
    ['2027-01-29', '2027-01-29'], // already a banking day
    ['2027-01-31', '2027-02-01'], // Sunday
    ['2026-02-28', '2026-03-02'], // Saturday
    ['2024-03-31', '2024-04-02'], // Easter Sunday, then Easter Monday
    ['2026-12-31', '2026-12-30'], // December goes back
    ['2028-12-31', '2028-12-29'], // and over a weekend
  ])('a charge due %s is taken %s', (due, taken) => expect(bankingDueDate(due)).toBe(taken))
})

describe('30/360 days', () => {
  it.each([
    ['2025-07-31', '2025-09-01', 30], ['2025-09-30', '2025-10-31', 31], ['2025-12-30', '2026-02-02', 32],
    ['2026-02-02', '2026-03-02', 30], ['2028-02-29', '2028-03-31', 32],
  ])('%s → %s is %i', (from, to, days) => expect(days30360(from, to)).toBe(days))
})

// Danske publishes the interest days of each charge in the year:
// https://danskebank.se/privat/produkter/bolan/relaterat/rantekostnaden-pa-ditt-bolan
describe('Danske’s own table of interest days for 2026', () => {
  it('is what the rules give, month by month', () => {
    let last = bankingDueDate('2025-12-31')
    const days = Array.from({ length: 12 }, (_, month) => {
      const due = bankingDueDate(new Date(Date.UTC(2026, month + 1, 0)).toISOString().slice(0, 10))
      const count = days30360(last, due)
      last = due
      return count
    })
    expect(days).toEqual([32, 30, 29, 29, 31, 29, 31, 30, 29, 32, 28, 30])
  })
})

describe('effectiveBankProfile', () => {
  it('uses the investigated rules of a known bank', () => {
    expect(effectiveBankProfile(danske())).toEqual({
      year_basis: { value: 360, source: 'bank' }, billing: { value: 'month-end', source: 'bank' },
      charge_basis: { value: '30/360', source: 'bank' }, banking_days: true,
    })
  })

  it('uses the Swedish default for a bank without rules, and for no bank', () => {
    const standard = {
      year_basis: { value: 365, source: 'default' }, billing: { value: 'fixed', source: 'default' },
      charge_basis: { value: 'days', source: 'default' }, banking_days: false,
    }
    expect(effectiveBankProfile(danske({ catalog_id: null }))).toEqual(standard)
    expect(effectiveBankProfile(danske({ catalog_id: 'constructor' }))).toEqual(standard)
    expect(effectiveBankProfile(null)).toEqual(standard)
    expect(rulesForBank('another-bank')).toBeNull()
  })

  it('lets the owner’s own choice win, one field at a time', () => {
    const profile = effectiveBankProfile(danske({ charge_basis: 'days', charge_basis_source: 'declared' }))
    expect(profile.charge_basis).toEqual({ value: 'days', source: 'declared' })
    expect(profile.billing).toEqual({ value: 'month-end', source: 'bank' })
  })

  it.each(['unknown', null])('ignores a saved value with source %s', (source) => {
    expect(effectiveBankProfile(danske({
      year_basis: 365, year_basis_source: source, billing: 'fixed', billing_source: source, charge_basis: 'monthly', charge_basis_source: source,
    }))).toEqual(effectiveBankProfile(danske()))
  })

  it('ignores a choice that is not one of the allowed values', () => {
    expect(effectiveBankProfile(danske({ year_basis: 400, year_basis_source: 'declared', charge_basis: 'weekly', charge_basis_source: 'declared' })))
      .toEqual(effectiveBankProfile(danske()))
  })
})

describe('Danske: every charge, forecast from the ones before it', () => {
  it.each(FLAT.slice(1).map((actual, i) => [actual.date, actual.amount, i + 1] as const))('%s: %i kr', (date, amount, known) => {
    const charge = expectedCharge(part, [rate()], FLAT.slice(0, known), opts)!
    expect(charge).toMatchObject({ next_date: date, interest: amount, rate: 3.84, charge_basis: '30/360', year_basis: 360, confidence: 'exact' })
  })

  it('an amortising loan, within the bank’s rounding to whole kronor', () => {
    const dates = [...new Set(AMORTISING.map(p => p.date))]
    for (let i = 1; i < dates.length; i++) {
      const charge = expectedCharge({ ...part, planned_amortization: 6000 }, [rate()], AMORTISING.filter(p => p.date < dates[i]), opts)!
      const [interest, payment] = AMORTISING.filter(p => p.date === dates[i])
      expect(charge.next_date).toBe(dates[i])
      expect(Math.abs(charge.interest - interest.amount), dates[i]).toBeLessThanOrEqual(0.5)
      expect(charge.amortization).toBe(6000)
      expect(Math.abs(charge.betalning! - payment.amount), dates[i]).toBeLessThanOrEqual(0.5)
    }
  })

  it('the coming months keep to the banking days', () => {
    const series = pendingChargeSeries(part, [rate()], FLAT, 9, opts)
    // 30 Jun · 31 Jul · 31 Aug · 30 Sep · 31 Oct is a Saturday · 30 Nov · December · 31 Jan and 28 Feb are Sundays
    expect(series.map(c => c.next_date)).toEqual([
      '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-11-02', '2026-11-30', '2026-12-30', '2027-02-01', '2027-03-01',
    ])
    // 160 kr × 29 · 31 · 30 · 29 · 32 · 28 · 30 · 31 · 30
    expect(series.map(c => c.interest)).toEqual([4640, 4960, 4800, 4640, 5120, 4480, 4800, 4960, 4800])
  })

  it('a year of interest is twelve 30-day months, whichever month is next', () => {
    // 1 500 000 × 3.84 % = 57 600
    for (const known of [5, 8, 9, FLAT.length]) {
      expect(forecastInterest([part], [rate()], FLAT.slice(0, known), 12, opts).interest).toBe(57_600)
    }
  })
})

describe('a charge entered by hand', () => {
  const through = (date: string) => FLAT.filter(p => p.date <= date)
  const december = through('2025-12-30')

  it('is what the next one is calculated from, as an imported one is', () => {
    const hand = row('2026-01-30', 5000, { id: 'hand', source: 'manual' })
    const next = (source: string) => pendingCharge(part, [rate()], [...december, { ...hand, source }], opts)
    expect(next('manual')).toEqual(next('import:bank.csv'))
    // 30 Jan to 2 Mar is 32 days of 30/360: 1 500 000 × 3.84 % / 360 × 32.
    expect(next('manual')).toMatchObject({ next_date: '2026-03-02', interest: 5120 })
    // As a forecast, it was left out: the days were counted from the proposal's own date.
    expect(next('predicted')!.interest).toBe(4800)
  })

  it('counts the amortisation approved with it', () => {
    const hand = row('2026-02-02', 5100, { id: 'hand', source: 'manual', balance_after: null })
    const amortised = row('2026-02-02', 60_000, { id: 'amort', kind: 'amortization', source: 'predicted', balance_after: 1_440_000 })
    // 1 440 000 × 3.84 % / 360 × 30.
    expect(pendingCharge(part, [rate()], [...december, hand, amortised], opts)).toMatchObject({ balance: 1_440_000, interest: 4608 })
    // Two months in a row: both amortisations are off.
    const march = [
      row('2026-03-02', 4700, { id: 'hand2', source: 'manual', balance_after: null }),
      row('2026-03-02', 60_000, { id: 'amort2', kind: 'amortization', source: 'predicted', balance_after: null }),
    ]
    expect(pendingCharge(part, [rate()], [...december, hand, amortised, ...march], opts)!.balance).toBe(1_380_000)
  })

  it('is found again in an import with another date or amount', () => {
    const hand = row('2026-01-30', 5000, { id: 'hand', source: 'manual' })
    const drafts = [row('2026-02-02', 5120), row('2026-02-03', 10), row('2026-03-02', 4800), row('2026-02-02', 5120, { kind: 'payment' })]
    expect([...matchManualRows([hand], drafts, opts)]).toEqual([[0, hand]])
    expect(matchManualRows([{ ...hand, source: 'import:bank.csv' }], drafts, opts).size).toBe(0)
    const extra = { ...hand, kind: 'amortization' as const, is_insats: true }
    expect(matchManualRows([extra], [row('2026-02-02', 2500, { kind: 'amortization' })], opts).size).toBe(0)
  })
})

describe('a loan part without an agreement', () => {
  const unlinked = { ...part, mortgage_id: null }

  it('follows the bank of the active agreement it is shown under', () => {
    const old: Mortgage = { ...mortgages[0], id: 'm0', bank_id: 'b0', archived: true }
    const banks = [danske({ id: 'b0', label: 'Old bank', catalog_id: null }), danske()]
    const series = pendingChargeSeries(unlinked, [rate()], FLAT, 3, { banks, mortgages: [old, ...mortgages], parts: [unlinked] })
    expect(series).toEqual(pendingChargeSeries(part, [rate()], FLAT, 3, opts))
    expect(series[0]).toMatchObject({ next_date: '2026-06-30', interest: 4640, charge_basis: '30/360' })
  })

  it('uses the default when there is no agreement at all', () => {
    expect(expectedCharge(unlinked, [rate()], FLAT, { banks: [danske()], mortgages: [], parts: [unlinked] }))
      .toMatchObject({ charge_basis: 'days', year_basis: 365, confidence: 'assumed' })
  })
})

describe('a charge that is paid in the next month', () => {
  it('belongs to the month it is for, at a month-end bank only', () => {
    expect(chargeMonth('2026-02-02', 'month-end')).toBe('2026-01')
    expect(chargeMonth('2026-01-01', 'month-end')).toBe('2025-12')
    expect(chargeMonth('2026-02-28', 'month-end')).toBe('2026-02')
    expect(chargeMonth('2026-02-02', 'fixed')).toBe('2026-02')
    expect(chargeMonth('', 'month-end')).toBe('')
  })

  it('does not hide the next month’s own charge', () => {
    // 1 Dec is November's. 30 Dec used to be skipped as already paid.
    const throughNovember = FLAT.filter(p => p.date <= '2025-12-01')
    expect(pendingCharge(part, [rate()], throughNovember, opts)!.next_date).toBe('2025-12-30')
    expect(hasChargeInMonth(throughNovember, 'p1', '2025-12-30', 'interest', 'month-end')).toBe(false)
    expect(hasChargeInMonth(throughNovember, 'p1', '2025-11-30', 'interest', 'month-end')).toBe(true)
  })

  it('moves on once the month is approved, whatever day the approval has', () => {
    const throughDecember = FLAT.filter(p => p.date <= '2025-12-30')
    for (const date of ['2026-01-31', '2026-02-02']) {
      const approved = row(date, 5120, { id: 'approved', source: 'predicted' })
      expect(pendingCharge(part, [rate()], [...throughDecember, approved], opts)!.next_date).toBe('2026-03-02')
    }
  })

  it('replaces the approved forecast of the same month', () => {
    const january = row('2026-01-31', 5120, { id: 'jan', source: 'predicted' })
    const february = row('2026-02-28', 4800, { id: 'feb', source: 'predicted' })
    const matches = matchPredictedRows([january, february], [row('2026-02-02', 5120), row('2026-03-02', 4800)], opts)
    expect(matches.map(m => [m.predicted.id, m.draftIndex, m.recon.ok])).toEqual([['jan', 0, true], ['feb', 1, true]])
  })
})

describe('30/360 when the rate changes inside a charge', () => {
  it('splits the days at the change', () => {
    // 2 Mar → 31 Mar is 29 days: 2–15 Mar is 13 at 3.84 % (160 kr), 16 at 3.60 % (150 kr).
    const periods = [rate({ end_date: '2026-03-15' }), rate({ id: 'r2', start_date: '2026-03-16', rate: 3.6 })]
    const charge = expectedCharge(part, periods, FLAT.filter(p => p.date <= '2026-03-02'), opts)!
    expect(charge.next_date).toBe('2026-03-31')
    expect(charge.interest).toBe(13 * 160 + 16 * 150)
  })

  it('a change on the day after month-end still gives a forecast', () => {
    // 31 Jul → 31 Aug is 30 days, all at the new rate.
    const periods = [rate({ end_date: '2026-07-31' }), rate({ id: 'r2', start_date: '2026-08-01', rate: 3.6 })]
    const charge = expectedCharge(part, periods, [...FLAT, row('2026-06-30', 4640), row('2026-07-31', 4960)], opts)!
    expect(charge).toMatchObject({ next_date: '2026-08-31', rate: 3.6, interest: 30 * 150 })
  })

  it('a charge moved to the first day of a new rate is still at the old one', () => {
    // January's charge: 30 Dec → 1 Feb is 31 days, and the 31st is the last at 3.84 %.
    const ledger = [row('2026-11-30', 4480), row('2026-12-30', 4800)]
    const periods = [rate({ end_date: '2027-01-31' }), rate({ id: 'r2', start_date: '2027-02-01', rate: 3.6 })]
    expect(expectedCharge(part, periods, ledger, opts)).toMatchObject({ next_date: '2027-02-01', interest: 31 * 160 })
  })
})
