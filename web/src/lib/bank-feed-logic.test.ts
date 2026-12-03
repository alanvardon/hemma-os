// Tests plan 169's shared bank-feed mapping by importing the Deno edge
// function module directly by relative path (it has no imports, so it loads
// under Vitest too — same pattern as salary-reminder-logic.test.ts).
// All fixtures are fictional.
import { describe, expect, it } from 'vitest'
import {
  chargeOf,
  dateOf,
  descriptionOf,
  extIdOf,
  mapTransaction,
  nextDateFrom,
  parseEbAmount,
  type EbTransaction,
} from '../../../supabase/functions/_shared/bank-feed-logic.ts'

/** A booked SEK card purchase; tests override only what they exercise. */
function tx(over: Partial<EbTransaction> = {}): EbTransaction {
  return {
    entry_reference: 'ref-001',
    transaction_amount: { amount: '249.00', currency: 'SEK' },
    credit_debit_indicator: 'DBIT',
    status: 'BOOK',
    booking_date: '2026-11-28',
    transaction_date: '2026-11-27',
    value_date: '2026-11-28',
    creditor: { name: 'Exempelbutiken AB' },
    debtor: { name: 'Testperson Ett' },
    remittance_information: ['Kortköp 1234'],
    ...over,
  }
}

describe('parseEbAmount', () => {
  it('parses plain dot-decimal strings exactly', () => {
    expect(parseEbAmount('249.00')).toBe(249)
    expect(parseEbAmount('249')).toBe(249)
    expect(parseEbAmount('120.50')).toBe(120.5)
    expect(parseEbAmount('-12.5')).toBe(-12.5)
    // Integer-cents arithmetic: 118340 / 100 is the same double as the literal.
    expect(parseEbAmount('1183.40')).toBe(1183.4)
    expect(parseEbAmount('0.07')).toBe(0.07)
    expect(parseEbAmount('  42.10 ')).toBe(42.1)
  })

  it('returns 0 (not -0) for zero amounts', () => {
    expect(Object.is(parseEbAmount('-0.00'), 0)).toBe(true)
    expect(parseEbAmount('0.00')).toBe(0)
  })

  it('rejects malformed or localised strings without fixing them', () => {
    for (const bad of ['12,3,4', '1 234,56', '12,50', '', '   ', 'abc', '1e3', '+5', '.5', '5.', '--1', '0x10', 'Infinity', 'NaN']) {
      expect(parseEbAmount(bad), bad).toBeNull()
    }
  })

  it('rejects more than 2 decimals (column is numeric(12,2))', () => {
    // "1.234" is NOT "1 234 kronor" — it has 3 decimals, so it is malformed.
    expect(parseEbAmount('1.234')).toBeNull()
    expect(parseEbAmount('1.230')).toBeNull()
  })

  it('rejects non-strings', () => {
    expect(parseEbAmount(null)).toBeNull()
    expect(parseEbAmount(undefined)).toBeNull()
    expect(parseEbAmount(249)).toBeNull()
    expect(parseEbAmount({ amount: '1' })).toBeNull()
  })

  it('enforces the numeric(12,2) range: |value| < 10^10', () => {
    expect(parseEbAmount('9999999999.99')).toBe(9999999999.99)
    expect(parseEbAmount('-9999999999.99')).toBe(-9999999999.99)
    expect(parseEbAmount('10000000000')).toBeNull()
    expect(parseEbAmount('10000000000.00')).toBeNull()
  })
})

describe('chargeOf', () => {
  it('DBIT is a positive charge (spend)', () => {
    expect(chargeOf(tx())).toBe(249)
    expect(chargeOf(tx({ transaction_amount: { amount: '1183.40', currency: 'SEK' } }))).toBe(1183.4)
  })

  it('CRDT is a negative charge (refund)', () => {
    expect(chargeOf(tx({ credit_debit_indicator: 'CRDT', transaction_amount: { amount: '120.50', currency: 'SEK' } }))).toBe(-120.5)
  })

  it('a signed amount string still follows the indicator', () => {
    expect(chargeOf(tx({ transaction_amount: { amount: '-249.00', currency: 'SEK' } }))).toBe(249)
    expect(chargeOf(tx({ credit_debit_indicator: 'CRDT', transaction_amount: { amount: '-120.50', currency: 'SEK' } }))).toBe(-120.5)
  })

  it('missing or unknown indicator → null (sign never inferred from the amount)', () => {
    expect(chargeOf(tx({ credit_debit_indicator: undefined }))).toBeNull()
    expect(chargeOf(tx({ credit_debit_indicator: 'dbit' }))).toBeNull()
    expect(chargeOf(tx({ credit_debit_indicator: 'X' }))).toBeNull()
  })

  it('zero, malformed or missing amount → null', () => {
    expect(chargeOf(tx({ transaction_amount: { amount: '0.00', currency: 'SEK' } }))).toBeNull()
    expect(chargeOf(tx({ transaction_amount: { amount: '12,3,4', currency: 'SEK' } }))).toBeNull()
    expect(chargeOf(tx({ transaction_amount: undefined }))).toBeNull()
  })
})

