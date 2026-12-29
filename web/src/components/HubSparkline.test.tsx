// @vitest-environment jsdom
// The hub's small trend line: drawn with a wash under it and a dot on the latest month.
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import HubSparkline from './HubSparkline'

it('draws the line, the wash under it and a dot on the latest value', () => {
  const { container } = render(<HubSparkline values={[300, 200, 100]} width={120} height={36} />)
  const svg = container.querySelector('svg.hub-spark')!
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  expect(container.querySelector('.hub-spark-line')).toHaveAttribute('pathLength', '1')
  expect(container.querySelector('.hub-spark-area')?.getAttribute('fill')).toMatch(/^url\(#.+-wash\)$/)
  const dot = container.querySelector('.hub-spark-dot')!
  expect(Number(dot.getAttribute('cx'))).toBeCloseTo(116)
  // The lowest value, at the bottom of the drawing less its margin.
  expect(Number(dot.getAttribute('cy'))).toBeGreaterThan(28)
  expect(container.innerHTML).not.toMatch(/NaN/)
})

it('draws nothing with fewer than two values', () => {
  expect(render(<HubSparkline values={[5]} />).container.innerHTML).toBe('')
})
