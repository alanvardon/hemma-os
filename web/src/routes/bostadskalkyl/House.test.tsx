// @vitest-environment jsdom
// What the drawing says: how much is built, how large it is and how much it smokes.
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import House from './House'

const motion = (calm: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: calm && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }))
// Finished at once, as for those who ask for less motion.
beforeEach(() => motion(true))
afterEach(() => { vi.unstubAllGlobals() })

const draw = (price: number, own: number, drift = 4_000) => {
  const { container, unmount } = render(<House price={price} own={own} drift={drift} label="Ni äger 20 % av bostaden" />)
  expect(screen.getByRole('img', { name: 'Ni äger 20 % av bostaden' })).toBeTruthy()
  const count = (selector: string) => container.querySelectorAll(selector).length
  const seen = {
    lit: count('.bo-window.is-lit'), windows: count('.bo-window'), door: count('.bo-door.is-lit'), planks: count('.bo-face.is-gable .bo-plank'),
    puffs: [...container.querySelectorAll<SVGGElement>('.bo-smoke > g')].filter((one) => one.style.opacity === '1').length,
    wrong: /NaN|Infinity/.test(container.innerHTML),
  }
  unmount()
  return seen
}

it('is a drawing with nothing owned, and all built with everything', () => {
  expect(draw(5e6, 0)).toMatchObject({ planks: 0, lit: 0, door: 0 })
  const half = draw(5e6, 0.5), whole = draw(5e6, 1)
  expect(whole).toMatchObject({ lit: whole.windows, door: 1 })
  expect(half.planks).toBeGreaterThan(0)
  expect(half.planks).toBeLessThan(whole.planks)
  expect(half.lit).toBeLessThan(whole.lit)
})

it('has more windows the dearer it is, and smokes more the more it costs to run', () => {
  expect(draw(9.5e6, 0.2).windows).toBeGreaterThan(draw(2e6, 0.2).windows)
  expect([0, 1_000, 4_000, 20_000].map((drift) => draw(5e6, 0.2, drift).puffs)).toEqual([0, 1, 3, 5])
})

it.each([[Number.NaN, Number.NaN, Number.NaN], [0, -0.4, 0], [9e9, 3, 1e9]])('can be drawn with %s, %s and %s', (price, own, drift) => {
  expect(draw(price, own, drift).wrong).toBe(false)
})

it('is built from the ground, and ends exactly where it should', async () => {
  const planks = () => document.querySelectorAll('.bo-face.is-gable .bo-plank').length
  const { planks: end } = draw(5e6, 0.5)
  motion(false)
  render(<House price={5e6} own={0.5} drift={0} label="Ni äger 50 % av bostaden" />)
  expect(planks()).toBe(0)
  const level = () => document.querySelector('.bo-house clipPath:last-child rect')!.getAttribute('height')
  await waitFor(() => expect(planks()).toBe(end), { timeout: 4_000 })
  // Wall 63,8 and roof 42,2 at this price: half of it, and 1 under the ground line.
  await waitFor(() => expect(Number(level())).toBeCloseTo((54 + 22 * 4 / 9 + 36 + 14 * 4 / 9) / 2 + 1, 6), { timeout: 4_000 })
})

it('says what the part pointed at is, and lets the other one step back', () => {
  const say = (part: 'own' | 'bank') => part === 'own' ? ['Ni äger', '1 000 000 kr · 20 %'] as const : ['Banken lånar ut', '4 000 000 kr · 80 %'] as const
  const { container, rerender } = render(<House price={5e6} own={0.2} drift={0} label="Ni äger 20 % av bostaden" lit={null} onAim={() => {}} say={say} />)
  expect(container.querySelector('.bo-house-tag')).toBeNull()
  rerender(<House price={5e6} own={0.2} drift={0} label="Ni äger 20 % av bostaden" lit="bank" onAim={() => {}} say={say} />)
  expect(container.querySelector('.bo-house')).toHaveClass('is-bank')
  expect(container.querySelector('.bo-house-tag')!.textContent).toBe('Banken lånar ut4 000 000 kr · 80 %')
  rerender(<House price={5e6} own={0.2} drift={0} label="Ni äger 20 % av bostaden" lit="own" onAim={() => {}} say={say} />)
  expect(container.querySelector('.bo-house-tag')!.textContent).toBe('Ni äger1 000 000 kr · 20 %')
  // Still named as a whole for those who do not see it.
  expect(screen.getByRole('img', { name: 'Ni äger 20 % av bostaden' })).toBeTruthy()
})
