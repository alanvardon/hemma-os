// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SlidingMark from './SlidingMark'

const Row = ({ at }: { at?: string }) => (
  <nav>
    <SlidingMark className="mark" at={at} />
    {['one', 'two', 'three'].map((id) => <a key={id} href={`#${id}`} aria-current={id === at ? 'page' : undefined}>{id}</a>)}
  </nav>
)
const mark = (root: HTMLElement) => root.querySelector<HTMLElement>('.mark')!

describe('SlidingMark', () => {
  beforeEach(() => {
    // jsdom has no layout: every item is 80 px wide and they lie side by side.
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return 80 * ([...this.parentElement!.children].indexOf(this) - 1)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80)
  })
  afterEach(() => vi.restoreAllMocks())

  it('is in place at once the first time, and slides to the next choice', () => {
    const { container, rerender } = render(<Row at="one" />)
    expect(mark(container).style.transform).toBe('translate(0px, 0px)')
    expect(mark(container).style.transition).toBe('none')

    rerender(<Row at="three" />)
    expect(mark(container).style.transform).toBe('translate(160px, 0px)')
    expect(mark(container).style.width).toBe('80px')
    expect(mark(container).style.transition).toBe('')
  })

  it('is hidden while nothing is chosen', () => {
    const { container } = render(<Row />)
    expect(mark(container).hidden).toBe(true)
  })
})
