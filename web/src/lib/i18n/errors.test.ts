import { describe, expect, it } from 'vitest'
import { persistenceErrorMessage } from '../persistence-error'
import { otpErrorMessage } from '../auth-otp'
import { identityErrorMessage, IdentityRuleError } from '../person-identity'
import { linkResultMessage } from '../bank-callback'

describe('error builders are bilingual (plan 157)', () => {
  it('persistenceErrorMessage', () => {
    const offline = new TypeError('Failed to fetch')
    expect(persistenceErrorMessage(offline)).toBe('Ingen anslutning. Ändringen sparades inte i molnet.')
    expect(persistenceErrorMessage(offline, 'sv')).toBe('Ingen anslutning. Ändringen sparades inte i molnet.')
    expect(persistenceErrorMessage(offline, 'en')).toBe('No connection. The change was not saved to the cloud.')
    expect(persistenceErrorMessage({ status: 409 }, 'en')).toMatch(/newer version/)
  })

  it('otpErrorMessage', () => {
    const e = { name: 'AuthApiError', status: 429, message: 'x' }
    expect(otpErrorMessage(e, 'sv')).toBe('För många försök. Vänta en stund och försök igen.')
    expect(otpErrorMessage(e, 'en')).toBe('Too many attempts. Wait a moment and try again.')
    expect(otpErrorMessage({ status: 400 }, 'en')).toMatch(/wrong or has expired/)
    expect(otpErrorMessage(null, 'en')).toMatch(/Could not sign in/)
  })

  it('identityErrorMessage keeps the rule and translates it', () => {
    const rule = new IdentityRuleError('E-postadressen tillhör inte hushållet.', 'unknownEmail')
    expect(identityErrorMessage(rule)).toBe('E-postadressen tillhör inte hushållet.')
    expect(identityErrorMessage(rule, 'en')).toBe('The email address does not belong to the household.')
    expect(identityErrorMessage(new IdentityRuleError('Namnet får vara högst 60 tecken.', 'invalidName'), 'en'))
      .toBe('The name can be at most 60 characters.')
    expect(identityErrorMessage(new TypeError('x'), 'en')).toMatch(/No connection/)
  })

  it('linkResultMessage pluralises in both languages', () => {
    const r = (linked: number, renewed: number, skipped: number) => ({ linked, renewed, skipped: { length: skipped } })
    expect(linkResultMessage(r(1, 1, 0), 'sv')).toBe('2 konton kopplade')
    expect(linkResultMessage(r(1, 0, 1), 'sv')).toBe('1 konto kopplat · 1 hoppades över (inte SEK)')
    expect(linkResultMessage(r(1, 1, 0), 'en')).toBe('2 accounts connected')
    expect(linkResultMessage(r(1, 0, 1), 'en')).toBe('1 account connected · 1 skipped (not SEK)')
    expect(linkResultMessage(r(0, 0, 2), 'en')).toBe('No accounts were connected · 2 skipped (not SEK)')
  })
})
