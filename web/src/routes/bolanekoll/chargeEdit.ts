import { chargeMonth, parseAmount, type ExpectedCharge, type Payment } from '../../lib/mortgage'
import type { PendingEntry } from './useMortgageFigures'

// Changing a proposed charge before it is approved. The bank takes one charge:
// interest plus amortisation, on one date. So a change to one row is kept for
// the charge, and its other rows, the payment (the sum) and the balance follow.

export interface ChargeDraft { date: string; interest: number; amortization: number }
/** By chargeKey. Kept while the page is open: nothing is saved before it is approved. */
export type ChargeDrafts = Record<string, ChargeDraft>
export type ChargeEditError = 'date' | PendingEntry['kind']

const r2 = (n: number) => Math.round(n * 100) / 100

export const chargeKey = (charge: ExpectedCharge) => charge.loan_part_id + ':' + chargeMonth(charge.next_date, charge.billing)

function changed(charge: ExpectedCharge, draft: ChargeDraft): ExpectedCharge {
  const gross = r2(draft.interest + draft.amortization)
  return {
    ...charge, next_date: draft.date, interest: draft.interest, amortization: draft.amortization, gross,
    betalning: charge.betalning == null ? null : gross,
  }
}

/** The proposals with the owner's changes in them: what is shown is what is approved. */
export function withDrafts(charges: ExpectedCharge[], entries: PendingEntry[], drafts: ChargeDrafts) {
  const draftFor = (charge: ExpectedCharge) => drafts[chargeKey(charge)]
  return {
    pendingCharges: charges.map(c => { const draft = draftFor(c); return draft ? changed(c, draft) : c }),
    pendingEntries: entries.map((e): PendingEntry => {
      const draft = draftFor(e.charge)
      if (!draft) return e
      const charge = changed(e.charge, draft)
      const amount = e.kind === 'interest' ? charge.interest : e.kind === 'payment' ? charge.gross : charge.amortization
      return { ...e, charge, amount, edited: amount !== e.amount || charge.next_date !== e.charge.next_date }
    }),
  }
}

/** The dates that count as this charge: at a month-end bank, up to the 4th of the month after. */
export function chargeDates(charge: ExpectedCharge): { first: string; last: string } {
  const month = chargeMonth(charge.next_date, charge.billing)
  const [y, m] = month.split('-').map(Number)
  const iso = (d: number, offset = 0) => new Date(Date.UTC(y, m - 1 + offset, d)).toISOString().slice(0, 10)
  return charge.billing === 'month-end' ? { first: iso(5), last: iso(4, 1) } : { first: iso(1), last: iso(0, 1) }
}

/** The interest in the charge: the row's own, or what has already been approved for it. */
export function interestOf(charge: ExpectedCharge, entries: PendingEntry[], payments: Payment[]): number {
  if (entries.some(e => e.kind === 'interest')) return charge.interest
  const booked = payments.filter(p => p.loan_part_id === charge.loan_part_id && p.kind === 'interest'
    && chargeMonth(p.date, charge.billing) === chargeMonth(charge.next_date, charge.billing))
  return booked.length ? r2(booked.reduce((s, p) => s + Math.abs(Number(p.amount) || 0), 0)) : charge.interest
}

/** One row's form as a change to its charge, or what is wrong with it.
 *  `interest` is the charge's, from interestOf. */
export function readEdit(entry: PendingEntry, interest: number, form: { date: string; amount: string }): { draft: ChargeDraft } | { error: ChargeEditError } {
  const { charge, kind } = entry
  // In another month the row would not count as this charge, which would then be
  // proposed again.
  const { first, last } = chargeDates(charge)
  if (!form.date || form.date < first || form.date > last) return { error: 'date' }
  const amount = r2(parseAmount(form.amount))
  if (!(amount > 0)) return { error: kind }
  if (kind === 'interest') return { draft: { date: form.date, interest: amount, amortization: charge.amortization } }
  const amortization = kind === 'payment' ? r2(amount - interest) : amount
  if (amortization < 0 || amortization > charge.balance) return { error: kind }
  return { draft: { date: form.date, interest, amortization } }
}
