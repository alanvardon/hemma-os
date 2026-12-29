import { describe, expect, it } from 'vitest'
import { blendFrame, canBlend, type TweenFrame } from './useTweenedSeries'

const a: TweenFrame = { yMax: 100, values: [[0, 50, 100], [10, null, 30]] }
const b: TweenFrame = { yMax: 200, values: [[100, 150, 200], [30, 40, null]] }

describe('blendFrame', () => {
  it('returns the start at 0 and the goal at 1', () => {
    expect(blendFrame(a, b, 0)).toEqual({ yMax: 100, values: [[0, 50, 100], [10, 40, null]] })
    expect(blendFrame(a, b, 1)).toEqual(b)
  })

  it('moves every drawn point and the scale the same share of the way', () => {
    const half = blendFrame(a, b, 0.5)
    expect(half.yMax).toBe(150)
    expect(half.values[0]).toEqual([50, 100, 150])
    expect(half.values[1][0]).toBe(20)
  })

  it('never invents a point that is missing at either end', () => {
    const half = blendFrame(a, b, 0.5)
    expect(half.values[1][1]).toBe(40) // missing before: shown as it will be
    expect(half.values[1][2]).toBeNull() // missing after: gone at once
  })
})

describe('canBlend', () => {
  it('needs the same series and the same number of points', () => {
    expect(canBlend(a, b)).toBe(true)
    expect(canBlend(a, { yMax: 1, values: [[1, 2, 3]] })).toBe(false)
    expect(canBlend(a, { yMax: 1, values: [[1, 2], [1, 2, 3]] })).toBe(false)
  })
})
