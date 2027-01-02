import { describe, expect, it } from 'vitest'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, outdatedRules } from './calc'
import {
  parseBostadPrefs,
  parseBostadScenario,
  parseBostadScenarios,
  parseInputs,
  parseISODate,
  parseISODateTime,
  parseMortgageEnvelope,
  parseMonthEndEnvelope,
  parseYearMonth,
  normalizeMonthEndItemDate,
  isoDate,
  isoDateTime,
  itemId,
  loanPartId,
  paymentId,
  salvageMortgageEnvelope,
  salvageBostadScenarios,
  salvageMonthEndRows,
  maskedValueShape,
} from './persistence-schema'

const scenario = {
  id: 'scenario-a', name: 'Test', savedAt: '2026-07-14T10:00:00.000Z',
  inputs: DEFAULT_INPUTS, constants: DEFAULT_CONSTANTS,
}

describe('Bostadskalkyl persistence schema', () => {
  it('accepts current records and parses them idempotently', () => {
    const first = parseBostadScenario(scenario)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const second = parseBostadScenario(first.value)
    expect(second).toEqual(first)
  })

  it('explicitly migrates missing legacy input fields without altering present values', () => {
    const legacy = { salePrice: 1_234_567, bankAName: 'Legacy bank' }
    const result = parseInputs(legacy)
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.value.salePrice).toBe(1_234_567)
    expect(result.value.bankAName).toBe('Legacy bank')
    expect(result.value.grossAnnualIncome).toBe(DEFAULT_INPUTS.grossAnnualIncome)
    expect(derive(result.value)).toBeTruthy()
  })

  it.each([
    [{ ...DEFAULT_INPUTS, salePrice: '123' }],
    [{ ...DEFAULT_INPUTS, salePrice: Number.NaN }],
    [{ ...DEFAULT_INPUTS, salePrice: Number.POSITIVE_INFINITY }],
    [null],
  ])('rejects malformed input values instead of coercing them', (raw) => {
    expect(parseInputs(raw).ok).toBe(false)
  })

  // The four fields for the tax on the sale came with plan 208. What was saved
  // before is never migrated: a missing field means "not entered", which is 0.
  describe('fields for the tax on the sale', () => {
    // Every field a scenario had before, written out as it lies in storage.
    const stored = {
      salePrice: 5_500_000, currentMortgage: 3_000_000, agentCost: 80_000, movingCost: 25_000,
      currentTerm: 40, currentAmortRate: 1,
      newPrice: 7_000_000, deposit: 1_400_000, existingPantbrev: 3_600_000,
      amortRate: 2, propertyTax: 9_600, driftkostnad: 3_200, interestRateA: 3, interestRateB: 3.6,
      bankAName: 'Bank A', bankBName: 'Bank B',
      ranteavdrag: true, affordThreshold: 30, grossAnnualIncome: 1_100_000,
    }
    const NOT_ENTERED = { purchasePrice: 0, purchaseCosts: 0, improvements: 0, previousDeferral: 0 }
    const ENTERED = { purchasePrice: 4_000_000, purchaseCosts: 60_000, improvements: 200_000, previousDeferral: 300_000 }
    const saved = (inputs: object): unknown => JSON.parse(JSON.stringify({ ...scenario, inputs }))

    it('a scenario saved without them loads with zeros and the same figures as before', () => {
      const result = parseBostadScenario(saved(stored))
      expect(result).toMatchObject({ ok: true })
      if (!result.ok) return
      expect(result.value.inputs).toEqual({ ...stored, ...NOT_ENTERED })
      expect(salvageBostadScenarios([saved(stored)])).toEqual({ value: [result.value], rejected: [] })

      // Worked out by hand from the rules before plan 208.
      const f = derive(result.value.inputs, result.value.constants)
      expect(f.sale).toEqual({ kind: 'unknown' })
      expect(f.totalTakeaway).toBe(2_500_000) // 5 500 000 − 3 000 000
      expect(f.netProceeds).toBe(2_395_000) // 2 500 000 − 80 000 − 25 000
      expect(f.totalUpfront).toBe(1_545_000) // 1 400 000 + 1.5 % × 7 000 000 + 2 % × (5 600 000 − 3 600 000)
      expect(f.cashBalance).toBe(850_000) // 2 395 000 − 1 545 000
      // Interest 14 000 + amortisation 9 333.33 + fee 800 + running costs 3 200
      expect(f.totalMonthly).toBeCloseTo(27_333.3333, 4)
    })

    it('a scenario with them survives a save and a load', () => {
      const first = parseBostadScenario(saved({ ...stored, ...ENTERED }))
      expect(first).toMatchObject({ ok: true })
      if (!first.ok) return
      expect(first.value.inputs).toEqual({ ...stored, ...ENTERED })
      expect(parseBostadScenario(JSON.parse(JSON.stringify(first.value)))).toEqual(first)
      // 5 500 000 − 80 000 − 4 000 000 − 60 000 − 200 000 + 300 000 = 1 460 000; × 0.22 = 321 200
      expect(derive(first.value.inputs).sale).toEqual({ kind: 'gain', gain: 1_460_000, tax: 321_200 })
    })

    it.each(Object.keys(NOT_ENTERED).flatMap((field) =>
      [['text', '4000000'], ['NaN', Number.NaN], ['Infinity', Number.POSITIVE_INFINITY], ['null', null]]
        .map(([kind, value]) => [field, kind, value] as const)))(
      'rejects %s stored as %s, like any other amount', (field, _kind, value) => {
        const issues = (key: string) => {
          const result = parseInputs({ ...stored, ...ENTERED, [key]: value })
          return result.ok ? null : result.issues
        }
        expect(issues(field)).toEqual([{ path: `inputs.${field}`, reason: 'must be a finite number' }])
        expect(issues('salePrice')).toEqual([{ path: 'inputs.salePrice', reason: 'must be a finite number' }])
      })
  })

  it('validates dates and month keys, while preserving blank legacy timestamps as unknown', () => {
    expect(parseISODate('2026-02-29').ok).toBe(false)
    expect(parseISODate('2024-02-29').ok).toBe(true)
    expect(parseISODateTime('2026-07-14').ok).toBe(false)
    expect(parseISODateTime('2026-07-14T10:00:00.000Z').ok).toBe(true)
    expect(parseISODateTime('2026-02-30T10:00:00Z').ok).toBe(false)
    expect(parseISODateTime('2026-07-14T10:00:00').ok).toBe(false)
    expect(parseISODateTime('2026-07-14T10:00:00+02:00').ok).toBe(true)
    expect(parseYearMonth('2026-13').ok).toBe(false)
    expect(parseBostadScenario({ ...scenario, savedAt: '' }).ok).toBe(true)
  })

  it('rejects malformed records, arrays, ids, and duplicate ids', () => {
    expect(parseBostadScenario({ ...scenario, id: '' }).ok).toBe(false)
    expect(parseBostadScenario({ ...scenario, inputs: [] }).ok).toBe(false)
    const result = parseBostadScenarios([scenario, { ...scenario, name: 'Duplicate' }])
    expect(result.ok).toBe(false)
  })

  it('salvages valid passive-read records and describes rejected siblings', () => {
    const result = salvageBostadScenarios([scenario, { ...scenario, id: '', name: 'Broken' }])
    expect(result.value).toHaveLength(1)
    expect(result.rejected).toEqual([{ record: 'scenario 2', reason: 'must be a non-empty string' }])
  })

  // Lag (2026:226) changed the defaults on 1 April 2026. What a household has
  // stored is never migrated: the app shows a notice and the user decides.
  it('loads settings stored before April 2026 with their old values', () => {
    // Written out in full, as JSON from storage: 15 % deposit (85 % cap), +1 % above 4.5 × income.
    const stored = {
      fastighetsavgiftCap: 10_425, minDownPaymentPct: 15, lagfartPct: 1.5, pantbrevPct: 2,
      ranteavdrag: { thresholdKr: 100_000, lowPct: 30, highPct: 21 },
      amort: { highLtvPct: 70, midLtvPct: 50, highLtvRatePct: 2, midLtvRatePct: 1, incomeMultiple: 4.5, incomeSurchargePct: 1 },
    }
    // Today's defaults differ from both, so a value taken from them would show.
    expect(DEFAULT_CONSTANTS.minDownPaymentPct).not.toBe(stored.minDownPaymentPct)
    expect(DEFAULT_CONSTANTS.amort.incomeSurchargePct).not.toBe(stored.amort.incomeSurchargePct)

    const raw: unknown = JSON.parse(JSON.stringify({ ...scenario, constants: stored }))
    const strict = parseBostadScenario(raw)
    expect(strict).toMatchObject({ ok: true })
    if (!strict.ok) return
    expect(strict.value.constants).toEqual(stored)
    expect(outdatedRules(strict.value.constants!)).toEqual(['minDownPayment', 'incomeSurcharge'])

    const passive = salvageBostadScenarios([raw])
    expect(passive.rejected).toEqual([])
    expect(passive.value[0].constants).toEqual(stored)

    const prefs = parseBostadPrefs({ globalConstants: JSON.parse(JSON.stringify(stored)), driftItems: [], savingsItems: [] })
    expect(prefs).toMatchObject({ ok: true, value: { globalConstants: stored } })
  })

  it('rejects malformed preference payloads all at once', () => {
    expect(parseBostadPrefs({
      globalConstants: DEFAULT_CONSTANTS,
      driftItems: [{ id: 'ok', label: 'El', amount: 500 }],
      savingsItems: [{ id: 'bad', label: 'Buffer', amount: Infinity }],
    }).ok).toBe(false)
  })
})

