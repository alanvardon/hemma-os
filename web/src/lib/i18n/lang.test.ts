import { describe, expect, it } from 'vitest'
import { defineMessages, pick, resolveLang } from './lang'

describe('resolveLang', () => {
  it('uses a stored choice over the browser language', () => {
    expect(resolveLang('sv', ['en-GB'])).toBe('sv')
    expect(resolveLang('en', ['sv-SE'])).toBe('en')
  })

  it('ignores stored junk and falls through to the browser language', () => {
    expect(resolveLang('de', ['en-GB'])).toBe('en')
    expect(resolveLang('', ['en-GB'])).toBe('en')
    expect(resolveLang('de', [])).toBe('sv')
    expect(resolveLang('EN', [])).toBe('sv')
  })

  it('maps the first sv/en browser language', () => {
    expect(resolveLang(null, ['en-GB'])).toBe('en')
    expect(resolveLang(null, ['sv-SE', 'en'])).toBe('sv')
    expect(resolveLang(null, ['de-DE', 'en-US'])).toBe('en')
    expect(resolveLang(null, ['SV'])).toBe('sv')
  })

  it('defaults to Swedish when no browser language is sv or en', () => {
    expect(resolveLang(null, ['de-DE'])).toBe('sv')
    expect(resolveLang(null, [])).toBe('sv')
  })
})

describe('pick', () => {
  const m = defineMessages({
    sv: { title: 'Bolånekoll', parts: (n: number) => (n === 1 ? '1 lånedel' : `${n} lånedelar`) },
    en: { title: 'Mortgage tracker', parts: (n: number) => (n === 1 ? '1 loan part' : `${n} loan parts`) },
  })

  it('returns the namespace for the language, functions included', () => {
    expect(pick(m, 'sv').title).toBe('Bolånekoll')
    expect(pick(m, 'en').title).toBe('Mortgage tracker')
    expect(pick(m, 'sv').parts(3)).toBe('3 lånedelar')
    expect(pick(m, 'en').parts(1)).toBe('1 loan part')
  })
})
