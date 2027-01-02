import { describe, expect, it } from 'vitest'
import {
  amorteringskravStatus,
  balanceTimeline,
  costBasisEquity,
  costBasisOwnedPct,
  equity,
  equityBridge,
  groupLoanParts,
  loanToValue,
  partBalance,
  projectMilestones,
  resolvePartBalance,
  surchargeState,
  SURCHARGE_ABOLISHED_ON,
  totalAmortized,
  totalBalance,
} from './mortgage'
import { mortgageStat } from './hub-stats'
import type { LoanPart, Mortgage, Payment, Valuation } from './mortgage'

function part(over: Partial<LoanPart> = {}): LoanPart {
  return {
    id: 'part-a', created_at: '2024-01-01', label: 'Del A', loan_number: 'A',
    start_balance: 1_000_000, start_date: '2024-01-01', archived: false,
    original_balance: 1_000_000, original_date: '2024-01-01',
    ...over,
  }
}

function payment(over: Partial<Payment> = {}): Payment {
  return {
    id: 'row', created_at: '2024-01-01', loan_part_id: 'part-a',
    date: '2024-02-01', kind: 'amortization', description: '', amount: 1_000,
    balance_after: null, paid_by: 'joint', source: 'manual',
    ...over,
  }
}

function saldo(date: string, balance: number, over: Partial<Payment> = {}): Payment {
  return payment({ id: `saldo-${date}`, date, kind: 'payment', amount: 0, balance_after: balance, ...over })
}

