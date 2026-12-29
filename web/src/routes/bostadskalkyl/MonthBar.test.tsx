// @vitest-environment jsdom
// The parts of a month: the one pointed at says what it is, and the others step back.
import { fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { expect, it } from 'vitest'
import type { MonthPart } from '../../lib/home-purchase'
import { Key, MonthBar } from './shared'

const parts = [{ key: 'interest', amount: 6_000 }, { key: 'amort', amount: 3_000 }, { key: 'drift', amount: 1_000 }, { key: 'fee', amount: 0 }] as const
const say = (key: MonthPart, amount: number, share: number) => [key, `${amount} · ${Math.round(share * 100)}`] as const

function Pointed() {
  const [lit, setLit] = useState<MonthPart | null>(null)
  return (
    <MonthBar parts={parts} most={10_000} lit={lit} say={say} events={{
      onPointerOver: (event) => setLit(((event.target as Element).closest('[data-pile]')?.getAttribute('data-pile') ?? null) as MonthPart | null),
      onPointerLeave: () => setLit(null),
    }} />
  )
}

it('says what the part pointed at is, with its share of the month, and lets it go', () => {
  const { container } = render(<Pointed />)
  const tip = () => container.querySelector<HTMLElement>('.bo-bar-tip')
  expect(tip()).toBeNull()
  fireEvent.pointerOver(container.querySelector('[data-pile="amort"]')!)
  expect(tip()!.textContent).toBe('amort3000 · 30')
  expect(container.querySelector('.bo-bar')).toHaveClass('is-lit')
  expect(container.querySelector('.is-on')).toHaveAttribute('data-pile', 'amort')
  // In the middle of its part: 60 % before it, and half of its 30 %.
  expect(tip()!.style.getPropertyValue('--at')).toBe('75.00%')
  fireEvent.pointerLeave(container.querySelector('.bo-bar')!)
  expect(tip()).toBeNull()
})

it('says nothing for a part that is not there', () => {
  const { container } = render(<MonthBar parts={parts} most={10_000} lit="fee" say={say} />)
  expect(container.querySelector('.bo-bar-tip')).toBeNull()
})

it('marks the item of the key that is pointed at', () => {
  const { container } = render(<Key lit="bank" items={[{ id: 'own', label: 'Own', value: '1', color: 'red' }, { id: 'bank', label: 'Bank', value: '2', color: 'blue' }]} />)
  expect(container.querySelector('.bo-key')).toHaveClass('is-lit')
  expect(container.querySelector('.is-on')).toHaveAttribute('data-pile', 'bank')
})
