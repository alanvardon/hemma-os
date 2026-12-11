/* salary-transfer-store.ts — plan 172: the payer's "I made the transfer"
   confirmation for a finished Löner month.

   Confirmation is server state, written only by SECURITY DEFINER RPCs; the
   household is resolved from the session, so nothing here names one. There is
   deliberately NO local cache: a cached "confirmed" could outlive an undo made
   elsewhere. If the read fails, the caller shows no status at all rather than
   a misleading "Väntar…".

   Errors carry the Postgres code so the UI can tell them apart:
   42501 not the payer, 40001 the figure changed since you saw it,
   22023 nothing to transfer / invalid row. */

import { supabase } from './supabase'
import { parseTransferConfirmation } from './loner'
import type { SalaryTransferConfirmation, Slot } from './loner'

export class SalaryTransferError extends Error {
  readonly code: string | null
  constructor(message: string, code: string | null) {
    super(message)
    this.name = 'SalaryTransferError'
    this.code = code
  }
}

function fail(what: string, error: { message?: string; code?: string }): never {
  throw new SalaryTransferError(error.message || `${what} failed`, typeof error.code === 'string' ? error.code : null)
}

const COLUMNS = 'submission_id, requested_at, confirmed_at, confirmed_from, confirmed_amount, confirmed_via'

/** The household's confirmation rows keyed by submission id. Malformed rows are
    dropped (they read as "no confirmation"). THROWS when the read fails, so the
    caller can hide the status instead of showing a guess. */
export async function list(): Promise<Map<string, SalaryTransferConfirmation>> {
  const { data, error } = await supabase.from('salary_transfer_confirmations').select(COLUMNS)
  if (error) fail('salary_transfer_confirmations', error)
  if (!Array.isArray(data)) throw new SalaryTransferError('Unexpected response from salary_transfer_confirmations', null)
  const result = new Map<string, SalaryTransferConfirmation>()
  for (const raw of data) {
    const parsed = parseTransferConfirmation(raw)
    if (parsed) result.set(parsed.submission_id, parsed)
  }
  return result
}

export interface ConfirmResult { status: 'confirmed' | 'already_confirmed'; confirmed_at: string }

/** Confirm the figure the user SAW (payer slot + exact amount). Throws with
    code 40001 when the month changed in the meantime. */
export async function confirm(submissionId: string, expectedFrom: Slot, expectedAmount: number): Promise<ConfirmResult> {
  const { data, error } = await supabase.rpc('confirm_salary_transfer', {
    p_submission_id: submissionId, p_expected_from: expectedFrom, p_expected_amount: expectedAmount,
  })
  if (error) fail('confirm_salary_transfer', error)
  const d = data as { status?: unknown; confirmed_at?: unknown } | null
  if (d && (d.status === 'confirmed' || d.status === 'already_confirmed') && typeof d.confirmed_at === 'string') {
    return { status: d.status, confirmed_at: d.confirmed_at }
  }
  throw new SalaryTransferError('Unexpected response from confirm_salary_transfer', null)
}

/** Clear the confirmation (payer only). 'not_confirmed' = nothing to undo. */
export async function undo(submissionId: string): Promise<'undone' | 'not_confirmed'> {
  const { data, error } = await supabase.rpc('undo_salary_transfer_confirmation', { p_submission_id: submissionId })
  if (error) fail('undo_salary_transfer_confirmation', error)
  if (data === 'undone' || data === 'not_confirmed') return data
  throw new SalaryTransferError('Unexpected response from undo_salary_transfer_confirmation', null)
}

/** Queue the payer's confirmation email again (any member). */
export async function resendEmail(submissionId: string): Promise<'queued' | 'already_queued'> {
  const { data, error } = await supabase.rpc('request_salary_transfer_email', { p_submission_id: submissionId })
  if (error) fail('request_salary_transfer_email', error)
  if (data === 'queued' || data === 'already_queued') return data
  throw new SalaryTransferError('Unexpected response from request_salary_transfer_email', null)
}