describe('resolvePartBalance — chronological principal ledger', () => {
  it('applies an amortering strictly after the latest Saldo (reported regression)', () => {
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'amort', date: '2024-02-28', amount: 10_000 }),
    ]
    expect(resolvePartBalance(part(), rows)).toEqual({
      balance: 990_000,
      principalPaid: 10_000,
      anchor: { date: '2024-01-31', balance: 1_000_000, source: 'saldo' },
      quality: 'observed',
      warnings: [],
    })
    expect(partBalance(part(), rows)).toBe(990_000)
  })

  it('counts an accepted prediction from its amounts, not from the Saldo it was approved with', () => {
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'predicted-payment', date: '2024-02-29', kind: 'payment', amount: 10_931, balance_after: 980_000, source: 'predicted' }),
      payment({ id: 'predicted-interest', date: '2024-02-29', kind: 'interest', amount: 2_931, balance_after: 980_000, source: 'predicted' }),
    ]
    expect(resolvePartBalance(part(), rows)).toMatchObject({
      balance: 992_000,
      principalPaid: 8_000,
      anchor: { date: '2024-01-31', balance: 1_000_000, source: 'saldo' },
      quality: 'observed',
    })
    // Corrected: the debt follows, and so does the one after later payments.
    rows[1] = { ...rows[1], amount: 12_931 }
    const march = payment({ id: 'march', date: '2024-03-31', amount: 8_000, balance_after: 984_000, source: 'predicted' })
    expect(partBalance(part(), [...rows, march])).toBe(982_000)
    // The bank's next balance is the truth again.
    expect(partBalance(part(), [...rows, march, saldo('2024-04-30', 970_000)])).toBe(970_000)
  })

  it('does not take an accepted amortering off a bank Saldo of the same day', () => {
    const rows = [
      saldo('2024-02-29', 992_000, { source: 'import:bank.csv' }),
      payment({ id: 'approved', created_at: '2024-03-05', date: '2024-02-29', amount: 8_000, source: 'predicted' }),
    ]
    expect(partBalance(part(), rows)).toBe(992_000)
  })

  it('resolves a four-part month-end total and a later extra amortering', () => {
    const parts = [
      part({ id: 'p1', label: 'Lån 1', start_balance: 916_000, original_balance: 916_000 }),
      part({ id: 'p2', label: 'Lån 2', start_balance: 1_400_000, original_balance: 1_400_000 }),
      part({ id: 'p3', label: 'Lån 3', start_balance: 1_400_000, original_balance: 1_400_000 }),
      part({ id: 'p4', label: 'Lån 4', start_balance: 1_400_000, original_balance: 1_400_000 }),
    ]
    const rows: Payment[] = parts.flatMap((loan, index) => {
      const observed = index === 0 ? 916_000 : 1_400_000
      const interest = index === 0 ? 2_931 : 4_480
      const debit = index === 0 ? 10_931 : 4_480
      const projected = index === 0 ? 908_000 : 1_400_000
      return [
        saldo('2026-06-30', observed, { id: `saldo-${loan.id}`, loan_part_id: loan.id }),
        payment({ id: `interest-${loan.id}`, created_at: '2026-07-15T08:00:00Z', loan_part_id: loan.id, date: '2026-07-31', kind: 'interest', amount: interest, balance_after: projected, source: 'predicted' }),
        payment({ id: `payment-${loan.id}`, created_at: '2026-07-15T08:00:00Z', loan_part_id: loan.id, date: '2026-07-31', kind: 'payment', amount: debit, balance_after: projected, source: 'predicted' }),
      ]
    })

    expect(totalBalance(parts, rows)).toBe(5_108_000)
    expect(totalBalance(parts, [...rows, payment({
      id: 'extra', loan_part_id: 'p1', date: '2026-07-15', amount: 8_000,
      created_at: '2026-07-15T09:00:00Z', paid_by: 'a', is_insats: true,
    })])).toBe(5_100_000)
  })

  it('accepts a same-day post-amortering Saldo as the authoritative balance', () => {
    const rows = [
      saldo('2024-02-01', 1_000_000),
      payment({ id: 'extra-with-saldo', date: '2024-02-01', amount: 8_000, balance_after: 992_000, paid_by: 'a', is_insats: true }),
    ]
    expect(resolvePartBalance(part(), rows)).toMatchObject({ balance: 992_000 })
  })

  it('applies a separate extra amortering even when it shares the latest Saldo date', () => {
    const loan = part({ start_balance: 5_600_000, original_balance: 5_600_000 })
    const rows = [
      saldo('2026-07-15', 5_116_000),
      payment({
        id: 'manual-extra', date: '2026-07-15', amount: 8_000,
        balance_after: null, paid_by: 'a', source: 'manual', is_insats: true,
      }),
    ]

    expect(resolvePartBalance(loan, rows)).toMatchObject({
      balance: 5_108_000,
      principalPaid: 8_000,
      anchor: { date: '2026-07-15', balance: 5_116_000, source: 'saldo' },
    })
  })

  it('uses a full unpaired Betalning provisionally and reports missing interest', () => {
    const rows = [saldo('2024-01-31', 1_000_000), payment({ kind: 'payment', amount: 6_000 })]
    expect(resolvePartBalance(part(), rows)).toMatchObject({
      balance: 994_000,
      principalPaid: 6_000,
      quality: 'estimated',
      warnings: ['missing-interest'],
    })
  })

  it('revises inferred principal when same-part/month Ränta arrives', () => {
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'debit', kind: 'payment', amount: 6_000 }),
      payment({ id: 'interest', date: '2024-02-28', kind: 'interest', amount: 3_000 }),
    ]
    expect(resolvePartBalance(part(), rows)).toMatchObject({
      balance: 997_000,
      principalPaid: 3_000,
      quality: 'observed',
      warnings: [],
    })
  })

  it('adds paired Betalning principal and every same-month explicit Amortering', () => {
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'debit', kind: 'payment', amount: 6_000 }),
      payment({ id: 'interest', kind: 'interest', amount: 3_000 }),
      payment({ id: 'extra', kind: 'amortization', amount: 20_000, is_insats: true }),
    ]
    expect(resolvePartBalance(part(), rows)).toMatchObject({ balance: 977_000, principalPaid: 23_000 })
  })

  it('gives ordinary and is_insats amortering identical debt effect', () => {
    const ordinary = resolvePartBalance(part(), [payment({ amount: 20_000, is_insats: false })])
    const insats = resolvePartBalance(part(), [payment({ amount: 20_000, is_insats: true })])
    expect(ordinary.balance).toBe(980_000)
    expect(insats.balance).toBe(ordinary.balance)
  })

  it('uses a later Saldo as a post-transaction anchor and applies only strictly later rows', () => {
    const rows = [
      payment({ id: 'old-unpaired', date: '2024-02-01', kind: 'payment', amount: 6_000 }),
      saldo('2024-03-15', 950_000),
      payment({ id: 'same-day', date: '2024-03-15', amount: 10_000 }),
      payment({ id: 'later', date: '2024-03-16', amount: 5_000 }),
    ]
    expect(resolvePartBalance(part(), rows)).toEqual({
      balance: 945_000,
      principalPaid: 5_000,
      anchor: { date: '2024-03-15', balance: 950_000, source: 'saldo' },
      quality: 'observed',
      warnings: [],
    })
  })

  it('never pairs Betalning and Ränta across loan parts or calendar months', () => {
    const rows = [
      payment({ id: 'a-debit', kind: 'payment', amount: 6_000 }),
      payment({ id: 'b-interest', loan_part_id: 'part-b', kind: 'interest', amount: 3_000 }),
      payment({ id: 'a-later-interest', date: '2024-03-01', kind: 'interest', amount: 3_000 }),
    ]
    expect(resolvePartBalance(part(), rows)).toMatchObject({
      balance: 994_000,
      warnings: ['missing-interest'],
    })
  })

  it('handles interest-only and interest above payment without negative principal', () => {
    const anchor = saldo('2024-01-31', 1_000_000)
    const debit = payment({ id: 'debit', kind: 'payment', amount: 3_000 })
    const equal = resolvePartBalance(part(), [anchor, debit, payment({ id: 'i1', kind: 'interest', amount: 3_000 })])
    expect(equal).toMatchObject({ balance: 1_000_000, principalPaid: 0, warnings: [] })

    const above = resolvePartBalance(part(), [anchor, debit, payment({ id: 'i2', kind: 'interest', amount: 4_000 })])
    expect(above).toMatchObject({
      balance: 1_000_000,
      principalPaid: 0,
      quality: 'estimated',
      warnings: ['interest-exceeds-payment'],
    })

    const zeroInterest = resolvePartBalance(part(), [anchor, debit, payment({ id: 'i0', kind: 'interest', amount: 0 })])
    expect(zeroInterest).toMatchObject({
      balance: 997_000,
      principalPaid: 3_000,
      quality: 'observed',
      warnings: [],
    })
  })

  it('aggregates rows deterministically, ignores order and floors debt at zero', () => {
    const rows = [
      payment({ id: 'p1', kind: 'payment', amount: 4_000 }),
      payment({ id: 'p2', date: '2024-02-28', kind: 'payment', amount: 2_000 }),
      payment({ id: 'i1', kind: 'interest', amount: 1_000 }),
      payment({ id: 'i2', date: '2024-02-28', kind: 'interest', amount: 2_000 }),
      payment({ id: 'a1', kind: 'amortization', amount: 500 }),
    ]
    expect(resolvePartBalance(part(), rows).balance).toBe(996_500)
    expect(resolvePartBalance(part(), rows.slice().reverse()).balance).toBe(996_500)
    expect(resolvePartBalance(part({ start_balance: 1_000, original_balance: 1_000 }), [
      payment({ kind: 'amortization', amount: 2_000 }),
    ]).balance).toBe(0)
  })

  it('uses the same resolver for as-of dates and month-end timeline balances', () => {
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'feb', date: '2024-02-15', amount: 10_000 }),
      payment({ id: 'mar', date: '2024-03-15', amount: 20_000 }),
    ]
    expect(resolvePartBalance(part(), rows, '2024-02-29').balance).toBe(990_000)
    expect(resolvePartBalance(part(), rows, '2024-03-31').balance).toBe(970_000)
    expect(balanceTimeline([part()], rows).at(-1)?.balance).toBe(970_000)
    expect(partBalance(part(), rows)).toBe(970_000)
  })

  it('excludes malformed events and warns on conflicting same-date Saldo values', () => {
    const rows = [
      saldo('2024-01-31', 910_000, { id: 'saldo-high' }),
      saldo('2024-01-31', 900_000, { id: 'saldo-low' }),
      saldo('not-a-date', 1, { id: 'bad-saldo' }),
      payment({ id: 'bad-date', date: '2024-02-31', amount: 50_000 }),
      payment({ id: 'negative', date: '2024-02-01', amount: -10_000 }),
      payment({ id: 'zero', date: '2024-02-01', amount: 0 }),
      payment({ id: 'missing-part', loan_part_id: null, date: '2024-02-01', amount: 10_000 }),
      payment({ id: 'nan', date: '2024-02-01', amount: Number.NaN }),
    ]
    expect(resolvePartBalance(part(), rows)).toEqual({
      balance: 900_000,
      principalPaid: 0,
      anchor: { date: '2024-01-31', balance: 900_000, source: 'saldo' },
      quality: 'estimated',
      warnings: ['conflicting-saldo'],
    })
  })
})

