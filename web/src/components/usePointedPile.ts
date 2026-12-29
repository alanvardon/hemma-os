import { useState, type PointerEvent } from 'react'

/** The pile that is pointed at, from the coins or from the names under them (each in an
 *  element with `data-pile`). The mouse shows one while it is over it; a finger taps it,
 *  and taps it again to let it go. */
export function usePointedPile<Key extends string>() {
  const [lit, setLit] = useState<Key | null>(null)
  const pileOf = (event: PointerEvent) => ((event.target as Element).closest('[data-pile]')?.getAttribute('data-pile') ?? null) as Key | null
  const names = {
    onPointerOver: (event: PointerEvent) => { if (event.pointerType === 'mouse') setLit(pileOf(event)) },
    onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') setLit(null) },
    onPointerUp: (event: PointerEvent) => { if (event.pointerType !== 'mouse') { const pile = pileOf(event); setLit(pile === lit ? null : pile) } },
  }
  return { lit, coins: { lit, onAim: setLit }, names }
}
