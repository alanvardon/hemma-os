import { expect, it } from 'vitest'
import { layOut, sliderEnd, stepSpan } from './drawn-figures'

it('layOut lets every step begin where the one above ended, and a total begin at zero', () => {
  expect(layOut([
    { key: 'a', amount: 500, total: true }, { key: 'b', amount: -800 }, { key: 'c', amount: 100 }, { key: 'd', amount: -200, total: true },
  ])).toEqual([
    { key: 'a', amount: 500, total: true, from: 0, to: 500 },
    { key: 'b', amount: -800, from: 500, to: -300 },
    { key: 'c', amount: 100, from: -300, to: -200 },
    { key: 'd', amount: -200, total: true, from: 0, to: -200 },
  ])
})

it('stepSpan always holds zero, and is never empty', () => {
  expect(stepSpan(layOut([{ key: 'a', amount: 0 }]))).toEqual({ low: 0, high: 1 })
  expect(stepSpan(layOut([{ key: 'a', amount: -4 }]))).toEqual({ low: -4, high: 0 })
})

it('sliderEnd is round and leaves room above the value', () => {
  expect(sliderEnd(6_500_000, 8_000_000, 1_000_000)).toBe(10_000_000)
  expect(sliderEnd(0, 8_000_000, 1_000_000)).toBe(8_000_000)
  expect(sliderEnd(Number.NaN, 5, 1)).toBe(5)
})
