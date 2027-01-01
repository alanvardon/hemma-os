import { describe, expect, it } from 'vitest'
import type { Payment } from './manadsavslut'
import { parseSettlementConfirmation, settlementTransfer, transferOf } from './settlement-transfer'

const payment = (over: Partial<Payment> = {}) => ({ id: 'p1', from_person: 'b', to_person: 'a', amount: 6197.48, ...over }) as Payment
const AT = '2026-12-03T09:00:00+00:00'
const made = (from: 'a' | 'b', amount: number) => ({ payment_id: 'p1', requested_at: AT, confirmed: { at: AT, from, amount } })

describe('settlementTransfer', () => {
  it('nothing to transfer when they are even, or the settlement is broken', () => {
    for (const bad of [{ amount: 0 }, { amount: -1 }, { amount: NaN }, { from_person: null }, { to_person: null }, { to_person: 'b' as const }]) {
      expect(transferOf(payment(bad))).toBeNull()
      expect(settlementTransfer(payment(bad), made('b', 6197.48))).toEqual({ kind: 'none' })
    }
    expect(transferOf(payment({ amount: 0.01 }))).toEqual({ from: 'b', amount: 0.01 })
  })
  it('never made without a confirmation of this very figure', () => {
    expect(settlementTransfer(payment(), undefined)).toEqual({ kind: 'untracked' })
    expect(settlementTransfer(payment(), { payment_id: 'p1', requested_at: AT, confirmed: null })).toEqual({ kind: 'awaiting' })
    expect(settlementTransfer(payment(), made('b', 6197.48))).toEqual({ kind: 'confirmed', at: AT })
    expect(settlementTransfer(payment(), made('b', 6197.47))).toEqual({ kind: 'stale', confirmedAmount: 6197.47 })
    expect(settlementTransfer(payment(), made('a', 6197.48))).toEqual({ kind: 'stale', confirmedAmount: 6197.48 })
  })
})

describe('parseSettlementConfirmation', () => {
  const row = { payment_id: 'p1', requested_at: AT, confirmed_at: AT, confirmed_from: 'b', confirmed_amount: 70 }
  const waiting = { payment_id: 'p1', requested_at: AT, confirmed_at: null, confirmed_from: null, confirmed_amount: null }
  it('reads one that is made, one that waits, and one nobody was asked about', () => {
    expect(parseSettlementConfirmation(row)).toEqual(made('b', 70))
    expect(parseSettlementConfirmation({ ...row, requested_at: null })).toMatchObject({ requested_at: null, confirmed: { amount: 70 } })
    expect(parseSettlementConfirmation(waiting)).toEqual({ payment_id: 'p1', requested_at: AT, confirmed: null })
  })
  it('a broken row is no answer', () => {
    for (const bad of [null, 'x', { ...row, payment_id: '' }, { ...row, requested_at: 'x' }, { ...row, confirmed_at: 'x' }, { ...row, confirmed_from: 'c' }, { ...row, confirmed_amount: '70' },
      { ...row, confirmed_amount: 0 }, { ...waiting, requested_at: null }, { ...waiting, confirmed_amount: 70 }]) expect(parseSettlementConfirmation(bad)).toBeNull()
  })
})