describe('dateOf (D3: purchase date wins)', () => {
  it('golden: transaction 30 Nov, booked 2 Dec → 2026-11-30', () => {
    expect(dateOf(tx({ transaction_date: '2026-11-30', booking_date: '2026-12-02' }))).toBe('2026-11-30')
  })

  it('falls back to booking_date when transaction_date is missing', () => {
    expect(dateOf(tx({ transaction_date: undefined, booking_date: '2026-12-02' }))).toBe('2026-12-02')
    expect(dateOf(tx({ transaction_date: null, booking_date: '2026-12-02' }))).toBe('2026-12-02')
  })

  it('never uses value_date', () => {
    expect(dateOf(tx({ transaction_date: undefined, booking_date: undefined, value_date: '2026-12-02' }))).toBeNull()
  })

  it('rejects impossible calendar dates', () => {
    expect(dateOf(tx({ transaction_date: '2026-02-30', booking_date: undefined }))).toBeNull()
    expect(dateOf(tx({ transaction_date: '2026-02-29', booking_date: undefined }))).toBeNull() // 2026 is not a leap year
    expect(dateOf(tx({ transaction_date: '2028-02-29', booking_date: undefined }))).toBe('2028-02-29')
    expect(dateOf(tx({ transaction_date: '2026-13-01', booking_date: undefined }))).toBeNull()
    expect(dateOf(tx({ transaction_date: '2026-11-30T10:00:00Z', booking_date: undefined }))).toBeNull()
  })

  it('an invalid transaction_date does not fall back to booking_date', () => {
    // A present-but-garbage purchase date means the row is suspect: reject
    // rather than silently pick another date.
    expect(dateOf(tx({ transaction_date: '2026-02-30', booking_date: '2026-03-02' }))).toBeNull()
  })
})

describe('descriptionOf', () => {
  it('DBIT uses the creditor (who we paid)', () => {
    expect(descriptionOf(tx())).toBe('Exempelbutiken AB')
  })

  it('CRDT uses the debtor (who paid us)', () => {
    expect(descriptionOf(tx({ credit_debit_indicator: 'CRDT', debtor: { name: 'Exempelbutiken Retur' } }))).toBe('Exempelbutiken Retur')
  })

  it('falls back to remittance_information strings joined with a space', () => {
    expect(descriptionOf(tx({ creditor: undefined, remittance_information: ['Kortköp', 'ICA  Testby', 7 as unknown as string] }))).toBe('Kortköp ICA Testby')
    expect(descriptionOf(tx({ creditor: { name: '   ' }, remittance_information: ['Swish 0701234567'] }))).toBe('Swish 0701234567')
  })

  it('falls back to a placeholder when nothing is usable', () => {
    expect(descriptionOf(tx({ creditor: null, remittance_information: [] }))).toBe('(ingen beskrivning)')
    expect(descriptionOf(tx({ creditor: undefined, remittance_information: undefined }))).toBe('(ingen beskrivning)')
  })

  it('collapses whitespace, trims and caps at 500 characters', () => {
    expect(descriptionOf(tx({ creditor: { name: '  Exempel \n\t Butiken  ' } }))).toBe('Exempel Butiken')
    const long = descriptionOf(tx({ creditor: { name: 'x'.repeat(800) } }))
    expect(long).toHaveLength(500)
  })
})

describe('extIdOf', () => {
  it('uses a trimmed entry_reference when present', async () => {
    expect(await extIdOf(tx({ entry_reference: '  ref-001 ' }))).toBe('ref-001')
  })

  it('falls back to a stable sha256 hash with prefix h:', async () => {
    const a = await extIdOf(tx({ entry_reference: undefined }))
    const b = await extIdOf(tx({ entry_reference: '   ' }))
    expect(a).toMatch(/^h:[0-9a-f]{64}$/)
    expect(b).toBe(a)
    // Same transaction re-fetched with cosmetic differences → same id.
    expect(await extIdOf(tx({ entry_reference: null, transaction_amount: { amount: '249', currency: 'SEK' }, creditor: { name: ' Exempelbutiken  AB ' } }))).toBe(a)
  })

  it('a different amount, date or indicator gives a different hash', async () => {
    const base = await extIdOf(tx({ entry_reference: undefined }))
    expect(await extIdOf(tx({ entry_reference: undefined, transaction_amount: { amount: '249.01', currency: 'SEK' } }))).not.toBe(base)
    expect(await extIdOf(tx({ entry_reference: undefined, transaction_date: '2026-11-26' }))).not.toBe(base)
    expect(await extIdOf(tx({ entry_reference: undefined, credit_debit_indicator: 'CRDT', debtor: { name: 'Exempelbutiken AB' } }))).not.toBe(base)
  })
})

