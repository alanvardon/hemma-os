// @vitest-environment jsdom
// A figure rolls when it changes once, and only counts while a slider is dragged.
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@number-flow/react', () => ({ default: ({ value, animated }: { value: number; animated: boolean }) => <span data-rolls={animated}>{value}</span> }))
import { Money } from './AnimatedNumber'

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }) })
afterEach(() => { vi.useRealTimers() })

it('rolls for one change, counts while it is dragged, and rolls again afterwards', () => {
  const { container, rerender } = render(<Money value={1} />)
  const now = () => [container.textContent, container.querySelector('span')!.dataset.rolls]
  const change = (value: number, after: number) => { act(() => { vi.advanceTimersByTime(after) }); rerender(<Money value={value} />) }
  expect(now()).toEqual(['1', 'true'])
  change(2, 1_000)
  expect(now()).toEqual(['2', 'true'])
  for (let value = 3; value < 9; value++) {
    change(value, 16)
    expect(now()).toEqual([String(value), 'false'])
  }
  act(() => { vi.advanceTimersByTime(200) })
  expect(now()).toEqual(['8', 'true'])
  change(9, 0)
  expect(now()).toEqual(['9', 'true'])
})
