import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Treatment } from '../../../lib/manadsavslut'
import { isModalOpen } from '../../../lib/modal-open'
import { riseCard, throwCard } from '../../../lib/page-motion'
import { fmtMoney } from '../shared'
import { vm } from './messages'
import type { SortCard } from './SortView'

/** How far a card is dragged before letting go counts. */
const FAR_ENOUGH = 90
const WAYS = { split: [1.15, 0, 14], exclude: [-1.15, 0, -14], full: [0, -1.3, 0], pending: [0, 1.1, 0] } as const
const KEYS: Record<string, Treatment> = { ArrowRight: 'split', ArrowLeft: 'exclude', ArrowUp: 'full', ArrowDown: 'pending' }

/** The purchases as a pile of cards: swiped, pressed or sorted with the arrow keys. */
export default function SortCards({ cards, onChoose }: { cards: readonly SortCard[]; onChoose: (card: SortCard, how: Treatment) => void }) {
  const t = useMessages(vm).sort
  const pile = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; from: number; at: number } | null>(null)
  const top = cards[0]
  const topCard = () => pile.current?.querySelector<HTMLElement>('[data-top]') ?? null

  function choose(how: Treatment) {
    const card = topCard()
    if (!top || !card) return
    // The same card stays when it is already among those to talk about.
    if (!(how === 'pending' && top.talk)) {
      const ghost = card.cloneNode(true) as HTMLElement
      const [x, y, turn] = WAYS[how]
      ghost.removeAttribute('data-top')
      ghost.classList.add('is-ghost')
      ghost.setAttribute('aria-hidden', 'true')
      pile.current!.append(ghost)
      throwCard(ghost, card.style.transform, [x * card.offsetWidth, y * card.offsetHeight, turn])
    }
    letGo(card)
    onChoose(top, how)
  }
  function letGo(card: HTMLElement) {
    drag.current = null
    card.style.transition = card.style.transform = ''
    card.style.setProperty('--yes', '0')
    card.style.setProperty('--no', '0')
  }

  // The next card rises to the top.
  const last = useRef(top?.id)
  useLayoutEffect(() => {
    if (last.current !== top?.id) riseCard(topCard())
    last.current = top?.id
  }, [top?.id])

  const latest = useRef(choose)
  useEffect(() => { latest.current = choose })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const how = KEYS[event.key]
      if (!how || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isModalOpen()) return
      if ((event.target as Element).closest?.('input, select, textarea, [role="radiogroup"], [role="menu"]')) return
      event.preventDefault()
      latest.current(how)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function onDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.currentTarget.style.transition = 'none'
    drag.current = { id: event.pointerId, from: event.clientX, at: 0 }
  }
  function onMove(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id !== event.pointerId) return
    const at = drag.current.at = event.clientX - drag.current.from
    event.currentTarget.style.transform = `translateX(${at}px) rotate(${at / 18}deg)`
    event.currentTarget.style.setProperty('--yes', String(Math.min(1, Math.max(0, at / 110))))
    event.currentTarget.style.setProperty('--no', String(Math.min(1, Math.max(0, -at / 110))))
  }
  function onUp(event: PointerEvent<HTMLElement>, cancelled = false) {
    const current = drag.current
    if (current?.id !== event.pointerId) return
    if (!cancelled && Math.abs(current.at) > FAR_ENOUGH) choose(current.at > 0 ? 'split' : 'exclude')
    else letGo(event.currentTarget)
  }

  if (!top) return null
  return (
    <div className="ma-cards">
      <div className="ma-pile" ref={pile}>
        {cards.slice(0, 3).map((card, i) => (
          <article key={card.id} className="ma-card" data-top={i === 0 ? '' : undefined} style={{ '--depth': i, zIndex: 3 - i } as CSSProperties} inert={i > 0}
            {...(i === 0 && { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: (e: PointerEvent<HTMLElement>) => onUp(e), onPointerCancel: (e: PointerEvent<HTMLElement>) => onUp(e, true) })}>
            <small>{card.when} · {card.cardName}</small>
            <b>{card.name}</b>
            <span className="ma-card-amount" data-amount="">{fmtMoney(card.amount)}</span>
            {card.last && <em>{card.last}</em>}
            <i className="is-yes" aria-hidden="true">{t.split}</i><i className="is-no" aria-hidden="true">{t.own}</i>
          </article>
        ))}
      </div>
      <div className="ma-card-buttons" role="group" aria-label={(top.amount < 0 ? t.whoRefund : t.who)(top.name)}>
        <button type="button" className="btn-quiet" onClick={() => choose('exclude')}>{t.own}<kbd aria-hidden="true">←</kbd></button>
        <button type="button" className="btn-quiet" onClick={() => choose('full')}>{top.fullLabel}<kbd aria-hidden="true">↑</kbd></button>
        <button type="button" className="btn-quiet" disabled={top.talk} onClick={() => choose('pending')}>{t.later}<kbd aria-hidden="true">↓</kbd></button>
        <button type="button" className="btn-go" onClick={() => choose('split')}>{t.splitLong}<kbd aria-hidden="true">→</kbd></button>
      </div>
      <p className="ma-swipe">{t.swipe}</p>
    </div>
  )
}
