/* settlement-transfer-store.ts — the payer's "the money is sent" for a settlement in
   Månadsavslut. As salary-transfer-store.ts: written only by functions in the database,
   and never kept on this device, where a "made" could outlive an undo made elsewhere. */
import type { Person } from './manadsavslut'
import { parseSettlementConfirmation, type SettlementConfirmation } from './settlement-transfer'
import { supabase } from './supabase'

/** `code` is the database's: 42501 not the payer, 40001 the figure has changed,
 *  P0002 no such settlement, 22023 nothing to transfer. */
export class SettlementTransferError extends Error {
  readonly code: string | null
  constructor(message: string, code: string | null = null) {
    super(message)
    this.name = 'SettlementTransferError'
    this.code = code
  }
}

/** By settlement. Throws when they can't be read: then nothing is said about any of them. */
export async function list(): Promise<Map<string, SettlementConfirmation>> {
  const { data, error } = await supabase.from('monthend_transfer_confirmations')
    .select('payment_id, requested_at, confirmed_at, confirmed_from, confirmed_amount')
  if (error) throw new SettlementTransferError(error.message, error.code)
  if (!Array.isArray(data)) throw new SettlementTransferError('Unexpected response from monthend_transfer_confirmations')
  const rows = data.map(parseSettlementConfirmation).filter((row) => row !== null)
  return new Map(rows.map((row) => [row.payment_id, row]))
}

async function call(name: string, args: Record<string, unknown>, known: readonly string[]): Promise<string> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new SettlementTransferError(error.message, error.code)
  const status: unknown = typeof data === 'string' ? data : (data as { status?: unknown } | null)?.status
  if (typeof status !== 'string' || !known.includes(status)) throw new SettlementTransferError(`Unexpected response from ${name}`)
  return status
}

/** Confirms the figure that was SEEN. */
export async function confirm(paymentId: string, from: Person, amount: number): Promise<void> {
  await call('confirm_monthend_transfer', { p_payment_id: paymentId, p_expected_from: from, p_expected_amount: amount }, ['confirmed', 'already_confirmed'])
}

export async function undo(paymentId: string): Promise<void> {
  await call('undo_monthend_transfer_confirmation', { p_payment_id: paymentId }, ['undone', 'not_confirmed'])
}

/** Emails the one who pays. */
export async function remind(paymentId: string): Promise<'queued' | 'already_queued'> {
  return await call('request_monthend_transfer_email', { p_payment_id: paymentId }, ['queued', 'already_queued']) as 'queued' | 'already_queued'
}
