import { BankFeedClientError } from '../../lib/bank-feed-store'
import type { ManadsavslutMessages } from './messages'

/** User-facing message for a failed bank-feed call, in the current language.
    The Edge Function returns codes only; the words live in the messages. */
export function bankErrorMessage(err: unknown, t: ManadsavslutMessages): string {
  const code = err instanceof BankFeedClientError ? err.code : 'unknown'
  switch (code) {
    case 'bank_unavailable': return t.bankErr.bank_unavailable
    case 'unauthorized': return t.bankErr.unauthorized
    case 'network': return t.bankErr.network
    case 'invalid_state': return t.bankErr.invalid_state
    case 'rate_limited': return t.bankErr.rate_limited
    case 'mfa_required': return t.bankErr.mfa_required
    default: return t.bankErr.unknown
  }
}

/** Warning copy for an account inside the 14-day window or past expiry. */
export function consentWarning(daysLeft: number | null, expired: boolean, t: ManadsavslutMessages): string {
  if (expired) return t.bankErr.consentExpired
  return t.bankErr.expiresIn(daysLeft)
}
