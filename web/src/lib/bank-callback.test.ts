import { describe, expect, it } from 'vitest'
import { linkResultMessage, parseBankCallback, stripBankCallbackParams } from './bank-callback'

describe('parseBankCallback', () => {
  it('reads code and state', () => {
    expect(parseBankCallback('?code=abc&state=' + 'f'.repeat(64))).toEqual({ kind: 'complete', code: 'abc', state: 'f'.repeat(64) })
  })
  it('treats error + state as a cancelled link', () => {
    expect(parseBankCallback('?error=access_denied&error_description=User+cancelled&state=abc')).toEqual({ kind: 'cancelled' })
  })
  it('ignores empty, unrelated and incomplete query strings', () => {
    expect(parseBankCallback('')).toEqual({ kind: 'none' })
    expect(parseBankCallback('?utm=1')).toEqual({ kind: 'none' })
    expect(parseBankCallback('?code=abc')).toEqual({ kind: 'none' })
    expect(parseBankCallback('?state=abc')).toEqual({ kind: 'none' })
  })
})

describe('stripBankCallbackParams', () => {
  it('removes the callback params and keeps the hash and other params', () => {
    expect(stripBankCallbackParams('https://app.example/?code=a&state=b&keep=1#/manadsavslut')).toBe('/?keep=1#/manadsavslut')
    expect(stripBankCallbackParams('https://app.example/?error=x&error_description=y&state=b')).toBe('/')
  })
})

describe('linkResultMessage', () => {
  it('counts linked + renewed and mentions skipped accounts', () => {
    expect(linkResultMessage({ linked: 1, renewed: 1, skipped: [] })).toBe('2 konton kopplade')
    expect(linkResultMessage({ linked: 1, renewed: 0, skipped: { length: 1 } })).toBe('1 konto kopplat · 1 hoppades över (inte SEK)')
    expect(linkResultMessage({ linked: 0, renewed: 0, skipped: { length: 2 } })).toBe('Inga konton kopplades · 2 hoppades över (inte SEK)')
  })
})