const mortgageBackup = {
  version: 4,
  banks: [{ id: 'bank-1', created_at: '2026-07-15T10:00:00.000Z', label: 'Bank', year_basis: 365, year_basis_source: 'declared' }],
  mortgages: [{ id: 'mortgage-1', created_at: '2026-07-15T10:00:00.000Z', bank_id: 'bank-1', label: 'Home', start_date: '2024-01-01', archived: false }],
  loan_parts: [{ id: 'part-1', created_at: '2026-07-15T10:00:00.000Z', mortgage_id: 'mortgage-1', label: 'Part', loan_number: '123', start_balance: 1_000_000, start_date: '2024-01-01', archived: false, original_balance: null, original_date: null, planned_amortization: null, planned_amortization_start: null, planned_amortization_end: null }],
  payments: [{ id: 'payment-1', created_at: '2026-07-15T10:00:00.000Z', loan_part_id: 'part-1', date: '2026-07-01', kind: 'interest', description: '', amount: 1000, balance_after: null, paid_by: 'joint', source: '', is_insats: false, paid_split: null }],
  valuations: [], rate_periods: [], contributions: [], settings: {},
}

const monthEndItem = {
  id: 'item-1',
  created_at: '2026-07-15T10:00:00.000Z',
  date_purchased: '2026-02-01',
  description: 'Fictional purchase',
  enter_amount: 100,
  split: true,
  amount: 50,
  fronted_by: 'a',
  owed_by: 'b',
  paid: false,
  pending: false,
  payment_id: null,
  note: '',
  personal_items: [],
  personal_a: 0,
  personal_b: 0,
  source: 'manual',
}