describe('shared balance dependency contract', () => {
  it('propagates a post-Saldo amortering through pure debt-derived consumers', () => {
    const loan = part({ planned_amortization: 10_000 })
    const rows = [
      saldo('2024-01-31', 1_000_000),
      payment({ id: 'reported-fix', date: '2024-03-31', amount: 10_000, paid_by: 'a' }),
    ]
    const valuations: Valuation[] = [
      { id: 'purchase', created_at: '', date: '2024-01-01', value: 2_000_000, note: '', is_purchase: true },
      { id: 'current', created_at: '', date: '2024-01-31', value: 2_000_000, note: '' },
    ]

    const debt = totalBalance([loan], rows)
    expect(debt).toBe(990_000)
    expect(equity(2_000_000, debt)).toBe(1_010_000)
    expect(costBasisEquity(2_000_000, debt)).toBe(1_010_000)
    expect(loanToValue(debt, 2_000_000)).toBe(49.5)
    expect(costBasisOwnedPct(2_000_000, debt)).toBe(50.5)
    expect(totalAmortized([loan], rows)).toBe(10_000)
    expect(balanceTimeline([loan], rows).at(-1)?.balance).toBe(990_000)
    expect(equityBridge([loan], rows, valuations, '2024-01-31', '2024-03-31')).toMatchObject({
      start_balance: 1_000_000,
      end_balance: 990_000,
      amortization_gain: 10_000,
    })
    expect(amorteringskravStatus([loan], rows, valuations, { household_income_yearly: 200_000 })).toMatchObject({
      ltv: 49.5,
      dti: 4.95,
      required_pct: 1,
      required_annual: 9_900,
    })
    expect(projectMilestones([loan], rows, valuations, {}).current_ltv).toBe(49.5)
    expect(projectMilestones([loan], rows, valuations, {}).payoff_months).toBe(99)
    expect(groupLoanParts([loan], [], rows)[0].total_balance).toBe(990_000)

    const hub = mortgageStat([loan], rows, valuations)
    expect(hub).toMatchObject({ debt: 990_000, ownedPct: 50.5 })
    expect(hub?.spark.at(-1)).toBe(990_000)
  })
})

