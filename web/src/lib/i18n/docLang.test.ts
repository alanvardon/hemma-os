// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { documentLang } from './docLang'

describe('documentLang', () => {
  afterEach(() => { document.documentElement.lang = '' })

  it('is en for en and en-* html lang, sv otherwise', () => {
    document.documentElement.lang = 'en'
    expect(documentLang()).toBe('en')
    document.documentElement.lang = 'en-GB'
    expect(documentLang()).toBe('en')
    document.documentElement.lang = 'sv'
    expect(documentLang()).toBe('sv')
    document.documentElement.lang = ''
    expect(documentLang()).toBe('sv')
  })
})