describe('Mortgage and month-end persistence schemas', () => {
  it('normalizes unambiguous day-first and year-first month-end item dates', () => {
    expect(normalizeMonthEndItemDate('2026-02-01')).toMatchObject({ ok: true, value: '2026-02-01' })
    expect(normalizeMonthEndItemDate('')).toMatchObject({ ok: true, value: '' })
    // Day-first slashes, padded and non-padded (owner-confirmed day-first).
    expect(normalizeMonthEndItemDate('01/02/2026')).toMatchObject({ ok: true, value: '2026-02-01' })
    expect(normalizeMonthEndItemDate('29/02/2024')).toMatchObject({ ok: true, value: '2024-02-29' })
    expect(normalizeMonthEndItemDate('1/2/2026')).toMatchObject({ ok: true, value: '2026-02-01' })
    expect(normalizeMonthEndItemDate('01/7/2026')).toMatchObject({ ok: true, value: '2026-07-01' })
    expect(normalizeMonthEndItemDate('13/6/2026')).toMatchObject({ ok: true, value: '2026-06-13' })
    // Day-first dots.
    expect(normalizeMonthEndItemDate('13.06.2026')).toMatchObject({ ok: true, value: '2026-06-13' })
    expect(normalizeMonthEndItemDate('1.2.2026')).toMatchObject({ ok: true, value: '2026-02-01' })
    // Year-first with slash or non-padded parts.
    expect(normalizeMonthEndItemDate('2026/02/01')).toMatchObject({ ok: true, value: '2026-02-01' })
    expect(normalizeMonthEndItemDate('2026-6-1')).toMatchObject({ ok: true, value: '2026-06-01' })
    expect(normalizeMonthEndItemDate('2026/6/13')).toMatchObject({ ok: true, value: '2026-06-13' })

    // Two-digit years, day-first dashes, mixed separators and unpadded
    // whitespace remain ambiguous or unsupported.
    for (const unsupported of ['01/02/26', '13/6/26', '02-01-2026', '1/2.2026', ' 01/02/2026 ', '20260201']) {
      expect(normalizeMonthEndItemDate(unsupported).ok).toBe(false)
    }
    for (const impossible of ['29/02/2026', '31/04/2026', '31.04.2026', '06/18/2026', '2026-02-29']) {
      expect(normalizeMonthEndItemDate(impossible).ok).toBe(false)
    }
  })

  it('normalizes legacy dates without weakening strict month-end row validation', () => {
    const legacy = parseMonthEndEnvelope({
      version: 1,
      settings: {},
      items: [{ ...monthEndItem, date_purchased: '01/02/2026' }],
      payments: [],
    })
    expect(legacy).toMatchObject({ ok: true })
    if (legacy.ok) expect(legacy.value.items[0].date_purchased).toBe('2026-02-01')

    expect(parseMonthEndEnvelope({
      version: 1,
      settings: {},
      items: [{ ...monthEndItem, date_purchased: '01/02/2026', enter_amount: '100' }],
      payments: [],
    }).ok).toBe(false)
    expect(parseMonthEndEnvelope({
      version: 1,
      settings: {},
      items: [{ ...monthEndItem, date_purchased: '01/02/2026', fronted_by: 'household' }],
      payments: [],
    }).ok).toBe(false)
    expect(parseMonthEndEnvelope({
      version: 1,
      settings: {},
      items: [{ ...monthEndItem, date_purchased: '01/02/2026', payment_id: 'missing' }],
      payments: [],
    }).ok).toBe(false)
  })

  it('salvages a legacy-date row while still rejecting malformed financial siblings', () => {
    const result = salvageMonthEndRows([
      { ...monthEndItem, date_purchased: '01/02/2026' },
      { ...monthEndItem, id: 'item-2', date_purchased: '01/02/2026', amount: '50' },
    ], 'items')
    expect(result.value).toEqual([expect.objectContaining({ id: 'item-1', date_purchased: '2026-02-01' })])
    expect(result.rejected).toEqual([expect.objectContaining({
      path: 'items[1].amount',
      reason: 'must be a finite number',
    })])
  })

  it('attaches only a masked value shape to rejected rows, never the value', () => {
    const result = salvageMonthEndRows([
      { ...monthEndItem, date_purchased: '18.07.26' },
      { ...monthEndItem, id: 'item-2', note: null },
    ], 'items')
    expect(result.value).toEqual([])
    expect(result.rejected).toEqual([
      expect.objectContaining({ path: 'items[0].date_purchased', shape: 'NN.NN.NN' }),
      expect.objectContaining({ path: 'items[1].note', shape: 'null' }),
    ])
    expect(JSON.stringify(result.rejected)).not.toContain('18.07.26')
  })

  it('masks digits and letters in value shapes and truncates long values', () => {
    expect(maskedValueShape('01/02/2026')).toBe('NN/NN/NNNN')
    expect(maskedValueShape('2026-07-18T10:00:00Z')).toBe('NNNN-NN-NNANN:NN:NNA')
    expect(maskedValueShape('Ökänd händelse 12')).toBe('AAAAA AAAAAAAA NN')
    expect(maskedValueShape('')).toBe('tom text')
    expect(maskedValueShape(null)).toBe('null')
    expect(maskedValueShape(42)).toBe('number')
    expect(maskedValueShape(undefined)).toBeUndefined()
    expect(maskedValueShape('x'.repeat(40))).toHaveLength(25)
  })

  it('keeps persistence brands non-interchangeable at the boundary', () => {
    const loan = loanPartId('loan-1')
    const payment = paymentId('payment-1')
    const item = itemId('item-1')
    const date = isoDate('2026-07-15')
    const timestamp = isoDateTime('2026-07-15T10:00:00.000Z')
    // @ts-expect-error LoanPartId must not be accepted as a PaymentId.
    const wrongPayment: typeof payment = loan
    // @ts-expect-error ItemId must not be accepted as a LoanPartId.
    const wrongLoan: typeof loan = item
    // @ts-expect-error ISODate must not be accepted as an ISODateTime.
    const wrongTimestamp: typeof timestamp = date
    expect([wrongPayment, wrongLoan, wrongTimestamp]).toHaveLength(3)
  })

  it('preserves brands on actual parsed envelope records', () => {
    const mortgage = parseMortgageEnvelope(mortgageBackup)
    if (!mortgage.ok) throw new Error('fixture must parse')
    const part = mortgage.value.loan_parts[0]
    const payment = mortgage.value.payments[0]
    // @ts-expect-error A parsed payment id is not a parsed loan-part id.
    const wrongPartId: typeof part.id = payment.id
    // @ts-expect-error A parsed start date is not the parsed creation timestamp.
    const wrongCreatedAt: typeof part.created_at = part.start_date
    const monthEnd = parseMonthEndEnvelope({ version: 1, settings: {}, items: [{ id: 'item-1', created_at: '2026-07-15T10:00:00.000Z', date_purchased: '', description: '', enter_amount: 0, split: true, amount: 0, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '', personal_items: [], personal_a: 0, personal_b: 0, source: 'manual' }], payments: [] })
    if (!monthEnd.ok) throw new Error('fixture must parse')
    // @ts-expect-error A parsed item id is not a parsed payment id.
    const wrongPaymentId: typeof payment.id = monthEnd.value.items[0].id
    expect([wrongPartId, wrongCreatedAt, wrongPaymentId]).toHaveLength(3)
  })

  it('migrates omitted legacy bank-profile fields but rejects malformed values that are present', () => {
    const legacy = { ...mortgageBackup, banks: [{ id: 'bank-1', created_at: '2026-07-15T10:00:00.000Z', label: 'Bank' }] }
    const parsed = parseMortgageEnvelope(legacy)
    expect(parsed).toMatchObject({ ok: true })
    if (parsed.ok) expect(parsed.value.banks[0]).toMatchObject({ year_basis: null, year_basis_source: null, charge_basis: null, charge_basis_source: null })
    expect(parseMortgageEnvelope({ ...legacy, banks: [{ ...legacy.banks[0], year_basis: 999 }] }).ok).toBe(false)
  })

  it('migrates an omitted scenario rate to null, round-trips a finite rate, and rejects invalid persisted values', () => {
    const legacy = parseMortgageEnvelope(mortgageBackup)
    if (!legacy.ok) throw new Error('fixture must parse')
    expect(legacy.value.settings.what_if_rate_pct).toBeNull()

    const current = parseMortgageEnvelope({
      ...mortgageBackup,
      settings: { what_if_rate_pct: 3.45 },
    })
    expect(current).toMatchObject({ ok: true })
    if (!current.ok) return
    expect(current.value.settings.what_if_rate_pct).toBe(3.45)
    expect(parseMortgageEnvelope(current.value)).toEqual(current)

    for (const what_if_rate_pct of [-0.01, Number.NaN, Number.POSITIVE_INFINITY, '3,45']) {
      expect(parseMortgageEnvelope({ ...mortgageBackup, settings: { what_if_rate_pct } }).ok).toBe(false)
    }
  })
  it('parses current mortgage data idempotently, including Bank/Mortgage references', () => {
    const first = parseMortgageEnvelope(mortgageBackup)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(parseMortgageEnvelope(first.value)).toEqual(first)
  })

  it('round-trips Plan 104 billing profiles and rejects malformed values', () => {
    const current = { ...mortgageBackup, banks: [{ ...mortgageBackup.banks[0], billing: 'month-end', billing_source: 'declared' }] }
    const parsed = parseMortgageEnvelope(current)
    expect(parsed).toMatchObject({ ok: true })
    if (parsed.ok) expect(parseMortgageEnvelope(parsed.value)).toEqual(parsed)
    expect(parseMortgageEnvelope({ ...current, banks: [{ ...current.banks[0], billing: 'weekly' }] }).ok).toBe(false)
  })

  it('round-trips Plan 128 charge-basis profiles and rejects malformed values', () => {
    const current = { ...mortgageBackup, banks: [{ ...mortgageBackup.banks[0], charge_basis: 'monthly', charge_basis_source: 'declared' }] }
    const parsed = parseMortgageEnvelope(current)
    expect(parsed).toMatchObject({ ok: true })
    if (parsed.ok) {
      expect(parsed.value.banks[0]).toMatchObject({ charge_basis: 'monthly', charge_basis_source: 'declared' })
      expect(parseMortgageEnvelope(parsed.value)).toEqual(parsed)
    }
    expect(parseMortgageEnvelope({ ...current, banks: [{ ...current.banks[0], charge_basis: 'daily' }] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...current, banks: [{ ...current.banks[0], charge_basis_source: 'guessed' }] }).ok).toBe(false)
  })

  it.each(['detected', 'suggested'])('reads a bank value an earlier version saved as %s as no choice, and keeps the owner’s own', (source) => {
    const parsed = parseMortgageEnvelope({ ...mortgageBackup, banks: [{
      ...mortgageBackup.banks[0], year_basis: 360, year_basis_source: source, charge_basis: 'days', charge_basis_source: source,
      billing: 'month-end', billing_source: 'declared',
    }] })
    if (!parsed.ok) throw new Error('an old backup must still parse')
    expect(parsed.value.banks[0]).toMatchObject({
      year_basis: null, year_basis_source: null, charge_basis: null, charge_basis_source: null,
      billing: 'month-end', billing_source: 'declared',
    })
  })

  it('rejects mortgage duplicates, enum/numeric mistakes, and wrong child references', () => {
    expect(parseMortgageEnvelope({ ...mortgageBackup, payments: [{ ...mortgageBackup.payments[0], kind: 'unknown' }] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...mortgageBackup, payments: [{ ...mortgageBackup.payments[0], amount: Infinity }] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...mortgageBackup, payments: [{ ...mortgageBackup.payments[0], loan_part_id: 'missing' }] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...mortgageBackup, banks: [...mortgageBackup.banks, { ...mortgageBackup.banks[0] }] }).ok).toBe(false)
  })

  it('accepts canonical down-payment rows without a loan-part reference', () => {
    const parsed = parseMortgageEnvelope({
      ...mortgageBackup,
      payments: [{
        ...mortgageBackup.payments[0], id: 'deposit-1', loan_part_id: null,
        kind: 'down_payment', amount: 500_000, paid_by: 'a', is_insats: true,
      }],
    })
    expect(parsed).toMatchObject({ ok: true })
  })

  it('preserves large finite persisted values without clamping them', () => {
    const amount = Number.MAX_SAFE_INTEGER
    const parsed = parseMortgageEnvelope({
      ...mortgageBackup,
      payments: [{ ...mortgageBackup.payments[0], amount }],
    })
    expect(parsed).toMatchObject({ ok: true })
    if (parsed.ok) expect(parsed.value.payments[0].amount).toBe(amount)
  })

  it('salvages valid mortgage siblings while warning about malformed rows', () => {
    const result = salvageMortgageEnvelope({ ...mortgageBackup, payments: [mortgageBackup.payments[0], { ...mortgageBackup.payments[0], id: 'payment-2', amount: Number.NaN }] })
    expect(result.value.payments).toHaveLength(1)
    expect(result.rejected).toHaveLength(1)
  })

  // Plan 109a — catalog_id (banks), end_date (mortgages), mortgage_id (payments).
  it('parses the 109a fields, round-trips them idempotently, and defaults them to null when absent', () => {
    const current = {
      ...mortgageBackup,
      banks: [{ ...mortgageBackup.banks[0], catalog_id: 'catalog-danske' }],
      mortgages: [
        { ...mortgageBackup.mortgages[0], id: 'mortgage-old', archived: true, end_date: '2026-07-31' },
        { ...mortgageBackup.mortgages[0], start_date: '2026-08-01' },
      ],
      loan_parts: [], rate_periods: [],
      payments: [{ ...mortgageBackup.payments[0], loan_part_id: null, kind: 'down_payment', is_insats: true, mortgage_id: 'mortgage-1' }],
    }
    const parsed = parseMortgageEnvelope(current)
    expect(parsed).toMatchObject({ ok: true })
    if (!parsed.ok) return
    expect(parsed.value.banks[0].catalog_id).toBe('catalog-danske')
    expect(parsed.value.mortgages[0].end_date).toBe('2026-07-31')
    expect(parsed.value.payments[0].mortgage_id).toBe('mortgage-1')
    expect(parseMortgageEnvelope(parsed.value)).toEqual(parsed)

    // The pre-109a fixture has none of the new fields: they migrate to null.
    const legacy = parseMortgageEnvelope(mortgageBackup)
    if (!legacy.ok) throw new Error('fixture must parse')
    expect(legacy.value.banks[0].catalog_id).toBeNull()
    expect(legacy.value.mortgages[0].end_date).toBeNull()
    expect(legacy.value.payments[0].mortgage_id).toBeNull()
  })

  it("accepts the unknown-legacy '' end_date marker and rejects malformed 109a values", () => {
    const archived = { ...mortgageBackup.mortgages[0], archived: true, end_date: '' }
    expect(parseMortgageEnvelope({ ...mortgageBackup, mortgages: [archived], loan_parts: [], rate_periods: [], payments: [] }).ok).toBe(true)
    expect(parseMortgageEnvelope({ ...mortgageBackup, mortgages: [{ ...archived, end_date: 'not-a-date' }], loan_parts: [], rate_periods: [], payments: [] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...mortgageBackup, banks: [{ ...mortgageBackup.banks[0], catalog_id: '' }] }).ok).toBe(false)
    expect(parseMortgageEnvelope({ ...mortgageBackup, payments: [{ ...mortgageBackup.payments[0], mortgage_id: 42 }] }).ok).toBe(false)
  })

  // Plan 202 — income_surcharge (mortgages): true / false / null = not answered.
  it('keeps every income_surcharge answer and round-trips it', () => {
    for (const income_surcharge of [true, false, null]) {
      const parsed = parseMortgageEnvelope({ ...mortgageBackup, mortgages: [{ ...mortgageBackup.mortgages[0], income_surcharge }] })
      if (!parsed.ok) throw new Error('fixture must parse')
      expect(parsed.value.mortgages[0]).toHaveProperty('income_surcharge', income_surcharge)
      expect(parseMortgageEnvelope(parsed.value)).toEqual(parsed)
    }
  })

  it('leaves an absent income_surcharge absent: "never read here" is not "not answered"', () => {
    const strict = parseMortgageEnvelope(mortgageBackup)
    if (!strict.ok) throw new Error('fixture must parse')
    expect(strict.value.mortgages[0]).not.toHaveProperty('income_surcharge')
    expect(salvageMortgageEnvelope(mortgageBackup).value.mortgages[0]).not.toHaveProperty('income_surcharge')
  })

  it('rejects an income_surcharge that is not a boolean', () => {
    for (const income_surcharge of [1, 0, 'yes', 'true', '', {}, []]) {
      const raw = { ...mortgageBackup, mortgages: [{ ...mortgageBackup.mortgages[0], income_surcharge }] }
      expect(parseMortgageEnvelope(raw)).toMatchObject({ ok: false, issues: [{ path: 'mortgages[0].income_surcharge', reason: 'must be a boolean' }] })
      const salvaged = salvageMortgageEnvelope(raw)
      expect(salvaged.value.mortgages).toEqual([])
      expect(salvaged.rejected).toContainEqual({ record: 'mortgage 1', reason: 'must be a boolean' })
    }
  })

  it('strict import rejects payment provenance pointing at an unknown mortgage', () => {
    expect(parseMortgageEnvelope({
      ...mortgageBackup,
      payments: [{ ...mortgageBackup.payments[0], mortgage_id: 'missing-mortgage' }],
    }).ok).toBe(false)
  })

  it('salvage keeps a payment whose provenance points at a mortgage missing from a partial read', () => {
    // Passive cache refreshes rewrite payments without the mortgages slice; an
    // agreement created on another device must never hide payment history.
    const result = salvageMortgageEnvelope({
      ...mortgageBackup,
      mortgages: [],
      loan_parts: [{ ...mortgageBackup.loan_parts[0], mortgage_id: null }],
      payments: [{ ...mortgageBackup.payments[0], mortgage_id: 'not-yet-cached-mortgage' }],
    })
    expect(result.value.payments).toHaveLength(1)
    expect(result.value.payments[0].mortgage_id).toBe('not-yet-cached-mortgage')
  })

  it('rejects all of a month-end import when items and payments disagree', () => {
    expect(parseMonthEndEnvelope({ version: 1, settings: {}, items: [{ id: 'item-1', created_at: '2026-07-15T10:00:00.000Z', date_purchased: '', description: '', enter_amount: 0, split: true, amount: 0, fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: 'missing', note: '', personal_items: [], personal_a: 0, personal_b: 0, source: 'manual' }], payments: [] }).ok).toBe(false)
  })
})

