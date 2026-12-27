import { useLayoutEffect, useRef, type RefObject } from 'react'
import { isVtActive } from './viewTransition'

/** The blocks a page is made of. Only the outermost ones move. */
const BLOCKS = '.card, .section, .sum-card, .views > section, .ledger-col > *, .hk-wrap > section, .cv-library'

const canMove = () => typeof IntersectionObserver !== 'undefined'
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Lets the blocks of a tool page come in: those on the screen one after the
 * other, those further down when they are scrolled to. The movement itself is in
 * motion.css, by `data-reveal`. `tab` is which tab is shown: its blocks come from
 * the side it is on. -1 until there is something to show.
 */
export function useReveal(header: RefObject<HTMLElement | null>, tab = -1) {
  const lastTab = useRef(-1)
  useLayoutEffect(() => {
    const from = lastTab.current
    lastTab.current = tab
    const page = header.current?.parentElement
    if (!page || !canMove()) return
    const changedTab = from >= 0 && tab >= 0 && from !== tab
    // The page is already seen, whole, while it grows out of its card on Home.
    const seen = isVtActive()
    const arrive = (block: HTMLElement, order: number, x: number) => {
      block.style.setProperty('--reveal-order', String(Math.min(order, 6)))
      block.style.setProperty('--reveal-x', x + 'px')
      block.dataset.reveal = 'in'
    }
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        observer.unobserve(target)
        arrive(target as HTMLElement, 0, 0)
      }
    })
    // A new tab starts at the top, wherever the last one was scrolled to.
    const scrolled = changedTab ? window.scrollY : 0
    const blocks = [...page.querySelectorAll<HTMLElement>(BLOCKS)]
      .filter((block) => !block.parentElement!.closest(BLOCKS) && !block.closest('dialog'))
    let order = 0
    for (const block of blocks) {
      if (block.getBoundingClientRect().top + scrolled > window.innerHeight) {
        block.dataset.reveal = 'wait'
        observer.observe(block)
      } else if (!seen) arrive(block, order++, changedTab ? Math.sign(tab - from) * 48 : 0)
    }
    return () => {
      observer.disconnect()
      // Never leave a block hidden.
      for (const block of blocks) if (block.dataset.reveal === 'wait') delete block.dataset.reveal
    }
  }, [header, tab])
}
