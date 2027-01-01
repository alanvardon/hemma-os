// settlement-transfer.ts — whether the transfer of a settlement in Månadsavslut is made.
// Pure. It is only shown: no sum depends on it. The database decides the same, and
// enforces it (supabase/migrations/20270101100000_monthend_transfer_confirmation.sql).
import type { Payment, Person } from './manadsavslut'

export interface SettlementConfirmation {
  payment_id: string
  /** When the one who pays was asked. Null for one from before they were. */
  requested_at: string | null
  /** What was confirmed: a later change of the settlement is not covered by it. */
  confirmed: { at: string; from: Person; amount: number } | null
}

export type SettlementTransfer =
  | { kind: 'none' }
  /** Nobody has been asked, or said anything. */
  | { kind: 'untracked' }
  | { kind: 'awaiting' }
  | { kind: 'confirmed'; at: string }
  | { kind: 'stale'; confirmedAmount: number }

const isPerson = (value: unknown): value is Person => value === 'a' || value === 'b'

/** Who pays, and how much. Null when nothing is to be transferred. */
export function transferOf({ from_person: from, to_person: to, amount }: Payment): { from: Person; amount: number } | null {
  return isPerson(from) && isPerson(to) && from !== to && Number.isFinite(amount) && amount > 0 ? { from, amount } : null
}

export function settlementTransfer(payment: Payment, confirmation: SettlementConfirmation | undefined): SettlementTransfer {
  const transfer = transferOf(payment)
  if (!transfer) return { kind: 'none' }
  if (!confirmation) return { kind: 'untracked' }
  const { confirmed } = confirmation
  if (!confirmed) return { kind: 'awaiting' }
  // Both are the same stored number, with nothing calculated in between: any difference is a change.
  return confirmed.from === transfer.from && confirmed.amount === transfer.amount
    ? { kind: 'confirmed', at: confirmed.at } : { kind: 'stale', confirmedAmount: confirmed.amount }
}

const isTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))

/** One row as the database sends it. Null when it can't be read: never a guessed "made". */
export function parseSettlementConfirmation(raw: unknown): SettlementConfirmation | null {
  if (!raw || typeof raw !== 'object') return null
  const { payment_id, requested_at: asked, confirmed_at: at, confirmed_from: from, confirmed_amount: amount } = raw as Record<string, unknown>
  if (typeof payment_id !== 'string' || !payment_id) return null
  const requested_at = asked == null ? null : isTime(asked) ? asked : undefined
  if (requested_at === undefined) return null
  if (at == null) return requested_at === null || from != null || amount != null ? null : { payment_id, requested_at, confirmed: null }
  if (!isTime(at) || !isPerson(from) || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null
  return { payment_id, requested_at, confirmed: { at, from, amount } }
}
