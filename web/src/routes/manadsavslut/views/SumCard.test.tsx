// @vitest-environment jsdom
// How far each one has come: the share sorted stands in the ring while some is left.
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { LanguageProvider } from '../../../components/LanguageProvider'
import type { Progress } from '../../../lib/month-end-page'
import SumCard from './SumCard'

const card = (mine: Progress, part: number) => render(
  <LanguageProvider initial="en">
    <SumCard figure={() => {}} balance={{ from: null, to: null, amount: 412 }} title="Person B owes Person A" state="open" people={{ me: 'You', other: 'The other one' }}
      mine={mine} partner={{ kind: 'done' }} parts={{ me: part, other: 1 }} hideAmount={false} />
  </LanguageProvider>,
).container

it('shows the share sorted in the ring while some is left', () => {
  const rings = card({ kind: 'left', n: 3 }, 0.624).querySelectorAll('.ma-ring')
  expect(rings[0].querySelector('.ma-ring-share')!.textContent).toBe('62%')
  expect(rings[0]).toHaveAttribute('aria-hidden', 'true')
  // Done has its tick instead.
  expect(rings[1].querySelector('.ma-ring-share')).toBeNull()
})

it('never says 100 % while something is left, nor 0 %', () => {
  expect(card({ kind: 'left', n: 1 }, 0.997).querySelector('.ma-ring-share')!.textContent).toBe('99%')
  expect(card({ kind: 'left', n: 9 }, 0).querySelector('.ma-ring-share')).toBeNull()
})
