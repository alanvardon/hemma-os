import { describe, expect, it } from 'vitest'
import { secondFactorErrorMessage, secondFactorProblem } from './second-factor-error'

const api = (status: number, code: string) => ({ name: 'AuthApiError', status, code, message: 'private backend detail' })

describe('secondFactorErrorMessage', () => {
  it.each([
    ['a wrong code', api(422, 'mfa_verification_failed'), 'Koden stämmer inte. Vänta på nästa kod i appen och försök igen.', 'That code is wrong. Wait for the next code in the app and try again.'],
    ['a code that took too long', api(422, 'mfa_challenge_expired'), 'Koden stämmer inte. Vänta på nästa kod i appen och försök igen.', 'That code is wrong. Wait for the next code in the app and try again.'],
    ['too many attempts', api(429, 'over_request_rate_limit'), 'För många försök. Vänta en stund och försök igen.', 'Too many attempts. Wait a moment and try again.'],
    ['no answer', { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }, 'Ingen kontakt med servern. Kontrollera anslutningen och försök igen.', 'Couldn’t reach the server. Check your connection and try again.'],
    ['a gateway error', { name: 'AuthRetryableFetchError', status: 503, message: '' }, 'Ingen kontakt med servern. Kontrollera anslutningen och försök igen.', 'Couldn’t reach the server. Check your connection and try again.'],
    ['a thrown fetch failure', new TypeError('Failed to fetch'), 'Ingen kontakt med servern. Kontrollera anslutningen och försök igen.', 'Couldn’t reach the server. Check your connection and try again.'],
    ['setup not turned on for the project', api(422, 'mfa_totp_enroll_not_enabled'), 'Det går inte att använda en autentiseringsapp med Hemma OS ännu.', 'You can’t use an authenticator app with Hemma OS yet.'],
    ['codes not turned on for the project', api(422, 'mfa_totp_verify_not_enabled'), 'Det går inte att använda en autentiseringsapp med Hemma OS ännu.', 'You can’t use an authenticator app with Hemma OS yet.'],
    ['a session that has ended', { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' }, 'Din session har gått ut. Logga in igen.', 'Your session has expired. Sign in again.'],
    ['a session the server has ended', api(403, 'session_not_found'), 'Din session har gått ut. Logga in igen.', 'Your session has expired. Sign in again.'],
    ['anything else', api(400, 'something_new'), 'Något gick fel. Försök igen.', 'Something went wrong. Try again.'],
    ['nothing at all', undefined, 'Något gick fel. Försök igen.', 'Something went wrong. Try again.'],
  ])('%s has its own words in both languages', (_what, error, sv, en) => {
    expect(secondFactorErrorMessage(error)).toBe(sv)
    expect(secondFactorErrorMessage(error, 'en')).toBe(en)
  })

  it('never shows the text from the server', () => {
    for (const status of [0, 400, 403, 422, 429, 500]) {
      expect(secondFactorErrorMessage(api(status, 'something_new'))).not.toContain('private')
    }
  })

  it('does not call an unknown error a wrong code', () => {
    expect(secondFactorProblem(api(422, 'something_new'))).toBe('unknown')
  })
})