describe('mapTransaction', () => {
  it('maps a booked SEK purchase', async () => {
    expect(await mapTransaction(tx(), 'SEK')).toEqual({
      ext_id: 'ref-001',
      date_purchased: '2026-11-27',
      description: 'Exempelbutiken AB',
      charge: 249,
    })
  })

  it('maps a refund with a negative charge', async () => {
    const draft = await mapTransaction(tx({ credit_debit_indicator: 'CRDT', transaction_amount: { amount: '120.50', currency: 'SEK' }, debtor: { name: 'Exempelbutiken AB' } }), 'SEK')
    expect(draft?.charge).toBe(-120.5)
    expect(draft?.description).toBe('Exempelbutiken AB')
  })

  it('D4: pending, unknown or missing status → null', async () => {
    expect(await mapTransaction(tx({ status: 'PDNG' }), 'SEK')).toBeNull()
    expect(await mapTransaction(tx({ status: 'INFO' }), 'SEK')).toBeNull()
    expect(await mapTransaction(tx({ status: undefined }), 'SEK')).toBeNull()
  })

  it('D5: a NOK transaction on a SEK account → null', async () => {
    expect(await mapTransaction(tx({ transaction_amount: { amount: '249.00', currency: 'NOK' } }), 'SEK')).toBeNull()
    expect(await mapTransaction(tx({ transaction_amount: { amount: '249.00', currency: undefined as unknown as string } }), 'SEK')).toBeNull()
  })

  it('zero, malformed amount or bad date → null', async () => {
    expect(await mapTransaction(tx({ transaction_amount: { amount: '0.00', currency: 'SEK' } }), 'SEK')).toBeNull()
    expect(await mapTransaction(tx({ transaction_amount: { amount: '12,3,4', currency: 'SEK' } }), 'SEK')).toBeNull()
    expect(await mapTransaction(tx({ transaction_date: '2026-02-30' }), 'SEK')).toBeNull()
  })

  it('uses the hash id when entry_reference is missing', async () => {
    const draft = await mapTransaction(tx({ entry_reference: undefined }), 'SEK')
    expect(draft?.ext_id).toMatch(/^h:[0-9a-f]{64}$/)
  })

  it('tolerates non-object input', async () => {
    expect(await mapTransaction(null as unknown as EbTransaction, 'SEK')).toBeNull()
  })
})

describe('nextDateFrom', () => {
  it('first sync: today − 90 days', () => {
    // 3 Dec → 30 Nov (−3) → 31 Oct (−33) → 30 Sep (−64) → 4 Sep (−90).
    expect(nextDateFrom(null, '2026-12-03')).toBe('2026-09-04')
  })

  it('later syncs: synced_through − 10 days overlap', () => {
    expect(nextDateFrom('2026-12-01', '2026-12-03')).toBe('2026-11-21')
  })

  it('never earlier than today − 90 days', () => {
    // 1 Jan − 10 = 22 Dec 2025, before the 4 Sep 2026 floor.
    expect(nextDateFrom('2026-01-01', '2026-12-03')).toBe('2026-09-04')
  })

  it('never after today', () => {
    expect(nextDateFrom('2026-12-20', '2026-12-03')).toBe('2026-12-03')
  })

  it('crosses month and year boundaries', () => {
    // 5 Jan − 10 = 26 Dec 2025; floor 6 Jan − 90 = 8 Oct 2025.
    expect(nextDateFrom('2026-01-05', '2026-01-06')).toBe('2025-12-26')
    expect(nextDateFrom(null, '2026-01-06')).toBe('2025-10-08')
  })

  it('handles leap days', () => {
    // 2028 is a leap year: 5 Mar → 29 Feb (−5) → 24 Feb (−10).
    expect(nextDateFrom('2028-03-05', '2028-03-10')).toBe('2028-02-24')
    expect(nextDateFrom('2028-03-10', '2028-03-10')).toBe('2028-02-29')
    // 2027 is not: 5 Mar → 28 Feb (−5) → 23 Feb (−10).
    expect(nextDateFrom('2027-03-05', '2027-03-10')).toBe('2027-02-23')
  })

  it('an invalid synced_through is treated as a first sync', () => {
    expect(nextDateFrom('2026-02-30', '2026-12-03')).toBe('2026-09-04')
  })

  it('throws on an invalid today (caller bug)', () => {
    expect(() => nextDateFrom(null, '2026-12-32')).toThrow()
  })
})
