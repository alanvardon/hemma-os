import { describe, it, expect } from 'vitest'
import { formatWithSpaces, parseFormatted, withDecimals } from './format'

describe('formatters', () => {
  it('formatWithSpaces groups thousands', () => expect(formatWithSpaces(5_850_000)).toBe('5 850 000'))
  it('formatWithSpaces rounds', () => expect(formatWithSpaces(1234.6)).toBe('1 235'))
  it('parseFormatted strips spaces', () => expect(parseFormatted('5 850 000')).toBe(5_850_000))
  it('parseFormatted treats comma as decimal', () => expect(parseFormatted('3,5')).toBe(3.5))
  it('parseFormatted invalid → 0', () => expect(parseFormatted('abc')).toBe(0))
})

describe('withDecimals', () => {
  it('writes a fixed number of decimals with a comma', () => {
    expect(withDecimals(3.5, 2)).toBe('3,50')
    expect(withDecimals(0, 2)).toBe('0,00')
    expect(withDecimals(10, 1)).toBe('10,0')
    expect(withDecimals(-0.25, 2)).toBe('-0,25')
  })
})
