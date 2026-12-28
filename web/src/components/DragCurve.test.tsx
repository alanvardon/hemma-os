// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DragCurve from './DragCurve'

beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }) })
afterEach(() => { vi.unstubAllGlobals() })

const double = (value: number) => value * 2
function Curve({ from, star, onChange }: { from: number; star?: { at: number; text: string }; onChange: (value: number) => void }) {
  const [value, setValue] = useState(from)
  return (
    <DragCurve value={value} min={0} max={1_000} step={10} arrow={100} page={400} pieces={10} amount={double} format={String} ends={['0', '1000']}
      star={star} label="Amount" valueText={`${value} gives ${double(value)}`} onChange={(next) => { setValue(next); onChange(next) }} />
  )
}
const point = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Amount' })

it('moves with the arrows and the page keys, and stops at its ends', () => {
  const onChange = vi.fn()
  render(<Curve from={450} onChange={onChange} />)
  for (const key of ['ArrowRight', 'ArrowDown', 'PageUp', 'PageUp', 'PageDown']) fireEvent.keyDown(point(), { key })
  expect(onChange.mock.calls.flat()).toEqual([550, 450, 850, 1_000, 600])
  expect(point()).toHaveAttribute('aria-valuetext', '600 gives 1200')
})

it('puts the value back when the finger that touched it scrolls the page', () => {
  const onChange = vi.fn()
  render(<Curve from={450} onChange={onChange} />)
  fireEvent.pointerDown(point())
  fireEvent.change(point(), { target: { value: 900 } })
  expect(point().value).toBe('900')
  fireEvent.pointerCancel(point())
  expect(onChange).toHaveBeenLastCalledWith(450)
  expect(point().value).toBe('450')
})

it('lands on the star when it is dragged close to it, and the arrows still get past', () => {
  const onChange = vi.fn()
  render(<Curve from={450} star={{ at: 623, text: 'Best' }} onChange={onChange} />)
  fireEvent.change(point(), { target: { value: 610 } })
  fireEvent.change(point(), { target: { value: 620 } })
  fireEvent.keyDown(point(), { key: 'ArrowRight' })
  expect(onChange.mock.calls.flat()).toEqual([610, 623, 723])
})
