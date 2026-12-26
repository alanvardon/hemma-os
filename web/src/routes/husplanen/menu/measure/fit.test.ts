import { describe, expect, it } from 'vitest'
import { arrowKey } from '../arrowKeys'
import { chipWidth, fitLabel, fitScale, spread, textWidth, wallRuns } from './fit'

describe('drawings that fit', () => {
  it('scales to the tighter side of the box, up to a largest size', () => {
    expect(fitScale(4, 2, 200, 200, 99)).toBe(50)
    expect(fitScale(1, 10, 200, 200, 99)).toBe(20)
    expect(fitScale(1, 1, 200, 200, 52)).toBe(52)
    expect(fitScale(0, 0, 200, 200, 52)).toBe(52)
  })

  it('cuts a name to the room it has, never through a character', () => {
    expect(fitLabel('Badrum', 80, 11)).toBe('Badrum')
    const long = fitLabel('Gästrummet mot trädgården', 60, 11)
    expect(long).toMatch(/^Gäst.*…$/)
    expect(textWidth(long, 11)).toBeLessThanOrEqual(60)
    expect(fitLabel('Stora rummet', 42, 11)).toBe('Stora…') // no space left hanging
    expect(fitLabel('🛁🛁🛁🛁', 50, 11)).toBe('🛁🛁…')
    expect(fitLabel('👨‍👩‍👧 rum', 34, 11)).not.toMatch(/\u200d…$/)
    expect(fitLabel('Badrum', 8, 11)).toBe('')
  })

  it('a pill is at least round', () => {
    expect(chipWidth('3', 20)).toBe(20)
    expect(chipWidth('235 cm')).toBeGreaterThan(40)
  })

  it('moves marks apart only when they would touch, and keeps them inside', () => {
    expect(spread([{ at: 50, w: 20 }, { at: 100, w: 20 }], 0, 200)).toEqual([50, 100])
    expect(spread([{ at: 50, w: 20 }, { at: 55, w: 20 }], 0, 200)).toEqual([50, 73])
    expect(spread([{ at: 190, w: 20 }, { at: 199, w: 20 }], 0, 200)).toEqual([167, 190])
    expect(spread([{ at: 0, w: 20 }], 0, 200)).toEqual([10])
    expect(spread([], 0, 200)).toEqual([])
    // the order they stand in decides, not the order they are given in
    expect(spread([{ at: 60, w: 20 }, { at: 55, w: 20 }], 0, 200)).toEqual([78, 55])
    // no room: apart all the same, from the start
    expect(spread([{ at: 5, w: 20 }, { at: 5, w: 20 }, { at: 5, w: 20 }], 0, 30)).toEqual([10, 33, 56])
  })

  it('leaves out the openings of a wall, also when they overlap or reach past its end', () => {
    expect(wallRuns(0, 10, [])).toEqual([[0, 10]])
    expect(wallRuns(0, 10, [[6, 7], [2, 3]])).toEqual([[0, 2], [3, 6], [7, 10]])
    expect(wallRuns(0, 10, [[-1, 1], [2, 5], [4, 6], [9, 12]])).toEqual([[1, 2], [6, 9]])
    expect(wallRuns(0, 10, [[-1, 12]])).toEqual([])
  })

  it('the arrow keys go round a row', () => {
    expect([arrowKey('ArrowRight', 2, 3), arrowKey('ArrowLeft', 0, 3), arrowKey('Home', 2, 3), arrowKey('End', 0, 3), arrowKey('a', 0, 3), arrowKey('Home', 0, 0)]).toEqual([0, 2, 0, 2, null, null])
  })
})
