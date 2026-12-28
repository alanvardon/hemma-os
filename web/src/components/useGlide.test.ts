// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useGlide } from './useGlide'

const motion = (reduced: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
beforeEach(() => { vi.useFakeTimers(); motion(false) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const glide = () => renderHook(({ value, jump }) => useGlide(value, jump), { initialProps: { value: 1_000, jump: 0 } })
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

it('follows the value at once while it is dragged', () => {
  const { result, rerender } = glide()
  rerender({ value: 2_000, jump: 0 })
  expect(result.current).toBe(2_000)
})

it('glides to a value that a button set, and ends exactly there', () => {
  const { result, rerender } = glide()
  rerender({ value: 3_000, jump: 1 })
  expect(result.current).toBe(1_000)
  wait(400)
  expect(result.current).toBeGreaterThan(1_200)
  expect(result.current).toBeLessThan(2_900)
  wait(600)
  expect(result.current).toBe(3_000)
})

it('is where the hand is when the value is changed on the way, and stays there', () => {
  const { result, rerender } = glide()
  rerender({ value: 3_000, jump: 1 })
  wait(300)
  rerender({ value: 500, jump: 1 })
  expect(result.current).toBe(500)
  wait(900)
  expect(result.current).toBe(500)
})

it('turns back from where it is when that is undone on the way', () => {
  const { result, rerender } = glide()
  rerender({ value: 3_000, jump: 1 })
  wait(400)
  const there = result.current
  rerender({ value: 1_000, jump: 2 })
  expect(result.current).toBeCloseTo(there, 6)
  wait(900)
  expect(result.current).toBe(1_000)
})

it('does not glide for those who ask for less motion', () => {
  motion(true)
  const { result, rerender } = glide()
  rerender({ value: 3_000, jump: 1 })
  expect(result.current).toBe(3_000)
})
