// @vitest-environment jsdom
import { useRef } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useReveal } from './useReveal'
import { isVtActive } from './viewTransition'

vi.mock('./viewTransition', () => ({ isVtActive: vi.fn(() => false) }))

const tops: Record<string, number> = { a: 100, b: 500, c: 2000, inner: 2100 }
let seen: (el: Element) => void
let reduced = false

beforeEach(() => {
  reduced = false
  vi.mocked(isVtActive).mockReturnValue(false)
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      seen = (target) => callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as never)
    }
    observe() {} unobserve() {} disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: tops[this.id] ?? 0 } as DOMRect
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

function Page({ tab }: { tab?: number }) {
  const header = useRef<HTMLElement>(null)
  useReveal(header, tab)
  return (
    <div>
      <header ref={header} />
      <section className="section" id="a" />
      <section className="section" id="b" />
      <section className="section" id="c"><div className="card" id="inner" /></section>
      <dialog><div className="card" id="d" /></dialog>
    </div>
  )
}
const state = (id: string) => document.getElementById(id)!.dataset.reveal
const from = (id: string) => document.getElementById(id)!.style.getPropertyValue('--reveal-x')

describe('useReveal', () => {
  it('brings in what is on the screen, and the rest when it is scrolled to', () => {
    render(<Page />)
    expect([state('a'), state('b'), state('c')]).toEqual(['in', 'in', 'wait'])
    // Only the outermost blocks move, and none in a dialog.
    expect([state('inner'), state('d')]).toEqual([undefined, undefined])
    act(() => seen(document.getElementById('c')!))
    expect(state('c')).toBe('in')
  })

  it('leaves what is on the screen alone while the page grows out of its card', () => {
    vi.mocked(isVtActive).mockReturnValue(true)
    render(<Page />)
    expect([state('a'), state('c')]).toEqual([undefined, 'wait'])
  })

  it('comes from the side the tab is on', () => {
    const { rerender } = render(<Page tab={0} />)
    expect(from('a')).toBe('0px')
    rerender(<Page tab={2} />)
    expect(from('a')).toBe('48px')
    rerender(<Page tab={1} />)
    expect(from('a')).toBe('-48px')
  })

  it('hides nothing for those who ask for less motion, or in a browser that can not tell', () => {
    reduced = true
    const { unmount } = render(<Page />)
    expect([state('a'), state('c')]).toEqual([undefined, undefined])
    unmount()
    reduced = false
    vi.stubGlobal('IntersectionObserver', undefined)
    render(<Page />)
    expect([state('a'), state('c')]).toEqual([undefined, undefined])
  })
})
