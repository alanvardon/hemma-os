// second-factor-error.ts — what went wrong with an authenticator code, in words
// (plan 170). Kept free of React and Supabase, like auth-otp.ts, so the mapping
// is testable in node.
import type { Lang } from './i18n/lang'
import { errorsFor } from './i18n/errors'

export type SecondFactorProblem = 'wrongCode' | 'rateLimit' | 'network' | 'signedOut' | 'notEnabled' | 'unknown'

/** Sorts an auth error by its code. auth-js returns a request without an answer
    as AuthRetryableFetchError, with status 0 or a 5xx gateway status. */
export function secondFactorProblem(error: unknown): SecondFactorProblem {
  if (typeof error !== 'object' || error === null) return 'unknown'
  const { name, status, code } = error as { name?: unknown; status?: unknown; code?: unknown }
  if (name === 'AuthRetryableFetchError' || error instanceof TypeError) return 'network'
  if (status === 0 || (typeof status === 'number' && status >= 500)) return 'network'
  if (status === 429) return 'rateLimit'
  if (name === 'AuthSessionMissingError' || status === 401) return 'signedOut'
  switch (code) {
    case 'mfa_verification_failed':
    case 'mfa_challenge_expired': return 'wrongCode'
    case 'mfa_totp_enroll_not_enabled':
    case 'mfa_totp_verify_not_enabled': return 'notEnabled'
    case 'session_not_found':
    case 'session_expired': return 'signedOut'
    default: return 'unknown'
  }
}

/** User copy for a failed setup or code. Never echoes the backend message:
    AuthApiError text is English and unstable. */
export function secondFactorErrorMessage(error: unknown, lang: Lang = 'sv'): string {
  return errorsFor(lang).secondFactor[secondFactorProblem(error)]
}
