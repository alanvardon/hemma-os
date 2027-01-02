import { chargeMonth, parseAmount, type ExpectedCharge, type Payment } from '../../lib/mortgage'
import type { MortgageFigures } from './useMortgageFigures'

// Changing a proposed charge before it is approved. The bank takes one charge:
// interest plus amortisation. So those two are changed, and the payment row,
// which is their sum, and the balance after it follow.

export type ChargeEntry = MortgageFigures['pendingEntries'][number]
export interface ChargeDraft { date: string; interest: string; amortization: string }
export type ChargeEditError = 'date' | 'interest' | 'amortization'

const r2 = (n: number) => Math.round(n * 100) / 100
const asText = (n: number) => String(n).replace('.', ',')

/** What the form starts with: the proposal, or the interest already in the ledger for that month. */
export function draftOf(charge: ExpectedCharge, entries: ChargeEntry[], payments: Payment[]): ChargeDraft {
  const month = chargeMonth(charge.next_date, charge.billing)
  const booked = entries.some(e => e.kind === 'interest') ? [] : payments.filter(p =>
    p.loan_part_id === charge.loan_part_id && p.kind === 'interest' && chargeMonth(p.date, charge.billing) === month)
  const interest = booked.length ? r2(booked.reduce((s, p) => s + Math.abs(Number(p.amount) || 0), 0)) : charge.interest
  return { date: charge.next_date, interest: asText(interest), amortization: asText(charge.amortization) }
}

/** The dates that count as this charge: at a month-end bank, up to the 4th of the month after. */
export function chargeDates(charge: ExpectedCharge): { first: string; last: string } {
  const month = chargeMonth(charge.next_date, charge.billing)
  const [y, m] = month.split('-').map(Number)
  const iso = (d: number, offset = 0) => new Date(Date.UTC(y, m - 1 + offset, d)).toISOString().slice(0, 10)
  return charge.billing === 'month-end' ? { first: iso(5), last: iso(4, 1) } : { first: iso(1), last: iso(0, 1) }
}

/** The same rows with the draft's figures, ready to approve, or the field that is wrong. */
export function editedEntries(entries: ChargeEntry[], draft: ChargeDraft): { entries: ChargeEntry[] } | { error: ChargeEditError } {
  const charge = entries[0].charge
  // In another month the row would not count as this charge, which would then be
  // proposed again.
  const { first, last } = chargeDates(charge)
  if (!draft.date || draft.date < first || draft.date > last) return { error: 'date' }
  const interest = r2(parseAmount(draft.interest))
  if (!(interest > 0)) return { error: 'interest' }
  const amortization = r2(parseAmount(draft.amortization.trim() || '0'))
  // A separate amortisation row of 0 kr can't be saved; in a payment it can be 0.
  const ownRow = entries.some(e => e.kind === 'amortization')
  if (!(amortization >= 0) || amortization > charge.balance || (ownRow && amortization === 0)) return { error: 'amortization' }
  const gross = r2(interest + amortization)
  const edited: ExpectedCharge = {
    ...charge, next_date: draft.date, interest, amortization, gross, betalning: charge.betalning == null ? null : gross,
  }
  const amounts = { interest, payment: gross, amortization }
  return { entries: entries.map(e => ({ ...e, charge: edited, amount: amounts[e.kind] })) }
}
