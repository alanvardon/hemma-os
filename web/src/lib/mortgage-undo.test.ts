import { describe, expect, it } from 'vitest'
import type { Payment } from './mortgage'
import { cannotBeRestored, withoutId } from './mortgage-undo'

const parts = [{ id: 'p1' }]
const row = (over: Partial<Payment>): Payment => ({
  id: 'x', created_at: '2026-01-01', loan_part_id: null, date: '2026-01-01', kind: 'payment', description: '',
  amount: 1, balance_after: null, paid_by: 'joint', source: '', is_insats: false, ...over,
} as Payment)

describe('cannotBeRestored', () => {
  it.each([
    ['a down payment without an agreement', row({ kind: 'down_payment', mortgage_id: null }), true],
    ['a down payment saved before agreements existed', row({ kind: 'down_payment' }), true],
    ['a down payment with an agreement', row({ kind: 'down_payment', mortgage_id: 'm-closed' }), false],
    ['a payment on a loan part', row({ loan_part_id: 'p1' }), false],
    ['a payment on a loan part, without an agreement', row({ loan_part_id: 'p1', mortgage_id: null }), false],
    ['a payment without a loan part', row({}), false],
    ['a payment whose loan part is gone', row({ loan_part_id: 'gone' }), true],
  ])('%s', (_name, payment, expected) => {
    expect(cannotBeRestored(payment, parts)).toBe(expected)
  })
})

describe('withoutId', () => {
  it('drops only the id, and leaves the row it was given', () => {
    const before = row({ loan_part_id: 'p1' })
    const { id, ...rest } = before
    expect(withoutId(before)).toStrictEqual(rest)
    expect(before.id).toBe(id)
  })
})
