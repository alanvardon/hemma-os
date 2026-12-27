// What Bolånekoll can put back after a delete. Pure.
import type { LoanPart, Payment } from './mortgage'

/**
 * A deleted row as a new one. A deleted id is refused for good, so it must not
 * be sent again. created_at is kept.
 */
export function withoutId<T extends { id: string }>(row: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = row
  return rest
}

/**
 * Whether the database would refuse this payment as a new row: an old down
 * payment without an agreement, or a payment whose loan part no longer exists.
 * Deleting it can't be undone, so the page asks first.
 */
export function cannotBeRestored(
  payment: Pick<Payment, 'kind' | 'mortgage_id' | 'loan_part_id'>,
  parts: Pick<LoanPart, 'id'>[],
): boolean {
  if (payment.kind === 'down_payment') return !payment.mortgage_id
  return payment.loan_part_id != null && !parts.some((part) => part.id === payment.loan_part_id)
}
