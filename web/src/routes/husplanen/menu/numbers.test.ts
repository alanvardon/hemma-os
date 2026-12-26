import { describe, expect, it } from 'vitest'
import { cmText, nextRisers, numText, parseNumber, toCm } from './numbers'

describe('numbers in the menus', () => {
  it('reads what people type, and nothing else', () => {
    for (const [text, v] of [['82,5', 82.5], ['82.5', 82.5], [' 1 250 ', 1250], ['82 cm', 82], ['-3', -3], ['−3', -3], [',5', 0.5], ['7,', 7]] as const) expect(parseNumber(text)).toBe(v)
    for (const text of ['', ' ', 'abc', '12abc', '1.2.3', '1e3', '∞', '--1', ',']) expect(parseNumber(text)).toBeNaN()
  })

  it('shows centimetres with a comma and at most one decimal, never minus nought', () => {
    expect([cmText(0.825), cmText(0.8), cmText(15), cmText(-0.0001), numText(94.25)]).toEqual(['82,5', '80', '1500', '0', '94,3'])
    expect(Object.is(toCm(-0.0001), 0)).toBe(true)
  })

  it('steps the number of stairs from where it is, inside what can be chosen', () => {
    expect([nextRisers(14, 1, 11, 16), nextRisers(14, -1, 11, 16), nextRisers(16, 1, 11, 16), nextRisers(11, -1, 11, 16)]).toEqual([15, 13, 16, 11])
    // worked out for a high or a low storey: the nearest one that can be chosen
    expect([nextRisers(19, -1, 11, 16), nextRisers(9, 1, 11, 16)]).toEqual([16, 11])
  })
})