// Plan 202 — the extra percentage point for debt above 4.5x gross income was
// abolished for loans from 1 April 2026. An older agreement keeps it until the
// bank agrees to a change, so the household's stored answer decides.
describe('amorteringskrav: the income surcharge follows the agreement (plan 202)', () => {
  const agreement = (over: Partial<Mortgage> = {}): Mortgage => ({
    id: 'agreement-a', created_at: '2024-01-01', bank_id: 'bank-a', label: 'Bolån',
    start_date: '2024-05-01', archived: false, end_date: null, ...over,
  })
  // Fictional household: debt 5 000 000 kr, home 6 500 000 kr, income
  // 1 000 000 kr/year. LTV 5 000 000 / 6 500 000 = 76.9 % -> base 2 %.
  // Debt / income = 5.0, above 4.5.
  const status = (
    mortgage: Mortgage | null | undefined,
    { debt = 5_000_000, home = 6_500_000, income = 1_000_000 as number | null } = {},
  ) => amorteringskravStatus(
    [part({ start_balance: debt, original_balance: debt })], [],
    [{ id: 'value', created_at: '', date: '2024-05-01', value: home, note: '' }],
    { household_income_yearly: income }, mortgage,
  )

  it('started 2024, unanswered: keeps the surcharge and asks', () => {
    // 2 % + 1 % = 3 %; 5 000 000 x 3 % = 150 000
    expect(status(agreement())).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered', exempt: false })
    expect(status(agreement({ income_surcharge: null }))).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered' })
  })

  it('started 2024, answered false: no surcharge even at 5.0x income', () => {
    // 2 %; 5 000 000 x 2 % = 100 000
    expect(status(agreement({ income_surcharge: false }))).toMatchObject({ dti: 5, required_pct: 2, required_annual: 100_000, surcharge: 'removed' })
  })

  it('started 2024, answered true: the surcharge stays although debt is now 4.0x income', () => {
    // 5 000 000 / 1 250 000 = 4.0, below 4.5; 2 % + 1 % = 3 %; 150 000
    expect(status(agreement({ income_surcharge: true }), { income: 1_250_000 })).toMatchObject({ dti: 4, required_pct: 3, required_annual: 150_000, surcharge: 'applies' })
  })

  it('started the day before the abolition, unanswered: old rules', () => {
    // 2 % + 1 % = 3 %; 150 000
    expect(status(agreement({ start_date: '2026-03-31' }))).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered' })
  })

  it('started on the abolition date, unanswered: no surcharge', () => {
    // 2 %; 5 000 000 x 2 % = 100 000
    expect(SURCHARGE_ABOLISHED_ON).toBe('2026-04-01')
    expect(status(agreement({ start_date: '2026-04-01' }))).toMatchObject({ required_pct: 2, required_annual: 100_000, surcharge: 'none' })
  })

  it.each([
    ['null', null], ['empty', ''], ['text that sorts after the date', 'okänt'], ['year only', '2027'],
    ['month 13', '2026-13-01'], ['31 April', '2026-04-31'], ['unpadded', '2026-4-1'],
  ])('start date unknown or malformed (%s), unanswered: counts as old', (_name, start_date) => {
    // 2 % + 1 % = 3 %; 150 000
    expect(status(agreement({ start_date }))).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered' })
  })

  it('started 2024, unanswered, no income set: nothing to compare with, so no surcharge', () => {
    // 2 %; 5 000 000 x 2 % = 100 000
    for (const income of [null, 0]) {
      expect(status(agreement(), { income })).toMatchObject({ dti: 0, has_income: false, required_pct: 2, required_annual: 100_000, surcharge: 'none' })
    }
  })

  it('answered true, no income set: the agreement decides', () => {
    // 2 % + 1 % = 3 %; 150 000
    expect(status(agreement({ income_surcharge: true }), { income: null })).toMatchObject({ dti: 0, has_income: false, required_pct: 3, required_annual: 150_000, surcharge: 'applies' })
  })

  it('answered true at 45 % LTV: 1 %, not exempt', () => {
    // 2 925 000 / 6 500 000 = 45 % -> base 0 %; 0 % + 1 % = 1 %; 29 250
    expect(status(agreement({ income_surcharge: true }), { debt: 2_925_000 })).toMatchObject({ ltv: 45, required_pct: 1, required_annual: 29_250, exempt: false, surcharge: 'applies' })
    // Without the surcharge the same debt has no requirement.
    expect(status(agreement({ income_surcharge: false }), { debt: 2_925_000 })).toMatchObject({ ltv: 45, required_pct: 0, required_annual: 0, exempt: true, surcharge: 'removed' })
  })

  it('exactly 70 % and 50 % LTV stay in the lower band, just above does not', () => {
    const at = (debt: number) => status(agreement({ income_surcharge: false }), { debt })
    // 4 550 000 / 6 500 000 = 70 % -> 1 %; 45 500
    expect(at(4_550_000)).toMatchObject({ ltv: 70, required_pct: 1, required_annual: 45_500 })
    // 4 551 000 / 6 500 000 = 70.02 % -> 2 %; 91 020
    expect(at(4_551_000)).toMatchObject({ ltv: 70.02, required_pct: 2, required_annual: 91_020 })
    // 3 250 000 / 6 500 000 = 50 % -> no requirement
    expect(at(3_250_000)).toMatchObject({ ltv: 50, required_pct: 0, required_annual: 0, exempt: true })
    // 3 251 000 / 6 500 000 = 50.02 % -> 1 %; 32 510
    expect(at(3_251_000)).toMatchObject({ ltv: 50.02, required_pct: 1, required_annual: 32_510, exempt: false })
  })

  it('unanswered: exactly 4.5x income adds nothing, just above does', () => {
    // 4 500 000 / 6 000 000 = 75 % -> 2 %; 4 500 000 / 1 000 000 = 4.5; 90 000
    expect(status(agreement(), { debt: 4_500_000, home: 6_000_000 })).toMatchObject({ dti: 4.5, required_pct: 2, required_annual: 90_000, surcharge: 'none' })
    // 4 510 000 / 1 000 000 = 4.51; 2 % + 1 % = 3 %; 4 510 000 x 3 % = 135 300
    expect(status(agreement(), { debt: 4_510_000, home: 6_000_000 })).toMatchObject({ dti: 4.51, required_pct: 3, required_annual: 135_300, surcharge: 'unanswered' })
  })

  it('no agreement: same as an unanswered old one', () => {
    // 2 % + 1 % = 3 %; 150 000
    expect(status(undefined)).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered' })
    expect(status(null)).toMatchObject({ required_pct: 3, required_annual: 150_000, surcharge: 'unanswered' })
  })

  it('surchargeState: a stored answer comes before the start date and the ratio', () => {
    expect(surchargeState(agreement({ income_surcharge: true, start_date: '2026-04-01' }), 0)).toBe('applies')
    expect(surchargeState(agreement({ income_surcharge: false }), 9)).toBe('removed')
    expect(surchargeState(agreement({ start_date: '2026-04-01' }), 9)).toBe('none')
    expect(surchargeState(agreement(), 4.5)).toBe('none')
    expect(surchargeState(agreement(), 4.51)).toBe('unanswered')
    expect(surchargeState(null, 4.51)).toBe('unanswered')
  })
})
