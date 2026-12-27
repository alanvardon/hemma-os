import { describe, expect, it } from 'vitest'
import { placeBar } from './placeBar'

const bar = { w: 400, h: 50 }
const view = { w: 1440, h: 900 }

describe('where the item bar stands', () => {
  it('above the item, centred on it', () => {
    expect(placeBar({ x0: 600, x1: 800, y0: 400, y1: 500 }, bar, view)).toEqual({ x: 500, y: 334 })
  })
  it('below the item when the corner bars are in the way', () => {
    expect(placeBar({ x0: 600, x1: 800, y0: 100, y1: 300 }, bar, view)).toEqual({ x: 500, y: 316 })
  })
  it('inside the window, clear of the dock and of a drawer', () => {
    expect(placeBar({ x0: -300, x1: -100, y0: 400, y1: 500 }, bar, view).x).toBe(18)
    expect(placeBar({ x0: 1400, x1: 1500, y0: 400, y1: 500 }, bar, view).x).toBe(1440 - 18 - 400)
    expect(placeBar({ x0: 1000, x1: 1200, y0: 400, y1: 500 }, bar, view, 450).x).toBe(1440 - 450 - 18 - 400)
    expect(placeBar({ x0: 600, x1: 800, y0: 60, y1: 880 }, bar, view).y).toBe(730)
    expect(placeBar({ x0: 600, x1: 800, y0: 1200, y1: 1300 }, bar, view).y).toBe(740)
  })
  it('over the dock when the item is out of the picture', () => {
    expect(placeBar(null, bar, view)).toEqual({ x: 520, y: 740 })
    expect(placeBar(null, bar, view, 450)).toEqual({ x: 295, y: 740 })
  })
})