// ── Bolånekoll ownership perspective migration (plan 111, Stage 3) ──────────

describe('mortgage settings ownership migration', () => {
  const parseSettings = (settings: Record<string, unknown>) => {
    const parsed = parseMortgageEnvelope({ ...mortgageBackup, settings })
    if (!parsed.ok) throw new Error('fixture must parse')
    return parsed.value.settings
  }

  it('migrates legacy i_am=a and i_am=b state to the same explicit A share', () => {
    const fromA = parseSettings({ i_am: 'a', my_ownership_pct: 70 })
    const fromB = parseSettings({ i_am: 'b', my_ownership_pct: 30 })
    expect(fromA).toMatchObject({ owner_a_ownership_pct: 70, my_ownership_pct: 70, i_am: 'a' })
    expect(fromB).toMatchObject({ owner_a_ownership_pct: 70, my_ownership_pct: 30, i_am: 'b' })
  })

  it('handles the 0/50/100 boundaries and defaults absent state to 50', () => {
    expect(parseSettings({ i_am: 'a', my_ownership_pct: 0 }).owner_a_ownership_pct).toBe(0)
    expect(parseSettings({ i_am: 'b', my_ownership_pct: 0 }).owner_a_ownership_pct).toBe(100)
    expect(parseSettings({ i_am: 'a', my_ownership_pct: 100 }).owner_a_ownership_pct).toBe(100)
    expect(parseSettings({ i_am: 'b', my_ownership_pct: 100 }).owner_a_ownership_pct).toBe(0)
    expect(parseSettings({ i_am: 'b', my_ownership_pct: 50 }).owner_a_ownership_pct).toBe(50)
    expect(parseSettings({}).owner_a_ownership_pct).toBe(50)
  })

  it('prefers a present explicit A share and keeps the legacy fields consistent', () => {
    expect(parseSettings({ owner_a_ownership_pct: 25, i_am: 'b', my_ownership_pct: 70 }))
      .toMatchObject({ owner_a_ownership_pct: 25, my_ownership_pct: 75, i_am: 'b' })
  })

  it('is idempotent: re-parsing an already-migrated envelope is unchanged', () => {
    const first = parseMortgageEnvelope({ ...mortgageBackup, settings: { i_am: 'b', my_ownership_pct: 30 } })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(parseMortgageEnvelope(first.value)).toEqual(first)
  })

  it('rejects malformed/non-finite/out-of-range ownership values — never clamps', () => {
    for (const settings of [
      { my_ownership_pct: Number.NaN }, { my_ownership_pct: Number.POSITIVE_INFINITY },
      { my_ownership_pct: '70' }, { my_ownership_pct: -1 }, { my_ownership_pct: 101 },
      { my_ownership_pct: null }, { my_ownership_pct: true },
      { owner_a_ownership_pct: Number.NaN }, { owner_a_ownership_pct: '70' },
      { owner_a_ownership_pct: -0.01 }, { owner_a_ownership_pct: 100.01 },
      { owner_a_ownership_pct: null },
      { i_am: 'c' }, { i_am: 1 },
    ]) {
      expect(parseMortgageEnvelope({ ...mortgageBackup, settings }).ok).toBe(false)
    }
  })

  it('salvage falls back to default settings (A share 50) instead of clamping an invalid value', () => {
    const salvaged = salvageMortgageEnvelope({ ...mortgageBackup, settings: { i_am: 'a', my_ownership_pct: 150 } })
    expect(salvaged.value.settings.owner_a_ownership_pct).toBe(50)
    expect(salvaged.rejected).toEqual([expect.objectContaining({ record: 'mortgage settings' })])
    // A valid legacy blob salvages WITH its migrated share intact.
    const legacy = salvageMortgageEnvelope({ ...mortgageBackup, settings: { i_am: 'b', my_ownership_pct: 30 } })
    expect(legacy.value.settings.owner_a_ownership_pct).toBe(70)
    expect(legacy.rejected).toEqual([])
  })
})
