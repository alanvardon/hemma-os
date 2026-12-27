// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import AnimatedRows from './AnimatedRows'

const list = (...ids: string[]) => (
  <AnimatedRows className="rows" rows={ids.map((id) => ({ id }))}>{(row) => <button type="button">{row.id}</button>}</AnimatedRows>
)

it('marks a row that is added later, and lets a deleted one go without it being pressed again', async () => {
  const { rerender } = render(list('a', 'b'))
  expect(document.querySelectorAll('.is-fresh')).toHaveLength(0)
  rerender(list('a', 'b', 'c'))
  expect(screen.getByText('c').closest('li')).toHaveClass('is-fresh')
  const gone = screen.getByText('b').closest('li')!
  rerender(list('a', 'c'))
  expect(gone).toHaveAttribute('inert')
  await waitFor(() => expect(gone).not.toBeInTheDocument())
  expect(document.querySelectorAll('li')).toHaveLength(2)
})
