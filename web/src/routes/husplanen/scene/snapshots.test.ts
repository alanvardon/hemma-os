import { expect, it } from 'vitest'
import { copyRows } from './snapshots'

it('turns the picture the right way up and makes it opaque', () => {
  // two pixels wide, three rows, the bottom row first; half-transparent
  const from = Uint8Array.from([1, 2, 3].flatMap((row) => [row, 10, 0, 128, row, 20, 0, 128]))
  const to = new Uint8ClampedArray(from.length)
  copyRows(from, to, 2, 3)
  expect([...to]).toEqual([3, 2, 1].flatMap((row) => [row, 10, 0, 255, row, 20, 0, 255]))
})
